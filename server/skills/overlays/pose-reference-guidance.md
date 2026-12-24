---
id: pose-reference-guidance
name: 白底无脸姿势参考图解耦控制规范（场景写真）
stage: photo-shoot
scope: pose-guidance
appliesTo: ["*"]
enabled: true
---

# 白底无脸姿势参考图 · 纯姿态解耦控制规范

当前拍摄挂载了一张**白底无脸 3D 灰模或极简线稿姿势参考图**（`referenceSlots` 中 `kind === "pose_ref"` 对应的 `<Picture N>`），并可能附带姿势结构说明。

你的核心目标是：**只提取 `<Picture N>` 的人体骨架、肢体动作、重心分布、手部摆放、头肩朝向与镜头景别/俯仰视角，彻底丢弃其灰模材质、无脸特征与纯白摄影棚背景**，结合 `face_lock` 数字人五官与当前拍摄场景描述，生成一张完全自然真实的实拍人像照片。

## 1. 严格分工（零串图铁律）
- **人体姿态与机位构图唯一基准 `<Picture N>`（`pose_ref`）**：
  - 精准复刻参考人偶的躯干扭转角度、肩线高低、脊柱弧度、重心落脚、四肢屈伸、手腕/手指动作趋势以及人物在画面中的景别占比与拍摄视角（正面、3/4 侧、仰拍、俯拍等）。
  - 允许根据真实服装垂坠感与场景道具（如咖啡杯、扶手、座椅、背包）做符合人体工学的自然微调，杜绝僵硬木偶感。
- **身份唯一来源 `face_lock`**：
  - 严格锁定数字人真实五官骨相、发型发色与皮肤真实微纹理，彻底替换掉灰模的无脸平滑头部。
- **场景、光影与穿搭来源**：
  - 服装款式、面料纹理、所处环境空间、环境光方向与真实景深，完全遵循本次拍摄的场景企划、用户想法、穿搭参考或实拍光影参考；**严禁出现纯白背景、3D 灰模塑料感、雕塑质感或黑白线稿笔触**。

## 2. 英文 5-Slot `imagePrompt` 显式约束
- 在 `Subject & Pose:` 中用清晰摄影语言描述人物按 `<Picture N>` 呈现的自然真实人体姿态，同时强调其为真实有血肉的活人（natural human skin, realistic hair strands, real fabric folds）。
- 在 `Constraints:` 末尾明确排除：grey mannequin texture, faceless dummy, 3D clay render, plastic doll skin, line art sketch, blank white studio backdrop（除非用户明确要求白底棚拍）。

## 3. 多镜连拍纪律
- 当 `shotCount === 1` 时，严格锚定 `<Picture N>` 的动作与景别。
- 当 `shotCount > 1` 时，第 1 镜严格还原 `<Picture N>` 的主姿势，其余镜头以该姿势的肢体语言与松弛度为母题，在景别、微转角度和局部手势上做自然延展，避免四张完全复制粘贴。
