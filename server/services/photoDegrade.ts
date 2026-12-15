import crypto from 'node:crypto';
import sharp from 'sharp';
import type { PhotoDegradePreset } from '../types.js';

interface DegradePresetParams {
  soften: number;
  antiClarity: number;
  desat: number;
  lumaNoise: number;
  chromaNoise: number;
  vignette: number;
  jpegQuality: number;
  blackLift: number;
  phoneSharpen: number;
}

/**
 * 纯 Node / sharp 物理真实相机成像后处理管线：
 * 移植自开源技能 `ricardochristovao/photorealistic-skill` (`scripts/degrade.py`)，
 * 针对 AI 生图常见的过度数码锐化、HDR 微反差、蜡像零噪点阴影与饱和溢出做轻度物理“去渲染味”收尾。
 */
const PRESET_TABLE: Record<Exclude<PhotoDegradePreset, 'off'>, DegradePresetParams> = {
  phone: {
    soften: 0.45,
    antiClarity: 0.10,
    desat: 0.06,
    lumaNoise: 0.028,
    chromaNoise: 0.0055,
    vignette: 0.05,
    jpegQuality: 85,
    blackLift: 0.028,
    phoneSharpen: 0.55,
  },
  portrait: {
    soften: 0.55,
    antiClarity: 0.12,
    desat: 0.09,
    lumaNoise: 0.032,
    chromaNoise: 0.0045,
    vignette: 0.07,
    jpegQuality: 87,
    blackLift: 0.018,
    phoneSharpen: 0,
  },
  daylight: {
    soften: 0.50,
    antiClarity: 0.12,
    desat: 0.09,
    lumaNoise: 0.022,
    chromaNoise: 0.004,
    vignette: 0.06,
    jpegQuality: 86,
    blackLift: 0.015,
    phoneSharpen: 0,
  },
  event: {
    soften: 0.72,
    antiClarity: 0.16,
    desat: 0.12,
    lumaNoise: 0.048,
    chromaNoise: 0.007,
    vignette: 0.10,
    jpegQuality: 82,
    blackLift: 0.024,
    phoneSharpen: 0,
  },
  film: {
    soften: 0.62,
    antiClarity: 0.14,
    desat: 0.08,
    lumaNoise: 0.044,
    chromaNoise: 0.0025,
    vignette: 0.09,
    jpegQuality: 88,
    blackLift: 0.036,
    phoneSharpen: 0,
  },
};

/** 轻量可复现 Mulberry32 PRNG，确保同一输入图产生稳定一致的传感器颗粒 */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 快速近似标准正态分布（Irwin-Hall 3 点和，速度远快于 Box-Muller 且零 log/sqrt 开销） */
function fastNormal(rng: () => number): number {
  return (rng() + rng() + rng() - 1.5) * 2;
}

export interface PhotoDegradeOptions {
  preset: PhotoDegradePreset;
  strength?: number;
  seed?: number;
}

export interface PhotoDegradeResult {
  buffer: Buffer;
  applied: boolean;
  preset: PhotoDegradePreset;
  strength: number;
  durationMs: number;
}

/**
 * 对生成后的照片执行物理相机成像微降质收尾（纯本地 sharp，<200ms，失败自动回退原图）。
 */
