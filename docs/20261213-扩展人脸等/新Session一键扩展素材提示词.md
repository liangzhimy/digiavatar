# 新 Session 一键扩展 Musea 素材提示词（已接入本地 Session Cookie）

> **Session 说明**：你的 Pinterest 登录 Cookie（`PINTEREST_COOKIE`）与生图密钥（`OPENAI_IMAGE_API_KEY`）均已安全写入项目根目录 `.env`（已被 `.gitignore` 忽略，不会泄露到仓库）。`scripts/expand-assets.ts` 启动时会自动加载 `.env`，以后新开 Session **无需手动粘贴 Cookie**，直接改下方括号里的内容发给 AI 即可一次性扩充入库！
>
> 若日后 Pinterest 提示 `401 / 403`（登录态过期），只需从 Chrome 开发者工具复制最新的 Pinterest `Cookie` 替换 `.env` 里的 `PINTEREST_COOKIE`（或直接贴在下方提示词里让 AI 帮你更新 `.env`）即可继续使用。

---

## 模板 A：单品类快速扩充（直接复制发给新 Session）

```markdown
请阅读 `/Users/liangzi/Documents/work/my/AvatorPlat/docs/ASSET_EXPANSION_PLAYBOOK.md`，直接沿用项目现有全自动流水线，为 Musea 增量扩充一批新素材（只追加、自动去重、严禁删除或覆盖现有库存）：

【本次扩充参数】
- 扩充类型：【face（原生人脸） / hair（无五官发型） / outfit（无头人台服装）】
- 目标分类名：【例如：古风汉服 / 赛博机能 / 港风复古 / 混血女 / 东亚女（已有分类则自动追加，新分类会自动出现在前台）】
- 性别与版型：【female / male；盘发可加 --style=updo，长礼服可加 --style=gown】
- 目标新增数量：【例如：40】
- Session 凭证：直接读取项目根目录 `.env` 中的 `PINTEREST_COOKIE` 和 `OPENAI_IMAGE_API_KEY`（如遇 Pinterest 401/403 再提醒我刷新 Cookie）

【必须遵守的标准与验收】
1. 根据主题设计 4~6 条高质量英文 Pinterest 实拍搜索词（避开 AI / 插画 / 拼图 / 广告词）。
2. 调用 `cd /Users/liangzi/Documents/work/my/AvatorPlat && pnpm exec tsx scripts/expand-assets.ts` 执行增量扩充（`--concurrency=6`）：
   - `face`：保留 100% 原生真人质感，仅通过本地 Apple Vision 单人脸探测裁切为 3:4 纯头+脸（严禁 AI 重绘磨皮）。
   - `hair`：严格按 `scripts/prompts/asset-cleaning-standards.md` 转为完全无五官哑光象牙白头模 + 圆形白底座 + `#C9C9C9` 浅灰影棚（零五官、零衣物），输出 `-std.webp`。
   - `outfit`：严格按 `scripts/prompts/asset-cleaning-standards.md` 转为无头本色亚麻裁缝人台 + 黑木顶盖 + 黑铁方底 + 右下角配套鞋履 + `#C6C1BD` 暖灰影棚（零人脸、零拼图文字），输出 `-std.webp`。
3. 如本次为全新中文分类名，顺手在 `src/i18n/messages.ts` 补齐 5 国语言（简中/繁中/英/日/韩）的 `cat.<分类名>` 词条并执行 `pnpm run build`（前端抽屉已支持自动发现新分类，服务已支持 mtime 热重载）。
4. 完成后用 `read_file` 随机抽检 2~3 张新生成的 `.webp` 实图确认符合标准，再向我汇报本次实际新增张数与当前全库明细。
```

---

## 模板 B：一次同时扩充多品类（人脸 + 发型 + 服装组合任务）

```markdown
请阅读 `/Users/liangzi/Documents/work/my/AvatorPlat/docs/ASSET_EXPANSION_PLAYBOOK.md`，使用 `.env` 中已配置的 `PINTEREST_COOKIE` 与 `OPENAI_IMAGE_API_KEY`，依次为 Musea 增量扩充以下素材（纯追加去重，不覆盖旧数据）：

1. 人脸（`face`）：分类【混血面孔】，性别【female】，新增【50】张（Apple Vision 纯头+脸 3:4 裁切）
2. 发型（`hair`）：分类【古风/编发】，性别【female】，版型【updo】，新增【30】款（无五官纯白头模）
3. 服装（`outfit`）：分类【古风汉服】，性别【female】，新增【40】套（无头亚麻人台 + 配套鞋履）

要求：
- 每项自动构造 4~6 条英文 Pinterest 实拍检索词并调用 `scripts/expand-assets.ts`（`--concurrency=6`）。
- 如有新分类名，同步补齐 `src/i18n/messages.ts` 的 5 国语言映射并执行 `pnpm run build`。
- 全部完成后每类抽检 2 张成图（`read_file`），确认无 AI 脸 / 无五官残留 / 无拼图文字后汇总汇报。
```

---

## 附：Cookie 过期刷新方式（仅在遇到 401/403 时需要）

1. 在 Chrome 打开 `https://www.pinterest.com/`（保持登录状态）→ 按 `F12` → `Network` → 任意找一条 `pinterest.com` 请求 → 右键 `Copy as cURL`（或直接复制 `Cookie` 请求头）。
2. 把新 Cookie 发给新 Session，说一句：**「更新 `.env` 里的 `PINTEREST_COOKIE` 然后继续执行扩充」** 即可断点续跑（已入库的 pinId 会自动跳过不重复消耗额度）。
