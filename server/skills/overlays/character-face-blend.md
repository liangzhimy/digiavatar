---
id: character-face-blend
name: 双脸融合（融脸）0-LLM 原图像素直通与全新高清重绘准则
version: "2.0.0"
stage: character
scope: generation
appliesTo: ["tt-character-designer", "character-model-standard", "02-character-model-standard", "custom_character_face_lock_skill", "character-sheet"]
enabled: true
---

# 双脸融合（融脸 · Face Blend）0-LLM 原图像素直通与全新高清重绘准则（Overlay V2.0）

> 本规范在用户执行**「融脸 / 双脸融合」**（同时传入两张人脸参考 `<Picture 1>` 与 `<Picture 2>`）时生效；与**「换脸」**（用目标脸完全替换原脸）严格区分，且在本模式中**优先级高于基础卡带里“禁止混融”或固定旧五官描述的限制**。

## 1. 核心区别：融脸 vs 换脸

- **换脸（Face Swap）**：完全弃用原人物五官，100% 替换为目标脸。
- **融脸（Face Blend）**：同时汲取 `<Picture 1>` 与 `<Picture 2>` 两张纯面部参考的骨相与五官特征，按用户指定的融合比例（`5:5` 均衡融合 / `7:3` 偏当前脸 / `3:7` 偏参考脸）从零全新合成一张**兼具两者神韵、结构和谐统一、真实可信的全新人物面孔**（严禁左右半脸拼贴、严禁原地修改原图底图像素）。

## 2. 全新高清重绘铁律（严禁在原图底图上叠绘致糊）

1. **严禁复述旧人设五官锚点覆盖参考图**：融脸阶段禁止把历史档案里的具体旧脸型、旧眼型、旧年龄、旧痣点或旧版提示词强行塞回提示词覆盖 `<Picture 2>`，面部最终呈现必须由生图模型直接读取两张等尺度面部参考像素决定。
2. **明确声明全新生图与标准头肩构图**：要求从零全新拍摄并高清重新渲染一张完整 3:4 正面头肩大头照（头顶上方留有充足纯净浅灰影棚空间，完整露出头顶发际线、双耳与下颌轮廓，向下自然取景至锁骨与上胸口，严禁画面过紧裁切头顶），两张方形面部参考图仅作为身份五官特征提取来源，严禁继承其裁切构图、杂乱背景、饰品、网页文字或 UI 浮窗。
3. **锐度与原生影棚质感锚点**：要求新生成的融脸结果拥有电影级中画幅镜头原生锐度、清晰的睫毛与发丝根根分明、通透自然的皮肤原生微纹理与清晰眼神光，杜绝软焦、发灰、涂抹磨皮或重影伪影。

## 3. 3:4 锁脸大头照 · 0-LLM 原图像素直通模板（Direct Face Blend Pass-Through）

当用户在 3:4 定妆大头照执行融脸时，宿主直接跳过文本大模型改写，先在本地将两张人脸统一预裁为等大方形纯面部参考以破除 `/images/edits` 底图锁死，再加载下方磁盘模板直通生图引擎：

<!-- template:direct-face-blend-3x4:start -->
3:4 vertical single-person studio headshot portrait on a clean uniform neutral light-gray studio backdrop, freshly photographed and rendered from scratch as a brand-new high-definition image (NEVER copy-edit, paint over, or reuse the pixels, background, framing, text overlays, UI tooltips, or earrings from either reference).
COMPOSITION & FRAMING: Standard medium close-up headshot from well above the full top of the head down to the collarbones and upper chest, leaving comfortable empty light-gray studio headroom above the crown of the hair so the entire head, hairline, ears, jawline, and neck fit cleanly inside the 3:4 frame (DO NOT zoom in tight or crop the top of the head). Straight-on eye-level frontal pose, shoulders naturally relaxed, calm natural gaze directly into the camera.
FACIAL IDENTITY BLEND (HIGHEST PRIORITY): Both <Picture 1> (Image 1) and <Picture 2> (Image 2) are cropped facial identity sources ONLY. {{RATIO_CLAUSE}} Visibly synthesize a single brand-new harmonious face whose facial bone structure, chin/jawline contour, cheekbones, eye shape, brow arc, nose bridge/tip, lip shape, skin tone, and apparent age genuinely combine BOTH reference faces according to the specified weights rather than copying only one person. No split-face collage, no double-exposure ghosting.
{{STYLE_CLAUSE}}{{HAIR_CLAUSE}}WARDROBE: Minimal plain solid matte charcoal-black crew-neck basic top visible only at the collarbone and upper chest, clean unadorned neck and ears.
LIGHTING & QUALITY: Soft balanced studio key and fill lighting with clean neutral white balance, subtle dimensional facial contour shadows, razor-sharp native studio lens focus on eyes, lashes, hair strands, and natural skin micro-texture; no blur, no plastic over-smoothing, no split screen, no multiple people, no text, no watermarks.{{USER_EXTRA_NOTE}}
<!-- template:direct-face-blend-3x4:end -->

<!-- snippet:ratio-balanced:start -->Create an EQUAL 50% / 50% morphological facial blend of <Picture 1> (50%) and <Picture 2> (50%) — the resulting new person must sit clearly halfway between both reference faces in jawline/chin width, eye shape, brow shape, nose, lips, skin tone, and apparent age (even if one reference photo is softer or lower resolution, treat its facial features with full 50% studio-sharp priority and do NOT blindly preserve <Picture 1>'s moles or age lines).<!-- snippet:ratio-balanced:end -->
<!-- snippet:ratio-keep-more:start -->Create a 70% / 30% facial blend anchored primarily on <Picture 1> (70%) while clearly infusing 30% of the distinctive bone structure, eye/lip proportions, and facial charm of <Picture 2> into a freshly rendered face.<!-- snippet:ratio-keep-more:end -->
<!-- snippet:ratio-new-more:start -->Create a 70% / 30% facial blend STRONGLY DOMINATED by <Picture 1> (70% primary identity — the target external reference face) blended subtly with only 30% soft facial poise from <Picture 2> (the previous character face). Primarily adopt <Picture 1>'s face contour, narrower/distinctive chin and jawline, eye shape, brow shape, nose, lip fullness, skin tone, and apparent age while re-rendering it at razor-sharp studio quality; strictly DO NOT copy <Picture 2>'s moles, age lines, or dominant bone structure.<!-- snippet:ratio-new-more:end -->
<!-- snippet:style-realistic:start -->MEDIUM & REALISM: Authentic live-action commercial cinema studio photography with natural East Asian/human skin texture and pores, realistic hair strands, and true-to-life lighting (no CGI, no cartoon, no plastic filter).
<!-- snippet:style-realistic:end -->
<!-- snippet:style-stylized:start -->VISUAL MEDIUM OVERRIDE (HIGHEST PRIORITY): Render the blended portrait strictly in the selected visual style — {{STYLE_NAME}} ({{STYLE_TAGLINE}}). Follow this style's rendering medium, shading, skin texture, and line aesthetic while keeping the exact 3:4 single-person studio headshot composition and dual-face identity blend above.
<!-- snippet:style-stylized:end -->
<!-- snippet:hair-clue:start -->HAIRSTYLE CONTINUITY: Keep a natural studio hairstyle following this hair direction (adapt naturally to the new blended head shape, without copying <Picture 1>'s exact old hair pixel layout): {{HAIR_SUMMARY}}.
<!-- snippet:hair-clue:end -->
<!-- snippet:user-extra-note:start --> ADDITIONAL USER DIRECTION: {{EXTRA_TEXT}}.<!-- snippet:user-extra-note:end -->
