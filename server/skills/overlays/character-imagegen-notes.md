---
id: character-imagegen-notes
name: 人物标准资产图与锁脸母版生图几何适配补充
version: "2.2.0"
stage: character
scope: generation
appliesTo: ["tt-character-designer", "character-model-standard", "02-character-model-standard", "custom_character_face_lock_skill"]
enabled: true
---

# 人物标准资产图与锁脸母版 · 扩散生图几何适配补充（Overlay V2.2）

> 本文件作为外带补充层（Overlay）挂载于上游只读原版 `tt-character-designer`（及旧版 `character-model-standard` / `custom_character_face_lock_skill`）之后，零修改原版 `SKILL.md` 业务正文，专门约束扩散生图模型在空间分区、颈根切口留白、跨列等高对齐、有底图局部修改与参考图作用域上的确定性几何描述。

## 1. 适用任务 A：3:4 竖版单张正面头部特写（锁脸母版）

- **画幅与纯净影棚底**：3:4 竖版，统一中性浅灰色纯净专业影棚背景；单张人物正面锁骨及上胸口以上大脸近景肖像（严禁排布全身照、三视图或分格拼图）。
- **头顶留白与构图完整**：头顶上方保留适度浅灰影棚背景余量，完整露出头顶发际线、完整额头、全脸五官与极简素色基础内搭领口（不加夸张高领披风或遮挡下颌线的繁复配饰）。
- **辨识度与影棚质感**：明确写出真实国家地域与族裔肤色、准确视觉年龄感、短剧影视级美感方向、2～3 个可观察面部骨相辨识锚点与清澈灵动眼神光；采用柔和立体的商业棚拍人像光影与通透健康自然肌肤质感（保留细腻自然微纹理与清晰亮泽发丝，避免扁平灰暗证件照平光或过度放大粗大毛孔/法令纹显老显糙，亦避免假面过曝磨皮），无偏色斑驳、无文字水印。

## 2. 适用任务 B：16:9（1920×1080）横版标准人物资产图（左三视 + 右唯一正面头特）

撰写 16:9 标准人物资产图提示词时，篇幅须保持在 **420～620 字**（切勿为压缩字数而省略双语四列标记或无头几何硬锚点！），并严格按以下 **①→②→③→④→⑤ 从左至右四列结构**撰写（实测中英双语四列结构锚点 `[Column 1..4]` + `NO HEAD, NO FACE, NO CHIN, NO HAIR` 可显著提升 `gpt-image-2.6` 无头遵循率；严禁把右侧头特堆在句首，严禁简写成“左一正面站立”，严禁使用“无头立裁”，严禁出现“未说明/不作具体设定/UNKNOWN”）：

1. **① 全图画幅、纯净中性浅灰底、双语头数与正交 1:1 等大高度总锁、真实头身比**：
   - 开头明确写出：`16:9（1920×1080）横版标准人物资产图，纯净中性浅灰影棚背景（#B8BAC0），真人电影级自然影棚光影摄影。STRICT 4-COLUMN ORTHOGRAPHIC 1:1 SCALE LAYOUT WITH ONLY 2 HEADS IN THE ENTIRE IMAGE（全图仅有左三背面1个头颅和最右侧1张正面大头特写；左一与左二绝对无头；左一、左二、左三为同一人物的1:1正交等大三视图，三列肩峰线、腰线、手腕与鞋底严格处于同一水平直线上，左一左二因无头必须比左三整体矮整整一个头的高度，严禁把无头正侧躯干放大拉高！NEVER enlarge or scale up headless Columns 1 & 2 to match Column 3's height!）。`
   - **真实年龄、体型与卡带头身比**：
     - **儿童角色**：符合儿童真实年龄段的自然头身解剖比例（严禁成人化拉长）；
     - **丰满 / 壮硕 / 孕期等特殊体型角色**：严格保留角色真实肩胸腰腹臀体量与约 7.5 头身自然真人比例（严禁缩腰瘦身拉长；注意“圆润下颌 / 圆润杏眼 / 珍珠圆润”等五官饰品词属面部与配饰细节，不误判为丰满体型）；
     - **常规青年与成年角色**：默认 `tt-character-designer` 采用 **7.5～8 头身自然匀称真人电影演员比例**（严禁纵向拉伸成十头身畸形高挑比例）；仅当显式选用 `character-model-standard` 时采用 **挺拔协调的九头身欧美时尚模特比例**（跨卡带改写时清除旧卡带残留的冲突头身比词）。

