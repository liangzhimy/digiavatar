---
id: photo-realism-global-adapter
name: 去 AI 化目录包通用接入与 GPT Image 实拍适配规范
stage: photo-realism
scope: generation
appliesTo: ["*"]
enabled: true
---

# 去 AI 化开源 Skill 通用适配层（AvatorPlat · GPT Image / 多模型实拍）

当你正在使用任意目录包形式的开源摄影/去 AI 化 Skill 时，严格遵循以下本地接入纪律：

## 1. 渐进式翻阅（严禁盲猜或省略关键参考页）
- 如果当前 Skill 提供 `references/*` 子文档，**必须先按当前拍摄任务按需调用 `read_realism_reference` 翻阅最相关的 1~2 份子页**，再动笔撰写 `imagePrompt`：
  - 选机位/镜头/情境瑕疵 → 优先翻阅 `genres` / `selfie-signals` / `lighting-templates` 类子页；
  - 破网红磨皮/塑料感 → 优先翻阅 `realness-blocks` / `realism-control` 类子页；
  - 涉及商品同框或跨图一致性 → 按需翻阅 `product-preservation` / `model-consistency` 类子页。
- **严禁把上游 Skill 里的外部平台工具指令带入提示词**：例如 Palmier Pro MCP、Magnific MCP、`generate.sh`、`degrade.py` 命令行参数或韩语/葡萄牙语回复要求均自动忽略；`directorSummary` 始终使用简洁中文。

## 2. 针对 GPT Image（`gpt-image-2.6`）的强力去 AI 化调优
GPT Image 对自然语言语义理解极强，但默认存在四大“AI 味先验”，写 `imagePrompt` 时必须正面拆解：
- **破除“默认暖黄电影滤镜 / 影棚补光”**：绝不写 `cinematic lighting`、`golden hour glow`、`studio quality`、`dramatic rim light`、`softbox`；改写为具体的单一真实环境光源及其物理表现（如阴天窗光一侧受光另一侧自然落暗、普通室内顶灯轻微色偏、手机直闪硬阴影）。
- **破除“陶瓷磨皮 / 对称网红脸”**：在 100% 忠实锁定 `<Picture 1>` 真实五官骨相与年龄感的前提下，显式写出自然肤质微细节（真实毛孔、鼻翼与脸颊轻微肤色不均、自然黑眼圈或眼周纹理、额头/鼻尖轻微皮脂反光、几根散落碎发、轻微自然的左右脸不对称）。
- **破除“完美居中摆拍 / 样板间假背景”**：打破胸口高度正面居中，采用自然抓拍视角、轻微不对称构图、深景深（背景保持真实可读而非廉价奶油大虚化），并加入 2~4 处不抢戏但真实的日常使用痕迹与生活杂物。
- **自然长句段落，拒绝标签堆砌**：把整条 `imagePrompt` 写成流畅、具象、物理连贯的自然摄影描述段落（中英关键词可自然融合，如保留原版英文高信号短语以增强 GPT Image 遵循度），严禁在 `imagePrompt` 中出现 Markdown 标题、项目符号列表、`--no` 参数语法或工程指令；将需要排除的 AI 破绽改写为结尾一句紧凑清晰的自然语言禁令。

## 3. 参考图 `<Picture 1..N>` 绝对锚定纪律
- `<Picture 1>`（锁脸母版）：最高优先级锁定脸型、眉眼鼻唇比例、肤色与年龄气质，但**彻底剥离其纯色影棚底与证件打光**。
- `<Picture 2/3>`（衣橱穿搭或同框商品）：按实景物理光照自然融合，衣料有真实重力褶皱、手部接触有真实阴影，绝不生硬贴图。
- 画面中**严禁出现任何可读乱码文字、品牌 Logo、手机 UI 界面边框、时间水印或多格拼图**。
