# Musea 资产一键扩展工作流手册（新 Session 直接复用）

以后无论何时新开一个对话（Session），只要把下面 **「一、新 Session 万能提示词模板」** 复制进去、改掉括号里的主题与数量，AI 就会自动走通：

> **Pinterest 分页采集（自动过滤 AI/拼图/去重） → 标准化处理（人脸走 Apple Vision 纯头脸裁切 / 发型走无五官纯白头模 / 服装走无头亚麻人台） → 增量写入 `data/yolioku/catalog.json`（不删旧数据） → 前台抽屉自动出现新分类标签（免改代码、免重启服务） → 抽检验收**。

---

## 一、新 Session 万能提示词模板（直接复制粘贴即可）

```markdown
请帮我给 `/Users/liangzi/Documents/work/my/AvatorPlat`（Musea 人物精修工坊）增量扩充一批新素材，严格沿用项目现有工作流，绝不删除或覆盖现有素材库：

【本次扩充需求】
- 扩充类别：【填写：face（原生人脸）/ hair（无五官发型）/ outfit（无头人台服装）】
- 目标分类名：【填写：如 古风汉服 / 赛博机能 / 港风复古 / 混血女 / 东亚女（已有分类则自动追加，新分类会自动出现在前台筛选标签）】
- 性别与版型：【填写：female / male；如为盘发加 --style=updo，如为长礼服加 --style=gown】
- 目标新增数量：【填写：如 40】
- Pinterest Cookie：【如 .env 中未配置或已过期，贴这里；若已配在 .env 里写“使用 .env 中的 PINTEREST_COOKIE”】

【执行规范（必须严格遵守）】
1. 先根据我给的主题，设计 4~6 条高质量、高命中率的英文 Pinterest 搜索词（优先 real photography / lookbook / runway / salon photo / models.com polaroid digitals，避开 AI/插画/拼图词）。
2. 调用项目内置增量扩充脚本执行全流程（纯增量追加、自动按 pinId 去重、每 4 张热发布到前台）：
   ```bash
   cd /Users/liangzi/Documents/work/my/AvatorPlat
   pnpm exec tsx scripts/expand-assets.ts \
     --part=<face|hair|outfit> \
     --category="<目标分类名>" \
     --gender=<female|male> \
     --style=<default|updo|gown> \
     --count=<目标新增数量> \
     --concurrency=6 \
     --queries="<英文搜索词1>,<英文搜索词2>,<英文搜索词3>,<英文搜索词4>"
   ```
3. 严守三类素材红线（脚本已内置自动执行）：
   - `face`：保留 100% 原生真人照片，仅用本地 Apple Vision 单人脸检测裁切为 3:4 纯头+脸（严禁 AI 重绘磨皮）。
   - `hair`：必须按 `scripts/prompts/asset-cleaning-standards.md` 的有料仓标准转为**完全无五官纯白哑光头模 + 圆形白底座 + `#C9C9C9` 浅灰影棚**（零眼睛鼻嘴、零衣物），输出防缓存 `-std.webp`。
   - `outfit`：必须按 `scripts/prompts/asset-cleaning-standards.md` 的有料仓标准转为**无头本色亚麻裁缝人台 + 黑木顶盖 + 黑铁方底 + 右下角配套鞋履 + `#C6C1BD` 暖灰影棚**（零模特人脸、零拼图文字），输出防缓存 `-std.webp`。
4. 若新增了全新的中文分类名，顺手在 `src/i18n/messages.ts` 补一条对应 5 国语言翻译（`cat.<新分类名>`）并执行 `pnpm run build`（如不改多语言也会自动以中文标签展示）。
5. 完成后用 `read_file` 随机抽检 2~3 张新生成的 `.webp` 实图确认质量达标，再汇报本次新增数量与当前总库存。
```

---

## 二、常见主题一键扩充命令速查（直接终端也能跑）

> 提示：可把最新的 `PINTEREST_COOKIE="..."` 写入本地 `.env`（已被 git 忽略），以后运行无需每次手动贴 Cookie。

### 1. 服装扩充（自动转为无头亚麻人台 + 右下角配套鞋）

- **古风汉服 / 马面裙（女装 · 40 套）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=outfit --category="古风汉服" --gender=female --count=40 --concurrency=6 \
  --queries="hanfu chinese traditional dress full body,ming dynasty mamianqun outfit full body,tang dynasty hanfu lookbook editorial,modern wuxia chinese costume full body"
```

