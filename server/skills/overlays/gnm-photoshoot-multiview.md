---
id: gnm-photoshoot-multiview
name: GNM 3D 骨相多角度写实真人底图生成规范
stage: gnm-lab
scope: multiview
appliesTo: ["*"]
enabled: true
---

# GNM 3D 骨相多角度写实真人底图生成规范

本规范用于根据角色锁脸母版与 GNM 3D 骨相渲染先验（clay + depth），一次性在本地生成高一致性的多角度**真人写实底图**（左 35° 侧颜、右 45° 回眸、微俯、微仰）。
这些底图将落盘至角色本地离线资产包，供日常场景写真按镜头朝向自动挂载锁脸，**严禁生成灰模、3D 渲染质感或影棚三视图拼图**。

<!-- template:gnm-multiview-realistic:start -->
Photorealistic candid portrait photograph of the exact same person from <Picture 1>, preserving 100% of their facial bone structure, eye shape, nose bridge, lip shape, skin tone, hairline, hairstyle, and natural age cues.
Strictly follow the exact 3D head orientation, skull proportion, jaw contour, and neck turn shown in the clay geometry prior (<Picture 2>) and depth map (<Picture 3>): target view {{ANGLE_LABEL}} (head yaw {{YAW_DEG}}°, pitch {{PITCH_DEG}}°, roll {{ROLL_DEG}}°), with a relaxed natural expression ({{EXPRESSION_DESC}}).
Framing & Backdrop: clean upper-chest portrait (3:4 vertical framing) with breathing space around the head and shoulders, wearing a simple neutral casual top, set against an unobtrusive soft out-of-focus natural daylight backdrop.
Lighting & Realism: soft diffused window daylight, authentic human skin pores and subtle peach fuzz, natural hair strands, unretouched 50mm lens look.
Strict Constraints: render strictly as a real human photograph (ZERO gray clay shading, ZERO 3D mannequin plastic sheen, ZERO depth-map monochrome artifacts, ZERO split panels, collages, borders, or text).
<!-- template:gnm-multiview-realistic:end -->
