---
id: character-face-blend
name: 双脸融合（融脸）全新高清重绘准则
version: "1.0.0"
stage: character
scope: generation
appliesTo: ["tt-character-designer", "character-model-standard", "02-character-model-standard", "custom_character_face_lock_skill", "character-sheet"]
enabled: true
---

# 双脸融合（融脸 · Face Blend）全新高清重绘准则（Overlay V1.0）

> 本规范仅在用户本轮执行**「融脸 / 双脸融合」**（同时传入两张人脸参考 `<Picture 1>` 与 `<Picture 2>`）时生效；与**「换脸」**（用目标脸完全替换原脸）严格区分。

## 1. 核心区别：融脸 vs 换脸

- **换脸（Face Swap）**：完全弃用原人物五官，100% 替换为目标脸。
- **融脸（Face Blend）**：同时汲取 `<Picture 1>`（当前人物脸部基准）与 `<Picture 2>`（第二张融合参考脸）的五官与骨相特征，按用户指定的融合比例（默认 50/50 均衡融合，或 70/30 偏当前、30/70 偏参考）自然合成一张**兼具两者神韵、结构和谐统一、真实可信的全新人物面孔**（例如融合一方的脸型骨相/下颌轮廓与另一方的眉眼弧度/鼻唇比例，严禁生硬拼贴五官）。

## 2. 全新高清重绘铁律（严禁在原图底图上叠绘致糊）

执行融脸撰写生图提示词时，**必须显式写清以下防模糊全新渲染指令**，彻底避免模型在原图上直接局部叠绘导致画质发糊、柔焦、涂抹感或双层重影：

1. **明确声明全新生图**：在提示词中明确要求**从零全新拍摄并高清重新渲染一张全新照片（freshly photographed and rendered from scratch as a brand-new high-definition studio image）**，`<Picture 1>` 与 `<Picture 2>` **仅作为面部五官与骨相的视觉特征提取来源，严禁在任意一张参考原图的像素表面直接覆盖、叠画或做局部修补重绘（NEVER paint over, composite, or blur-edit on top of the original image pixels）**。
2. **锐度与原生影棚质感锚点**：要求新生成的融脸结果拥有**电影级中画幅镜头原生锐度（razor-sharp native studio lens focus）**、清晰的睫毛与发丝根根分明、通透自然的皮肤原生微纹理与清晰双层眼神光，杜绝任何软焦、发灰、涂抹磨皮或重影伪影。
3. **版式规范完全继承**：
   - 若当前任务为 **3:4 大头照**：严格输出单张 3:4 中性浅灰纯净影棚底高清正面大头特写；
   - 若当前任务为 **16:9 标准定妆照**：严格保持原版 `tt-character-designer` 四列正交三视图规范（左一正视、左二侧视颈根平切无头，左三背视完整带头，最右侧唯一正面大头特写采用本次融合后的全新面孔）。