2. **② 左一列与左二列（必须使用双语列标记 + 显式无头与 1:1 等大顶边空白硬锚点）**：
   - 紧接第 ① 步之后分两列明确写清：
     - **`[Column 1 · 左一正面颈根平切无头全身像 / HEADLESS FRONT FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMN 3 — flat neck cut strictly level with Column 3's nape base (~20% below top edge), leaving a tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Column 3（切口正上方留整整一个头高的纯净浅灰背景留白，严禁向上拉高放大躯干），完整露出无遮挡领口与双肩。`**
     - **`[Column 2 · 左二90°侧面颈根平切无头全身像 / HEADLESS 90° SIDE PROFILE FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMNS 1 & 3 — flat neck cut strictly level with Column 1 and Column 3's nape base (~20% below top edge), leaving the exact same tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Columns 1 & 3（两列无头全身像总高度比左三带头背视矮整整一个头的高度，严禁向上拉高放大躯干），完整露出侧领与肩线，肩颈后无任何残留发丝或头纱。`**
   - 若有披肩长发、头纱、帽饰或连帽，切口上方与肩颈处严禁画头纱、帽饰或垂落发丝（连帽自然垂放后背），明确它们**仅完整呈现于 `[Column 3]` 与 `[Column 4]`**。

3. **③ 左三列（唯一完整带头全身背影）与三列正交等大水平对齐**：
   - 写清：**`[Column 3 · 左三背面带头全身像 / BACK FULL-BODY WITH COMPLETE HEAD, TALLEST OF LEFT 3 COLUMNS]：唯一保留完整头部的全身像，ONLY column whose head rises ~1 full head-height ABOVE Columns 1 & 2's neck cuts (nape base strictly level with Columns 1 & 2's cuts, top of head near ~4%–6% from top edge)，完整呈现后脑与[具体背面发型轮廓与位置]`**（若为披肩长发/头纱或 CH07 兽耳/角，明确仅在此左三背视列与最右侧特写区完整呈现；尾部特征在侧视与背视自然露出）。
   - 写清：`ORTHOGRAPHIC ALIGNMENT LOCK: all 3 left columns share identical 1:1 torso/leg scale, horizontal shoulder line, horizontal waist line, horizontal wrist level, and flat floor line for shoe soles（三列人体躯干 1:1 等大缩放，双手自然下垂，三列的肩峰线、自然腰线与鞋底严格处于同一条水平直线上，双脚同踩一条水平地面线）。`

4. **④ 三列统一穿着的具体合身服饰与完整鞋履（含外部服装参考图逐层实写零脑补铁律）**：
   - 在前三列几何锚定完毕后，集中写清三列统一穿着的具体服装廓形、自然解剖腰线、领口门襟、面料克重肌理、配色及完整露出的配套鞋履。
   - **当本轮传入外部服装参考图 `<Picture k>`（及配套视觉拆解清单）时**：
     - 必须 **100% 忠实还原 `<Picture k>` 的真实逐层穿着结构**：写清外套肩线廓形（宽松落肩或合肩挺括）、真实领型（平驳领/戗驳领/亮缎披肩领/超大披肩翻领等）、真实门襟（金属拉链或具体单/双排扣）、**从外到内每一层真实内搭叠穿单品**（如深色衬衫、拉链门襟马甲、红蓝黑满印撞色衬衫、开衫+白衬衫+黑高领打底多层叠穿等）、腰带与金属扣头、真实裤型（高腰双褶超阔腿裤或修身直筒裤）及鞋履；
     - **零刻板印象脑补**：若 `<Picture k>` 原图无领带、无领结、无马甲或并非白衬衫，必须在文中如实写明“无领带、无领结”及真实内搭颜色花纹，**绝对禁止凭西装/礼服刻板印象擅自脑补白色正装衬衫、领带、蝴蝶领结、五粒扣传统西装马甲或单件白圆领衫**（错误的脑补文字会强行覆盖生图模型的参考图像素！）；
     - **强制尖括号 `<Picture k>` 槽位绑定**：正文中必须显式写出带尖括号的 `<Picture k>`（严禁漏写 `<Picture k>` 或简写为无尖括号的 `Picture 2 / 参考图2 / 服装参考图`），明确声明“仅借用 `<Picture k>` 的整套服装廓形、全部内搭叠穿层次、领襟门襟、面料花纹、裤型腰带与鞋履配色，严格排除其模特人头、脸型身材与背景”。

5. **⑤ 最右侧唯一大幅高清正面人像大特写与 `<Picture 1>` 作用域与肤色保真锁定**：
   - 最后写清：**`[Column 4 · 最右侧唯一大幅高清正面人像特写 / ONLY FRONTAL FACE CLOSE-UP]：正对镜头平视，呈现与左三一致的同款衣领与正面发型`**（若本轮为换装，明确 `[Column 4]` 露出的外套领片、全部内搭领口层次与颜色花纹必须与 `[Column 1..3]` 及 `<Picture k>` 100% 同款同色一致，严禁残留任何旧造型领带或旧白衬衫领）；
   - 若本轮传入 `<Picture 1>` 已定稿正面头特锁脸母版，必须在此处声明：**`<Picture 1> 已定稿正面头特的面部五官骨相、原始自然肤色深浅与明暗立体光影仅作用于最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2）`**（`<Picture 1>` 全文只在此处清晰绑定 1 次，绝不在句首重复双写，绝不把外部服装图 `<Picture k>` 归入面部五官依据，不沿用 `<Picture 1>` 的素领或单人构图）；
   - **防多次换装代际模糊、逐代泛白与质感保真铁律**：无论当前为该角色第几次换装或第几套造型，`[Column 4]` 右侧正面大头特写必须**直接对照 `<Picture 1>` 原始高清 3:4 定妆大头照母版重新高锐度渲染清亮瞳孔眼神光、纤长睫毛发丝、颧骨/鼻梁/眼窝柔和立体影棚光影、原始自然肤色深浅冷暖与通透健康肌肤微质感**，严禁受任何历史全身图小脸或反复重绘像素影响而出现面部发糊、软焦涂抹、整体提亮泛白、死灰平光或塑料感过曝磨皮，无文字水印。

