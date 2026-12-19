---
id: photo-realism-photorealistic-prompt
name: 去 AI 化全流程实拍（默认旗舰）
displayName: 全流程去 AI 化实拍（默认旗舰）
shortLabel: 全流程去AI
tagline: 5-Slot 真实手机物理光学 + 情境防翻车规划 + 审图缺陷闭环 + 无损真机 CMOS 收尾，成片直逼真人原相机实拍
sourceLabel: ricardochristovao/photorealistic-skill + AvatorPlat Real-Capture Optical Engine
sourceUrl: https://github.com/ricardochristovao/photorealistic-skill
recommendedFor: ["全场景通用", "生活抓拍", "小红书", "公众号", "GPT Image 2.6"]
order: 1
isDefault: true
degradePreset: phone
degradeStrength: 0.55
stage: photo-realism
scope: generation
appliesTo: ["photorealistic-prompt"]
enabled: true
---

# 全流程去 AI 化实拍 · 本地调度补充

1. **动笔前先翻阅子参考页**：调用 `read_realism_reference` 翻阅 `references/genres.md`，根据当前场景挑选最贴合的真实拍摄情境（如 `Phone snapshot`、`Selfie`、`Office / workplace candid`、`Event`、`Street`），将真实机位、焦距视角、光源与日常细节融入 **英文 5-Slot（`Scene / Subject / Important Details / Use Case / Constraints`）** `imagePrompt`。
2. **前置防翻车纪律（来自主 Skill Step 1）**：给双手安排简单自然的动作（拿杯、插兜、撩发、扶包带、搭桌），彻底规避僵硬挥手或十指交叉；背景路人自然放远或背影入画；画面内所有非必要招牌/书封/包装显式要求 `no readable text or brand logos`。
3. **真实光学通透度优先（绝不写灰写糊）**：忽略上游文档里的 `degrade.py` 命令行与降对比模糊参数——后端已内置**无损真机 CMOS 物理收尾**（保留 100% 原始光学锐度、纯黑深度与高光通透感）。写 `imagePrompt` 时必须显式写出真实手机原相机的光学物理（`crisp true blacks, clean bright highlights, authentic straight-out-of-iPhone optical clarity, deep natural smartphone depth of field`），严禁请求灰雾低对比复古滤镜。
4. **出图后质检联动**：本 Skill 的 `references/defects.md` 缺陷清单会同步接入异步 Vision QA，先展示成片再按清单标出真实感缺陷并给出可直接执行的英文 Surgical Edit 重修建议。
