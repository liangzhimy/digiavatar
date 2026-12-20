---
id: ip-photo-expression-tweak
name: 场景写真成片后置神态与微转头约束重绘规范
stage: photo-shoot
scope: expression-tweak
appliesTo: ["*"]
enabled: true
---

# 场景写真成片后置神态与微转头约束重绘规范

本规范用于对已生成的场景写真成片执行“保构图、保背景、保穿搭、仅微调面部神态与轻微头姿”的定向衍生重绘。

<!-- template:photo-expression-tweak-3d:start -->
Edit the candid photograph in <Picture 1> to subtly refine ONLY the subject's facial expression and slight head/gaze orientation: {{TWEAK_INSTRUCTION}}.
Identity Lock: preserve 100% of the subject's exact facial identity and bone structure from <Picture 1> and {{FACE_LOCK_TAG}}.
3D Head & Expression Geometry Guidance: follow the subtle target head angle and expression geometry in {{PRIOR_TAGS}} (target pose: yaw {{TARGET_YAW}}°, pitch {{TARGET_PITCH}}°, roll {{TARGET_ROLL}}°) strictly as an invisible structural guide.
Strict Preservation: keep the exact same camera framing, background environment, natural lighting direction, color grade, clothing, accessories, hands, body posture, and film grain from <Picture 1> completely unchanged.
Constraints: render as a seamless authentic candid photograph with natural skin texture and eyes; ZERO gray clay texture, ZERO 3D shading artifacts, ZERO plastic retouching, ZERO added text or watermarks.
<!-- template:photo-expression-tweak-3d:end -->

<!-- template:photo-expression-tweak-offline:start -->
Edit the candid photograph in <Picture 1> to subtly refine ONLY the subject's facial expression and slight head/gaze orientation: {{TWEAK_INSTRUCTION}}.
Identity Lock: preserve 100% of the subject's exact facial identity, bone structure, hairline, and natural skin texture from <Picture 1> and {{FACE_LOCK_TAG}}{{EXTRA_REF_CLAUSE}}.
Strict Preservation: keep the exact same camera framing, background environment, natural lighting direction, color grade, clothing, accessories, hands, body posture, and authentic candid camera grain from <Picture 1> completely unchanged.
Constraints: make only a natural, believable human micro-adjustment to expression and gaze; ZERO plastic smoothing, ZERO face drift, ZERO background alteration, ZERO added text or watermarks.
<!-- template:photo-expression-tweak-offline:end -->