### 正向结构句式参考（仅参考段落顺序与双语四列锚点密度，人物与服装按当轮实际设定填写）

> `16:9（1920×1080）横版标准人物资产图，纯净中性浅灰影棚背景（#B8BAC0），真人电影级自然影棚光影摄影。STRICT 4-COLUMN ORTHOGRAPHIC 1:1 SCALE LAYOUT WITH ONLY 2 HEADS IN THE ENTIRE IMAGE（全图仅有左三背面1个头颅和最右侧1张正面大头特写；左一与左二绝对无头；左一、左二、左三1:1正交等大，肩峰线、腰线、手腕与鞋底严格水平对齐，严禁把无头正侧躯干放大拉高！NEVER enlarge or scale up headless Columns 1 & 2 to match Column 3's height!）。角色[姓名]，[年龄性别]，7.5～8头身自然匀称电影演员比例。`
> `[Column 1 · 左一正面颈根平切无头全身像 / HEADLESS FRONT FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMN 3 — flat neck cut strictly level with Column 3's nape base (~20% below top edge), leaving a tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Column 3，完整露出无遮挡领口与双肩。`
> `[Column 2 · 左二90°侧面颈根平切无头全身像 / HEADLESS 90° SIDE PROFILE FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMNS 1 & 3 — flat neck cut strictly level with Column 1 and Column 3's nape base (~20% below top edge), leaving the exact same tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Columns 1 & 3（两列无头全身像总高度比左三带头背视矮整整一个头的高度），完整露出侧领与肩线。`
> `[Column 3 · 左三背面带头全身像 / BACK FULL-BODY WITH COMPLETE HEAD, TALLEST OF LEFT 3 COLUMNS]：唯一保留完整头部的全身像，ONLY column whose head rises ~1 full head-height ABOVE Columns 1 & 2's neck cuts (nape base strictly level with Columns 1 & 2's cuts, top of head near ~4%–6% from top edge)，完整呈现后脑与[背面发型轮廓层次]。ORTHOGRAPHIC ALIGNMENT LOCK: all 3 left columns share identical 1:1 torso/leg scale, horizontal shoulder line, horizontal waist line, horizontal wrist level, and flat floor line for shoe soles（三列躯干1:1等大，双手自然下垂，肩峰线、自然腰线与鞋底严格水平对齐，双脚同踩一条地面线）。`
> `三列统一穿[严格对应 <Picture 2>（若有外部服装参考图时必写精确槽位号）的真实外套廓形领型门襟、从外到内每一层内搭颜色材质图案、是否无领带/无领结、腰带裤型]，配[具体配套鞋履款式颜色]，鞋履完整；仅借用 <Picture 2> 的整套服装廓形、全部内搭层次、面料花纹与鞋履配色，严格排除其模特人头、身材比例与背景。`
> `[Column 4 · 最右侧唯一大幅高清正面人像特写 / ONLY FRONTAL FACE CLOSE-UP]：正对镜头平视，露出与左三及 <Picture 2> 完全同款的外套领口与内搭层次并呈正面发型；<Picture 1> 已定稿正面头特的面部五官骨相、原始自然肤色深浅与明暗立体光影仅作用于最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2），保持[具体脸型骨相与眉眼神情]，呈现柔和立体影棚光影、清亮眼神光、通透健康自然肌肤质感与清晰发丝，严禁整体提亮泛白、塑料感过曝磨皮或发糊，无文字水印。`

## 3. 有底图局部修改（I-03 精修台勾选历史三视图时）

当本轮同时传入角色 3:4 定妆大头照与**历史三视图底图**（以及可选的外部发型/服装参考图）进行局部精修时，**严禁**照抄简略改图口令或丢掉四列几何描述；仍须完整遵循第 2 节的双语 `[Column 1..4]` 四列结构与 1:1 正交等高锁，并额外严格遵守以下 5 条局部修改纪律：

