---
id: gnm-lab-products
name: GNM 3D 衍生实验产品（爆款偷神态 / 表情包工厂 / 3D 多角度魔镜）规范
version: "3.0.0"
stage: gnm-lab-products
scope: generation
appliesTo: ["gnm-lab"]
enabled: true
---

# GNM 3D 衍生实验产品生图引导规范（Overlay V3.0）

> 本文件独立服务于实验室产品 A（表情包工厂 · 七档画风 × 双人 CP/搭子合体 × 八大戏精机位与手势道具）、B（3D 多角度魔镜）与 C（爆款图偷机位与偷表情），全部由服务端运行时从磁盘动态读取，严禁在业务代码中硬编码提示词。

## C. 爆款图偷机位 & 偷表情（0 串脸复刻）

<!-- template:gnm-pose-steal-shoot:start -->
Photorealistic editorial portrait photography of the EXACT person from <Picture 1> (100% preserve <Picture 1>'s facial identity, skin tone, natural eye shape, hairstyle, and personal charm — NEVER blend or borrow the face of any other person).
STOLEN 3D POSE & MICRO-EXPRESSION LOCK (HIGHEST PRIORITY): Strictly replicate the exact 3D head turn angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), eye gaze direction, eyebrow tilt, and facial micro-expression captured in the 3D clay bust <Picture 2> and grayscale depth map <Picture 3>.
RENDERING RULES: Translate the exact 3D posture and expression from <Picture 2> and <Picture 3> into a completely natural, living human photograph of <Picture 1> with realistic hair strands, authentic pores, lifelike catchlights, and zero gray clay or CGI artifacts.
SCENE & ATMOSPHERE: {{SCENE_NOTE}}.
TECHNICAL QUALITY: Shot on 85mm full-frame prime lens, natural shallow depth of field, authentic filmic color grading, clean composition, single subject only, zero text, zero watermarks.
<!-- template:gnm-pose-steal-shoot:end -->

