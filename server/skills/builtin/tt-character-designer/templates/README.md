# 记录模板使用

- `qa-record.json`：复制到项目目录，不把空模板当实际测试。task = portrait / sheet / edit。sheet 默认 standard_sheet=true；edit 必须写明本轮允许修改项及冻结分组 FACE/BODY/TRAITS/LOOK（根据授权）；allowed_changes 用 GROUP.attribute（如 LOOK.costume、LOOK.hair、LOOK.skin_rendering）；四组均须标为修改或冻结，不得冲突；未授权的组内其他属性仍保持。涉及已锁脸编辑必须冻结 FACE，授权重设身份时创建新的 portrait 设计记录并记录受影响资产，而不是伪装成局部 edit。需要参考（融合/编辑/标准图）时 requires_reference=true，填真实参考。body_visible 表示本图是否需核查可见身体，标准图为 true，单独头特为 false。has_traits 表示本图需检查的角色特征，包括有明确移除要求的特征。
- masters：例如 `"FACE": {"asset_id":"...","version":"...","file_ref":"...","approval_ref":"..."}`。frozen_groups 中的 BODY、TRAITS、LOOK 如由文字规则锁定可另用文字设定说明，不能冒充图像母版。对于编辑/标准图 FACE 必须是真实批准母版且参考实际传入；其他组有图像母版时同样记录并检查实际传入。
- references 每项例如 `{"file_ref":"...","role":"FACE","read":true,"passed":true}`。read 与 passed 只填写实际发生的操作，不猜测。通过工具确实传图且能追踪才记 passed=true。
- checks 的键 Q01–Q10，值例如 `{"status":"PASS","evidence":"具体观察和对照依据"}`；无证据不得 PASS。非适用项可省略或填 NA + 理由。`additional_hard_checks` 同格式；添加的每项皆须 PASS 才能锁定。
- has_result、result_ref、image_reviewed 与批准记录必须真实；LOCKED 要求全部适用硬项通过，user_approval 记录针对该 asset_id/version 的明确批准和证据。填写 reviewer/实际观察等到项目台账；脚本只验证形式和一致性，不验证记录内容的真实性。
- `cast-board.csv`：同剧人物横向对照；`regression-run.csv`：真实回归汇总；`../assets/asset-manifest-template.csv`：版本与母版台账。空模板可跳过不相关字段，不能用来替代实际资产。
