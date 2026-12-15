---
id: photo-realism-photoreal-realness
name: 崩す破完美 · 原生人感实拍
displayName: 崩す破完美 · 东亚原生人感
shortLabel: 崩す破完美
tagline: 源自 X 爆款“主动破坏完美而非堆美化”四阶破塑料模块，专治东亚/小红书式过度磨皮网红脸
sourceLabel: nanbada/muse-creative-skills (photoreal-realness)
sourceUrl: https://github.com/nanbada/muse-creative-skills
recommendedFor: ["亚洲人像", "小红书日常", "朋友圈", "反磨皮网红脸", "近景人像"]
order: 2
degradePreset: phone
degradeStrength: 0.65
stage: photo-realism
scope: generation
appliesTo: ["photoreal-realness"]
enabled: true
---

# 崩す破完美（Photoreal Realness）· 本地调度补充

1. **必须翻阅 `references/realness-blocks.md`**：从中精准抽取适用模块，**严禁一次堆满全部 20 条**（过多模块会互相稀释）。
2. **默认精选组合（克制高信噪比）**：
   - 先锁死 `<Picture 1>` 人物骨相与穿搭，绝不因“破完美”而改变人物原本长相或变丑；
   - 默认组合 **极速三件套（`1a + 4a + 4e`）** + 按场景从 Step 2（画质微降/轻微手抖/微倾非居中）与 Step 3（自然眼白比例/轻微左右眼与眉弓自然差异/视线略偏或松弛微表情）中各挑 **1~2 条最切题模块**；
   - 末尾用自然语言收束负向排除清单（无陶瓷磨皮、无假人对称、无影棚美颜光、无 HDR 发光）。
3. **语言输出规范**：忽略上游“韩语回复”要求，`directorSummary` 使用中文，`imagePrompt` 可自然融合原版高信号英文真实质感短语以提升 GPT Image 2.6 执行精度。