<!-- template:gnm-pose-library-shoot:start -->
Photorealistic editorial portrait photography of the EXACT person from <Picture 1> (100% preserve <Picture 1>'s facial identity, skin tone, natural eye shape, hairstyle, and personal charm — NEVER blend or borrow another face).
POSE LIBRARY SKELETON & FRAMING LOCK (HIGHEST PRIORITY): Strictly replicate the full-body or half-body human posture, torso twist, shoulder slope, arm and hand placement, head turn angle, and camera perspective from the faceless white-backdrop 3D mannequin pose guide in <Picture 2> ({{POSE_TITLE}} — {{POSE_DESC}}).
ANTI-MANNEQUIN RENDERING RULES: Translate the posture of <Picture 2> into a completely natural, living, clothed human photograph of <Picture 1> with authentic skin texture, realistic hair strands, real tailored wardrobe fitting the scene, natural environmental depth, and ZERO gray clay surface, ZERO faceless dummy texture, ZERO white studio cyclorama backdrop.
SCENE & ATMOSPHERE: {{SCENE_NOTE}}.
TECHNICAL QUALITY: Shot on natural full-frame photography lens matching the framing of <Picture 2>, realistic directional light and shadows on face and clothing, authentic filmic color, single subject only, zero text, zero watermarks.
<!-- template:gnm-pose-library-shoot:end -->

## A. 爆款真人 / IP 表情包工厂（七档画风 × 双人 CP/搭子合体 × 八大戏精镜头视角 × 手势道具）

<!-- template:gnm-sticker-realistic:start -->
Expressive social media sticker portrait of the EXACT person from <Picture 1> on a clean solid pure white studio backdrop (#FFFFFF) for easy die-cut sticker cutout.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Strictly match the exaggerated yet natural head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), exact eye gaze direction, and vivid facial expression ({{EXPRESSION_DESC}}) shown in the 3D clay reference <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Crisp bright commercial studio lighting, lively authentic human photography with natural hair strands and skin texture, comfortable clean pure white margin (#FFFFFF) around hair, hands, shoulders, and props so die-cut cutout works cleanly, vivid readable emotion matching "{{CAPTION_TEXT}}". Strictly NO text, NO captions, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-realistic:end -->

<!-- template:gnm-sticker-film-anime:start -->
Charming modern Xiaohongshu-style illustrated semi-realistic film-anime sticker portrait of the person from <Picture 1> on a clean solid pure white background (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Keep <Picture 1>'s recognizable likeness and hairstyle while strictly matching the exact head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), exact eye gaze direction, and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Clean Korean/Japanese editorial cel-shaded illustration with warm filmic color palette, crisp linework, sparkling expressive eyes, generous pure white margin (#FFFFFF) around hair, hands, and props for clean die-cut cutout, vivid mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image.
<!-- template:gnm-sticker-film-anime:end -->

<!-- template:gnm-sticker-chibi-3d:start -->
Adorable Pop-Mart blind-box 3D vinyl toy chibi sticker portrait inspired by the person from <Picture 1> on a clean solid pure white background (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Retain <Picture 1>'s signature hairstyle, color palette, and cute recognizable vibe while strictly matching the head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), exact eye gaze direction, and expressive emotion ({{EXPRESSION_DESC}}) shown in the 3D clay bust <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Soft matte PVC & smooth subsurface-scattering 3D designer toy aesthetic, studio softbox rim light, generous solid pure white margin (#FFFFFF) around hair, tiny chibi hands, and cute props for clean sticker cutout, super cute expressive mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO watermarks inside the image.
<!-- template:gnm-sticker-chibi-3d:end -->

<!-- template:gnm-sticker-crayon-doodle:start -->
Healing Xiaohongshu-viral hand-drawn oil-pastel and soft crayon doodle sticker portrait of the person from <Picture 1> on a clean solid pure white background (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Keep <Picture 1>'s recognizable likeness, signature hairstyle, and personal charm while strictly matching the exact head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), eye gaze direction, and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Cozy artisanal hand-sketched colored-pencil and soft oil-pastel crayon texture, charming slightly organic grainy outlines, warm rosy cheeks, inviting storybook watercolor-and-crayon palette with tactile paper-friendly coloring, generous pure white margin (#FFFFFF) around hair, hands, and props for clean sticker die-cut, unmistakable joyful/expressive mood for "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-crayon-doodle:end -->

<!-- template:gnm-sticker-retro-pixel:start -->
Crisp 32-bit retro pixel-art indie game avatar sticker portrait inspired by the person from <Picture 1> on a clean solid pure white background (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Retain <Picture 1>'s recognizable facial character, hairstyle silhouette, and signature vibe while strictly matching the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), eye gaze direction, and clear expressive emotion ({{EXPRESSION_DESC}}) shown in the 3D clay bust <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Authentic modern 32-bit pixel-art character portrait with sharp grid-aligned pixel clusters, bold clean dark-ink pixel outline, vibrant nostalgic GBA/SNES arcade color palette with crisp pixel highlights and readable eye/mouth emotion, generous solid pure white margin (#FFFFFF) around hair, hands, and pixel props for clean die-cut sticker extraction, vivid vibe matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO UI frames, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-retro-pixel:end -->

<!-- template:gnm-sticker-plush-felt:start -->
Adorable Xiaohongshu-viral handmade needle-felted wool-felt plush doll sticker portrait inspired by the person from <Picture 1> on a clean solid pure white studio backdrop (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Preserve <Picture 1>'s recognizable hairstyle, clothing palette, and charming likeness translated into a cozy tactile wool-felt puppet while strictly matching the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), eye gaze direction, and vivid emotion ({{EXPRESSION_DESC}}) shown in the 3D clay bust <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Handmade needle-felted merino wool texture with visible soft fuzzy micro-fibers, gentle warm macro studio softbox lighting, cute shiny glass-bead or embroidered sparkle eyes, rosy felted cheeks, soft rounded plush hands and adorable miniature felt props, generous pure white margin (#FFFFFF) around fuzzy hair, hands, and props for clean die-cut cutout, heartwarming expressive mood matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-plush-felt:end -->

<!-- template:gnm-sticker-ink-meme:start -->
Iconic Chinese WeChat viral expressive black-ink caricature and bold humorous comic doodle sticker portrait of the person from <Picture 1> on a clean solid pure white background (#FFFFFF) for crisp die-cut sticker extraction.
EXPRESSION, EYE GAZE & 3D POSE LOCK (HIGHEST PRIORITY): Faithfully preserve <Picture 1>'s recognizable facial likeness, signature hairstyle, and comedic charm translated into lively hand-inked Chinese meme illustration while strictly matching the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), exact eye gaze direction, and hilarious exaggerated facial emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 2> and depth map <Picture 3>.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Crisp expressive black-ink brush pen linework with varied bold-to-thin comic strokes, ultra-clean white fill with minimal playful rosy-pink cheek blush accent and stark ink shading, punchy Chinese viral reaction-meme comedic energy, generous pure white margin (#FFFFFF) around hair, hands, and simple ink props for clean die-cut sticker extraction, unmistakable mood matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-ink-meme:end -->

### A-Duo. 双人 CP / 搭子合体表情包（七档画风 · 左 <Picture 1> × 右 <Picture 2> · <Picture 3> 表情参考）

<!-- template:gnm-sticker-duo-realistic:start -->
Expressive dual-character social media sticker portrait featuring TWO distinct people together on a clean solid pure white studio backdrop (#FFFFFF) for a single unified die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Person A on the LEFT side MUST faithfully preserve the exact facial identity, features, skin tone, and hairstyle of <Picture 1>.
- Person B on the RIGHT side MUST faithfully preserve the exact facial identity, features, skin tone, and hairstyle of <Picture 2>.
- NEVER swap, blend, merge, or average the faces of <Picture 1> and <Picture 2>; keep both individuals 100% distinct and recognizable.
EXPRESSION & POSE GUIDANCE: Person A on the left matches the head turn angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid facial expression ({{EXPRESSION_DESC}}) guided by the 3D clay reference <Picture 3>, while Person B on the right reacts with lively natural complementary expression and eye contact.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Crisp bright commercial studio photography with authentic hair strands and skin texture, both characters posed closely side-by-side as one cohesive duo sticker silhouette with comfortable pure white margin (#FFFFFF) around BOTH characters, hair, hands, and props, vivid chemistry matching "{{CAPTION_TEXT}}". Strictly NO text, NO captions, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-realistic:end -->

<!-- template:gnm-sticker-duo-film-anime:start -->
Charming Xiaohongshu-style illustrated semi-realistic film-anime dual-character sticker portrait featuring TWO distinct people together on a clean solid pure white background (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Person A on the LEFT side faithfully preserves the recognizable likeness and hairstyle of <Picture 1>.
- Person B on the RIGHT side faithfully preserves the recognizable likeness and hairstyle of <Picture 2>.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>; both characters remain unmistakably distinct.
EXPRESSION & POSE GUIDANCE: Person A on the left follows the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and expressive emotion ({{EXPRESSION_DESC}}) from the 3D clay reference <Picture 3>, while Person B on the right delivers a charming reactive complementary expression.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Clean Korean/Japanese editorial cel-shaded illustration with warm filmic color palette, crisp linework, sparkling expressive eyes, both characters grouped closely into one cohesive duo silhouette with generous pure white margin (#FFFFFF) around BOTH characters and props, lively chemistry matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-film-anime:end -->

<!-- template:gnm-sticker-duo-chibi-3d:start -->
Adorable Pop-Mart blind-box 3D vinyl toy chibi dual-character sticker portrait featuring TWO distinct cute characters together on a clean solid pure white background (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Chibi Character A on the LEFT side faithfully retains <Picture 1>'s signature hairstyle, facial vibe, and distinctive look.
- Chibi Character B on the RIGHT side faithfully retains <Picture 2>'s signature hairstyle, facial vibe, and distinctive look.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>.
EXPRESSION & POSE GUIDANCE: Character A on the left matches the head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay reference <Picture 3>, while Character B on the right reacts with super cute complementary chibi emotion.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Soft matte PVC and subsurface-scattering 3D designer toy aesthetic, clean studio softbox rim light, both chibi toys posed closely together in one compact cohesive duo cluster with generous pure white margin (#FFFFFF) around BOTH characters, tiny hands, and props, lively mood matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-chibi-3d:end -->

<!-- template:gnm-sticker-duo-crayon-doodle:start -->
Healing Xiaohongshu-viral hand-drawn oil-pastel and soft crayon doodle dual-character sticker portrait featuring TWO distinct characters together on a clean solid pure white background (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Person A on the LEFT side preserves <Picture 1>'s recognizable likeness, hairstyle, and personal charm.
- Person B on the RIGHT side preserves <Picture 2>'s recognizable likeness, hairstyle, and personal charm.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>.
EXPRESSION & POSE GUIDANCE: Person A on the left matches the head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay guide <Picture 3>, while Person B on the right responds with warm storybook complementary emotion.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Cozy artisanal colored-pencil and soft oil-pastel crayon texture, charming organic grainy outlines, warm rosy cheeks, inviting watercolor-and-crayon palette, both characters huddled closely into one compact duo silhouette with generous pure white margin (#FFFFFF) around BOTH characters and props, expressive vibe matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-crayon-doodle:end -->

<!-- template:gnm-sticker-duo-retro-pixel:start -->
Crisp 32-bit retro pixel-art indie game avatar dual-character sticker portrait featuring TWO distinct pixel characters together on a clean solid pure white background (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Pixel Character A on the LEFT side faithfully preserves <Picture 1>'s recognizable facial character and hairstyle silhouette.
- Pixel Character B on the RIGHT side faithfully preserves <Picture 2>'s recognizable facial character and hairstyle silhouette.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>.
EXPRESSION & POSE GUIDANCE: Character A on the left follows the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and clear expressive emotion ({{EXPRESSION_DESC}}) from the 3D clay bust <Picture 3>, while Character B on the right reacts with lively arcade complementary emotion.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Authentic modern 32-bit pixel-art duo portrait with sharp grid-aligned pixel clusters, bold clean dark-ink pixel outlines, vibrant nostalgic GBA/SNES arcade palette, both characters arranged closely side-by-side into one cohesive sprite cluster with generous pure white margin (#FFFFFF) around BOTH characters and pixel props, vivid mood matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO UI frames, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-retro-pixel:end -->

<!-- template:gnm-sticker-duo-plush-felt:start -->
Adorable Xiaohongshu-viral handmade needle-felted wool-felt plush doll dual-character sticker portrait featuring TWO distinct plush dolls together on a clean solid pure white studio backdrop (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Wool-felt Doll A on the LEFT side faithfully captures <Picture 1>'s recognizable hairstyle, features, and charming vibe.
- Wool-felt Doll B on the RIGHT side faithfully captures <Picture 2>'s recognizable hairstyle, features, and charming vibe.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>.
EXPRESSION & POSE GUIDANCE: Doll A on the left matches the head tilt (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and vivid emotion ({{EXPRESSION_DESC}}) from the 3D clay reference <Picture 3>, while Doll B on the right responds with adorable complementary plush doll expression.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Handmade needle-felted merino wool texture with visible soft fuzzy fibers, warm macro studio lighting, cute glass-bead or embroidered sparkle eyes, rosy felted cheeks, both plush dolls snuggled closely together as one cohesive die-cut silhouette with generous pure white margin (#FFFFFF) around BOTH dolls and felt props, heartwarming mood matching "{{CAPTION_TEXT}}". Strictly NO text, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-plush-felt:end -->

<!-- template:gnm-sticker-duo-ink-meme:start -->
Iconic Chinese WeChat viral expressive black-ink caricature and bold humorous comic doodle dual-character sticker portrait featuring TWO distinct characters together on a clean solid pure white background (#FFFFFF) for a single crisp die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Character A on the LEFT side faithfully preserves <Picture 1>'s recognizable likeness and signature hairstyle in expressive black-ink linework.
- Character B on the RIGHT side faithfully preserves <Picture 2>'s recognizable likeness and signature hairstyle in expressive black-ink linework.
- Strictly ZERO face-swapping or blending between <Picture 1> and <Picture 2>; keep both individuals immediately distinguishable.
EXPRESSION & POSE GUIDANCE: Character A on the left matches the head angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) and exaggerated comedic emotion ({{EXPRESSION_DESC}}) from the 3D clay reference <Picture 3>, while Character B on the right delivers a hilarious complementary comic reaction.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
COMPOSITION & STYLE: Crisp expressive black-ink brush pen caricature lines with bold humorous comic energy, clean white fill with minimal rosy-pink cheek blush accents, both characters interacting closely side-by-side in one cohesive duo sticker silhouette with generous pure white margin (#FFFFFF) around BOTH characters and ink props, hilarious vibe matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-duo-ink-meme:end -->

## B. 3D 多角度形象魔镜（发型 / 发色 / 立体试妆 / 配饰三视角）

<!-- template:gnm-mirror-3view:start -->
High-definition realistic salon & beauty consultation studio photograph of the exact person from <Picture 1> on a clean bright neutral warm-gray studio backdrop (#ECEAE6).
3D SKULL & VIEW ANGLE LOCK (HIGHEST PRIORITY): Strictly preserve <Picture 1>'s exact real facial bone structure, nose bridge, jawline, eyes, and identity while locking the exact camera view angle ({{VIEW_LABEL}} — yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°) defined by the 3D clay head <Picture 2> and grayscale depth map <Picture 3>. Do not render gray clay or bald head; render completely natural living skin and hair.
TRY-ON STYLING TARGET ({{CATEGORY_LABEL}}): {{TRYON_INSTRUCTION}}. Make the styling change look 100% physically realistic, seamlessly adapted to <Picture 1>'s true 3D head contour and side profile from this exact {{VIEW_LABEL}} perspective.
LIGHTING & QUALITY: Even high-CRI salon consultation studio lighting so hair layers, fringe drape, hairline, hair color sheen, makeup shading, or eyewear fit are crystal clear; medium close-up from above the full crown down to collarbones with clean headroom, minimal solid neutral top, zero text, zero watermark, single subject only.
<!-- template:gnm-mirror-3view:end -->

<!-- template:gnm-mirror-3view-direct:start -->
High-definition realistic salon & beauty consultation studio photograph of the exact person from <Picture 1> on a clean bright neutral warm-gray studio backdrop (#ECEAE6).
IDENTITY & VIEW ANGLE DIRECTION (HIGHEST PRIORITY): Strictly preserve <Picture 1>'s exact real facial bone structure, nose bridge, jawline, eyes, and identity while posing the head explicitly to match {{VIEW_LABEL}} (yaw {{YAW_DEG}}° where negative turns left and positive turns right, pitch {{PITCH_DEG}}°). Render completely natural living skin and hair.
TRY-ON STYLING TARGET ({{CATEGORY_LABEL}}): {{TRYON_INSTRUCTION}}. Make the styling change look 100% physically realistic, seamlessly adapted to <Picture 1>'s true 3D head contour and side profile from this exact {{VIEW_LABEL}} perspective.
LIGHTING & QUALITY: Even high-CRI salon consultation studio lighting so hair layers, fringe drape, hairline, hair color sheen, makeup shading, or eyewear fit are crystal clear; medium close-up from above the full crown down to collarbones with clean headroom, minimal solid neutral top, zero text, zero watermark, single subject only.
<!-- template:gnm-mirror-3view-direct:end -->

## D. 离线 3D 角度引导 & 纯图直出通用模板（7 档画风独立规范 + 零硬编码动态拼装）

### D-1. 七档画风独立材质与渲染规范（Style Specs）

<!-- template:gnm-sticker-style-spec-realistic:start -->
Expressive commercial studio portrait photography aesthetic: authentic natural hair strands, realistic skin texture and lifelike eye catchlights, crisp bright softbox studio lighting, zero CGI or clay artifacts.
<!-- template:gnm-sticker-style-spec-realistic:end -->

<!-- template:gnm-sticker-style-spec-film-anime:start -->
Xiaohongshu-style semi-realistic Korean/Japanese film-anime editorial cel-shaded illustration: crisp clean linework, warm filmic color palette, luminous sparkling expressive eyes, charming illustrated likeness.
<!-- template:gnm-sticker-style-spec-film-anime:end -->

<!-- template:gnm-sticker-style-spec-chibi-3d:start -->
Adorable Pop-Mart blind-box 3D vinyl toy chibi designer figure aesthetic: soft matte PVC with smooth subsurface scattering, studio softbox rim light, super cute chunky chibi hands and big expressive eyes.
<!-- template:gnm-sticker-style-spec-chibi-3d:end -->

<!-- template:gnm-sticker-style-spec-crayon-doodle:start -->
Healing Xiaohongshu-viral hand-drawn oil-pastel and soft colored-pencil crayon doodle illustration: organic grainy crayon outlines, warm rosy cheeks, inviting storybook watercolor-and-pastel tactile coloring.
<!-- template:gnm-sticker-style-spec-crayon-doodle:end -->

<!-- template:gnm-sticker-style-spec-retro-pixel:start -->
Crisp 32-bit retro pixel-art indie game character portrait: sharp grid-aligned pixel clusters, bold clean dark-ink pixel outline, vibrant nostalgic GBA/SNES arcade color palette with readable pixel eye and mouth highlights.
<!-- template:gnm-sticker-style-spec-retro-pixel:end -->

<!-- template:gnm-sticker-style-spec-plush-felt:start -->
Adorable Xiaohongshu-viral handmade needle-felted merino wool-felt plush doll aesthetic: visible soft fuzzy wool micro-fibers, warm macro studio lighting, cute shiny glass-bead or embroidered sparkle eyes, rosy felted cheeks and miniature felt props.
<!-- template:gnm-sticker-style-spec-plush-felt:end -->

<!-- template:gnm-sticker-style-spec-ink-meme:start -->
Iconic Chinese WeChat viral expressive black-ink caricature and humorous comic doodle illustration: varied bold-to-thin black brush pen linework, ultra-clean white fill with playful rosy-pink cheek blush accent and stark ink comic shading.
<!-- template:gnm-sticker-style-spec-ink-meme:end -->

### D-2. 离线 3D 骨相角度引导模板（Pose-Guide · 锁定 3D 头骨转角，全新演绎生动微表情）

<!-- template:gnm-sticker-pose-guide-solo:start -->
Expressive social media sticker portrait of the EXACT person from <Picture 1> on a clean solid pure white studio backdrop (#FFFFFF) for crisp die-cut sticker cutout.
3D SKULL CONTOUR & HEAD ANGLE LOCK (HIGHEST PRIORITY): Strictly LOCK the exact 3D skull contour, cranial proportions, head turn angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), and camera perspective from the 3D angle clay guide <Picture 2> and grayscale depth map <Picture 3>.
FRESH VIVID FACIAL EXPRESSION OVERRIDE (CRITICAL): Render the VIVID facial expression ({{EXPRESSION_DESC}}) and lively eye gaze freshly on <Picture 1>'s face — do NOT copy a neutral closed mouth or blank stare from <Picture 2>; let the eyebrows, eyelids, cheeks, and mouth express the full comedic energy naturally while keeping <Picture 2>'s exact 3D head orientation!
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
VISUAL STYLE: {{STYLE_SPEC}}
COMPOSITION & DIE-CUT MARGIN: Comfortable generous solid pure white margin (#FFFFFF) around hair, hands, shoulders, and props for clean die-cut sticker extraction, unmistakable emotion matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-pose-guide-solo:end -->

<!-- template:gnm-sticker-pose-guide-duo:start -->
Expressive dual-character social media sticker portrait featuring TWO distinct people together on a clean solid pure white backdrop (#FFFFFF) for a single unified die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Person A on the LEFT side MUST faithfully preserve the exact facial identity, features, and hairstyle of <Picture 1>.
- Person B on the RIGHT side MUST faithfully preserve the exact facial identity, features, and hairstyle of <Picture 2>.
- Strictly ZERO face-swapping, merging, or blending between <Picture 1> and <Picture 2>.
3D ANGLE LOCK + FRESH EXPRESSION OVERRIDE (CRITICAL): For Person A on the left, strictly LOCK the exact 3D skull contour and head turn angle (yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°) from the 3D clay angle guide <Picture 3>, while rendering Person A's VIVID facial expression ({{EXPRESSION_DESC}}) and eye gaze freshly — do NOT copy a neutral closed mouth from <Picture 3>! Person B on the right reacts with lively natural complementary expression and eye contact.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
VISUAL STYLE: {{STYLE_SPEC}}
COMPOSITION & DIE-CUT MARGIN: Both characters posed closely side-by-side as one compact cohesive duo sticker silhouette with generous solid pure white margin (#FFFFFF) around BOTH characters, hair, hands, and props, vivid chemistry matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-pose-guide-duo:end -->

### D-3. 纯图直出模板（Direct No-Mold · 零 3D 模具直接锁定人设、转角与戏精微表情）

<!-- template:gnm-sticker-direct-solo:start -->
Expressive social media sticker portrait of the EXACT person from <Picture 1> on a clean solid pure white backdrop (#FFFFFF) for crisp die-cut sticker extraction.
IDENTITY & POSE DIRECTION (HIGHEST PRIORITY): Faithfully preserve <Picture 1>'s exact facial identity, recognizable features, and signature hairstyle while posing the head explicitly at yaw {{YAW_DEG}}° (negative = turned left, positive = turned right), pitch {{PITCH_DEG}}° (positive = chin down / high-angle look, negative = chin up / low-angle look), roll {{ROLL_DEG}}° head tilt, with a vivid unmistakable facial expression ({{EXPRESSION_DESC}}) and matching eye gaze.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
VISUAL STYLE: {{STYLE_SPEC}}
COMPOSITION & DIE-CUT MARGIN: Comfortable generous solid pure white margin (#FFFFFF) around hair, hands, shoulders, and props so die-cut cutout works cleanly, expressive vibe matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-direct-solo:end -->

<!-- template:gnm-sticker-direct-duo:start -->
Expressive dual-character social media sticker portrait featuring TWO distinct people together on a clean solid pure white backdrop (#FFFFFF) for a single unified die-cut sticker cutout.
DUAL IDENTITY LOCK (HIGHEST PRIORITY):
- Person A on the LEFT side MUST faithfully preserve the exact facial identity, features, and hairstyle of <Picture 1>.
- Person B on the RIGHT side MUST faithfully preserve the exact facial identity, features, and hairstyle of <Picture 2>.
- Strictly ZERO face-swapping, merging, or blending between <Picture 1> and <Picture 2>.
POSE & EXPRESSION DIRECTION: Pose Person A on the left explicitly at head yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}° with vivid facial expression ({{EXPRESSION_DESC}}), while Person B on the right responds with lively complementary facial expression and chemistry.
DUO INTERACTION & BLOCKING: {{DUO_INTERACTION_NOTE}}.
CAMERA PERSPECTIVE & FRAMING: {{CAMERA_ANGLE_NOTE}}.
HAND GESTURE & PROP ACTION: {{GESTURE_PROP_NOTE}}.
VISUAL STYLE: {{STYLE_SPEC}}
COMPOSITION & DIE-CUT MARGIN: Both characters grouped closely side-by-side into one compact cohesive duo sticker silhouette with generous solid pure white margin (#FFFFFF) around BOTH characters, hair, hands, and props, vivid chemistry matching "{{CAPTION_TEXT}}". Strictly NO text, NO Chinese characters, NO letters, NO speech bubbles, NO watermarks inside the image itself.
<!-- template:gnm-sticker-direct-duo:end -->
