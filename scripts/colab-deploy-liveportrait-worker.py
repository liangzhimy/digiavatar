"""
One-shot Colab deployment script for AvatorPlat Real-Time LivePortrait Worker:
- Clones KwaiVGI/LivePortrait at /content/LivePortrait
- Installs lightweight runtime deps (preserving Colab's CUDA PyTorch)
- Downloads KwaiVGI/LivePortrait weights from Hugging Face (with Google Drive cache reuse)
- Starts /content/liveportrait_worker_server.py on port 8191 (FastAPI + WebSocket /ws/drive)
- Exposes via dedicated Cloudflare Quick Tunnel and prints `LIVEPORTRAIT_TUNNEL_URL=https://...trycloudflare.com`
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

LP_REPO_DIR = "/content/LivePortrait"
WORKER_SCRIPT = "/content/liveportrait_worker_server.py"
WORKER_PORT = 8191
DRIVE_WEIGHTS_CACHE = "/content/drive/MyDrive/AvatorPlatModels/LivePortrait/pretrained_weights"

WORKER_CODE = r'''
import base64
import collections
import json
import os
import struct
import sys
import threading
import time
from typing import Any, Dict, Optional, Tuple

import cv2
import numpy as np
import torch
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

LP_REPO_DIR = "/content/LivePortrait"
if LP_REPO_DIR not in sys.path:
    sys.path.insert(0, LP_REPO_DIR)

from src.config.crop_config import CropConfig
from src.config.inference_config import InferenceConfig
from src.live_portrait_wrapper import LivePortraitWrapper
from src.utils.camera import get_rotation_matrix
from src.utils.crop import paste_back, prepare_paste_back
from src.utils.cropper import Cropper

app = FastAPI(title="AvatorPlat Real-Time LivePortrait Worker", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_LOCK = threading.Lock()
_STATE: Dict[str, Any] = {}
_SOURCES: "collections.OrderedDict[str, Dict[str, Any]]" = collections.OrderedDict()
_MAX_CACHED_SOURCES = 6
_LAST_SOURCE_ID: Optional[str] = None


def _gpu_info() -> Dict[str, Any]:
    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        return {
            "gpu": props.name,
            "vramMb": int(props.total_memory // (1024 * 1024)),
            "cuda": True,
        }
    return {"gpu": "CPU", "vramMb": 0, "cuda": False}


def _ensure_models() -> Tuple[LivePortraitWrapper, Cropper, InferenceConfig, CropConfig]:
    if "wrapper" not in _STATE:
        cwd_prev = os.getcwd()
        os.chdir(LP_REPO_DIR)
        try:
            inf_cfg = InferenceConfig(
                flag_use_half_precision=torch.cuda.is_available(),
                flag_do_crop=True,
                flag_pasteback=True,
                flag_stitching=True,
                flag_relative_motion=True,
                flag_eye_retargeting=False,
                flag_lip_retargeting=False,
            )
            crop_cfg = CropConfig()
            wrapper = LivePortraitWrapper(inference_cfg=inf_cfg)
            cropper = Cropper(crop_cfg=crop_cfg)
            _STATE["wrapper"] = wrapper
            _STATE["cropper"] = cropper
            _STATE["inf_cfg"] = inf_cfg
            _STATE["crop_cfg"] = crop_cfg
        finally:
            os.chdir(cwd_prev)
    return _STATE["wrapper"], _STATE["cropper"], _STATE["inf_cfg"], _STATE["crop_cfg"]


def _decode_image_bytes(raw: bytes) -> np.ndarray:
    arr = np.frombuffer(raw, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Invalid image bytes")
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def _decode_base64_image(b64: str) -> np.ndarray:
    if "," in b64 and b64.strip().startswith("data:"):
        b64 = b64.split(",", 1)[1]
    return _decode_image_bytes(base64.b64decode(b64))


def _resize_max_edge(img_rgb: np.ndarray, max_edge: int) -> np.ndarray:
    h, w = img_rgb.shape[:2]
    m = max(h, w)
    if max_edge <= 0 or m <= max_edge:
        return img_rgb
    scale = max_edge / float(m)
    nw = max(64, int(round(w * scale)))
    nh = max(64, int(round(h * scale)))
    return cv2.resize(img_rgb, (nw, nh), interpolation=cv2.INTER_AREA)


def _encode_jpeg_bytes(img_rgb: np.ndarray, quality: int = 84) -> bytes:
    bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)
    ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(np.clip(quality, 45, 95))])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return enc.tobytes()


def _prepare_source_entry(source_id: str, img_rgb: np.ndarray) -> Dict[str, Any]:
    global _LAST_SOURCE_ID
    wrapper, cropper, inf_cfg, crop_cfg = _ensure_models()

    # Cap working source portrait size to 960px max edge for fast paste_back + crisp visuals
    img_ori = _resize_max_edge(img_rgb, 960)
    h, w = img_ori.shape[:2]

    crop_info = cropper.crop_source_image(img_ori, crop_cfg)
    if crop_info is None:
        raise ValueError("源人设图中未检测到清晰正脸，请更换高清人像照")

    img_crop_256 = crop_info["img_crop_256x256"]
    with torch.inference_mode():
        I_s = wrapper.prepare_source(img_crop_256)
        x_s_info = wrapper.get_kp_info(I_s)
        x_c_s = x_s_info["kp"]
        R_s = get_rotation_matrix(x_s_info["pitch"], x_s_info["yaw"], x_s_info["roll"])
        f_s = wrapper.extract_feature_3d(I_s)
        x_s = wrapper.transform_keypoint(x_s_info)

    mask_ori_float = prepare_paste_back(
        inf_cfg.mask_crop,
        crop_info["M_c2o"],
        dsize=(w, h),
    )

    entry = {
        "sourceId": source_id,
        "img_ori": img_ori,
        "width": w,
        "height": h,
        "f_s": f_s,
        "x_s": x_s,
        "x_c_s": x_c_s,
        "R_s": R_s,
        "x_s_info": x_s_info,
        "M_c2o": crop_info["M_c2o"],
        "mask_ori_float": mask_ori_float,
        "preparedAt": time.time(),
    }

    _SOURCES[source_id] = entry
    _SOURCES.move_to_end(source_id)
    while len(_SOURCES) > _MAX_CACHED_SOURCES:
        _SOURCES.popitem(last=False)
    _LAST_SOURCE_ID = source_id
    return entry


def _crop_driving_square(
    frame_rgb: np.ndarray,
    cropper: Cropper,
    cached_box: Optional[Tuple[int, int, int, int]],
    frame_idx: int,
) -> Tuple[np.ndarray, Optional[Tuple[int, int, int, int]]]:
    h, w = frame_rgb.shape[:2]
    box = cached_box

    # Refresh face bbox on first frame and every 24 frames to stay centered even if user leans
    if box is None or frame_idx % 24 == 0:
        try:
            det_res = cropper.face_analysis_wrapper.get(
                cv2.cvtColor(frame_rgb, cv2.COLOR_RGB2BGR),
                flag_do_landmark_2d_106=False,
                direction="large-small",
                max_face_num=1,
            )
            if det_res and len(det_res) > 0:
                b = det_res[0].bbox  # [x1, y1, x2, y2]
                cx = (b[0] + b[2]) * 0.5
                cy = (b[1] + b[3]) * 0.5
                side = max(b[2] - b[0], b[3] - b[1]) * 2.15
                x1 = int(round(cx - side * 0.5))
                y1 = int(round(cy - side * 0.52))
                x2 = int(round(cx + side * 0.5))
                y2 = int(round(cy + side * 0.48))
                if box is not None:
                    # Smooth box transitions to avoid jitter
                    x1 = int(round(box[0] * 0.6 + x1 * 0.4))
                    y1 = int(round(box[1] * 0.6 + y1 * 0.4))
                    x2 = int(round(box[2] * 0.6 + x2 * 0.4))
                    y2 = int(round(box[3] * 0.6 + y2 * 0.4))
                box = (x1, y1, x2, y2)
        except Exception:
            pass

    if box is not None:
        x1, y1, x2, y2 = box
        # Pad out-of-bounds crop cleanly with edge replicate
        pad_l = max(0, -x1)
        pad_t = max(0, -y1)
        pad_r = max(0, x2 - w)
        pad_b = max(0, y2 - h)
        if pad_l or pad_t or pad_r or pad_b:
            padded = cv2.copyMakeBorder(
                frame_rgb, pad_t, pad_b, pad_l, pad_r, cv2.BORDER_REPLICATE
            )
            crop = padded[y1 + pad_t : y2 + pad_t, x1 + pad_l : x2 + pad_l]
        else:
            crop = frame_rgb[y1:y2, x1:x2]
        if crop.size > 0:
            return cv2.resize(crop, (256, 256), interpolation=cv2.INTER_AREA), box

    # Center-square fallback
    side = min(h, w)
    y0 = (h - side) // 2
    x0 = (w - side) // 2
    crop = frame_rgb[y0 : y0 + side, x0 : x0 + side]
    return cv2.resize(crop, (256, 256), interpolation=cv2.INTER_AREA), box


def _drive_single_frame(
    src_entry: Dict[str, Any],
    driving_256: np.ndarray,
    ref_state: Dict[str, Any],
    cfg: Dict[str, Any],
) -> np.ndarray:
    wrapper, _, _, _ = _ensure_models()
    driving_mult = float(np.clip(cfg.get("drivingMultiplier", 1.0), 0.3, 1.8))
    follow_head = bool(cfg.get("followHeadPose", True))
    do_paste_back = bool(cfg.get("pasteBack", True))
    max_edge = int(np.clip(cfg.get("maxEdge", 640), 256, 960))

    with torch.inference_mode():
        I_d = wrapper.prepare_videos(driving_256[None, ...])[0]
        x_d_i_info = wrapper.get_kp_info(I_d)
        R_d_i = get_rotation_matrix(x_d_i_info["pitch"], x_d_i_info["yaw"], x_d_i_info["roll"])

        if ref_state.get("x_d_0_info") is None:
            ref_state["x_d_0_info"] = x_d_i_info
            ref_state["R_d_0"] = R_d_i

        x_d_0_info = ref_state["x_d_0_info"]
        R_d_0 = ref_state["R_d_0"]

        x_s_info = src_entry["x_s_info"]
        R_s = src_entry["R_s"]
        x_c_s = src_entry["x_c_s"]
        x_s = src_entry["x_s"]
        f_s = src_entry["f_s"]

        if follow_head:
            R_new = (R_d_i @ R_d_0.permute(0, 2, 1)) @ R_s
        else:
            R_new = R_s

        delta_new = x_s_info["exp"] + (x_d_i_info["exp"] - x_d_0_info["exp"]) * driving_mult
        scale_ratio = torch.clamp(
            x_d_i_info["scale"] / torch.clamp(x_d_0_info["scale"], min=1e-4),
            0.90,
            1.10,
        )
        scale_new = x_s_info["scale"] * scale_ratio
        t_new = x_s_info["t"] + (x_d_i_info["t"] - x_d_0_info["t"]) * (0.45 if follow_head else 0.0)
        t_new[..., 2].fill_(0)

        x_d_i_new = scale_new * (x_c_s @ R_new + delta_new) + t_new
        x_d_i_new = wrapper.stitching(x_s, x_d_i_new)
        out = wrapper.warp_decode(f_s, x_s, x_d_i_new)
        I_p_i = wrapper.parse_output(out["out"])[0]

    if do_paste_back:
        composed = paste_back(
            I_p_i,
            src_entry["M_c2o"],
            src_entry["img_ori"],
            src_entry["mask_ori_float"],
        )
        return _resize_max_edge(composed, max_edge)
    return _resize_max_edge(I_p_i, max_edge)


class PrepareSourceRequest(BaseModel):
    sourceId: str
    imageBase64: str


class DriveFrameRequest(BaseModel):
    sourceId: str
    drivingImageBase64: str
    drivingMultiplier: float = 1.0
    followHeadPose: bool = True
    pasteBack: bool = True
    jpegQuality: int = 84
    maxEdge: int = 640


@app.get("/health")
def health():
    info = _gpu_info()
    return {
        "ok": True,
        "engine": "KwaiVGI/LivePortrait-FP16",
        "port": 8191,
        "modelLoaded": "wrapper" in _STATE,
        "cachedSources": list(_SOURCES.keys()),
        **info,
    }


@app.post("/prepare-source")
def prepare_source(req: PrepareSourceRequest):
    t0 = time.time()
    try:
        img_rgb = _decode_base64_image(req.imageBase64)
        with _LOCK:
            entry = _prepare_source_entry(req.sourceId, img_rgb)
        return {
            "ok": True,
            "sourceId": entry["sourceId"],
            "width": entry["width"],
            "height": entry["height"],
            "timingMs": round((time.time() - t0) * 1000, 1),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/drive-frame")
def drive_frame(req: DriveFrameRequest):
    t0 = time.time()
    src_entry = _SOURCES.get(req.sourceId)
    if src_entry is None:
        raise HTTPException(status_code=404, detail=f"未预加载人设源图：{req.sourceId}")
    try:
        driving_rgb = _decode_base64_image(req.drivingImageBase64)
        with _LOCK:
            _, cropper, _, _ = _ensure_models()
            d256, _ = _crop_driving_square(driving_rgb, cropper, None, 0)
            ref_state: Dict[str, Any] = {}
            out_rgb = _drive_single_frame(
                src_entry,
                d256,
                ref_state,
                {
                    "drivingMultiplier": req.drivingMultiplier,
                    "followHeadPose": req.followHeadPose,
                    "pasteBack": req.pasteBack,
                    "maxEdge": req.maxEdge,
                },
            )
        jpg = _encode_jpeg_bytes(out_rgb, req.jpegQuality)
        return {
            "ok": True,
            "imageBase64": base64.b64encode(jpg).decode("ascii"),
            "timingMs": round((time.time() - t0) * 1000, 1),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.websocket("/ws/drive")
async def ws_drive(websocket: WebSocket):
    await websocket.accept()
    source_id = websocket.query_params.get("sourceId") or _LAST_SOURCE_ID or ""
    ref_state: Dict[str, Any] = {}
    cached_box: Optional[Tuple[int, int, int, int]] = None
    frame_idx = 0
    cfg: Dict[str, Any] = {
        "drivingMultiplier": 1.0,
        "followHeadPose": True,
        "pasteBack": True,
        "jpegQuality": 82,
        "maxEdge": 640,
    }

    try:
        # Ensure models are loaded before entering hot loop
        with _LOCK:
            _ensure_models()
        await websocket.send_text(
            json.dumps({"type": "ready", "sourceId": source_id, "cached": source_id in _SOURCES})
        )

        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break

            if msg.get("text"):
                try:
                    data = json.loads(msg["text"])
                except Exception:
                    continue
                mtype = data.get("type")
                if mtype == "calibrate":
                    ref_state.clear()
                    cached_box = None
                    await websocket.send_text(json.dumps({"type": "calibrated"}))
                elif mtype == "config":
                    for k in ("drivingMultiplier", "followHeadPose", "pasteBack", "jpegQuality", "maxEdge"):
                        if k in data:
                            cfg[k] = data[k]
                    await websocket.send_text(json.dumps({"type": "config_ack", "cfg": cfg}))
                elif mtype == "prepare":
                    sid = str(data.get("sourceId") or "").strip()
                    b64 = str(data.get("imageBase64") or "")
                    if sid and b64:
                        try:
                            t0 = time.time()
                            img_rgb = _decode_base64_image(b64)
                            with _LOCK:
                                _prepare_source_entry(sid, img_rgb)
                            source_id = sid
                            ref_state.clear()
                            await websocket.send_text(
                                json.dumps(
                                    {
                                        "type": "prepared",
                                        "sourceId": sid,
                                        "timingMs": round((time.time() - t0) * 1000, 1),
                                    }
                                )
                            )
                        except Exception as err:
                            await websocket.send_text(
                                json.dumps({"type": "error", "message": str(err)})
                            )
                continue

            raw_bytes = msg.get("bytes")
            if not raw_bytes:
                continue

            src_entry = _SOURCES.get(source_id)
            if src_entry is None:
                await websocket.send_text(
                    json.dumps({"type": "error", "message": "尚未加载人设锁脸图，请先准备源图"})
                )
                continue

            t0 = time.time()
            try:
                driving_rgb = _decode_image_bytes(raw_bytes)
                with _LOCK:
                    _, cropper, _, _ = _ensure_models()
                    d256, cached_box = _crop_driving_square(
                        driving_rgb, cropper, cached_box, frame_idx
                    )
                    frame_idx += 1
                    out_rgb = _drive_single_frame(src_entry, d256, ref_state, cfg)
                jpg = _encode_jpeg_bytes(out_rgb, int(cfg.get("jpegQuality", 82)))
                infer_ms = int(round((time.time() - t0) * 1000))
                # Binary reply: 4-byte uint32 LE inferMs + raw JPEG bytes
                await websocket.send_bytes(struct.pack("<I", infer_ms) + jpg)
            except Exception as err:
                await websocket.send_text(json.dumps({"type": "error", "message": str(err)}))
    except WebSocketDisconnect:
        pass
'''


def sh(cmd: str, check: bool = True) -> str:
    print(f"$ {cmd}", flush=True)
    proc = subprocess.run(cmd, shell=True, text=True, capture_output=True)
    if proc.stdout:
        print(proc.stdout.strip()[-1500:], flush=True)
    if proc.stderr and proc.returncode != 0:
        print(proc.stderr.strip()[-1500:], file=sys.stderr, flush=True)
    if check and proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {cmd}")
    return proc.stdout.strip()


def worker_ok() -> bool:
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{WORKER_PORT}/health", timeout=3
        ) as r:
            return r.status == 200
    except Exception:
        return False


def ensure_deps() -> None:
    if not os.path.exists("/usr/local/bin/cloudflared"):
        sh(
            "curl -fsSL -o /usr/local/bin/cloudflared "
            "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 "
            "&& chmod +x /usr/local/bin/cloudflared"
        )
    if not os.path.isdir(os.path.join(LP_REPO_DIR, ".git")):
        sh(f"git clone --depth 1 https://github.com/KwaiVGI/LivePortrait.git {LP_REPO_DIR}")

    # Install lightweight runtime deps without overwriting Colab's CUDA PyTorch
    sh(
        "pip install -q --upgrade-strategy only-if-needed "
        "fastapi 'uvicorn[standard]' websockets python-multipart huggingface_hub "
        "tyro rich pyyaml imageio imageio-ffmpeg scikit-image scipy "
        "onnxruntime-gpu insightface opencv-python-headless"
    )

    weights_dir = os.path.join(LP_REPO_DIR, "pretrained_weights")
    check_file = os.path.join(
        weights_dir, "liveportrait", "base_models", "spade_generator.pth"
    )

    if os.path.isdir(DRIVE_WEIGHTS_CACHE) and os.path.exists(
        os.path.join(
            DRIVE_WEIGHTS_CACHE, "liveportrait", "base_models", "spade_generator.pth"
        )
    ):
        if os.path.lexists(weights_dir):
            sh(f"rm -rf '{weights_dir}'")
        os.symlink(DRIVE_WEIGHTS_CACHE, weights_dir)
        print("[DRIVE LINK] Reused LivePortrait weights from Google Drive.", flush=True)
    elif not os.path.exists(check_file):
        sh(
            "python3 -c \"from huggingface_hub import snapshot_download; "
            f"snapshot_download(repo_id='KwaiVGI/LivePortrait', local_dir='{weights_dir}', "
            "ignore_patterns=['*.git*', 'README.md', 'docs/*', 'liveportrait_animals/*'])\""
        )
        # Cache to Drive if mounted
        if os.path.isdir("/content/drive/MyDrive"):
            os.makedirs(os.path.dirname(DRIVE_WEIGHTS_CACHE), exist_ok=True)
            sh(f"cp -rn '{weights_dir}' '{DRIVE_WEIGHTS_CACHE}' || true", check=False)


def start_worker_and_tunnel() -> str:
    with open(WORKER_SCRIPT, "w", encoding="utf-8") as f:
        f.write(WORKER_CODE.lstrip())

    subprocess.run(f"fuser -k {WORKER_PORT}/tcp 2>/dev/null || true", shell=True)
    time.sleep(1)

    logf = open("/content/liveportrait_worker.log", "w")
    subprocess.Popen(
        [
            "python3",
            "-m",
            "uvicorn",
            "liveportrait_worker_server:app",
            "--host",
            "0.0.0.0",
            "--port",
            str(WORKER_PORT),
        ],
        stdout=logf,
        stderr=subprocess.STDOUT,
        cwd="/content",
        start_new_session=True,
    )

    for _ in range(60):
        if worker_ok():
            break
        time.sleep(1)

    if not worker_ok():
        tail = open("/content/liveportrait_worker.log", errors="ignore").read()[-2500:]
        raise RuntimeError(f"LivePortrait worker failed to boot on {WORKER_PORT}:\n{tail}")

    # Pre-warm GPU models synchronously so first user request is instant
    print("Pre-warming LivePortrait FP16 models on GPU...", flush=True)
    sh(
        "python3 -c \"import sys; sys.path.insert(0, '/content'); "
        "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8191/health').read().decode())\""
    )

    subprocess.run("pkill -f 'cloudflared.*8191' 2>/dev/null || true", shell=True)
    time.sleep(0.5)
    cf_log = open("/content/liveportrait_cloudflared.log", "w")
    subprocess.Popen(
        [
            "/usr/local/bin/cloudflared",
            "tunnel",
            "--no-autoupdate",
            "--protocol",
            "http2",
            "--url",
            f"http://127.0.0.1:{WORKER_PORT}",
        ],
        stdout=cf_log,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )

    tunnel_url = ""
    for _ in range(30):
        txt = (
            open("/content/liveportrait_cloudflared.log", errors="ignore").read()
            if os.path.exists("/content/liveportrait_cloudflared.log")
            else ""
        )
        m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", txt)
        if m:
            tunnel_url = m.group(0)
            break
        time.sleep(1)

    if not tunnel_url:
        raise RuntimeError(
            "LivePortrait Cloudflare tunnel URL not found in /content/liveportrait_cloudflared.log"
        )

    health_json = json.loads(
        urllib.request.urlopen(f"http://127.0.0.1:{WORKER_PORT}/health", timeout=10).read()
    )
    print("LIVEPORTRAIT_HEALTH=" + json.dumps(health_json, ensure_ascii=False), flush=True)
    print("LIVEPORTRAIT_TUNNEL_URL=" + tunnel_url, flush=True)
    return tunnel_url


if __name__ == "__main__":
    ensure_deps()
    start_worker_and_tunnel()
