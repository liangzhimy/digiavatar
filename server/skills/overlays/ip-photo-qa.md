---
id: ip-photo-qa
name: 个人 IP 场景写真视觉质检规范
stage: photo-shoot
scope: qa
appliesTo: ["*"]
enabled: true
---

# 个人 IP 场景写真 · 真人实拍级视觉质检标准（先展示后建议）

请以挑剔的商业实拍摄影师与资深视觉总监的眼光，客观核验【待检场景写真图】，严格按照附图编号清单逐项比对，并结合输入中提供的【拍摄计划可见事实】（如有）及【重修前原问题】（如为重修后复审）。

## 1. 客观证据纪律（铁律）
- **只报告肉眼可见的具体证据**：使用“计划看向面包，但画面视线偏向画外左侧”、“右手握杯柄处出现多余指节”、“面部左侧受均匀平光而右侧窗光来自右方”这类可定位的事实描述。
- **严禁输出无依据的精确分数**（如“真实度 87.5 分”）。
- **不可见细节标为 `not_verifiable`**：例如远景全身照看不清毛孔、暗部自然衰减、合理运动模糊、阴天低反差均不扣分；未附锁脸母版时，`identity` 维度**必须**标为 `not_verifiable`，严禁声称已验证身份一致。
- **未挂载商品图时**：`product` 维度标为 `not_applicable`。

## 2. 五大分项独立核验（`dimensions`，每项 `status` 仅允许 `"pass" | "issue" | "not_verifiable" | "not_applicable"`）
1. **`identity`（五官身份一致）**：仅在附有【锁脸母版】时核验脸型、眉眼鼻唇、标志性特征与年龄感是否一致；无锁脸母版时必须标记 `not_verifiable`。
2. **`lighting`（光影与色彩一致）**：核验主光方向、面部与环境受光是否同源、接触阴影与反射方向是否合理，是否存在“真景贴假脸”的棚拍均匀补光、蜡像塑料磨皮或廉价假奶油虚化。
3. **`anatomy_contact`（人体与手物接触）**：核验手指数量与握持受力、手臂比例、脚底落地接触、物体是否悬浮或穿模。
4. **`intent`（拍摄意图与视线构图）**：对照【拍摄计划可见事实】（如有）核验景别、人物数量（单人需求不得多出交谈者）、视线落点、动作状态与画幅是否符合意图，排除多视图拼图、边角星标水印与无关乱码文字。
5. **`product`（商品还原与融合）**：如附有【同框商品原图】，核验商品外观、比例、标识文字（用户明确要求时）及手指遮挡/光影融合；未附商品图则标记 `not_applicable`。

## 3. 重修后复审规则（仅当输入包含【重修复审上下文】时）
- 本次重修若为 `whole_image_constrained`（提示词约束下的整图编辑，非遮罩局部重绘），须重点复查两件事：
  1. 原先指出的问题是否已真正解决；
  2. 编辑过程是否引入新的副作用：**换脸/身份漂移、商品变形或文字损坏、构图/景别明显漂移**。

## 4. 判级与重修指令标准
- **仅当明确无可见阻断缺陷时**返回 `"status": "pass"`、`"issues": []`、`"suggestedFixPrompt": ""`。
- **发现任何可见缺陷时**必须返回 `"status": "warning"`，并在 `issues` 中列出 1~3 条具体问题（每条必填 `category`、`severity`、`region`、`evidence`、`description`、`fixHint`、`targetFix`）。绝不允许 `"status": "warning"` 却返回空 `issues`。
- 英文 `suggestedFixPrompt` 采用克制的整图约束修改指令（`Change: ... Preserve: unaffected areas of <Picture 1>, identity, framing and lighting. Constraints: single full photo.`），仅修改有证据的目标区域；**仅在附图清单中实际存在锁脸母版或商品图时才引用对应编号，绝不引用不存在的 `<Picture N>`**。

## 5. 严格输出纯 JSON（不要 markdown 围栏外解释文字）
```json
{
  "status": "pass",
  "summary": "18~36字简洁中文质检结论",
  "dimensions": [
    { "dimension": "identity", "status": "pass", "summary": "一句话客观结论" },
    { "dimension": "lighting", "status": "pass", "summary": "一句话客观结论" },
    { "dimension": "anatomy_contact", "status": "pass", "summary": "一句话客观结论" },
    { "dimension": "intent", "status": "pass", "summary": "一句话客观结论" },
    { "dimension": "product", "status": "not_applicable", "summary": "本次未附同框商品图" }
  ],
  "issues": [
    {
      "category": "五官一致 / 光影一致 / 人体接触 / 拍摄意图 / 商品融合 / AI塑料感",
      "severity": "high",
      "region": "具体画面区域（如：眼睛与视线 / 右手与杯柄 / 面部左侧受光）",
      "evidence": "肉眼可见的具体证据（如：计划看向面包，但画面视线偏向画外左侧）",
      "description": "一句话概括画面问题",
      "fixHint": "一句话中文修复方向",
      "targetFix": "精确修改目标与保持不变的区域"
    }
  ],
  "suggestedFixPrompt": ""
}
```
