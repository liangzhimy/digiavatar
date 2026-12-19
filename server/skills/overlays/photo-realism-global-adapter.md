---
id: photo-realism-global-adapter
name: 去 AI 化目录包通用接入与真机实拍物理光学适配规范
stage: photo-realism
scope: generation
appliesTo: ["*"]
enabled: true
---

# 真人实拍级去 AI 化通用适配层（AvatorPlat · GPT Image 2.5/2.6 & 多模型实拍）

当你正在为写实个人 IP 撰写场景写真 `imagePrompt` 时，严格遵守以下经实测验证的**真实手机/相机物理光学架构**。目标不是“像精修摄影棚大片”，而是**让成片与真人在真实生活场景下拿 iPhone / 便携相机随手拍出来的原图完全无法分辨**。

## 1. 渐进式翻阅（严禁盲猜或省略关键参考页）
- 如果当前 Skill 提供 `references/*` 子文档，**先按当前拍摄任务按需调用 `read_realism_reference` 翻阅最相关的 1~2 份子页**，再动笔撰写 `imagePrompt`：
  - 选机位/镜头/情境瑕疵 → 翻阅 `genres` / `selfie-signals` / `lighting-templates` 类子页；
  - 破网红磨皮/塑料感 → 翻阅 `realness-blocks` / `realism-control` 类子页；
  - 涉及商品同框或跨图一致性 → 按需翻阅 `product-preservation` / `model-consistency` 类子页。
- **严禁把上游 Skill 里的外部平台工具指令带入提示词**：如 Palmier Pro MCP、Magnific MCP、`generate.sh`、`degrade.py` 命令行参数或韩语/葡萄牙语回复要求均自动忽略；前端展示字段（`directorSummary` / `shotTitle` / `sceneDetail` / `poseAndMood`）始终使用简洁自然中文。

## 2. GPT Image 2.5/2.6 黄金 5-Slot 英文实拍结构（核心提真杠杆）
实测表明：GPT Image 2.5 / 2.6（Sunburst / Flare）对**英文 5-Slot 分段物理摄影结构**的遵循度、真实皮肤光学质感与锁脸还原度远超冗长中文说明书。当当前 IP 属于写实画风时，**`imagePrompt` 必须使用清晰的英文 5-Slot 结构**（保留 `<Picture 1..N>` 标签原样）：

```text
Scene: <真实具体地点、时段天气、墙面/地面/玻璃等实际材质 + 3~5 处没人会刻意摆拍的日常细节/生活杂物>
Subject: <以 <Picture 1> 精准锁定人物脸型、五官骨相、标志性小痣/眉型与年龄；真实普通日常身材比例；正在发生的自然松弛生活动作、非摆拍视线方向与真实日常穿搭材质褶皱>
Important Details: <谁在什么位置用什么真实设备拍摄（如 iPhone 16 Pro 24mm/26mm main rear camera）、距离与机位角度、深景深全清晰光学、单一真实物理光源及其硬影/高光/冷暖色温交互、真实未磨皮肤质微细节、真机清透动态范围（crisp true blacks, clean bright highlights）>
Use Case: <将成像媒介陈述为客观事实，例如 Candid everyday real-life photo straight from a personal smartphone camera roll.>
Constraints: <仅在此槽位列出紧凑硬约束：Single full {aspectRatio} photo. 严格锁脸 <Picture 1> 并彻底剥离其素色背景与均匀影棚光；以及需排除的 AI 破绽>
```

## 3. 消除 AI 味的六大物理光学铁律（每条必须落进 5-Slot）

1. **真实手机 24mm–26mm 透视与深景深（打破 85mm 棚拍站桩与假奶油虚化）**
   - 日常自媒体/小红书实拍 90% 是朋友站立略俯拍（~10–15°）、平视微倾 1–2°、对桌近景或 2–3 米外随手全身抓拍；人物自然融入空间（通常占画面高度 45%–60%，头顶留出真实建筑/天空/天花板空间，底部留出真实桌面或路面），绝不强塞满屏正中。
   - 明确写出**自然深景深（deep smartphone depth of field keeping subject, foreground, and background naturally sharp without artificial portrait blur）**，让砖墙、衣架、窗框、远处路人保持真实相机光学层次，而非 AI 廉价扣图虚化。
