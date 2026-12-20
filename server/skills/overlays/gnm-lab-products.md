---
id: gnm-lab-products
name: GNM 3D 衍生实验产品（爆款偷神态 / 表情包工厂 / 3D 多角度魔镜）规范
version: "1.0.0"
stage: gnm-lab-products
scope: generation
appliesTo: ["gnm-lab"]
enabled: true
---

# GNM 3D 衍生实验产品生图引导规范（Overlay V1.0）

> 本文件独立服务于实验室产品 A（表情包工厂）、B（3D 多角度魔镜）与 C（爆款图偷机位与偷表情），全部由服务端运行时从磁盘动态读取，严禁在业务代码中硬编码提示词。

## C. 爆款图偷机位 & 偷表情（0 串脸复刻）

<!-- template:gnm-pose-steal-shoot:start -->
Photorealistic editorial portrait photography of the EXACT person from <Picture 1> (100% preserve <Picture 1>'s facial identity, skin tone, natural eye shape, hairstyle, and personal charm — NEVER blend or borrow the face of any other person).
STOLEN 3D POSE & MICRO-EXPRESSION LOCK (HIGHEST PRIORITY): Strictly replicate the exact 3D head turn angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), eye gaze direction, eyebrow tilt, and facial micro-expression captured in the 3D clay bust <Picture 2> and grayscale depth map <Picture 3>.
RENDERING RULES: Translate the exact 3D posture and expression from <Picture 2> and <Picture 3> into a completely natural, living human photograph of <Picture 1> with realistic hair strands, authentic pores, lifelike catchlights, and zero gray clay or CGI artifacts.
SCENE & ATMOSPHERE: {{SCENE_NOTE}}.
TECHNICAL QUALITY: Shot on 85mm full-frame prime lens, natural shallow depth of field, authentic filmic color grading, clean composition, single subject only, zero text, zero watermarks.
<!-- template:gnm-pose-steal-shoot:end -->

## A. 爆款真人 / IP 表情包工厂（五档画风）

<!-- template:gnm-sticker-realistic:start -->
Expressive close-up social media sticker portrait of the exact person from <Picture 1> on a clean solid pure white studio backdrop (#FFFFFF) for easy sticker cutout.
EXPRESSION & POSE LOCK (HIGHEST PRIORITY): Strictly match the exaggerated yet natural head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid facial expression ({{EXPRESSION_DESC}}) shown in the 3D clay reference <Picture 2> and depth map <Picture 3>.
COMPOSITION & STYLE: Tight head-and-shoulders close-up centered cleanly with comfortable white margin around hair and shoulders, crisp bright commercial studio lighting, lively authentic human photography, natural hair and skin texture, vivid readable emotion matching "{{CAPTION_TEXT}}". Strictly NO text, NO captions, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-realistic:end -->

<!-- template:gnm-sticker-film-anime:start -->
Charming modern Xiaohongshu-style illustrated semi-realistic film-anime sticker portrait of the person from <Picture 1> on a clean solid pure white background (#FFFFFF).
EXPRESSION & POSE LOCK (HIGHEST PRIORITY): Keep <Picture 1>'s recognizable likeness and hairstyle while strictly matching the exact head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 2> and depth map <Picture 3>.
COMPOSITION & STYLE: Clean Korean/Japanese editorial cel-shaded illustration with warm filmic color palette, crisp linework, sparkling expressive eyes, centered head-and-shoulders framing with generous pure white margin, vivid mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image.
<!-- template:gnm-sticker-film-anime:end -->

<!-- template:gnm-sticker-chibi-3d:start -->
Adorable Pop-Mart blind-box 3D vinyl toy chibi sticker portrait inspired by the person from <Picture 1> on a clean solid pure white background (#FFFFFF).
EXPRESSION & POSE LOCK (HIGHEST PRIORITY): Retain <Picture 1>'s signature hairstyle, color palette, and cute recognizable vibe while strictly matching the head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and expressive emotion ({{EXPRESSION_DESC}}) shown in the 3D clay bust <Picture 2> and depth map <Picture 3>.
COMPOSITION & STYLE: Soft matte PVC & smooth subsurface-scattering 3D designer toy aesthetic, studio softbox rim light, centered head-and-shoulders framing with generous white margin, super cute expressive mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO watermarks inside the image.
<!-- template:gnm-sticker-chibi-3d:end -->

<!-- template:gnm-sticker-crayon-doodle:start -->
Healing Xiaohongshu-viral hand-drawn oil-pastel and soft crayon doodle sticker portrait of the person from <Picture 1> on a clean solid pure white background (#FFFFFF).
EXPRESSION & POSE LOCK (HIGHEST PRIORITY): Keep <Picture 1>'s recognizable likeness, signature hairstyle, and personal charm while strictly matching the exact head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 2> and depth map <Picture 3>.
COMPOSITION & STYLE: Cozy artisanal hand-sketched colored-pencil and soft oil-pastel crayon texture, charming slightly organic grainy outlines, warm rosy cheeks, inviting storybook watercolor-and-crayon palette with tactile paper-friendly coloring, tight centered head-and-shoulders framing with generous pure white margin (#FFFFFF) around hair and shoulders for clean sticker die-cut, unmistakable joyful/expressive mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-crayon-doodle:end -->

<!-- template:gnm-sticker-retro-pixel:start -->
Crisp 32-bit retro pixel-art indie game avatar sticker portrait inspired by the person from <Picture 1> on a clean solid pure white background (#FFFFFF).
EXPRESSION & POSE LOCK (HIGHEST PRIORITY): Retain <Picture 1>'s recognizable facial character, hairstyle silhouette, and signature vibe while strictly matching the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and clear expressive emotion ({{EXPRESSION_DESC}}) shown in the 3D clay bust <Picture 2> and depth map <Picture 3>.
COMPOSITION & STYLE: Authentic modern 32-bit pixel-art character portrait with sharp grid-aligned pixel clusters, bold clean dark-ink pixel outline, vibrant nostalgic GBA/SNES arcade color palette with crisp pixel highlights and readable eye/mouth emotion, tight centered head-and-shoulders framing with generous solid pure white margin (#FFFFFF) for clean die-cut sticker extraction, vivid vibe matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO UI frames, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-retro-pixel:end -->

## B. 3D 多角度形象魔镜（发型 / 发色 / 立体试妆 / 配饰三视角）

<!-- template:gnm-mirror-3view:start -->
High-definition realistic salon & beauty consultation studio photograph of the exact person from <Picture 1> on a clean bright neutral warm-gray studio backdrop (#ECEAE6).
3D SKULL & VIEW ANGLE LOCK (HIGHEST PRIORITY): Strictly preserve <Picture 1>'s exact real facial bone structure, nose bridge, jawline, eyes, and identity while locking the exact camera view angle ({{VIEW_LABEL}} — yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°) defined by the 3D clay head <Picture 2> and grayscale depth map <Picture 3>. Do not render gray clay or bald head; render completely natural living skin and hair.
TRY-ON STYLING TARGET ({{CATEGORY_LABEL}}): {{TRYON_INSTRUCTION}}. Make the styling change look 100% physically realistic, seamlessly adapted to <Picture 1>'s true 3D head contour and side profile from this exact {{VIEW_LABEL}} perspective.
LIGHTING & QUALITY: Even high-CRI salon consultation studio lighting so hair layers, fringe drape, hairline, hair color sheen, makeup shading, or eyewear fit are crystal clear; medium close-up from above the full crown down to collarbones with clean headroom, minimal solid neutral top, zero text, zero watermark, single subject only.
<!-- template:gnm-mirror-3view:end -->