export async function applyRealCaptureDegrade(
  inputBuffer: Buffer,
  opts: PhotoDegradeOptions
): Promise<PhotoDegradeResult> {
  const start = Date.now();
  const preset = opts.preset || 'off';
  const rawStrength = opts.strength ?? 0.6;
  const k = Math.max(0, Math.min(1.2, rawStrength));

  if (preset === 'off' || k <= 0.01) {
    return {
      buffer: inputBuffer,
      applied: false,
      preset: 'off',
      strength: 0,
      durationMs: Date.now() - start,
    };
  }

  const cfg = PRESET_TABLE[preset];
  if (!cfg) {
    return {
      buffer: inputBuffer,
      applied: false,
      preset: 'off',
      strength: 0,
      durationMs: Date.now() - start,
    };
  }

  try {
    const baseSharp = sharp(inputBuffer).rotate().removeAlpha();
    const meta = await baseSharp.metadata();
    const width = meta.width || 0;
    const height = meta.height || 0;
    if (width < 32 || height < 32) {
      return {
        buffer: inputBuffer,
        applied: false,
        preset,
        strength: k,
        durationMs: Date.now() - start,
      };
    }

    // 1. 轻微柔化（消除 AI 合成像素级“数码塑料锐利感”）
    const softenSigma = Math.max(0.3, cfg.soften * k);
    const softenedPipeline = sharp(inputBuffer)
      .rotate()
      .removeAlpha()
      .blur(softenSigma);

    const [softRaw, wideBlurRaw] = await Promise.all([
      softenedPipeline.clone().raw().toBuffer(),
      softenedPipeline.clone().blur(12).raw().toBuffer(),
    ]);

    const pixelCount = width * height;
    const out = Buffer.allocUnsafe(pixelCount * 3);

    // 2. 确定性种子 + 传感器级微颗粒准备
    const seed =
      opts.seed ??
      crypto.createHash('sha1').update(inputBuffer.subarray(0, 4096)).digest().readUInt32LE(0);
    const rng = createSeededRng(seed);

    const clarK = cfg.antiClarity * k;
    const desatKeep = 1 - cfg.desat * k;
    const wbR = 1 + 0.018 * k;
    const wbB = 1 - 0.018 * k;
    const liftK = cfg.blackLift * k;
    const liftScale = 1 - liftK * 2;
    const hiRoll = 1 - 0.18 * k;
    const lumaNoiseK = cfg.lumaNoise * k * 0.55;
    const chromaNoiseK = cfg.chromaNoise * k;
    const vigK = cfg.vignette * k;

    const halfW = width * 0.5;
    const halfH = height * 0.5;
    const invHalfW = 1 / halfW;
    const invHalfH = 1 / halfH;

    // 逐像素融合：anti-clarity + 轻去饱和 + 微妙白平衡偏移 + 抬暗部 + 高光柔滚 + 暗部加权传感器噪点 + 自然暗角
    for (let y = 0; y < height; y++) {
      const dy = (y - halfH) * invHalfH;
      const dy2 = dy * dy;
      const rowOffset = y * width;

      for (let x = 0; x < width; x++) {
        const idx = (rowOffset + x) * 3;
        let r = softRaw[idx]! / 255;
        let g = softRaw[idx + 1]! / 255;
        let b = softRaw[idx + 2]! / 255;

        const br = wideBlurRaw[idx]! / 255;
        const bg = wideBlurRaw[idx + 1]! / 255;
        const bb = wideBlurRaw[idx + 2]! / 255;

        // anti-clarity：压低 AI 常见的过度局部微反差
        r += (br - r) * clarK;
        g += (bg - g) * clarK;
        b += (bb - b) * clarK;

        // 轻微去饱和（摆脱塑料高饱和）
        const mean = (r + g + b) / 3;
        r = mean + (r - mean) * desatKeep;
        g = mean + (g - mean) * desatKeep;
        b = mean + (b - mean) * desatKeep;

        // 微妙自然白平衡偏移
        r *= wbR;
        b *= wbB;

        // 轻微抬起死黑 + 柔和高光滚降
        r = liftK + r * liftScale;
        g = liftK + g * liftScale;
        b = liftK + b * liftScale;

        if (r > 0.75) r = 0.75 + (r - 0.75) * hiRoll;
        if (g > 0.75) g = 0.75 + (g - 0.75) * hiRoll;
        if (b > 0.75) b = 0.75 + (b - 0.75) * hiRoll;

        // 真实 CMOS 暗部加权亮度噪点 + 极细微色彩噪点
        const luma = (r + g + b) / 3;
        const shadowW = Math.min(0.6, Math.max(0.15, 0.6 - luma)) / 0.6;
        const ln = fastNormal(rng) * lumaNoiseK * shadowW;
        r += ln + fastNormal(rng) * chromaNoiseK;
        g += ln + fastNormal(rng) * chromaNoiseK;
        b += ln + fastNormal(rng) * chromaNoiseK;

        // 自然镜头边缘暗角
        const dx = (x - halfW) * invHalfW;
        const dist = Math.sqrt(dx * dx + dy2);
        if (dist > 0.5) {
          const v = Math.min(1, dist - 0.5);
          const vigFactor = 1 - vigK * v * Math.sqrt(v);
          r *= vigFactor;
          g *= vigFactor;
          b *= vigFactor;
        }

        out[idx] = r <= 0 ? 0 : r >= 1 ? 255 : Math.round(r * 255);
        out[idx + 1] = g <= 0 ? 0 : g >= 1 ? 255 : Math.round(g * 255);
        out[idx + 2] = b <= 0 ? 0 : b >= 1 ? 255 : Math.round(b * 255);
      }
    }

    let post = sharp(out, { raw: { width, height, channels: 3 } });
    // 手机成像特有轻微机内粗锐化（模拟真实手机 ISP 边缘）
    if (cfg.phoneSharpen > 0) {
      post = post.sharpen({
        sigma: 0.9,
        m1: 0.4 * cfg.phoneSharpen * k,
        m2: 0.8 * cfg.phoneSharpen * k,
      });
    }

    // 真实相机 JPEG 压缩往返（抹去 AI 合成 PNG 的“无损渲染味”），再输出高质量 PNG 以兼容下游链路
    const jpegPass = await post
      .jpeg({ quality: cfg.jpegQuality, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();
    const finalBuf = await sharp(jpegPass).png({ compressionLevel: 6 }).toBuffer();

    return {
      buffer: finalBuf,
      applied: true,
      preset,
      strength: k,
      durationMs: Date.now() - start,
    };
  } catch {
    return {
      buffer: inputBuffer,
      applied: false,
      preset,
      strength: k,
      durationMs: Date.now() - start,
    };
  }
}