2. **单一强物理方向光 + 真实冷暖色温反差 + 通透纯黑与清亮高光**
   - 严禁使用 `cinematic lighting`、`golden hour glow`、`studio quality`、`dramatic rim light`、`softbox`、`ethereal`、`flawless`、`8K` 等催生塑料渲染的空洞增效词。
   - 必须写出**光线的具体物理行为**：
     - 阴天室内窗光：冷白漫射窗光照亮人物一侧脸颊与衣物，另一侧自然落入室内软阴影；
     - 午后/傍晚斜阳：低角度硬日光在砖墙/地面切出清晰斜影与暖橙光斑，人物处于冷蓝灰自然阴影中，仅一缕阳光真实擦亮发丝边缘或肩头；
     - 夜晚室内/街头直闪：iPhone 机顶 LED 直闪直接打亮人物脸颊/鼻梁/衣物纹理（带轻微真实皮脂反光），在身后门墙投下锐利硬影，背景迅速衰减入深邃夜暗并带自然高感颗粒；
     - 店铺/咖啡馆室内灯：顶灯条形光或暖吊灯在发顶、下颌、衣褶与桌面投下自然顶光投影。
   - **严禁把画面写灰写闷**：始终保留真实手机原相机的清透动态范围（`crisp true blacks, clean bright highlights, authentic straight-out-of-iPhone optical clarity`），绝不要灰蒙蒙的低对比复古滤镜感！
3. **既真实又好看（反蜡像磨皮，也反刻意画丑）**
   - 真实好看的博主原相机照片，人物依然自然清爽有精气神，绝不需要刻意加夸张皱纹或脏污；真正让肉眼认定是“真人”的是：**微细自然毛孔（fine pores across cheeks and nose）、眼下细微自然褶纹、鼻翼轻微自然血色微差、光线照射处一点真实皮脂微光泽、头顶/耳边自然散落的碎绒毛、真实唇纹而非厚重雾面涂层、真实日常普通身材比例（杜绝 AI 夸张沙漏模型身材）**。
4. **动作即抓拍瞬间，彻底消灭“AI 摆拍与僵硬直视”**
   - 每一张必须赋予一个正在发生的小动作与松弛视线：低头看地面浅笑、侧眸望向窗外、托腮靠桌聊天、顺手把碎发别到耳后、迈步回眸半笑、手插外套兜停步、端杯停在半空等。
   - **严禁安排**：正脸直视镜头的标准模特假笑、走秀站桩、以及 AI 最容易穿帮的**“五指僵硬张开挥手打招呼”**或复杂手指交叉。
5. **真实生活环境信息密度（3–5 处“没人会为拍照摆放”的细节）**
   - 室内：墙面电灯开关、踢脚线插座、白色手机充电线、带冷凝水珠的冰饮杯、啃了一半的牛角包、沙发上随意扣放的黑色手机、半开的衣橱或折叠毛巾、带反光的磨砂玻璃窗。
   - 街头/户外：拴在铁柱上的折叠单车、褪色斑马线、路边绿色垃圾桶、远处各自忙碌的普通路人背影、湿润路面反射的红白车灯、地面斑驳树影、微皱的牛皮纸袋或旧帆布鞋。
6. **防粉红大象效应（Positive Framing + 集中收口 Constraints）**
   - 在 `Scene` / `Subject` / `Important Details` / `Use Case` 四个正向槽位中**只描述物理事实，不反复提及“不要证件照、不要影棚、不要磨皮”**（防止反向激活这些词权重）。
   - 将所有必须禁止的 AI 破绽统一、紧凑地收口在第五槽位 `Constraints:` 中，例如：
     `Single full {aspectRatio} photo. Strictly preserve exact facial identity of <Picture 1> while completely discarding its plain backdrop and even studio light. No hazy faded filter, no waxy airbrushed skin, no studio beauty fill light, no exaggerated model proportions, no artificial bokeh, no watermarks, no corner star icon, no readable text or brand logos.`

## 4. 参考图 `<Picture 1..N>` 精准绑定纪律
- `<Picture 1>`（锁脸母版）：最高优先级锁定人物脸型、眉眼鼻唇比例、年龄感与标志性面部特征（如眉型、小痣）；完全融入新场景物理光影，不继承原素色底与棚拍平光。
- `<Picture 2/3>`（衣橱穿搭或同框商品）：按实景物理光照自然融合，衣料具备真实重力褶皱与缝线纹理，手持商品明确五指自然握姿与真实透光/接触阴影，绝不遮挡人物五官。
- 严禁引用超出 `referenceSlots` 实际数量的 `<Picture N>`。
