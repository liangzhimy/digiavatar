---
id: gnm-lab-3d-guidance
name: GNM 3D 骨相实验室 · 几何先验引导生图与 3D 融脸规范
version: "1.0.0"
stage: gnm-lab
scope: generation
appliesTo: ["gnm-lab"]
enabled: true
---

# GNM 3D 骨相实验室 · 几何先验引导生图规范（Overlay V1.0）

> 本文件仅用于「3D 骨相实验室（GNM Lab）」实验功能，由运行时从磁盘动态读取，支持热更新调优，严禁在业务 `.ts` 代码中硬编码本文件内任何提示词文本。

## 1. 实验 1：3D 导演控头拍片（带 3D 几何先验 vs 无先验对照）

<!-- template:gnm-prior-shoot-guided:start -->
Photorealistic cinematic portrait photography of the exact person from <Picture 1> (facial identity, skin tone, natural eye color, hair texture, and styling source ONLY).
3D GEOMETRY & CAMERA ANGLE LOCK (HIGHEST PRIORITY): Strictly follow the exact 3D head orientation (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), skull/jawline silhouette, nose bridge projection, eye gaze direction, and facial expression ({{EXPRESSION_DESC}}) defined by the 3D clay bust in <Picture 2> and the grayscale depth map in <Picture 3>.
RENDERING RULES: Never render gray clay, bald statue skin, or grayscale depth shading in the final image — translate the exact 3D pose and expression from <Picture 2> and <Picture 3> into a living, breathing human portrait with full realistic hair, natural pores, authentic eyelashes, natural lips/teeth matching the expression, and organic cinema lighting.
SCENE & STYLING: {{SCENE_NOTE}}.
TECHNICAL QUALITY: Shot on 85mm full-frame prime lens, natural shallow depth of field, authentic skin micro-texture, balanced cinematic lighting, clean composition with natural headroom, zero text, zero watermark, single subject only.
<!-- template:gnm-prior-shoot-guided:end -->

<!-- template:gnm-prior-shoot-baseline:start -->
Photorealistic cinematic portrait photography of the exact person from <Picture 1> (keep facial identity, hair, and natural features consistent).
POSE & EXPRESSION: Head turned to approximately yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°, showing {{EXPRESSION_DESC}}.
SCENE & STYLING: {{SCENE_NOTE}}.
TECHNICAL QUALITY: Shot on 85mm full-frame prime lens, natural shallow depth of field, authentic skin micro-texture, balanced cinematic lighting, clean composition with natural headroom, zero text, zero watermark, single subject only.
<!-- template:gnm-prior-shoot-baseline:end -->

## 2. 实验 2：3D 骨相捏脸 & 可视化融脸

<!-- template:gnm-blend-3d-portrait:start -->
3:4 vertical commercial cinema studio headshot portrait on a clean uniform neutral light-gray studio backdrop, freshly photographed from scratch.
3D BLENDED BONE STRUCTURE LOCK (HIGHEST PRIORITY): Strictly follow the exact blended 3D cranial and facial bone geometry (jawline contour, chin width, cheekbones, nose bridge, brow ridge, and eye spacing) shown in the 3D clay reference <Picture 3> and depth map <Picture 4>.
FACIAL APPEARANCE SYNTHESIS: Synthesize natural skin tone, eye shape details, brow texture, lip color, and realistic human charm by blending {{WEIGHT_A_PCT}}% of <Picture 1> and {{WEIGHT_B_PCT}}% of <Picture 2> onto the exact 3D skull structure from <Picture 3>. Do not copy clay texture or bald head — render natural realistic studio hair, authentic pores, crisp eyelashes, and lifelike catchlights.
COMPOSITION & WARDROBE: Medium close-up from well above the crown of the head down to the collarbones, calm natural frontal gaze, minimal plain matte charcoal-black crew-neck basic top, soft balanced studio lighting, zero text, zero watermark.{{EXTRA_NOTE}}
<!-- template:gnm-blend-3d-portrait:end -->

<!-- template:gnm-original-3d-portrait:start -->
3:4 vertical commercial cinema studio headshot portrait of a brand-new original real-life human model on a clean uniform neutral light-gray studio backdrop.
3D ORIGINAL BONE STRUCTURE LOCK (HIGHEST PRIORITY): Strictly construct the person's facial bone structure, jawline, cheekbones, nose bridge, brow, and head proportions from the 3D clay bust <Picture 1> and depth map <Picture 2>.
DEMOGRAPHIC & STYLING: Natural {{DEMOGRAPHIC_DESC}} commercial model, realistic natural hairstyle suiting the head shape, authentic human skin micro-texture and natural pores, crisp eyelashes, clean natural makeup, calm gaze directly into camera, minimal plain matte charcoal-black crew-neck basic top.
LIGHTING & QUALITY: Medium close-up from well above the crown of the head down to collarbones, soft balanced studio key and fill lighting, medium-format lens sharpness, zero CGI/clay artifacts, zero text, zero watermark.{{EXTRA_NOTE}}
<!-- template:gnm-original-3d-portrait:end -->
