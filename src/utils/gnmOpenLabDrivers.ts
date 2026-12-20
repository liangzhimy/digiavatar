/**
 * Open-source GNM facial animation drivers:
 * 1. ARKit-52 (MediaPipe FaceLandmarker) -> GNM 20 expression morph targets + head pose
 *    (inspired by edualvarado/gnm-webcam-puppet & Saganaki22/GNM-Studio)
 * 2. Text/Speech Viseme coarticulation timeline & Web Audio spectrum lip-sync
 *    (inspired by majidmanzarpour/threejs-talking-avatar, mainza-ai/projectdome,
 *     OliverA100/face-to-voice & enriquevelmai/gnm-maya)
 */

export interface HeadPoseDeg {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

export interface MediaPipeCategoryScore {
  categoryName: string;
  score: number;
}

function clamp01(v: number, max = 1.2): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(max, v));
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

/**
 * Maps MediaPipe FaceLandmarker 52 ARKit blendshape scores into GNM's 20 baked
 * expression delta keys.
 */
export function mapArkit52ToGnmWeights(
  categories: MediaPipeCategoryScore[],
  sensitivity = 1.0
): Record<string, number> {
  const s: Record<string, number> = {};
  for (const item of categories) {
    s[item.categoryName] = item.score;
  }
  const g = (name: string) => s[name] ?? 0;
  const gain = clampRange(sensitivity, 0.4, 1.8);

  const smileAvg = (g('mouthSmileLeft') + g('mouthSmileRight')) * 0.5;
  const frownAvg = (g('mouthFrownLeft') + g('mouthFrownRight')) * 0.5;
  const squintAvg = (g('eyeSquintLeft') + g('eyeSquintRight')) * 0.5;
  const sneerAvg = (g('noseSneerLeft') + g('noseSneerRight')) * 0.5;
  const upperUpAvg = (g('mouthUpperUpLeft') + g('mouthUpperUpRight')) * 0.5;
  const jawOpen = g('jawOpen');
  const rollAvg = (g('mouthRollLower') + g('mouthRollUpper')) * 0.5;
  const browUp = (g('browInnerUp') + g('browOuterUpLeft') + g('browOuterUpRight')) / 3;

  const raw: Record<string, number> = {
    HAPPY: clamp01(smileAvg * 1.15 * gain),
    SMILE_WIDE: clamp01(Math.max(0, smileAvg - 0.32) * 1.55 * gain),
    SURPRISE: clamp01((jawOpen * 0.78 + browUp * 0.35) * gain),
    STRETCH_FACE: clamp01(Math.max(0, jawOpen - 0.15) * 0.9 * gain),
    WINK_LEFT: clamp01(g('eyeBlinkLeft') * 1.15 * gain),
    WINK_RIGHT: clamp01(g('eyeBlinkRight') * 1.15 * gain),
    SQUINT: clamp01(squintAvg * 1.1 * gain),
    PUCKER: clamp01(g('mouthPucker') * 1.25 * gain),
    FUNNELER: clamp01(g('mouthFunnel') * 1.2 * gain),
    CORNERS_DOWN: clamp01(frownAvg * 1.25 * gain),
    LIPS_ROLL_IN: clamp01(rollAvg * 1.3 * gain),
    MOUTH_LEFT: clamp01(g('mouthLeft') * 1.25 * gain),
    MOUTH_RIGHT: clamp01(g('mouthRight') * 1.25 * gain),
    BLOW: clamp01(g('cheekPuff') * 1.3 * gain),
    DISGUST: clamp01(sneerAvg * 1.2 * gain),
    SNARL: clamp01(upperUpAvg * 1.1 * gain),
    COMPRESS_FACE: clamp01(((g('browDownLeft') + g('browDownRight')) * 0.5 + g('mouthPressLeft') * 0.35) * gain),
    PLATYSMA: clamp01(g('mouthStretchLeft') * 0.5 + g('mouthStretchRight') * 0.5),
  };

  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v > 0.02) {
      out[k] = Math.round(v * 1000) / 1000;
    }
  }
  return out;
}

