---
id: ip-photo-colab-refiner
name: Colab FLUX 二次实拍重绘精修规范（真拍去 AI 味）
stage: photo-shoot
scope: colab-refiner
appliesTo: ["*"]
enabled: true
---

# Colab FLUX 二次实拍重绘精修规范（Two-Pass Latent Realism Refiner）

本规范由 `comfyPhotoRefiner` 在运行时动态读取，用于将第一阶段生成的数字人场景写真送入 Colab A100/L4 上的 **FLUX.1 Dev FP8 + Amateur Photography / Realism LoRA** 做低幅度潜空间（Latent Space）实拍重绘，彻底洗掉商业生图模型的“塑料磨皮感、影棚补光感与完美对称感”，同时保住数字人五官骨相与构图。

修改本 `.md` 中的参数或词库无需改动任何业务代码，保存后立即热生效，并自动触发场景写真内容签名哈希更新。

## Presets

```json
{
  "light": {
    "label": "轻度去塑料感",
    "tagline": "保脸最强 · 去磨皮增毛孔与自然微噪点",
    "denoise": 0.28,
    "guidance": 2.3,
    "steps": 18,
    "sampler": "euler",
    "scheduler": "simple",
    "primaryLoraStrength": 0.65,
    "secondaryLoraStrength": 0.25
  },
  "standard": {
    "label": "标准手机真拍",
    "tagline": "推荐默认 · 重构真实手机 CMOS 质感与自然光影",
    "denoise": 0.36,
    "guidance": 2.2,
    "steps": 20,
    "sampler": "euler",
    "scheduler": "simple",
    "primaryLoraStrength": 0.8,
    "secondaryLoraStrength": 0.35
  },
  "deep": {
    "label": "深度重构肌理",
    "tagline": "彻底洗 AI 味 · 强力重构皮肤与环境实拍空气感",
    "denoise": 0.44,
    "guidance": 2.1,
    "steps": 22,
    "sampler": "euler",
    "scheduler": "simple",
    "primaryLoraStrength": 0.9,
    "secondaryLoraStrength": 0.4
  }
}
```

## Preferred Models

```json
{
  "checkpoints": [
    "flux1-dev-fp8.safetensors",
    "flux1-dev-fp8-e4m3fn.safetensors",
    "flux1-krea-dev-fp8.safetensors"
  ],
  "primaryLoras": [
    "amateurphoto-v6-forcu.safetensors",
    "amateurphoto-v6.safetensors",
    "Improved_Amateur.safetensors"
  ],
  "secondaryLoras": [
    "flux-realism-lora.safetensors",
    "xlabs-flux-realism.safetensors",
    "super-realism.safetensors"
  ],
  "maxTotalMegapixels": 1.35
}
```

## Positive Prompt Base

Unedited candid smartphone photograph captured on a handheld phone camera in real life, authentic natural skin texture with visible pores, subtle uneven skin tone, stray flyaway hairs, natural fabric wrinkles and realistic seams, true-to-life ambient environmental light with slight shadow falloff and natural color cast, subtle digital ISO sensor grain, realistic depth of field and casual everyday snapshot feel, raw unretouched photo without beauty filter or studio lighting.

## Negative Prompt Base

airbrushed skin, porcelain skin, plastic sheen, beauty filter, studio softbox lighting, glossy commercial photography, CGI, 3d render, overly symmetrical face, HDR glow, oversaturated colors, waxy texture, artificial bokeh

## Scene Cue Rules

- 保持原图主体人物身份、服装款式、构图景别与场景元素不变，仅以真实手持手机成像分布重绘像素级皮肤纹理、发丝细节、织物纤维与环境光影过渡。
- 若原图来自第一阶段已包含场景与人物信息的成片，仅将精炼后的场景与姿态摘要拼接到 `Positive Prompt Base` 之后，避免引入与原图冲突的新物体或大幅改变人脸朝向。
