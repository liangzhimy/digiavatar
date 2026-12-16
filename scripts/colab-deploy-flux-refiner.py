"""
One-shot Colab deployment script for AvatorPlat Photo Realism Refiner (Pass 2):
- Installs/updates ComfyUI + cloudflared + aria2c
- Downloads FLUX.1 Dev FP8 all-in-one checkpoint + Amateur Photography v6 + XLabs Flux Realism LoRAs
  (reusing /content/drive/MyDrive/AvatorPlatModels if mounted)
- Starts ComfyUI on port 8188 (auto-tuned VRAM mode for A100/L4) + Cloudflare Quick Tunnel
- Prints `TUNNEL_URL=https://...trycloudflare.com` once /system_stats responds
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

COMFY_DIR = "/content/ComfyUI"
DRIVE_CACHE = "/content/drive/MyDrive/AvatorPlatModels"

ASSETS = [
    (
        "checkpoints",
        "flux1-dev-fp8.safetensors",
        "https://huggingface.co/Comfy-Org/flux1-dev/resolve/main/flux1-dev-fp8.safetensors",
        10_000_000_000,
    ),
    (
        "loras",
        "amateurphoto-v6-forcu.safetensors",
        "https://huggingface.co/falanaja/Amateur-Photography/resolve/main/amateurphoto-v6-forcu.safetensors",
        10_000_000,
    ),
    (
        "loras",
        "flux-realism-lora.safetensors",
        "https://huggingface.co/XLabs-AI/flux-RealismLora/resolve/main/lora.safetensors",
        10_000_000,
    ),
    (
        "loras",
        "super-realism.safetensors",
        "https://huggingface.co/strangerzonehf/Flux-Super-Realism-LoRA/resolve/main/super-realism.safetensors",
        10_000_000,
    ),
]


def sh(cmd: str, check: bool = True) -> str:
    print(f"$ {cmd}", flush=True)
    proc = subprocess.run(cmd, shell=True, text=True, capture_output=True)
    if proc.stdout:
        print(proc.stdout.strip()[-1200:], flush=True)
    if proc.stderr and proc.returncode != 0:
        print(proc.stderr.strip()[-1200:], file=sys.stderr, flush=True)
    if check and proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {cmd}")
    return proc.stdout.strip()


def comfy_ok() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:8188/system_stats", timeout=3) as r:
            return r.status == 200
    except Exception:
        return False


def detect_vram_mb() -> int:
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            text=True,
        ).strip()
        return int(out.splitlines()[0].strip())
    except Exception:
        return 24000


def ensure_tools() -> None:
    if subprocess.run("which aria2c >/dev/null 2>&1", shell=True).returncode != 0:
        sh("apt-get -qq update && apt-get -qq install -y aria2 psmisc >/dev/null")
    if not os.path.exists("/usr/local/bin/cloudflared"):
        sh(
            "curl -fsSL -o /usr/local/bin/cloudflared "
            "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 "
            "&& chmod +x /usr/local/bin/cloudflared"
        )


def ensure_comfyui() -> None:
    if not os.path.exists(os.path.join(COMFY_DIR, "main.py")):
        sh(f"git clone --depth 1 https://github.com/comfyanonymous/ComfyUI.git {COMFY_DIR}")
        sh(
            f"pip install -q --no-cache-dir -r {COMFY_DIR}/requirements.txt "
            "|| pip install -q -r /content/ComfyUI/requirements.txt"
        )
    else:
        print("ComfyUI already present.", flush=True)


def ensure_assets() -> None:
    use_drive = os.path.isdir("/content/drive/MyDrive")
    if use_drive:
        os.makedirs(DRIVE_CACHE, exist_ok=True)
    for subdir, filename, url, min_bytes in ASSETS:
        target_dir = os.path.join(COMFY_DIR, "models", subdir)
        os.makedirs(target_dir, exist_ok=True)
        target_path = os.path.join(target_dir, filename)

        if os.path.exists(target_path) and os.path.getsize(target_path) >= min_bytes:
            print(f"[SKIP] {filename} ({os.path.getsize(target_path) / 1e9:.2f} GB)", flush=True)
            continue

        drive_path = os.path.join(DRIVE_CACHE, subdir, filename) if use_drive else None
        if drive_path and os.path.exists(drive_path) and os.path.getsize(drive_path) >= min_bytes:
            if os.path.lexists(target_path):
                os.remove(target_path)
            os.symlink(drive_path, target_path)
            print(f"[DRIVE LINK] {filename}", flush=True)
            continue

        dl_dir = os.path.dirname(drive_path) if drive_path else target_dir
        os.makedirs(dl_dir, exist_ok=True)
        t0 = time.time()
        print(f"[DOWNLOAD] {filename} ...", flush=True)
        sh(
            f'aria2c -c -x 16 -s 16 -k 4M --summary-interval=0 --console-log-level=warn '
            f'-d "{dl_dir}" -o "{filename}" "{url}"'
        )
        final_file = os.path.join(dl_dir, filename)
        size_gb = os.path.getsize(final_file) / 1e9
        print(f"[DONE] {filename} ({size_gb:.2f} GB in {time.time() - t0:.1f}s)", flush=True)
        if drive_path and final_file != target_path:
            if os.path.lexists(target_path):
                os.remove(target_path)
            os.symlink(final_file, target_path)


def start_comfy_and_tunnel() -> str:
    vram_mb = detect_vram_mb()
    print(f"Detected GPU VRAM: {vram_mb} MiB", flush=True)

    if not comfy_ok():
        subprocess.run("fuser -k 8188/tcp 2>/dev/null || true", shell=True)
        time.sleep(1)
        cmd = [
            "python3",
            os.path.join(COMFY_DIR, "main.py"),
            "--listen",
            "0.0.0.0",
            "--port",
            "8188",
            "--preview-method",
            "auto",
        ]
        # Only enable --highvram on 40GB+ GPUs (A100/H100); keep normal smart offload on L4 24GB
        if vram_mb >= 38000:
            cmd.append("--highvram")
        logf = open("/content/comfyui.log", "w")
        subprocess.Popen(
            cmd,
            stdout=logf,
            stderr=subprocess.STDOUT,
            cwd=COMFY_DIR,
            start_new_session=True,
        )
        for _ in range(90):
            if comfy_ok():
                break
            time.sleep(1)

    if not comfy_ok():
        tail = open("/content/comfyui.log", errors="ignore").read()[-2000:]
        raise RuntimeError(f"ComfyUI failed to boot on 8188:\n{tail}")

    cf_alive = subprocess.run("pgrep -f '[c]loudflared tunnel' >/dev/null", shell=True).returncode == 0
    if not cf_alive:
        cf_log = open("/content/cloudflared.log", "w")
        subprocess.Popen(
            [
                "/usr/local/bin/cloudflared",
                "tunnel",
                "--no-autoupdate",
                "--protocol",
                "http2",
                "--url",
                "http://127.0.0.1:8188",
            ],
            stdout=cf_log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )

    tunnel_url = ""
    for _ in range(30):
        txt = open("/content/cloudflared.log", errors="ignore").read() if os.path.exists("/content/cloudflared.log") else ""
        m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", txt)
        if m:
            tunnel_url = m.group(0)
            break
        time.sleep(1)

    if not tunnel_url:
        raise RuntimeError("Cloudflare tunnel URL not found in /content/cloudflared.log")

    # Verify ComfyUI sees our FLUX checkpoint & LoRAs
    ckpts = json.loads(
        urllib.request.urlopen("http://127.0.0.1:8188/object_info/CheckpointLoaderSimple", timeout=10).read()
    )["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
    loras = json.loads(
        urllib.request.urlopen("http://127.0.0.1:8188/object_info/LoraLoaderModelOnly", timeout=10).read()
    )["LoraLoaderModelOnly"]["input"]["required"]["lora_name"][0]

    print("CHECKPOINTS=" + json.dumps(ckpts), flush=True)
    print("LORAS=" + json.dumps(loras), flush=True)
    print("TUNNEL_URL=" + tunnel_url, flush=True)
    return tunnel_url


if __name__ == "__main__":
    ensure_tools()
    ensure_comfyui()
    ensure_assets()
    start_comfy_and_tunnel()
