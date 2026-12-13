# 变更记录（custom_video_sd25_official_skill）

## 2.3.1 (2026-11-27)
- Seedance 默认视频 Skill 切换为 7 楼 V1.7 原版 `tt-video-prompt`（8B 原文直挂模式）；本包完整更名为 `custom_video_sd25_official_skill`（Seedance 2.5 五段式 · 原默认）保留在可选列表，供随时切换对比出片效果。

## 2.3.0 (2026-11-26)
- 将原 `sd25-pe` V2.2 升级迁移至固定目录 `server/skills/library/default_video_sd25_skill/`，作为 Seedance 引擎永久默认视频 Skill。
- 写法规则与数值契约完全解耦：`SKILL.md` 只保留写法规范（无硬编码数值与语种），时长、有效字数区间、台词时长比例等全部收口至 `contract.yaml`。
- 字节 Seedance 2.5 官方规范文档迁入 `references/bytedance_seedance25_official.md`，不再全量注入上下文。
- 新增西语、英语、中文 30 秒多镜对白标杆示例与 8 秒轻量空镜标杆示例，配套多语种与反例回归用例。