/**
 * Extracts head rotation (yawDeg, pitchDeg, rollDeg) from a MediaPipe 4x4
 * column-major facialTransformationMatrix, mirroring yaw for natural webcam feel.
 */
export function extractHeadPoseFromMatrix4(
  matrixData: ArrayLike<number>,
  mirror = true
): HeadPoseDeg {
  if (!matrixData || matrixData.length < 16) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
  }
  // Column-major 4x4 rotation upper-left 3x3:
  // m[col*4 + row]
  const r00 = matrixData[0] ?? 1;
  const r10 = matrixData[1] ?? 0;
  const r20 = matrixData[2] ?? 0;
  const r21 = matrixData[6] ?? 0;
  const r22 = matrixData[10] ?? 1;

  const radToDeg = 180 / Math.PI;
  const sy = Math.hypot(r00, r10);
  let pitchDeg = 0;
  let yawDeg = 0;
  let rollDeg = 0;

  if (sy > 1e-5) {
    pitchDeg = Math.atan2(r21, r22) * radToDeg;
    yawDeg = Math.atan2(-r20, sy) * radToDeg;
    rollDeg = Math.atan2(r10, r00) * radToDeg;
  } else {
    pitchDeg = Math.atan2(-matrixData[9]!, matrixData[5]!) * radToDeg;
    yawDeg = Math.atan2(-r20, sy) * radToDeg;
    rollDeg = 0;
  }

  const sign = mirror ? -1 : 1;
  return {
    yawDeg: Math.round(clampRange(yawDeg * sign, -65, 65) * 10) / 10 || 0,
    pitchDeg: Math.round(clampRange(-pitchDeg, -38, 38) * 10) / 10 || 0,
    rollDeg: Math.round(clampRange(rollDeg * sign, -32, 32) * 10) / 10 || 0,
  };
}

export function smoothWeights(
  prev: Record<string, number>,
  next: Record<string, number>,
  alpha = 0.35
): Record<string, number> {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const out: Record<string, number> = {};
  for (const k of keys) {
    const p = prev[k] ?? 0;
    const n = next[k] ?? 0;
    const v = p + (n - p) * alpha;
    if (v > 0.008) {
      out[k] = v;
    }
  }
  return out;
}

export function smoothPose(prev: HeadPoseDeg, next: HeadPoseDeg, alpha = 0.32): HeadPoseDeg {
  return {
    yawDeg: Math.round((prev.yawDeg + (next.yawDeg - prev.yawDeg) * alpha) * 10) / 10,
    pitchDeg: Math.round((prev.pitchDeg + (next.pitchDeg - prev.pitchDeg) * alpha) * 10) / 10,
    rollDeg: Math.round((prev.rollDeg + (next.rollDeg - prev.rollDeg) * alpha) * 10) / 10,
  };
}

// ============================================================================
// Viseme / Speech Coarticulation Engine (Chinese + English + Punctuation pauses)
// ============================================================================

export interface VisemeKeyframe {
  startSec: number;
  endSec: number;
  char: string;
  weights: Record<string, number>;
  headNodDeg: number;
  headYawDeg: number;
}

const ROUNDED_CHARS = /[oOuUwW哦喔噢呜乌五无我沃都多波婆摸佛过国火或]/;
const WIDE_SMILE_CHARS = /[eEiIyY一衣以意你起喜笑微开美爱这给的了呢]/;
const OPEN_A_CHARS = /[aA啊哈吧吗发大他她妈家话那呀]/;
const BILABIAL_CLOSED = /[bBpPmM不白美明买满]/;
const TONGUE_CHARS = /[lLtTdDnN来乐了那你太对到天头听甜]/;
const PAUSE_CHARS = /[，,。！？!?；;：:\s\n]/;

/**
 * Generates a continuous coarticulated GNM expression keyframe timeline from text.
 */
