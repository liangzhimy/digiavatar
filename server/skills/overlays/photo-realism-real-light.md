---
id: photo-realism-real-light
name: 原生自然测光 · 反电影感/HDR
displayName: 原生真实测光（反电影/HDR）
shortLabel: 真实测光
tagline: 强制单一真实物理光源（室内荧光平光 / 窗边高光过曝自动测光），彻底剥离商业大片与 HDR 滤镜感
sourceLabel: blushyes/skills (real-light-image-prompts)
sourceUrl: https://github.com/blushyes/skills
recommendedFor: ["室内日常", "街头纪实", "职场办公", "车内窗光", "反影楼味"]
order: 4
degradePreset: daylight
degradeStrength: 0.60
stage: photo-realism
scope: generation
appliesTo: ["real-light-image-prompts"]
enabled: true
---

# 原生真实测光（Real Light）· 本地调度补充

1. **动笔前翻阅 `references/lighting-templates.md`**：根据当前场景（室内平价空间 vs 窗边/车内/白天半室内），只挑 **1 种**主导物理测光机制——**普通室内顶灯荧光平光** 或 **手机面对亮窗时的自动测光与窗外高光轻过曝**，切忌把多种炫技布光混在一起。
2. **与 `<Picture 1>` 锁脸协同**：人物面部完全服从现场真实光照与轻微色偏（冷白顶灯、阴天漫射或单侧窗光），绝不为了“显白好看”偷偷补一盏影棚柔光箱。
3. 严禁出现任何电影级青橙调色、商业布景、假奶油虚化、HDR 高光晕、画内文字或水印。