- **民国旗袍 / 港风复古（女装 · 40 套）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=outfit --category="港风复古" --gender=female --count=40 --concurrency=6 \
  --queries="90s hong kong vintage fashion outfit full body,retro tailored blazer denim 90s lookbook,vintage silk qipao shanghai fashion full body,french retro dress fashion street style full body"
```

- **赛博机能 / 暗黑先锋（男装 · 40 套）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=outfit --category="赛博机能" --gender=male --count=40 --concurrency=6 \
  --queries="techwear menswear full body lookbook,cyberpunk dark streetwear outfit men full body,avant garde rick owens style men full body,tactical utility jacket cargo pants menswear full body"
```

- **婚纱 / 轻奢高定晚礼服（女装 · 30 套）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=outfit --category="礼服" --gender=female --style=gown --count=30 --concurrency=6 \
  --queries="haute couture satin wedding gown runway full body,luxury bridal dress editorial full body,silk evening dress couture runway lookbook"
```

### 2. 发型扩充（自动转为完全无五官纯白哑光头模）

- **挑染 / 潮色女长发（30 款）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=hair --category="女长发" --gender=female --count=30 --concurrency=6 \
  --queries="ash blonde balayage long wavy hair salon portrait,silver grey layered long hair asian woman portrait,burgundy red glossy long wavy hair editorial portrait"
```

- **古风仙侠盘发 / 步摇发簪（30 款）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=hair --category="古风/编发" --gender=female --style=updo --count=30 --concurrency=6 \
  --queries="ancient chinese hanfu updo hairstyle hairpins portrait,traditional chinese bridal hair crown updo photo,classical chinese hair bun jade hairpin portrait"
```

- **男士长发 / 狼尾 / 港风中分（30 款）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=hair --category="男发型" --gender=male --count=30 --concurrency=6 \
  --queries="asian male wolf cut long hair portrait,90s hong kong middle part men hair portrait,men messy wavy curtain hair salon portrait"
```

### 3. 原生真人人脸扩充（本地 Apple Vision 纯头+脸 3:4 裁切，零 AI 脸）

- **混血 / 异域骨相女（50 张）**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=face --category="混血面孔" --gender=female --count=50 \
  --queries="eurasian female model polaroid digitals closeup models.com,mixed race female model agency polaroid headshot,middle eastern female model digitals closeup portrait"
```

- **继续给现有「东亚女」追加 50 张**
```bash
pnpm exec tsx scripts/expand-assets.ts \
  --part=face --category="东亚女" --gender=female --count=50 \
  --queries="taiwanese actress profile headshot studio portrait,hong kong female model polaroid digitals closeup,asian runway model backstage closeup face natural"
```

---

## 三、核心文件索引

- 增量扩展总引擎：[scripts/expand-assets.ts](file:///Users/liangzi/Documents/work/my/AvatorPlat/scripts/expand-assets.ts)
- 有料仓逆向标准提示词（可随时微调美学，无需改代码）：[scripts/prompts/asset-cleaning-standards.md](file:///Users/liangzi/Documents/work/my/AvatorPlat/scripts/prompts/asset-cleaning-standards.md)
- Apple Vision 单人脸探测源码：[scripts/detect-faces.swift](file:///Users/liangzi/Documents/work/my/AvatorPlat/scripts/detect-faces.swift)
- 离线资产索引文件（服务支持 mtime 自动热重载）：[data/yolioku/catalog.json](file:///Users/liangzi/Documents/work/my/AvatorPlat/data/yolioku/catalog.json)
- 5 国语言分类翻译映射：[src/i18n/messages.ts](file:///Users/liangzi/Documents/work/my/AvatorPlat/src/i18n/messages.ts)