export function buildVisemeTimelineFromText(
  text: string,
  rate = 1.0,
  intensity = 1.0
): { keyframes: VisemeKeyframe[]; totalSec: number } {
  const clean = text.trim();
  if (!clean) return { keyframes: [], totalSec: 0 };

  const safeRate = clampRange(rate, 0.5, 1.8);
  const gain = clampRange(intensity, 0.4, 1.5);
  const keyframes: VisemeKeyframe[] = [];
  let cursor = 0;

  const chars = Array.from(clean);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    const isCjk = /[\u4e00-\u9fff]/.test(ch);
    if (PAUSE_CHARS.test(ch)) {
      const dur = /[。！？!?\n]/.test(ch) ? 0.32 / safeRate : 0.16 / safeRate;
      keyframes.push({
        startSec: cursor,
        endSec: cursor + dur,
        char: ch,
        weights: { HAPPY: 0.12 * gain },
        headNodDeg: 0,
        headYawDeg: 0,
      });
      cursor += dur;
      continue;
    }

    const baseDur = (isCjk ? 0.21 : 0.085) / safeRate;
    const weights: Record<string, number> = {
      HAPPY: 0.16 * gain,
    };

    if (BILABIAL_CLOSED.test(ch)) {
      weights.LIPS_ROLL_IN = 0.42 * gain;
      weights.SURPRISE = 0.05 * gain;
    } else if (ROUNDED_CHARS.test(ch)) {
      weights.PUCKER = 0.48 * gain;
      weights.FUNNELER = 0.52 * gain;
      weights.SURPRISE = 0.26 * gain;
    } else if (OPEN_A_CHARS.test(ch)) {
      weights.SURPRISE = 0.62 * gain;
      weights.STRETCH_FACE = 0.44 * gain;
      weights.SMILE_WIDE = 0.22 * gain;
    } else if (WIDE_SMILE_CHARS.test(ch)) {
      weights.SMILE_WIDE = 0.52 * gain;
      weights.HAPPY = 0.48 * gain;
      weights.SURPRISE = 0.22 * gain;
    } else if (TONGUE_CHARS.test(ch)) {
      weights.TONGUE_CENTER = 0.36 * gain;
      weights.SURPRISE = 0.34 * gain;
      weights.STRETCH_FACE = 0.24 * gain;
    } else {
      // Balanced conversational syllable envelope (varied deterministically by char code)
      const h = ch.charCodeAt(0) % 4;
      weights.SURPRISE = (0.28 + h * 0.08) * gain;
      weights.STRETCH_FACE = (0.18 + ((h + 1) % 3) * 0.09) * gain;
      if (h === 1) weights.FUNNELER = 0.28 * gain;
      if (h === 2) weights.SMILE_WIDE = 0.26 * gain;
    }

    const phase = i * 0.85;
    keyframes.push({
      startSec: cursor,
      endSec: cursor + baseDur,
      char: ch,
      weights,
      headNodDeg: Math.sin(phase) * 2.8,
      headYawDeg: Math.cos(phase * 0.6) * 3.4,
    });
    cursor += baseDur;
  }

  return { keyframes, totalSec: Math.max(0.2, cursor) };
}

/**
 * Samples smooth coarticulated morph weights + subtle head micro-motion at `timeSec`.
 */
