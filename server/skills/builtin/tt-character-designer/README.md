# TT Character Designer V2.0

独立使用：让支持 Skill 文件的 AI 实际读取 `SKILL.md` 及所需引用；如仅支持上传文件，上传核心、所需参考/模板、当前剧本与真实人物参考图。总仓库中通过 AGENTS.md 和人物适配器调用。先确认角色定位和头像，批准后再扩展资产；有已锁定角色可直接使用实际母版执行换装、换发等变体。

本包保留 V1.0 核心原文；缺失的原附件为新编 V2.0 替代，并非旧源码恢复。软件离线检查运行 `python scripts/test_records.py`；校验具体 JSON：`python scripts/check_record.py path/to/qa-record.json`。检查通过只说明记录约束满足，不是实图通过。真实图像回归待执行，需人工判断与批准。
