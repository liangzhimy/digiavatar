---
id: photo-realism-photorealistic-prompt
name: 去 AI 化全流程实拍（默认旗舰）
displayName: 全流程去 AI 化实拍（默认旗舰）
shortLabel: 全流程去AI
tagline: 按景别安排动作与视线，让人物、道具和环境共享现场光，支持出图后局部质检
sourceLabel: ricardochristovao/photorealistic-skill + AvatorPlat Real-Capture Optical Engine
sourceUrl: https://github.com/ricardochristovao/photorealistic-skill
recommendedFor: ["全场景通用", "生活抓拍", "小红书", "公众号", "GPT Image 2.6"]
order: 1
isDefault: true
degradePreset: phone
degradeStrength: 0.55
photoShootDegradePreset: off
stage: photo-realism
scope: generation
appliesTo: ["photorealistic-prompt"]
enabled: true
---

# 全流程去 AI 化实拍 · 本地调度补充

1. **动笔前先翻阅子参考页**：调用 `read_realism_reference` 翻阅 `references/genres.md`，根据当前场景挑选最贴合的真实拍摄情境（如 `Phone snapshot`、`Selfie`、`Office / workplace candid`、`Event`、`Street`），将真实机位、焦距视角、光源与日常细节融入 **英文 5-Slot（`Scene / Subject / Important Details / Use Case / Constraints`）** `imagePrompt`。
2. **前置防翻车纪律（来自主 Skill Step 1）**：给双手安排简单自然的动作（拿杯、插兜、撩发、扶包带、搭桌），彻底规避僵硬挥手或十指交叉；背景路人自然放远或背影入画；画面内无关招牌/书封/水印显式排除乱码文字，若用户明确要求展示同框商品品牌标识或包装文字则优先忠实保留该商品标识，不与通用禁字冲突。
3. **按场景测光**：忽略上游 degrade.py 与滤镜指令。根据距离、运动和光源选择可见纹理，保留实际环境的光比与景深。
4. **出图后质检联动**：本 Skill 的 `references/defects.md` 缺陷清单会同步接入异步 Vision QA，先展示成片再按清单标出真实感缺陷并给出可直接执行的英文 Surgical Edit 重修建议。