export function sampleVisemeTimeline(
  keyframes: VisemeKeyframe[],
  timeSec: number
): { weights: Record<string, number>; poseDelta: HeadPoseDeg } {
  if (keyframes.length === 0) {
    return { weights: {}, poseDelta: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 } };
  }

  const active =
    keyframes.find((k) => timeSec >= k.startSec && timeSec <= k.endSec) ||
    keyframes[keyframes.length - 1]!;
  const span = Math.max(0.01, active.endSec - active.startSec);
  const localT = clampRange((timeSec - active.startSec) / span, 0, 1);
  // Smooth bell envelope within each syllable for organic coarticulation
  const envelope = Math.sin(localT * Math.PI);
  const env = 0.35 + 0.65 * envelope;

  const weights: Record<string, number> = {};
  for (const [k, v] of Object.entries(active.weights)) {
    weights[k] = Math.round(v * env * 1000) / 1000;
  }

  // Periodic natural blink every ~3.4 seconds
  const blinkCycle = timeSec % 3.4;
  if (blinkCycle > 3.16 && blinkCycle < 3.34) {
    const bPhase = Math.sin(((blinkCycle - 3.16) / 0.18) * Math.PI);
    weights.WINK_LEFT = Math.max(weights.WINK_LEFT ?? 0, bPhase * 0.85);
    weights.WINK_RIGHT = Math.max(weights.WINK_RIGHT ?? 0, bPhase * 0.85);
  }

  return {
    weights,
    poseDelta: {
      yawDeg: Math.round(active.headYawDeg * env * 10) / 10,
      pitchDeg: Math.round(active.headNodDeg * env * 10) / 10,
      rollDeg: Math.round(Math.sin(timeSec * 1.4) * 1.6 * 10) / 10,
    },
  };
}

/**
 * Maps Web Audio FFT frequency spectrum bins (0..255) into real-time GNM lip-sync weights.
 */
export function mapAudioSpectrumToGnmWeights(
  freqBins: Uint8Array,
  intensity = 1.0,
  elapsedSec = 0
): { weights: Record<string, number>; poseDelta: HeadPoseDeg; rms: number } {
  const n = freqBins.length;
  if (n === 0) {
    return { weights: {}, poseDelta: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 }, rms: 0 };
  }

  const lowEnd = Math.max(2, Math.floor(n * 0.12));
  const midEnd = Math.max(lowEnd + 2, Math.floor(n * 0.42));
  const highEnd = Math.max(midEnd + 2, Math.floor(n * 0.78));

  let lowSum = 0;
  let midSum = 0;
  let highSum = 0;
  for (let i = 1; i < lowEnd; i += 1) lowSum += freqBins[i]!;
  for (let i = lowEnd; i < midEnd; i += 1) midSum += freqBins[i]!;
  for (let i = midEnd; i < highEnd; i += 1) highSum += freqBins[i]!;

  const low = lowSum / Math.max(1, lowEnd - 1) / 255;
  const mid = midSum / Math.max(1, midEnd - lowEnd) / 255;
  const high = highSum / Math.max(1, highEnd - midEnd) / 255;
  const rms = low * 0.45 + mid * 0.4 + high * 0.15;

  const gain = clampRange(intensity, 0.4, 1.6);
  const gate = rms > 0.045 ? (rms - 0.045) * 1.9 : 0;

  const weights: Record<string, number> = {};
  if (gate > 0.01) {
    weights.SURPRISE = clamp01((mid * 1.15 + low * 0.55) * gain);
    weights.STRETCH_FACE = clamp01(low * 0.95 * gain);
    weights.FUNNELER = clamp01(Math.max(0, low - mid * 0.5) * 1.15 * gain);
    weights.SMILE_WIDE = clamp01(high * 1.1 * gain);
    weights.HAPPY = clamp01((0.15 + high * 0.45) * gain);
    if (high > 0.25 && mid > 0.2) {
      weights.TONGUE_CENTER = clamp01(high * 0.55 * gain);
    }
  } else {
    weights.HAPPY = 0.1;
  }

  // Periodic natural blink
  const blinkCycle = elapsedSec % 3.8;
  if (blinkCycle > 3.58 && blinkCycle < 3.74) {
    const b = Math.sin(((blinkCycle - 3.58) / 0.16) * Math.PI);
    weights.WINK_LEFT = b * 0.85;
    weights.WINK_RIGHT = b * 0.85;
  }

  return {
    weights,
    rms,
    poseDelta: {
      yawDeg: Math.round(Math.sin(elapsedSec * 1.9) * gate * 4.5 * 10) / 10,
      pitchDeg: Math.round(Math.cos(elapsedSec * 2.7) * gate * 3.2 * 10) / 10,
      rollDeg: Math.round(Math.sin(elapsedSec * 1.3) * gate * 2.2 * 10) / 10,
    },
  };
}
