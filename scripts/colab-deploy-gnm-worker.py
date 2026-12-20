"""
One-shot Colab deployment script for AvatorPlat GNM 3D Lab Worker:
- Ensures google/GNM is cloned at /content/gnm_repo (avoids /content/gnm namespace shadowing)
- Installs google-gnm[predict-all] + FastAPI + Uvicorn (preserving Colab's CUDA JAX/PyTorch)
- Installs cloudflared if missing
- Writes & starts /content/gnm_worker_server.py on port 8190 + Cloudflare Quick Tunnel
- Prints `GNM_TUNNEL_URL=https://...trycloudflare.com` once /health responds
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

GNM_REPO_DIR = "/content/gnm_repo"
WORKER_SCRIPT = "/content/gnm_worker_server.py"
WORKER_PORT = 8190

WORKER_CODE = r'''
import base64
import io
import math
import os

# Prevent JAX/TF from preallocating 75%+ GPU VRAM so Mitsuba OptiX CUDA shares L4 cleanly!
os.environ.setdefault("XLA_PYTHON_CLIENT_PREALLOCATE", "false")
os.environ.setdefault("XLA_PYTHON_CLIENT_MEM_FRACTION", "0.45")
os.environ.setdefault("TF_FORCE_GPU_ALLOW_GROWTH", "true")

import tempfile
import threading
import time
from typing import Any, Dict, List, Optional

import cv2
import jax
import mediapy as media
import mitsuba as mi
import numpy as np
import trimesh
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from PIL import Image
from pydantic import BaseModel, Field
from scipy.spatial.transform import Rotation

from gnm import gnm_specs
from gnm.prediction import gnm_loader
from gnm.prediction.fitter import collection as collection_module
from gnm.prediction.fitter import first_order_fitter
from gnm.prediction.fitter import forward
from gnm.prediction.fitter import parameters as parameters_module
from gnm.prediction.fitter import sample_data_loader
from gnm.prediction.fitter.losses import face_losses
from gnm.prediction.fitter.processors import box as box_processor
from gnm.prediction.fitter.processors import gmr as gmr_processor
from gnm.prediction.fitter.processors import intrinsics
from gnm.prediction.fitter.processors import landmark_weights
from gnm.prediction.fitter.processors import landmarks as landmarks_processor
from gnm.prediction.fitter.processors import pipeline as pipeline_module
from gnm.prediction.fitter.processors import pnp_initializer
from gnm.prediction.fitter.scenarios import collection_builder
from gnm.prediction.fitter.scenarios import presets
from gnm.prediction.fitter.scenarios import scenario
from gnm.prediction.fitter.visualization import gnm_mesh
from gnm.prediction.fitter.visualization import landmarks as landmarks_viz
from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr
from gnm.prediction.predictors import landmarks
from gnm.prediction.predictors.core import camera as pred_camera
from gnm.prediction.predictors.detectors import iterative_detector
from gnm.shape import gnm_jax, gnm_numpy, semantic_sampler
from gnm.shape.conversion.openxr import openxr_conversion
from gnm.shape.conversion.openxr.pca_to_openxr.postprocessing import (
    animation_signal_postprocessor,
)

# Select Mitsuba variant once
_MI_VARIANT = "cuda_ad_rgb" if "cuda_ad_rgb" in mi.variants() else "llvm_ad_rgb"
mi.set_variant(_MI_VARIANT)
_RENDER_DEVICE = (
    gnm_mesh.RenderDevice.GPU
    if _MI_VARIANT == "cuda_ad_rgb"
    else gnm_mesh.RenderDevice.CPU
)

app = FastAPI(title="AvatorPlat GNM 3D Lab Worker", version="1.0.0")
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_LOCK = threading.Lock()
_STATE: Dict[str, Any] = {}

OPENXR_LABELS_ZH = {
    10: "眼睑闭合(左)",
    11: "眼睑闭合(右)",
    12: "眉毛下压(左)",
    13: "眉毛下压(右)",
    25: "张颌",
    32: "抿唇/唇内收",
    33: "嘴角微动",
    38: "左嘴角上扬(微笑)",
    39: "右嘴角上扬(微笑)",
    55: "上唇轻提(左)",
    56: "上唇轻提(右)",
    60: "嘟嘴/聚唇",
}

BUNDLED_SAMPLE_VIDEOS = [
    {"id": "video/set_01/clip_01.mp4", "label": "官方示例视频 1（自然表情说话）"},
    {"id": "video/set_02/clip_01.mp4", "label": "官方示例视频 2（转头与微表情）"},
    {"id": "video/set_03/clip_01.mp4", "label": "官方示例视频 3（丰富情绪变化）"},
    {"id": "video/set_04/clip_01.mp4", "label": "官方示例视频 4（动态表演）"},
]


def _ensure_core_models():
    if "gnm_np" not in _STATE:
        gnm_np = gnm_loader.load_gnm_from_remote(
            gnm_numpy.GNM,
            version=gnm_numpy.GNMMajorVersion.V4,
            variant=gnm_numpy.GNMVariant.HEAD,
        )
        _STATE["gnm_np"] = gnm_np
        _STATE["gnm_jnp"] = gnm_jax.GNM.from_gnm(gnm_np)
        _STATE["expr_sampler"] = semantic_sampler.ExpressionSampler()
        _STATE["id_sampler"] = semantic_sampler.IdentitySampler()
        _STATE["openxr_conv"] = openxr_conversion.OpenXRConversion.from_remote(
            gnm_specs.GNMMajorVersion.V4
        )
    if "lmk_xxs" not in _STATE:
        lmk_xxs = landmarks.LandmarkModel.from_remote(
            version=gnm_numpy.GNMMajorVersion.V4,
            variant=gnm_numpy.GNMVariant.HEAD,
            preset=catalog.LandmarkModelPreset.EDGE_XXS,
        )
        _STATE["lmk_xxs"] = lmk_xxs
        _STATE["det_xxs"] = iterative_detector.IterativeDetector(model=lmk_xxs)
    if "gmr" not in _STATE:
        _STATE["gmr"] = gmr.GMRModel.from_remote(
            version=gnm_numpy.GNMMajorVersion.V4,
            variant=gnm_numpy.GNMVariant.HEAD,
            preset=catalog.GMRModelPreset.VIT_LARGE,
            signature="inference_with_camera_to_image",
        )


def _ensure_large_lmk():
    _ensure_core_models()
    if "lmk_large" not in _STATE:
        _STATE["lmk_large"] = landmarks.LandmarkModel.from_remote(
            version=gnm_numpy.GNMMajorVersion.V4,
            variant=gnm_numpy.GNMVariant.HEAD,
            preset=catalog.LandmarkModelPreset.VIT_LARGE,
        )


def _ensure_fitter():
    _ensure_core_models()
    if "fitter" not in _STATE:
        gnm_np = _STATE["gnm_np"]
        gnm_jnp = _STATE["gnm_jnp"]
        _STATE["fitter"] = first_order_fitter.FirstOrderFitter(
            stages=presets.single_image_preset(),
            forward_fn=lambda parameters, collection: forward.landmark_fitting_forward(
                gnm_jnp=gnm_jnp,
                parameters=parameters,
                collection=collection,
            ),
            losses=face_losses.build_face_loss(gnm_np=gnm_np),
            verbose=False,
        )


def _decode_image_b64(b64_str: str) -> np.ndarray:
    raw = b64_str.split(",", 1)[-1]
    data = base64.b64decode(raw)
    img = Image.open(io.BytesIO(data)).convert("RGB")
    # Limit huge images to 1280px max edge for speed
    max_edge = max(img.size)
    if max_edge > 1280:
        scale = 1280.0 / max_edge
        img = img.resize(
            (int(round(img.width * scale)), int(round(img.height * scale))),
            Image.Resampling.LANCZOS,
        )
    return np.asarray(img, dtype=np.uint8)


def _encode_png_b64(arr: np.ndarray, max_edge: int = 0) -> str:
    pil = Image.fromarray(np.asarray(arr, dtype=np.uint8))
    if max_edge > 0 and max(pil.size) > max_edge:
        s = max_edge / max(pil.size)
        pil = pil.resize(
            (int(round(pil.width * s)), int(round(pil.height * s))),
            Image.Resampling.LANCZOS,
        )
    buf = io.BytesIO()
    pil.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _encode_jpg_b64(arr: np.ndarray, max_edge: int = 768, quality: int = 86) -> str:
    pil = Image.fromarray(np.asarray(arr, dtype=np.uint8)).convert("RGB")
    if max_edge > 0 and max(pil.size) > max_edge:
        s = max_edge / max(pil.size)
        pil = pil.resize(
            (int(round(pil.width * s)), int(round(pil.height * s))),
            Image.Resampling.LANCZOS,
        )
    buf = io.BytesIO()
    pil.save(buf, format="JPEG", quality=quality, optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _extract_camera_relative_pose_deg(rotvec: np.ndarray) -> Dict[str, float]:
    """Convert camera-space root rotvec into intuitive frontal-zero yaw/pitch/roll degrees."""
    rmat = Rotation.from_rotvec(np.asarray(rotvec, dtype=np.float64)).as_matrix()
    # Canonical GNM head faces +Z with +Y up. In OpenCV camera space, frontal face points toward -Z with -Y up.
    fwd = rmat @ np.array([0.0, 0.0, 1.0])
    up = rmat @ np.array([0.0, 1.0, 0.0])
    # yaw: + = head turned right (nose points +X), - = turned left (-X)
    yaw = math.degrees(math.atan2(fwd[0], -fwd[2]))
    # pitch: + = looking up (nose points -Y in OpenCV cam), - = looking down (+Y)
    horiz = math.hypot(fwd[0], -fwd[2])
    pitch = math.degrees(math.atan2(-fwd[1], max(horiz, 1e-6)))
    # roll: head tilt clockwise/counterclockwise
    roll = math.degrees(math.atan2(up[0], -up[1]))
    return {
        "yaw": round(float(yaw), 1),
        "pitch": round(float(pitch), 1),
        "roll": round(float(roll), 1),
    }


def _build_pose_and_expr_tags(pose: Dict[str, float], oxr68: np.ndarray, mean_sigma: float) -> List[str]:
    tags: List[str] = []
    yaw = pose["yaw"]
    pitch = pose["pitch"]
    if abs(yaw) <= 12:
        tags.append("正面直视")
    elif yaw > 12:
        tags.append(f"右侧脸 {abs(yaw):.0f}°")
    else:
        tags.append(f"左侧脸 {abs(yaw):.0f}°")

    if pitch >= 12:
        tags.append(f"仰头 {pitch:.0f}°")
    elif pitch <= -12:
        tags.append(f"低头/俯拍 {abs(pitch):.0f}°")
    else:
        tags.append("平视机位")

    smile_score = float(max(oxr68[38], oxr68[39]))
    jaw_score = float(oxr68[25])
    blink_score = float(min(oxr68[10], oxr68[11]))
    if smile_score >= 0.45:
        tags.append("明显微笑")
    elif smile_score >= 0.22:
        tags.append("轻度微笑")
    else:
        tags.append("冷感/中性神态")

    if jaw_score >= 0.28:
        tags.append("张口/露齿")
    if blink_score >= 0.65:
        tags.append("闭眼/眨眼")
    if mean_sigma > 6.0:
        tags.append("面部偏小或轻微遮挡")
    return tags


def _render_clay_depth_normal(
    vertices: np.ndarray,
    faces: np.ndarray,
    width: int = 512,
    height: int = 640,
    need_normal: bool = True,
) -> Dict[str, np.ndarray]:
    v = np.asarray(vertices, dtype=np.float32)
    center = (v.min(axis=0) + v.max(axis=0)) * 0.5
    v_centered = v - center

    tmp_ply = "/tmp/gnm_worker_render.ply"
    mesh_tm = trimesh.Trimesh(vertices=v_centered, faces=faces, process=False)
    mesh_tm.export(tmp_ply)

    sensor_base = {
        "type": "perspective",
        "fov": 32.0,
        "to_world": mi.ScalarTransform4f().look_at(
            origin=[0.0, 0.0, 0.66],
            target=[0.0, 0.0, 0.0],
            up=[0.0, 1.0, 0.0],
        ),
        "film": {
            "type": "hdrfilm",
            "width": width,
            "height": height,
            "pixel_format": "rgb",
            "rfilter": {"type": "box"},
        },
    }

    # 1. Clean studio clay bust
    scene_clay = mi.load_dict(
        {
            "type": "scene",
            "integrator": {"type": "direct"},
            "sensor": {
                **sensor_base,
                "sampler": {"type": "independent", "sample_count": 16},
            },
            "light1": {
                "type": "point",
                "position": [0.7, 0.9, 1.4],
                "intensity": {"type": "rgb", "value": [3.8, 3.6, 3.4]},
            },
            "light2": {
                "type": "point",
                "position": [-0.9, 0.2, 1.0],
                "intensity": {"type": "rgb", "value": [1.3, 1.4, 1.7]},
            },
            "env": {
                "type": "constant",
                "radiance": {"type": "rgb", "value": [0.22, 0.22, 0.24]},
            },
            "head": {
                "type": "ply",
                "filename": tmp_ply,
                "bsdf": {
                    "type": "diffuse",
                    "reflectance": {"type": "rgb", "value": [0.78, 0.72, 0.68]},
                },
            },
        }
    )
    rgb = np.asarray(mi.render(scene_clay))
    clay_u8 = np.clip(
        np.power(np.clip(rgb, 0.0, 1.0), 1.0 / 2.2) * 255.0, 0, 255
    ).astype(np.uint8)

    # 2. ControlNet-ready Depth Map
    scene_depth = mi.load_dict(
        {
            "type": "scene",
            "integrator": {"type": "depth"},
            "sensor": {
                **sensor_base,
                "sampler": {"type": "independent", "sample_count": 4},
            },
            "head": {"type": "ply", "filename": tmp_ply},
        }
    )
    depth = np.asarray(mi.render(scene_depth))[:, :, 0]
    valid = depth > 0
    depth_vis = np.zeros_like(depth, dtype=np.uint8)
    if np.any(valid):
        dmin, dmax = float(depth[valid].min()), float(depth[valid].max())
        norm = np.clip((dmax - depth) / max(dmax - dmin, 1e-5), 0.0, 1.0)
        depth_vis[valid] = (norm[valid] * 255.0).astype(np.uint8)
    depth_u8 = np.stack([depth_vis, depth_vis, depth_vis], axis=-1)

    out = {"clay": clay_u8, "depth": depth_u8}

    # 3. Normal map (via AOV sh_normal)
    if need_normal:
        scene_norm = mi.load_dict(
            {
                "type": "scene",
                "integrator": {
                    "type": "aov",
                    "aovs": "nn:sh_normal",
                },
                "sensor": {
                    **sensor_base,
                    "sampler": {"type": "independent", "sample_count": 4},
                },
                "head": {"type": "ply", "filename": tmp_ply},
            }
        )
        nrm = np.asarray(mi.render(scene_norm))[:, :, :3]
        nrm_vis = np.zeros_like(clay_u8)
        if np.any(valid):
            mapped = np.clip((nrm * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
            nrm_vis[valid] = mapped[valid]
        out["normal"] = nrm_vis

    return out


def _export_obj_text(vertices: np.ndarray, faces: np.ndarray) -> str:
    mesh = trimesh.Trimesh(vertices=np.asarray(vertices), faces=faces, process=False)
    exported = mesh.export(file_type="obj")
    return exported.decode("utf-8") if isinstance(exported, bytes) else str(exported)


def _draw_landmarks_simple(img_rgb: np.ndarray, coords: np.ndarray) -> np.ndarray:
    canvas = img_rgb.copy()
    h, w = canvas.shape[:2]
    r = max(1, int(round(min(h, w) / 360)))
    for x, y in coords:
        ix, iy = int(round(float(x))), int(round(float(y)))
        if 0 <= ix < w and 0 <= iy < h:
            cv2.circle(canvas, (ix, iy), r, (45, 235, 195), -1, lineType=cv2.LINE_AA)
    return canvas


def _compute_3d_face_metrics(vertices: np.ndarray) -> Dict[str, Any]:
    """Compute real 3D cranial/facial proportion metrics directly from GNM Head vertices."""
    v = np.asarray(vertices, dtype=np.float32)
    # Focus on the front face volume (z > median z, excluding neck below chin)
    z_med = float(np.median(v[:, 2]))
    y_min, y_max = float(v[:, 1].min()), float(v[:, 1].max())
    y_span = max(y_max - y_min, 1e-4)
    # Approximate cranial/facial region: upper 72% of bust height
    face_mask = (v[:, 2] >= z_med - 0.01) & (v[:, 1] >= y_min + 0.28 * y_span)
    fv = v[face_mask] if np.any(face_mask) else v
    fy_min, fy_max = float(fv[:, 1].min()), float(fv[:, 1].max())
    fy_span = max(fy_max - fy_min, 1e-4)

    # Mid-face (cheekbone) width vs lower-face (jaw) width
    mid_band = fv[(fv[:, 1] >= fy_min + 0.35 * fy_span) & (fv[:, 1] <= fy_min + 0.62 * fy_span)]
    low_band = fv[(fv[:, 1] >= fy_min + 0.08 * fy_span) & (fv[:, 1] <= fy_min + 0.28 * fy_span)]
    cheek_w = float(mid_band[:, 0].max() - mid_band[:, 0].min()) if len(mid_band) > 10 else 0.14
    jaw_w = float(low_band[:, 0].max() - low_band[:, 0].min()) if len(low_band) > 10 else 0.11
    front_depth = float(fv[:, 2].max() - np.percentile(fv[:, 2], 20))

    aspect = round(fy_span / max(cheek_w, 1e-4), 2)
    jaw_ratio = round(jaw_w / max(cheek_w, 1e-4), 2)
    depth_ratio = round(front_depth / max(cheek_w, 1e-4), 2)

    if jaw_ratio <= 0.72:
        face_shape = "精致心形/瓜子脸"
        recs = ["法式八字刘海长卷发", "轻盈层次锁骨发", "偏分大波浪"]
        avoids = ["过于贴头皮的中分直发"]
    elif jaw_ratio >= 0.84:
        face_shape = "高级方圆/轮廓脸"
        recs = ["蓬松高颅顶八字刘海", "耳下层次微卷中长发", "氛围感挂耳长发"]
        avoids = ["齐下巴硬朗一刀切短发"]
    elif aspect <= 1.24:
        face_shape = "柔和圆润/幼态脸"
        recs = ["高颅顶空气八字刘海", "拉长轮廓的锁骨层次直发", "斜分微卷修饰侧颊"]
        avoids = ["厚重齐眉平刘海"]
    else:
        face_shape = "流畅标准鹅蛋脸"
        recs = ["法式慵懒锁骨卷", "日系清透层次碎发", "利落初恋一刀切"]
        avoids = ["几乎百搭，避免过度厚重遮挡额头"]

    profile_label = (
        "高立体度深邃侧颜"
        if depth_ratio >= 0.56
        else "流畅自然东亚侧颜"
        if depth_ratio >= 0.44
        else "柔和清透淡颜轮廓"
    )
    return {
        "faceShape": face_shape,
        "profileLabel": profile_label,
        "faceAspectRatio": aspect,
        "jawTaperRatio": jaw_ratio,
        "profileDepthRatio": depth_ratio,
        "recommendedHairstyles": recs,
        "avoidHairstyles": avoids,
        "summary": f"3D 头骨测算：{face_shape}（长宽比 {aspect} · 颌颧比 {jaw_ratio}），{profile_label}。",
    }


def _get_openxr_summary(expr_vec: np.ndarray) -> Dict[str, Any]:
    oxr = np.asarray(_STATE["openxr_conv"].pca_to_openxr(expr_vec[None, :]))[0]
    top_idx = np.argsort(oxr)[::-1][:6]
    top = [
        {
            "index": int(i),
            "label": OPENXR_LABELS_ZH.get(int(i), f"Blendshape #{int(i)}"),
            "value": round(float(oxr[i]), 3),
        }
        for i in top_idx
    ]
    return {
        "top": top,
        "weights68": [round(float(v), 4) for v in oxr.tolist()],
    }


class FitIdentityRequest(BaseModel):
    imageBase64: str
    quality: str = "fast"  # "fast" (~3s via edge_xxs+GMR) | "high" (~25s via vit_large+JAX Fitter)


class RenderPriorRequest(BaseModel):
    identity: Optional[List[float]] = None
    blendIdentity: Optional[List[float]] = None
    blendWeight: float = 0.0
    sampleRandomIdentity: Optional[Dict[str, Any]] = None
    yawDeg: float = 0.0
    pitchDeg: float = 0.0
    rollDeg: float = 0.0
    eyeYawDeg: float = 0.0
    eyePitchDeg: float = 0.0
    expressionPreset: str = "NEUTRAL"
    expressionIntensity: float = 0.85
    width: int = 512
    height: int = 640
    includeObj: bool = False


class TrackVideoRequest(BaseModel):
    videoBase64: Optional[str] = None
    sampleVideoId: Optional[str] = "video/set_01/clip_01.mp4"
    targetIdentity: Optional[List[float]] = None
    maxFrames: int = Field(default=30, ge=6, le=90)
    fps: int = Field(default=12, ge=6, le=30)


class AnalyzePoseItem(BaseModel):
    id: str
    label: str = ""
    imageBase64: str


class AnalyzePoseRequest(BaseModel):
    images: List[AnalyzePoseItem]


class TransferPoseRequest(BaseModel):
    referenceImageBase64: str
    targetIdentity: List[float]
    expressionScale: float = 1.0
    width: int = 512
    height: int = 640


@app.get("/health")
def health():
    gpu_name = "unknown"
    vram_mb = 0
    try:
        out = (
            os.popen(
                "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits"
            )
            .read()
            .strip()
        )
        if out:
            parts = [p.strip() for p in out.splitlines()[0].split(",")]
            gpu_name = parts[0]
            vram_mb = int(parts[1]) if len(parts) > 1 else 0
    except Exception:
        pass
    return {
        "ok": True,
        "gpu": gpu_name,
        "vramMb": vram_mb,
        "jaxVersion": jax.__version__,
        "jaxDevices": [str(d) for d in jax.devices()],
        "mitsubaVariant": _MI_VARIANT,
        "modelsLoaded": sorted(list(_STATE.keys())),
        "presets": {
            "expressions": ["NEUTRAL"] + [e.name for e in semantic_sampler.Expression],
            "genders": [g.name for g in semantic_sampler.Gender],
            "ethnicities": [e.name for e in semantic_sampler.Ethnicity],
            "sampleVideos": BUNDLED_SAMPLE_VIDEOS,
        },
    }


@app.post("/gnm/fit-identity")
def fit_identity(req: FitIdentityRequest):
    t0 = time.time()
    try:
        img = _decode_image_b64(req.imageBase64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid imageBase64: {exc}")

    with _LOCK:
        _ensure_core_models()
        gnm_np = _STATE["gnm_np"]
        det_xxs = _STATE["det_xxs"]
        lmk_xxs = _STATE["lmk_xxs"]
        gmr_model = _STATE["gmr"]
        h, w = img.shape[:2]

        if req.quality == "high":
            _ensure_large_lmk()
            _ensure_fitter()
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
                tmp_path = tf.name
                Image.fromarray(img).save(tmp_path)
            try:
                sample = sample_data_loader.load_sample(tmp_path)
                builder = collection_builder.CollectionBuilder.from_scenario(
                    scenario.Scenario.SINGLE_PERSON_IMAGE,
                    gnm_np=gnm_np,
                    image_processor=sample.image_processor,
                )
                pre_pipe = pipeline_module.ProcessorPipeline(
                    processors=(
                        builder.processors[0],
                        box_processor.IndependentImageBoxProcessor(detector=det_xxs),
                        landmarks_processor.DenseLandmarksProcessor(
                            model=_STATE["lmk_large"], refinement_steps=0
                        ),
                        *builder.processors[1:],
                        landmark_weights.OutOfFrameWeightsProcessor(),
                        intrinsics.IntrinsicsFromImageSizeProcessor(),
                        gmr_processor.GMRProcessor(model=gmr_model, gnm_np=gnm_np),
                        pnp_initializer.GNMPnPInitializer(gnm_np=gnm_np),
                    )
                )
                obs, init_p = pre_pipe.process(
                    collection_module.Collection(),
                    parameters_module.FittingParameters(),
                )
                obs, fitted_p = _STATE["fitter"].process(obs, init_p)
                viz_obs = gnm_mesh.GNMMeshVisualizer(gnm_np=gnm_np, device=_RENDER_DEVICE)
                viz_lmk = landmarks_viz.LandmarkVisualizer()
                try:
                    overlay_img = np.asarray(viz_obs.visualize(obs, fitted_p)[0, 0, 0])
                    lmk_img = np.asarray(viz_lmk.visualize(obs, fitted_p)[0, 0, 0])
                finally:
                    viz_obs.close()

                def _arr(p):
                    return np.asarray(getattr(p, "value", p))

                id_vec = _arr(fitted_p.gnm.identity).reshape(-1)
                expr_vec = _arr(fitted_p.gnm.expression).reshape(-1)
                rots = _arr(fitted_p.gnm.rotations).reshape(-1, 3)
                trans = _arr(fitted_p.gnm.translation).reshape(-1)
            finally:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
        else:
            # Fast mode (~2.5-3.5s): edge_xxs detect + 729 landmarks + GMR 3D direct regression
            boxes = det_xxs.predict_from_image(img)
            if not boxes:
                raise HTTPException(status_code=422, detail="未检测到清晰人脸，请换一张正面人像重试")
            roi_lmk = lmk_xxs.roi_from_box(boxes[0])
            lmk_pred = lmk_xxs.predict_from_image(img, roi=roi_lmk)
            coords = np.asarray(lmk_pred.image_coordinates[0])
            lmk_img = _draw_landmarks_simple(img, coords)

            roi_gmr = gmr_model.roi_from_box(boxes[0])
            cam_intr = pred_camera.PinholeIntrinsics.from_image_sizes([(w, h)])
            gmr_pred = gmr_model.predict_from_rois(
                [img], [roi_gmr], camera_to_image=cam_intr.crop([roi_gmr])
            )
            id_vec = np.asarray(gmr_pred.identity[0]).reshape(-1)
            expr_vec = np.asarray(gmr_pred.expression[0]).reshape(-1)
            rots = np.asarray(gmr_pred.rotations[0]).reshape(-1, 3)
            trans = np.asarray(gmr_pred.translation[0]).reshape(-1)

            # Project 3D mesh softly onto canonical clay view + simple 2D overlay
            verts_posed = np.asarray(
                gnm_np(identity=id_vec, expression=expr_vec, rotations=rots, translation=trans)
            )
            K = np.asarray(cam_intr.camera_to_image[0])
            uv = (K @ verts_posed.T).T
            uv = uv[:, :2] / np.maximum(uv[:, 2:3], 1e-5)
            overlay_img = img.copy()
            for x, y in uv[::3]:
                ix, iy = int(round(float(x))), int(round(float(y)))
                if 0 <= ix < w and 0 <= iy < h:
                    overlay_img[iy, ix] = (65, 165, 245)

        # Canonical front neutral clay & OBJ export
        verts_neutral = np.asarray(gnm_np(identity=id_vec))
        can_renders = _render_clay_depth_normal(
            verts_neutral, gnm_np.triangles, width=512, height=640, need_normal=False
        )
        obj_text = _export_obj_text(verts_neutral, gnm_np.triangles)
        pose_deg = _extract_camera_relative_pose_deg(rots[0])
        oxr_info = _get_openxr_summary(expr_vec)
        face_metrics = _compute_3d_face_metrics(verts_neutral)

        return {
            "quality": req.quality,
            "identity": [round(float(x), 5) for x in id_vec.tolist()],
            "expression": [round(float(x), 5) for x in expr_vec.tolist()],
            "rotations": [[round(float(c), 5) for c in row] for row in rots.tolist()],
            "translation": [round(float(x), 5) for x in trans.tolist()],
            "poseDeg": pose_deg,
            "vertexCount": int(verts_neutral.shape[0]),
            "faceMetrics": face_metrics,
            "overlayPngBase64": _encode_jpg_b64(overlay_img, max_edge=768),
            "landmarksPngBase64": _encode_jpg_b64(lmk_img, max_edge=768),
            "canonicalClayPngBase64": _encode_jpg_b64(can_renders["clay"], max_edge=640),
            "canonicalDepthPngBase64": _encode_png_b64(can_renders["depth"]),
            "objText": obj_text,
            "openxr": oxr_info,
            "timingSec": round(time.time() - t0, 2),
        }


@app.post("/gnm/render-prior")
def render_prior(req: RenderPriorRequest):
    t0 = time.time()
    with _LOCK:
        _ensure_core_models()
        gnm_np = _STATE["gnm_np"]
        expr_sampler = _STATE["expr_sampler"]
        id_sampler = _STATE["id_sampler"]

        # 1. Resolve effective identity (base / blended / random semantic sample)
        if req.sampleRandomIdentity:
            gender_str = str(req.sampleRandomIdentity.get("gender", "FEMALE")).upper()
            eth_str = str(req.sampleRandomIdentity.get("ethnicity", "ASIAN")).upper()
            seed = req.sampleRandomIdentity.get("seed")
            if seed is not None:
                np.random.seed(int(seed) % (2**31 - 1))
            gender_enum = getattr(semantic_sampler.Gender, gender_str, semantic_sampler.Gender.FEMALE)
            eth_enum = getattr(semantic_sampler.Ethnicity, eth_str, semantic_sampler.Ethnicity.ASIAN)
            eff_id = np.asarray(
                id_sampler.sample_identity(gender_enum, eth_enum, num_samples=1)[0],
                dtype=np.float32,
            )
        elif req.identity:
            eff_id = np.asarray(req.identity, dtype=np.float32).reshape(gnm_np.identity_dim)
        else:
            eff_id = np.zeros(gnm_np.identity_dim, dtype=np.float32)

        if req.blendIdentity and req.blendWeight > 0:
            other_id = np.asarray(req.blendIdentity, dtype=np.float32).reshape(gnm_np.identity_dim)
            w_b = float(np.clip(req.blendWeight, 0.0, 1.0))
            eff_id = (1.0 - w_b) * eff_id + w_b * other_id

        # 2. Resolve expression
        preset_key = (req.expressionPreset or "NEUTRAL").strip().upper()
        if preset_key != "NEUTRAL" and hasattr(semantic_sampler.Expression, preset_key):
            expr_enum = getattr(semantic_sampler.Expression, preset_key)
            # Deterministic seed so tweaking angle doesn't jitter the smile!
            np.random.seed(42)
            base_expr = np.asarray(
                expr_sampler.sample_expression(expr_enum, num_samples=1)[0],
                dtype=np.float32,
            )
            eff_expr = base_expr * float(np.clip(req.expressionIntensity, 0.0, 1.5))
        else:
            eff_expr = np.zeros(gnm_np.expression_dim, dtype=np.float32)

        # 3. Resolve rotations (joint 0 = head/root, joints 2/3 = eyeballs if present)
        rots = np.zeros((gnm_np.num_joints, 3), dtype=np.float32)
        rots[0] = Rotation.from_euler(
            "yxz", [req.yawDeg, req.pitchDeg, req.rollDeg], degrees=True
        ).as_rotvec()
        if gnm_np.num_joints >= 4 and (abs(req.eyeYawDeg) > 0.1 or abs(req.eyePitchDeg) > 0.1):
            eye_rv = Rotation.from_euler(
                "yxz", [req.eyeYawDeg, req.eyePitchDeg, 0.0], degrees=True
            ).as_rotvec()
            rots[2] = eye_rv
            rots[3] = eye_rv

        verts = np.asarray(gnm_np(identity=eff_id, expression=eff_expr, rotations=rots))
        width = int(np.clip(req.width, 256, 1024))
        height = int(np.clip(req.height, 256, 1024))
        renders = _render_clay_depth_normal(
            verts, gnm_np.triangles, width=width, height=height, need_normal=True
        )
        oxr_info = _get_openxr_summary(eff_expr)

        resp: Dict[str, Any] = {
            "clayPngBase64": _encode_jpg_b64(renders["clay"], max_edge=640),
            "depthPngBase64": _encode_png_b64(renders["depth"]),
            "normalPngBase64": _encode_jpg_b64(renders["normal"], max_edge=640, quality=90),
            "effectiveIdentity": [round(float(x), 5) for x in eff_id.tolist()],
            "openxr": oxr_info,
            "timingSec": round(time.time() - t0, 2),
        }
        if req.includeObj:
            resp["objText"] = _export_obj_text(verts, gnm_np.triangles)
        return resp


@app.post("/gnm/track-video")
def track_video(req: TrackVideoRequest):
    t0 = time.time()
    tmp_in = None
    tmp_out = None
    try:
        if req.videoBase64:
            raw = req.videoBase64.split(",", 1)[-1]
            with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tf:
                tf.write(base64.b64decode(raw))
                tmp_in = tf.name
            src_path = tmp_in
        else:
            sample_rel = req.sampleVideoId or "video/set_01/clip_01.mp4"
            src_path = os.path.join(
                "/content/gnm_repo/gnm/prediction/fitter/sample_data", sample_rel
            )
            if not os.path.exists(src_path):
                raise HTTPException(status_code=404, detail=f"Sample video not found: {sample_rel}")

        video = media.read_video(src_path)
        total_frames = len(video)
        if total_frames == 0:
            raise HTTPException(status_code=400, detail="视频无有效帧")

        # Subsample evenly up to maxFrames
        step = max(1, total_frames // req.maxFrames)
        frames = [np.asarray(video[i], dtype=np.uint8) for i in range(0, total_frames, step)][: req.maxFrames]

        with _LOCK:
            _ensure_core_models()
            gnm_np = _STATE["gnm_np"]
            det_xxs = _STATE["det_xxs"]
            gmr_model = _STATE["gmr"]
            openxr_conv = _STATE["openxr_conv"]

            target_id = (
                np.asarray(req.targetIdentity, dtype=np.float32).reshape(gnm_np.identity_dim)
                if req.targetIdentity
                else None
            )

            h, w = frames[0].shape[:2]
            cam_intr = pred_camera.PinholeIntrinsics.from_image_sizes([(w, h)])

            postprocessors = [
                animation_signal_postprocessor.SelectiveSmoothingPostprocessor(),
                animation_signal_postprocessor.EyeWinkPostprocessor(),
                animation_signal_postprocessor.TonguePostprocessor(),
            ]

            prev_box = None
            ema_expr = None
            ema_rot = None
            out_frames = []
            oxr_frames = []
            pose_timeline = []

            for f_img in frames:
                if f_img.ndim == 3 and f_img.shape[2] == 4:
                    f_img = f_img[:, :, :3]
                boxes = det_xxs.predict_from_image(f_img)
                box = boxes[0] if boxes else prev_box
                if box is None:
                    continue
                prev_box = box

                roi_gmr = gmr_model.roi_from_box(box)
                gmr_pred = gmr_model.predict_from_rois(
                    [f_img], [roi_gmr], camera_to_image=cam_intr.crop([roi_gmr])
                )
                id_f = target_id if target_id is not None else np.asarray(gmr_pred.identity[0]).reshape(-1)
                expr_f = np.asarray(gmr_pred.expression[0]).reshape(-1)
                rot_f = np.asarray(gmr_pred.rotations[0]).reshape(-1, 3)

                # Smooth expression & head pose gently for jitter-free animation
                if ema_expr is None:
                    ema_expr = expr_f.copy()
                    ema_rot = rot_f.copy()
                else:
                    ema_expr = 0.65 * expr_f + 0.35 * ema_expr
                    ema_rot = 0.65 * rot_f + 0.35 * ema_rot

                pose = _extract_camera_relative_pose_deg(ema_rot[0])
                pose_timeline.append(pose)

                # Convert to OpenXR 68 blendshapes + postprocess
                oxr_raw = np.asarray(openxr_conv.pca_to_openxr(ema_expr[None, :]))[0]
                oxr_proc = oxr_raw
                for pp in postprocessors:
                    oxr_proc = np.asarray(pp.postprocess(oxr_proc))
                oxr_frames.append([round(float(v), 3) for v in oxr_proc.tolist()])

                # Render target persona driven 3D bust (canonical camera with transferred pose + expression)
                render_rots = np.zeros((gnm_np.num_joints, 3), dtype=np.float32)
                render_rots[0] = Rotation.from_euler(
                    "yxz", [pose["yaw"], pose["pitch"], pose["roll"]], degrees=True
                ).as_rotvec()
                verts = np.asarray(gnm_np(identity=id_f, expression=ema_expr, rotations=render_rots))
                clay = _render_clay_depth_normal(
                    verts, gnm_np.triangles, width=384, height=448, need_normal=False
                )["clay"]

                # Resize source frame to match height 448 and stitch side-by-side
                src_pil = Image.fromarray(f_img)
                src_w = int(round(src_pil.width * (448.0 / src_pil.height)))
                src_resized = np.asarray(src_pil.resize((src_w, 448), Image.Resampling.LANCZOS))
                stitched = np.concatenate([src_resized, clay], axis=1)
                # Ensure even dimensions for H.264
                sh, sw = stitched.shape[:2]
                stitched = stitched[: sh - (sh % 2), : sw - (sw % 2)]
                out_frames.append(stitched)

            if not out_frames:
                raise HTTPException(status_code=422, detail="视频帧中未检测到人脸")

            with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tf_out:
                tmp_out = tf_out.name
            media.write_video(tmp_out, out_frames, fps=req.fps)
            with open(tmp_out, "rb") as f_mp4:
                mp4_b64 = base64.b64encode(f_mp4.read()).decode("ascii")

            oxr_arr = np.asarray(oxr_frames, dtype=np.float32)
            peak_vals = oxr_arr.max(axis=0)
            top_ch_idx = np.argsort(peak_vals)[::-1][:8]
            top_channels = [
                {
                    "index": int(i),
                    "label": OPENXR_LABELS_ZH.get(int(i), f"Blendshape #{int(i)}"),
                    "peak": round(float(peak_vals[i]), 3),
                    "mean": round(float(oxr_arr[:, i].mean()), 3),
                    "series": [round(float(v), 3) for v in oxr_arr[:, i].tolist()],
                }
                for i in top_ch_idx
            ]

            return {
                "frameCount": len(out_frames),
                "fps": req.fps,
                "comparisonMp4Base64": mp4_b64,
                "openxrTimeline": {
                    "frameCount": len(oxr_frames),
                    "fps": req.fps,
                    "blendshapeCount": 68,
                    "topChannels": top_channels,
                    "frames": oxr_frames,
                },
                "poseTimeline": pose_timeline,
                "timingSec": round(time.time() - t0, 2),
            }
    finally:
        for p in (tmp_in, tmp_out):
            if p and os.path.exists(p):
                os.remove(p)


@app.post("/gnm/analyze-pose")
def analyze_pose(req: AnalyzePoseRequest):
    t0 = time.time()
    if not req.images or len(req.images) > 12:
        raise HTTPException(status_code=400, detail="images 数量需在 1~12 张之间")

    with _LOCK:
        _ensure_core_models()
        det_xxs = _STATE["det_xxs"]
        lmk_xxs = _STATE["lmk_xxs"]
        gmr_model = _STATE["gmr"]
        items_out = []

        for item in req.images:
            t_i = time.time()
            try:
                img = _decode_image_b64(item.imageBase64)
                h, w = img.shape[:2]
                boxes = det_xxs.predict_from_image(img)
                if not boxes:
                    items_out.append(
                        {
                            "id": item.id,
                            "label": item.label,
                            "detected": False,
                            "error": "未检测到清晰人脸",
                            "timingSec": round(time.time() - t_i, 2),
                        }
                    )
                    continue

                roi_lmk = lmk_xxs.roi_from_box(boxes[0])
                lmk_pred = lmk_xxs.predict_from_image(img, roi=roi_lmk)
                coords = np.asarray(lmk_pred.image_coordinates[0])
                sigmas = np.asarray(lmk_pred.image_sigmas[0])
                mean_sigma = float(np.mean(sigmas))

                roi_gmr = gmr_model.roi_from_box(boxes[0])
                cam_intr = pred_camera.PinholeIntrinsics.from_image_sizes([(w, h)])
                gmr_pred = gmr_model.predict_from_rois(
                    [img], [roi_gmr], camera_to_image=cam_intr.crop([roi_gmr])
                )
                expr_vec = np.asarray(gmr_pred.expression[0]).reshape(-1)
                rots = np.asarray(gmr_pred.rotations[0]).reshape(-1, 3)

                pose = _extract_camera_relative_pose_deg(rots[0])
                oxr_info = _get_openxr_summary(expr_vec)
                oxr_arr = np.asarray(oxr_info["weights68"], dtype=np.float32)
                tags = _build_pose_and_expr_tags(pose, oxr_arr, mean_sigma)

                lmk_vis = _draw_landmarks_simple(img, coords)
                # Resize overlay thumbnail to max 512px for crisp fast transfer
                pil_vis = Image.fromarray(lmk_vis)
                if max(pil_vis.size) > 512:
                    s = 512.0 / max(pil_vis.size)
                    pil_vis = pil_vis.resize(
                        (int(round(pil_vis.width * s)), int(round(pil_vis.height * s))),
                        Image.Resampling.LANCZOS,
                    )

                items_out.append(
                    {
                        "id": item.id,
                        "label": item.label,
                        "detected": True,
                        "poseDeg": pose,
                        "meanSigmaPx": round(mean_sigma, 2),
                        "tags": tags,
                        "topOpenxr": oxr_info["top"][:4],
                        "landmarksPngBase64": _encode_jpg_b64(lmk_vis, max_edge=512),
                        "timingSec": round(time.time() - t_i, 2),
                    }
                )
            except Exception as exc:
                items_out.append(
                    {
                        "id": item.id,
                        "label": item.label,
                        "detected": False,
                        "error": str(exc),
                        "timingSec": round(time.time() - t_i, 2),
                    }
                )

        return {
            "items": items_out,
            "timingSec": round(time.time() - t0, 2),
        }


@app.post("/gnm/transfer-pose")
def transfer_pose(req: TransferPoseRequest):
    """Extract ONLY 3D head pose + eye gaze + expression from a reference photo and apply onto targetIdentity."""
    t0 = time.time()
    try:
        img = _decode_image_b64(req.referenceImageBase64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid referenceImageBase64: {exc}")

    with _LOCK:
        _ensure_core_models()
        gnm_np = _STATE["gnm_np"]
        det_xxs = _STATE["det_xxs"]
        gmr_model = _STATE["gmr"]
        h, w = img.shape[:2]

        boxes = det_xxs.predict_from_image(img)
        if not boxes:
            raise HTTPException(status_code=422, detail="爆款参考图中未检测到清晰人脸，请换一张人像参考图")

        roi_gmr = gmr_model.roi_from_box(boxes[0])
        cam_intr = pred_camera.PinholeIntrinsics.from_image_sizes([(w, h)])
        gmr_pred = gmr_model.predict_from_rois(
            [img], [roi_gmr], camera_to_image=cam_intr.crop([roi_gmr])
        )
        ref_expr = np.asarray(gmr_pred.expression[0]).reshape(-1) * float(
            np.clip(req.expressionScale, 0.3, 1.4)
        )
        ref_rots = np.asarray(gmr_pred.rotations[0]).reshape(-1, 3)

        pose = _extract_camera_relative_pose_deg(ref_rots[0])
        oxr_info = _get_openxr_summary(ref_expr)
        oxr_arr = np.asarray(oxr_info["weights68"], dtype=np.float32)
        tags = _build_pose_and_expr_tags(pose, oxr_arr, 2.0)

        # Build canonical-space rotations transferring yaw/pitch/roll + eye rotations onto target persona's own skull!
        target_id = np.asarray(req.targetIdentity, dtype=np.float32).reshape(gnm_np.identity_dim)
        render_rots = np.zeros((gnm_np.num_joints, 3), dtype=np.float32)
        render_rots[0] = Rotation.from_euler(
            "yxz", [pose["yaw"], pose["pitch"], pose["roll"]], degrees=True
        ).as_rotvec()
        if gnm_np.num_joints >= 4 and len(ref_rots) >= 4:
            render_rots[2] = ref_rots[2]
            render_rots[3] = ref_rots[3]

        verts = np.asarray(gnm_np(identity=target_id, expression=ref_expr, rotations=render_rots))
        width = int(np.clip(req.width, 256, 1024))
        height = int(np.clip(req.height, 256, 1024))
        renders = _render_clay_depth_normal(
            verts, gnm_np.triangles, width=width, height=height, need_normal=True
        )
        return {
            "poseDeg": pose,
            "tags": tags,
            "openxr": oxr_info,
            "clayPngBase64": _encode_jpg_b64(renders["clay"], max_edge=640),
            "depthPngBase64": _encode_png_b64(renders["depth"]),
            "normalPngBase64": _encode_jpg_b64(renders["normal"], max_edge=640, quality=90),
            "timingSec": round(time.time() - t0, 2),
        }
'''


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
    if not os.path.isdir(os.path.join(GNM_REPO_DIR, ".git")):
        sh(f"git clone --depth 1 https://github.com/google/GNM.git {GNM_REPO_DIR}")
    sh(
        f"uv pip install --system --no-build-isolation -e '{GNM_REPO_DIR}[predict-all]' fastapi 'uvicorn[standard]' python-multipart 2>&1 "
        f"|| pip install -q --upgrade-strategy only-if-needed -e '{GNM_REPO_DIR}[predict-all]' fastapi uvicorn python-multipart"
    )


def start_worker_and_tunnel() -> str:
    with open(WORKER_SCRIPT, "w", encoding="utf-8") as f:
        f.write(WORKER_CODE.lstrip())

    # Always restart worker so latest WORKER_CODE is active
    subprocess.run(f"fuser -k {WORKER_PORT}/tcp 2>/dev/null || true", shell=True)
    time.sleep(1)

    worker_env = os.environ.copy()
    worker_env["XLA_PYTHON_CLIENT_PREALLOCATE"] = "false"
    worker_env["XLA_PYTHON_CLIENT_MEM_FRACTION"] = "0.45"
    worker_env["TF_FORCE_GPU_ALLOW_GROWTH"] = "true"

    logf = open("/content/gnm_worker.log", "w")
    subprocess.Popen(
        [
            "python3",
            "-m",
            "uvicorn",
            "gnm_worker_server:app",
            "--host",
            "0.0.0.0",
            "--port",
            str(WORKER_PORT),
        ],
        stdout=logf,
        stderr=subprocess.STDOUT,
        cwd="/content",
        env=worker_env,
        start_new_session=True,
    )

    for _ in range(60):
        if worker_ok():
            break
        time.sleep(1)

    if not worker_ok():
        tail = open("/content/gnm_worker.log", errors="ignore").read()[-2500:]
        raise RuntimeError(f"GNM worker failed to boot on {WORKER_PORT}:\n{tail}")

    # Dedicated cloudflared tunnel for 8190 (separate from ComfyUI 8188!)
    subprocess.run("pkill -f 'cloudflared.*8190' 2>/dev/null || true", shell=True)
    time.sleep(0.5)
    cf_log = open("/content/gnm_cloudflared.log", "w")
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
            open("/content/gnm_cloudflared.log", errors="ignore").read()
            if os.path.exists("/content/gnm_cloudflared.log")
            else ""
        )
        m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", txt)
        if m:
            tunnel_url = m.group(0)
            break
        time.sleep(1)

    if not tunnel_url:
        raise RuntimeError("GNM Cloudflare tunnel URL not found in /content/gnm_cloudflared.log")

    health_json = json.loads(
        urllib.request.urlopen(f"http://127.0.0.1:{WORKER_PORT}/health", timeout=10).read()
    )
    print("GNM_HEALTH=" + json.dumps(health_json, ensure_ascii=False), flush=True)
    print("GNM_TUNNEL_URL=" + tunnel_url, flush=True)
    return tunnel_url


if __name__ == "__main__":
    ensure_deps()
    start_worker_and_tunnel()
