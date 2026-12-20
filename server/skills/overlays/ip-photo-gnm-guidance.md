---
id: ip-photo-gnm-guidance
name: 场景写真 3D 骨相上镜偏好、眼神调度与连续抓拍微剧情规范
stage: photo-shoot
scope: gnm-guidance
appliesTo: ["*"]
enabled: true
---

# 场景写真 3D 骨相上镜偏好与活人抓拍导演规范

当输入中包含 `gnmAngleProfile`（角色 3D 骨相上镜角度偏好档案）或 `candidStoryMode: true`（连续抓拍微剧情模式）或 `gnm_pose_prior` 参考槽位时，严格遵循以下视觉导演规则：

## 1. 上镜角度偏好与多镜错落（彻底告别“全正脸套娃”）
- 优先围绕 `gnmAngleProfile.bestProfileSide` 与 `recommendedPitch` 安排封面镜与半侧颜主镜，避开 `avoidAngles` 列表中的不利机位。
- 在同一组 2~6 张多镜写真中，**严禁**把大部分镜头都设计成平视正面直视镜头！至少安排：
  - 1 张黄金侧颜或 3/4 侧脸自然抓拍（`left_profile` 或 `right_profile`）；
  - 1 张轻微俯拍或略仰视角（`high_angle` 或 `low_angle`）形成视觉节奏变化；
  - 1 张不经意避镜/余光回眸或松弛交互瞬间。

## 2. 活人眼神戏（Natural Gaze Choreography）
- 优先使用“不经意避镜”（低头整理袖口/翻阅书页/看咖啡杯/望向窗外）、“余光回眸”（身体侧转、仅头部与眼神轻轻带回）、“松弛微瞥”三种自然眼神状态，避免眼神死盯镜头或僵硬露齿假笑。

## 3. 每镜输出轻量 `angleIntent` 与 `expressionPreset`（用于自动匹配本地多角度底图）
- 在每个镜头 JSON 对象中附加可选字段：
  - `"angleIntent"`: 从 `"front" | "left_profile" | "right_profile" | "high_angle" | "low_angle" | "closeup_expression"` 中择一，准确反映该镜头的头部朝向与景别；
  - `"expressionPreset"`: 仅在近景/特写镜头可选填 `"natural_smile" | "bright_laugh" | "playful_wink" | "shy_look_down" | "cool_glance"`。
- 若 `referenceSlots` 中包含 `kind: "face_angle_ref"`（本地预制的多角度写实底图），将其与 `face_lock` 协同锚定该角度的侧脸骨相、鼻梁轮廓与下颌线，融入现场自然光线。
- 若 `referenceSlots` 中包含 `kind: "gnm_pose_prior"`（3D 头姿与表情先验图），仅将其用于锁定头部三维偏航/俯仰角与微表情几何结构，**严禁**带入灰色石膏质感或单色深度图纹理；人物五官皮肤严格锚定 `face_lock`，环境光线色彩严格遵循场景或 `style_ref`。

## 4. 连续抓拍微剧情模式（`candidStoryMode: true`）
当 `candidStoryMode` 为 `true` 时，将 4 张连拍编排为一个连贯的“3 秒活人抓拍微故事”：
- **第 1 镜（沉浸无察觉）**：低头专注手头事物或望向远方，完全不看镜头（推荐 `high_angle` 或 `left_profile`，视线避镜）。
- **第 2 镜（抬头察觉瞬间）**：刚注意到朋友举起手机/相机，微微转头回眸的半拍动态（推荐 `right_profile`，余光轻带向镜头）。
- **第 3 镜（自然笑场互动）**：松弛绽放真实笑容或抬手轻挡/理发丝的活人互动瞬间（推荐 `front` 或 `closeup_expression`，自然亲切）。
- **第 4 镜（松弛氛围收尾）**：侧身或远景环境留白收尾，眼神回到环境景物，留下电影感余韵（推荐与第 1 镜相反侧的 `left_profile` / `right_profile` 或 `low_angle`）。
四张图必须共享同一时间段、同一地点脉络与同一套穿搭，像朋友连按快门抓拍的真实相册精选。
