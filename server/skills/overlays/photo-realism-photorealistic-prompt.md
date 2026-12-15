---
id: photo-realism-photorealistic-prompt
name: 去 AI 化全流程实拍（默认旗舰）
displayName: 全流程去 AI 化实拍（默认旗舰）
shortLabel: 全流程去AI
tagline: 情境防翻车规划 + 真实拍摄光学约束 + 审图缺陷闭环 + 物理微降质，专治一切塑料感与影棚味
sourceLabel: ricardochristovao/photorealistic-skill
sourceUrl: https://github.com/ricardochristovao/photorealistic-skill
recommendedFor: ["全场景通用", "生活抓拍", "小红书", "公众号", "GPT Image 2.6"]
order: 1
isDefault: true
degradePreset: phone
degradeStrength: 0.65
stage: photo-realism
scope: generation
appliesTo: ["photorealistic-prompt"]
enabled: true
---

# 全流程去 AI 化实拍 · 本地调度补充

1. **动笔前先翻阅子参考页**：调用 `read_realism_reference` 翻阅 `references/genres.md`，根据当前场景挑选最贴合的真实拍摄情境（如 `Phone snapshot`、`Selfie`、`Office / workplace candid`、`Event`、`Street`），把该情境的镜头距离、景深、光源与典型小瑕疵直接融入 `imagePrompt`。
2. **前置防翻车纪律（来自主 Skill Step 1）**：给双手安排一个简单自然的动作（端杯、搭桌、插兜、扶包带），避免十指交叉或复杂手势；背景路人放远或自然虚化切边；画面内所有非必要招牌/书封/菜单显式声明不可辨认或无可读文字。
3. **适配 GPT Image / 自然语言生图模型**：整段使用连贯摄影叙事段落（无需输出 `degrade.py` 命令行——后端会在出图后自动执行纯 Node 物理真实成像微降质）；把原版 `models.md` 的参考图身份锁定纪律精准映射到 `<Picture 1..N>`。
4. **出图后质检联动**：本 Skill 的 `references/defects.md` 缺陷清单会同步接入异步 Vision QA，先展示成片再按清单标出真实感缺陷并给出重修建议。
