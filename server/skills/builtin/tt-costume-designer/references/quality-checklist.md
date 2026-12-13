# 服装验收与定稿门禁

对实际生成结果评估；每项用 PASS/FAIL/UNKNOWN，填写可见依据，不能只引用提示词。下列检查是 V1.0 新编工作门禁，不是视觉识别算法。模板 `templates/qa-record.json`；校验脚本按任务启用检查。设计方案或提示词不使用图像定稿状态。

| QA ID | 适用 | 通过标准 |
|---|---|---|
| story_period | 全部 | 身份、场合、时代/文明、季节与批准设定一致 |
| construction | 全部 | 可穿结构、领襟袖扣、接缝、内外层、鞋等无冲突、穿模 |
| body_fit | 全部 | 符合已确认角色体型和真实松量；不改变身体设定 |
| material_color | 全部 | 面料、厚薄、垂量、配色准确，无异常廉价塑料感/斑驳 |
| design_fit | 全部 | 角色美感、设计方向、功能与差异锚点符合任务；主观审美由人确认 |
| scope | 全部 | 未擅自添加/修改不在授权内的东西 |
| composition | 全部 | 画幅、视图、完整度与当次要求一致 |
| display | display / edit_display / reverse | 符合模特架、鞋、视角及明确例外，无错误人物排版 |
| source_match | edit_display / reverse / character_apply | 对照批准 G；修改未越界，连续结构与实际参考一致 |
| back_structure | reverse | 前后腰线、下摆、肩侧缝及批准背部设计合理 |
| character_qa | character_apply | 人物 Skill 的实际 QA 已通过，同一结果ID；FACE/BODY/TRAITS（适用）和 LOOK 未越权漂移 |

有额外剧情硬约束加进 additional_hard_checks，不能覆盖基本项。所有适用硬项 PASS、实际图像已阅、所有要求的参考已阅且传入、用户批准当前资产ID/版本/结果才可 LOCKED。记录冻结项与修改项，编辑允许的属性不与冻结项重叠。背视默认仅改 view，若补设计需明确授权。任何未知不能靠总体分数弥补。

校验器只检查必填证据和状态逻辑；人必须实际判断图像与批准记录。REVIEWED 可以保留失败候选及未知检查，不能当作定稿。失败回到已批准母版，不继续使用失败图作为唯一参考。