1. **左一、左二无头空白与三列 1:1 正交等高底线永不放松**：无论本轮改发型、改服装还是改眼睛，都必须完整写出 `[Column 1]` 与 `[Column 2]` 的 `HEADLESS / ONE FULL HEAD SHORTER THAN COLUMN 3 / NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil`、`SAME 1:1 BODY SCALE` 与顶边约 20% 纯浅灰空白，绝不因外部发型/服装参考图带有模特人头而在左一、左二补出头或发丝，也绝不把无头左一左二拉高放大到与左三等高。
2. **换发型作用域（强制解除 `<Picture 1>` 旧发型锁定，并同步重绘 `[Column 3]` 背面与 `[Column 4]` 正面！）**：
   - **关键防回弹铁律（解除 `<Picture 1>` 旧发粘连）**：本轮只要导演指令更换发型/发色，`<Picture 1>`（3:4 定妆大头照）**仅提供面部五官骨相、眼鼻唇与原始自然肤色光影，严禁沿用 `<Picture 1>` 原有的旧头发/旧发型/旧发长/旧发色**！必须在 `[Column 4]` 中显式写出双语强制替换指令：`COMPLETELY DISCARD AND REPLACE the old hairstyle, hair length and hair color from <Picture 1> (keep ONLY facial bone structure, eyes, nose, lips and natural skin tone from <Picture 1>)`，并明确写出新旧发型的结构反差（如将旧长发/耳后垂发彻底剪短至露耳收净，或将露额后梳改为额前碎盖）；
   - **外部发型参考图最高优先级绑定 & 纯文字创意换发全面重绘**：若本轮挂载了外部发型参考图（如假发/发模图，系统已优先排在 `<Picture 2>`），必须在 `[Column 3]` 与 `[Column 4]` 中均明确绑定该图作为**唯一目标发型轮廓、发长、发丝走向与发色来源**（同时排除该图的石膏人头、模特脸型五官、服装与背景）；若本轮为**纯文字创意换发**（无外部发型图，如“换个年轻特别的发型”），必须放开发型轮廓与发长发色改动权限，将导演要求具体展开为精确的新发型轮廓、发长、分缝刘海、层次蓬松度、发尾走向与发色，同样在 `[Column 3]` 与 `[Column 4]` 彻底覆盖旧发型。
   - **关键防粘贴细则（重绘 `[Column 3]` 背面新发型）**：在 `[Column 3]` 段必须明确写出新发型的**背面高度、发长与后颈轮廓变化**（例如：`REDRAW Column 3 back-view hair to match the new short slicked-back hairstyle / high bun with clean tapered nape, completely replacing the old hair from the historical base`），绝不可只笼统写“展示后脑层次”导致模型直接照搬历史底图旧发型！
   - `[Column 1]` 与 `[Column 2]` 继续保持颈根平切无头与上方浅灰空白；三列服装、鞋履、身材比例完整延续历史左侧三视服饰参考图（按本轮实际 `<Picture N>` 槽位绑定）。
3. **换服装作用域**：
   - 明确写清**`[Column 1]` 正面、`[Column 2]` 侧面、`[Column 3]` 背面的全身服饰与配套鞋履，以及 `[Column 4]` 最右侧正面大头特写露出的衣领/肩带全部同步更换为目标服装**（彻底清除任何旧服装残留）；
   - `[Column 4]` 的脸部五官骨相、瞳孔神采与皮肤微肌理必须 **100% 直接锁定 `<Picture 1>` 原始 3:4 高清定妆大头照母版全新高锐度渲染**（绝不沿用或复制任何旧三视图里的低清旧脸），`[Column 3]` 的背面发型与目标设定保持一致。
4. **面部颜值升级 / 减龄 / 妆容气质优化与换眼睛作用域**：
   - 明确写清**颜值精修、减龄、妆容气质提升或眼睛/眼神神情调整均作用于 `[Column 4]` 最右侧唯一正面大头特写区（或 3:4 锁脸母版单人正脸）**；
   - **纯文字审美美化权限放开**：当导演要求“漂亮一点 / 更精致 / 显年轻 / 更有绿茶感 / 优化妆容气质”等纯文字面部升级时，`<Picture 1>` 仅作为基本人物身份辨识锚点，**必须放开五官精致度、眼眸神采、下颌线紧致度、通透肤质光影与精致妆容的优化权限，严禁同时写死“100%锁死原五官瑕疵或老态”**；
   - 16:9 三视图场景下，`[Column 1]` 与 `[Column 2]` 继续保持颈根平切无头与上方浅灰空白完全不受影响，未要求修改的发型及三列全身服装鞋履完整延续历史三视图底图 `<Picture 2>`。
5. **每张参考图只借用它负责的那一部分（职责严格隔离，必须逐一写明排除项）**：
   - **3:4 定妆大头照**（通常为 `<Picture 1>`）：其面部五官骨相、原始自然肤色深浅、冷暖色温、锐利眉眼睫毛与清晰通透肌肤质感**仅作用于 `[Column 4]` 最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2）**，不沿用其素领与单人构图；**若本轮为颜值美化/减龄/妆容气质精修任务，仅保留其基本人物身份辨识度并放开五官精致度、神态与妆容优化权限；若本轮为换发型任务，必须同时声明彻底丢弃并替换 `<Picture 1>` 原有的旧发型与旧发色**；严禁整体提亮泛白、洗平立体光影、软焦发糊或塑料感过曝磨皮；
   - **历史左侧三视服饰与体型参考图**（常规局部修改为 `<Picture 2>`，带外部发型图换发型时为 `<Picture 3>`）：后端已在送图前自动裁除该图右侧旧正面脸部，仅保留左侧三列服装、鞋履与人体尺度；仅作为 16:9 左三列服饰/鞋履、人体尺度及**所有未要求修改部位**的延续基准，严禁从该图继承低清脸部模糊感、偏白旧曝光或（换发型时的）背面旧发型；
   - **外部发型参考图**（换发型时优先置于 `<Picture 2>`）：必须在提示词中明确写出**作为本轮 `[Column 3]` 背面与 `[Column 4]` 正面的唯一目标发型轮廓、发长、发髻高度、层次、发色与发丝走势来源，强制覆盖 `<Picture 1>` 与历史底图旧发型；严格排除其石膏人头、模特脸型五官、服装与背景**；
   - **外部服装参考图**（按本轮实际 `<Picture N>` 槽位绑定）：必须在提示词中明确写出**仅借用该图的服装廓形、领口结构、面料材质与配色，严格排除其模特人头、脸型身材与背景**。

## 4. 适用任务 C：特殊形态豁免边界

- **关联群演合照（extras）**：16:9 横版浅灰纯净背景群演全身合照，写清群演人数、各自族裔骨相、年龄体型反差与具体服装鞋履，不套用单人截颈三视图。
- **纯动物形态角色（CH07）**：保持完整动物头身四肢自然结构与多角度展示，不使用人类脖颈截断、人类头身比或人类鞋履。
- **3:4 独立无头模特架纯服装卡**：由 `tt-costume-designer` 单出正面无头服装模特架展示整套服饰与鞋履，不排布人物三视或右侧人脸特写。

## 5. 适用任务 D：有外部服装参考图的 0-LLM 原图像素直通协议（Direct Garment Reference Clone）

当导演在精修台直接提供外部目标服装参考图（`<Picture 2>` 等）执行整套换装时，为彻底消除文本大模型转译衣服带来的幻觉覆盖与耗时等待，宿主直接加载下方磁盘标准几何与像素复刻协议送入多参考图生图引擎（`/images/edits`），由生图引擎直接读取服装参考图像素完成 1:1 换装：

<!-- template:direct-outfit-swap-16x9:start -->
16:9（1920×1080）横版标准人物资产图，纯净中性浅灰影棚背景（#B8BAC0），真人电影级自然影棚光影摄影。STRICT 4-COLUMN ORTHOGRAPHIC 1:1 SCALE LAYOUT WITH ONLY 2 HEADS IN THE ENTIRE IMAGE（全图仅有左三背面1个头颅和最右侧1张正面大头特写；左一与左二绝对无头；左一、左二、左三为同一人物的1:1正交等大三视图，三列肩峰线、腰线、手腕与鞋底严格处于同一水平直线上，左一左二因无头必须比左三整体矮整整一个头的高度，严禁把无头正侧躯干放大拉高！NEVER enlarge or scale up headless Columns 1 & 2 to match Column 3's height!）。角色 {{CHARACTER_NAME}}，{{BODY_ANCHOR}}，{{HEAD_BODY_RATIO}}。
[Column 1 · 左一正面颈根平切无头全身像 / HEADLESS FRONT FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMN 3 — flat neck cut strictly level with Column 3's nape base (~20% below top edge), leaving a tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Column 3（切口正上方留整整一个头高的纯净浅灰背景留白，严禁向上拉高放大躯干），完整露出无遮挡领口与双肩。
[Column 2 · 左二90°侧面颈根平切无头全身像 / HEADLESS 90° SIDE PROFILE FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMNS 1 & 3 — flat neck cut strictly level with Column 1 and Column 3's nape base (~20% below top edge), leaving the exact same tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Columns 1 & 3（无头全身像总高度比左三带头背视矮整整一个头的高度，严禁向上拉高放大躯干），完整露出侧领与肩线，肩颈后无任何残留发丝或头纱。
[Column 3 · 左三背面带头全身像 / BACK FULL-BODY WITH COMPLETE HEAD, TALLEST OF LEFT 3 COLUMNS]：唯一保留完整头部的全身像，ONLY column whose head rises ~1 full head-height ABOVE Columns 1 & 2's neck cuts (nape base strictly level with Columns 1 & 2's cuts, top of head near ~4%–6% from top edge)，完整呈现后脑与{{HAIR_ANCHOR}}。ORTHOGRAPHIC ALIGNMENT LOCK: all 3 left columns share identical 1:1 torso/leg scale, horizontal shoulder line, horizontal waist line, horizontal wrist level, and flat floor line for shoe soles（三列人体躯干1:1等大缩放，真实自然人类肤色双手自然下垂，肩峰线、自然腰线与鞋底严格水平对齐，双脚同踩一条水平地面线，无展示底座）。
[1:1 EXACT GARMENT CLONE FROM {{OUTFIT_SLOT_TAG}}]：左一正面、左二侧面、左三背面三列全身服饰与鞋履，以及最右侧正面大头特写露出的外套领口与全部内搭领口层次，必须 100% 像素级严格复刻 {{OUTFIT_SLOT_TAG}}（「{{OUTFIT_TITLE}}」）图像中的整套真实穿搭——原样保留 {{OUTFIT_SLOT_TAG}} 的外套廓形松紧度、肩线与领型结构（含内外领片颜色）、门襟拉链或纽扣排布、面料织纹/条纹/光泽、从外到内每一层真实可见内搭单品的颜色/领型/满印图案/高领或马甲叠穿关系、领口颈饰有无（{{OUTFIT_SLOT_TAG}} 有领带或领结则同款花纹还原，{{OUTFIT_SLOT_TAG}} 无领带无领结则严禁凭空添加领带或蝴蝶领结，严禁将深色或印花衬衫改成白衬衫！）、腰带与金属扣头、裤型宽窄褶裥及鞋履款式；严格排除 {{OUTFIT_SLOT_TAG}} 的石膏/塑料模特颈柱、模特头脸五官、白色塑料假手、黑色展示底座与原背景。{{USER_EXTRA_NOTE}}
[Column 4 · 最右侧唯一大幅高清正面人像特写 / ONLY FRONTAL FACE CLOSE-UP]：正对镜头平视，呈现{{HAIR_ANCHOR}}，露出的外套领片与全部内搭领口层次与 {{OUTFIT_SLOT_TAG}} 100% 同款同色一致；{{FACE_LOCK_CLAUSE}}高锐度呈现清亮瞳孔眼神光、纤长睫毛发丝与通透健康自然肌肤微质感，柔和立体影棚人像光影，严禁整体提亮泛白、塑料感过曝磨皮或发糊，无文字水印。
<!-- template:direct-outfit-swap-16x9:end -->

<!-- snippet:ratio-standard:start -->7.5～8头身自然匀称真人电影演员比例<!-- snippet:ratio-standard:end -->
<!-- snippet:ratio-9head:start -->挺拔协调的九头身欧美时尚模特比例<!-- snippet:ratio-9head:end -->
<!-- snippet:ratio-child:start -->符合儿童真实年龄段的自然头身解剖比例<!-- snippet:ratio-child:end -->
<!-- snippet:face-lock-master:start -->{{FACE_SLOT_TAG}} 已定稿正面头特的面部五官骨相、原始自然肤色深浅、冷暖色温与明暗立体光影仅作用于最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2），不沿用 {{FACE_SLOT_TAG}} 的素领或单人头肩构图，<!-- snippet:face-lock-master:end -->
<!-- snippet:face-lock-master-discard-hair:start -->{{FACE_SLOT_TAG}} 已定稿正面头特仅提供最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2）的面部五官骨相、眼鼻唇与原始自然肤色深浅、冷暖色温及立体光影；STRICTLY COPY ONLY THE FACE (eyes, brows, nose, lips, cheekbones, jawline, natural skin tone) FROM {{FACE_SLOT_TAG}} — COMPLETELY DISCARD AND REPLACE the old hairstyle, hair length, silhouette and hair color from {{FACE_SLOT_TAG}} (DO NOT copy {{FACE_SLOT_TAG}}'s hair!)，同时不沿用 {{FACE_SLOT_TAG}} 的素领或单人头肩构图，<!-- snippet:face-lock-master-discard-hair:end -->
<!-- snippet:face-lock-master-detail:start -->{{FACE_SLOT_TAG}} 已定稿正面头特仅作为最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2）的基本人物身份辨识锚点，允许并必须在此基础上按导演审美指令显著优化面部五官精致度、减龄感、神情眼神与妆容气质（{{FACE_DETAIL_NOTE}}），不得死锁原图瑕疵或老态，亦不沿用 {{FACE_SLOT_TAG}} 的素领或单人头肩构图，<!-- snippet:face-lock-master-detail:end -->
<!-- snippet:face-lock-self:start -->{{FACE_SLOT_TAG}} 的角色面部五官骨相与原始自然肤色仅作用于最右侧唯一正面头部大特写区（EXCLUSIVE to Column 4, never apply head to Columns 1 or 2），彻底丢弃 {{FACE_SLOT_TAG}} 原有的全部旧服装与旧领口，<!-- snippet:face-lock-self:end -->

## 6. 适用任务 E：4 维正交视觉像素直通合成协议（Face × Hair × Outfit × Accessories）

当导演在精修台执行**引衣换发**、**同传衣服与发型参考图**、**单图同时取衣取发**或**保衣局部微调**等任意正交视觉组合时，宿主直接按 4 维配方拼装下方磁盘原子块直通多参考图生图引擎，实现 100% 像素级零失真与正背一致性：

<!-- template:orthogonal-direct-16x9:start -->
16:9（1920×1080）横版标准人物资产图，纯净中性浅灰影棚背景（#B8BAC0），真人电影级自然影棚光影摄影。STRICT 4-COLUMN ORTHOGRAPHIC 1:1 SCALE LAYOUT WITH ONLY 2 HEADS IN THE ENTIRE IMAGE（全图仅有左三背面1个头颅和最右侧1张正面大头特写；左一与左二绝对无头；左一、左二、左三为同一人物的1:1正交等大三视图，三列肩峰线、腰线、手腕与鞋底严格处于同一水平直线上，左一左二因无头必须比左三整体矮整整一个头的高度，严禁把无头正侧躯干放大拉高！NEVER enlarge or scale up headless Columns 1 & 2 to match Column 3's height!）。角色 {{CHARACTER_NAME}}，{{BODY_ANCHOR}}，{{HEAD_BODY_RATIO}}。
[Column 1 · 左一正面颈根平切无头全身像 / HEADLESS FRONT FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMN 3 — flat neck cut strictly level with Column 3's nape base (~20% below top edge), leaving a tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Column 3（切口正上方留整整一个头高的纯净浅灰背景留白，严禁向上拉高放大躯干），完整露出无遮挡领口与双肩。
[Column 2 · 左二90°侧面颈根平切无头全身像 / HEADLESS 90° SIDE PROFILE FULL-BODY, ONE FULL HEAD SHORTER THAN COLUMN 3]：仅从锁骨上方脖颈根部水平齐平切口向下至双脚鞋底，NO HEAD, NO FACE, NO CHIN, NO HAIR, NO stray hair strands, NO veil；SAME 1:1 BODY SCALE AS COLUMNS 1 & 3 — flat neck cut strictly level with Column 1 and Column 3's nape base (~20% below top edge), leaving the exact same tall ~20% empty #B8BAC0 gray space above the cut; shoulders, waist, wrists and shoe soles strictly aligned horizontally with Columns 1 & 3（无头全身像总高度比左三带头背视矮整整一个头的高度，严禁向上拉高放大躯干），完整露出侧领与肩线，肩颈后无任何残留发丝或头纱。
[Column 3 · 左三背面带头全身像 / BACK FULL-BODY WITH COMPLETE HUMAN HEAD, NEVER HEADLESS, TALLEST OF LEFT 3 COLUMNS]：唯一保留完整真人头部的全身像（MUST HAVE A COMPLETE HUMAN HEAD WITH FULL BACK HAIR, NEVER headless or neck-cut in Column 3!），ONLY column whose head rises ~1 full head-height ABOVE Columns 1 & 2's neck cuts (nape base strictly level with Columns 1 & 2's cuts, top of head near ~4%–6% from top edge)，{{HAIR_BACK_CLAUSE}}。ORTHOGRAPHIC ALIGNMENT LOCK: all 3 left columns share identical 1:1 torso/leg scale, horizontal shoulder line, horizontal waist line, horizontal wrist level, and flat floor line for shoe soles（三列人体躯干1:1等大缩放，真实自然人类肤色双手自然下垂，肩峰线、自然腰线与鞋底严格水平对齐，双脚同踩一条水平地面线，无展示底座）。
{{OUTFIT_CLAUSE}}{{ACCESSORY_CLAUSE}}{{USER_EXTRA_NOTE}}
[Column 4 · 最右侧唯一大幅高清正面人像特写 / ONLY FRONTAL FACE CLOSE-UP]：正对镜头平视，{{HAIR_FRONT_CLAUSE}}，{{COLLAR_SYNC_CLAUSE}}；{{FACE_LOCK_CLAUSE}}高锐度呈现清亮瞳孔眼神光、纤长睫毛发丝与通透健康自然肌肤微质感，柔和立体影棚人像光影，严禁整体提亮泛白、塑料感过曝磨皮或发糊，无文字水印。
<!-- template:orthogonal-direct-16x9:end -->

<!-- snippet:hair-back-keep:start -->完整呈现后脑与{{HAIR_ANCHOR}}<!-- snippet:hair-back-keep:end -->
<!-- snippet:hair-front-keep:start -->呈现{{HAIR_ANCHOR}}<!-- snippet:hair-front-keep:end -->
<!-- snippet:hair-back-clone-from-ref:start -->MUST SHOW COMPLETE HUMAN BACK OF HEAD WITH FULL HAIR — REDRAW Column 3 back-view hair to 100% match the target hairstyle in {{HAIR_SLOT_TAG}}（「{{HAIR_TITLE}}」{{HAIR_VISUAL_DETAIL}}）：完整重绘后脑饱满发量、发长（耳后与后颈垂落发尾长度及自然外翘层次）、卷度走势与发色挑染，彻底替换并覆盖任何旧短发或旧后脑发型<!-- snippet:hair-back-clone-from-ref:end -->
<!-- snippet:hair-front-clone-from-ref:start -->HAIRSTYLE OVERRIDE (HIGHEST PRIORITY) — 1:1 EXACT HAIRSTYLE CLONE FROM {{HAIR_SLOT_TAG}}（「{{HAIR_TITLE}}」{{HAIR_VISUAL_DETAIL}}）：必须彻底抛弃原有旧短发，严格 1:1 复刻 {{HAIR_SLOT_TAG}} 的正面发型轮廓、蓬松发顶、分缝位置、额前刘海长度与弧度、两侧耳际与耳后垂落至后颈的发尾长度及外翘层次、卷度纹理与发色挑染，使新发型视觉特征发生明显真实变化<!-- snippet:hair-front-clone-from-ref:end -->
<!-- snippet:hair-back-text:start -->MUST SHOW COMPLETE HUMAN BACK OF HEAD WITH FULL HAIR — REDRAW Column 3 back-view hair completely to match the new target hairstyle（{{HAIR_TEXT_NOTE}}）：同步重绘后脑高度、发长、层次、发色与后颈轮廓，彻底替换任何旧后脑发型<!-- snippet:hair-back-text:end -->
<!-- snippet:hair-front-text:start -->HAIRSTYLE OVERRIDE (HIGHEST PRIORITY) — 彻底更换为新目标发型（{{HAIR_TEXT_NOTE}}），同步重绘正面轮廓、分缝、刘海、发长与发色，完全替换旧发型<!-- snippet:hair-front-text:end -->

<!-- snippet:outfit-clone-from-external:start -->[1:1 EXACT GARMENT CLONE FROM {{OUTFIT_SLOT_TAG}}]：左一正面、左二侧面、左三背面三列全身服饰与鞋履，以及最右侧正面大头特写露出的外套领口与全部内搭领口层次，必须 100% 像素级严格复刻 {{OUTFIT_SLOT_TAG}}（「{{OUTFIT_TITLE}}」）图像中的整套真实穿搭——原样保留 {{OUTFIT_SLOT_TAG}} 的外套廓形松紧度、肩线与领型结构（含内外领片颜色）、刺绣纹样、门襟拉链或纽扣排布、面料织纹/光泽、从外到内每一层真实可见内搭单品的颜色/领型/图案/马甲或蕾丝叠穿关系、领口颈饰有无（有领结/胸针/领带则同款还原，无则严禁凭空添加，严禁将深色或特色礼服改成普通白衬衫黑西装！）、腰带、裤型及鞋履款式；仅排除 {{OUTFIT_SLOT_TAG}} 的人台金属颈柱、展示底座与原米色背景（注意：仅将服装穿在真人躯干上，Column 3 必须保留完整真人带发头颅）。<!-- snippet:outfit-clone-from-external:end -->
<!-- snippet:outfit-keep-from-base:start -->[1:1 EXACT GARMENT PRESERVATION FROM {{OUTFIT_SLOT_TAG}}]：左一正面、左二侧面、左三背面三列全身服饰、面料颜色、全部刺绣花纹、内搭马甲/领巾/领口层次、腰带裤型与配套鞋履，以及最右侧正面大头特写露出的衣领与内搭领口，必须 100% 像素级原样锁定并保持 {{OUTFIT_SLOT_TAG}}（「{{OUTFIT_TITLE}}」）左侧三列展示的整套真实服装与鞋履完全不变——严禁更换款式、严禁改变主色或简化刺绣纹样、严禁把已有服装退回普通西装或重新生成另一套衣服！{{OUTFIT_BASE_HAIR_GUARD}}<!-- snippet:outfit-keep-from-base:end -->
<!-- snippet:outfit-partial-edit-from-base:start -->[PARTIAL GARMENT EDIT BASED ON {{OUTFIT_SLOT_TAG}}]：左一正面、左二侧面、左三背面三列全身服饰与鞋履以及最右侧露出的衣领层次，以 {{OUTFIT_SLOT_TAG}}（「{{OUTFIT_TITLE}}」）左侧三列的整套真实服装与体型为 1:1 基准，仅精准执行以下局部服装修改（{{OUTFIT_EDIT_NOTE}}）；除上述指定修改部位外，其余所有服装廓形、主色、刺绣纹样、内搭层次与鞋履 100% 严格与 {{OUTFIT_SLOT_TAG}} 保持一致，严禁整体换装或重画成另一套衣服。{{OUTFIT_BASE_HAIR_GUARD}}<!-- snippet:outfit-partial-edit-from-base:end -->
<!-- snippet:outfit-base-ignore-old-hair:start -->EXTRACT ONLY GARMENT, COLLAR, BODY SCALE & SHOES FROM {{OUTFIT_SLOT_TAG}}; COMPLETELY IGNORE AND OVERWRITE THE OLD BACK-VIEW HAIR IN {{OUTFIT_SLOT_TAG}} COLUMN 3 WITH THE NEW TARGET HAIRSTYLE.<!-- snippet:outfit-base-ignore-old-hair:end -->
<!-- snippet:collar-sync-from-ref:start -->露出的外套领片与全部内搭领口层次与 {{OUTFIT_SLOT_TAG}} 100% 同款同色一致<!-- snippet:collar-sync-from-ref:end -->
<!-- snippet:accessory-from-ref:start --> [ACCESSORY CLONE FROM {{ACC_SLOT_TAG}}]：严格复刻 {{ACC_SLOT_TAG}}（「{{ACC_TITLE}}」）中的目标配饰细节（{{ACC_NOTE}}），同步呈现在三视图与右侧正面特写对应部位，排除其无关模特脸与背景。<!-- snippet:accessory-from-ref:end -->
<!-- snippet:accessory-from-text:start --> 配套局部配饰要求：{{ACC_NOTE}}。<!-- snippet:accessory-from-text:end -->
