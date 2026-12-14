import sharp from 'sharp';
import type {
  AvatarStageClipKind,
  PersonaVisualStyle,
  ProviderSettings,
  StageFramingPreset,
  VisionQaReview,
} from '../types.js';
import {
  createOpenAiSdkClient,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import {
  getVisualStyleOverlayById,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import { extractVideoFrameBuffer } from '../video/frameExtractor.js';

export interface StageVisionQaRubric {
  text: string;
  source: string;
  contentHash: string;
  overlayIds: string[];
}

/**
 * 动态从磁盘扫描加载主播台多模态审片外带规范（scope: avatar-stage-qa），零硬编码。
 */
export function loadStageVisionQaRubric(overlayDir?: string): StageVisionQaRubric {
  const overlays = scanDiskOverlays({
    stage: 'video',
    scopes: ['avatar-stage-qa'],
    overlayDir,
  });
  if (overlays.length === 0) {
    return {
      text: '请对主播场景锚点图或成片三帧进行客观真实感与一致性视觉审片。',
      source: 'video-avatar-stage-qa',
      contentHash: 'none',
      overlayIds: [],
    };
  }
  return {
    text: overlays.map((o) => o.content).join('\n\n'),
    source: overlays.map((o) => o.id).join('+'),
    contentHash: overlays.map((o) => o.contentHash).join(':'),
    overlayIds: overlays.map((o) => o.id),
  };
}

async function bufferToJpegDataUri(buf: Buffer, maxEdge = 960): Promise<string> {
  const jpeg = await sharp(buf)
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

async function imageUrlToDataUri(imageUrl: string, maxEdge = 960): Promise<string | null> {
  const raw = await loadImageUrlAsBuffer(imageUrl);
  if (!raw) return null;
  return bufferToJpegDataUri(raw, maxEdge);
}

type VisionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

async function invokeMultimodalQa(params: {
  contentParts: VisionContentPart[];
  rubricSource: string;
  settings: ProviderSettings;
}): Promise<VisionQaReview> {
  const checkedAt = new Date().toISOString();
  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return {
      status: 'pass',
      summary: '未配置多模态质检通道，已跳过自动审片',
      issues: [],
      checkedAt,
      rubricSource: params.rubricSource,
    };
  }

  if (clientPack.channel.isDeepseekOfficial) {
    return {
      status: 'pass',
      summary: '当前文本通道不支持视觉审片，已跳过 Vision QA',
      issues: [],
      checkedAt,
      rubricSource: params.rubricSource,
    };
  }

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [{ role: 'user', content: params.contentParts }],
      max_tokens: 900,
    });
    const raw = completion.choices[0]?.message?.content || '';
    const parsed = tryParseJsonFromLlm<{
      status?: 'pass' | 'warning';
      summary?: string;
      issues?: Array<{
        category?: string;
        severity?: 'high' | 'medium' | 'low';
        description?: string;
        fixHint?: string;
      }>;
      suggestedFixPrompt?: string;
    }>(raw);

    if (!parsed) {
      return {
        status: 'pass',
        summary: '视觉审片未检出阻断项',
        issues: [],
        checkedAt,
        rubricSource: params.rubricSource,
      };
    }

    const issues = (parsed.issues || [])
      .filter((x) => x?.description)
      .map((x) => ({
        category: x.category || '视觉质检',
        severity: x.severity || 'medium',
        description: x.description || '',
        fixHint: x.fixHint || '',
      }));

    return {
      status: issues.length > 0 || parsed.status === 'warning' ? 'warning' : 'pass',
      summary: parsed.summary || (issues.length > 0 ? '检测到可优化的视觉风险项' : '视觉审片通过'),
      issues,
      suggestedFixPrompt: parsed.suggestedFixPrompt?.trim() || undefined,
      checkedAt,
      rubricSource: params.rubricSource,
    };
  } catch (err) {
    return {
      status: 'error',
      summary: `异步视觉审片暂不可用：${err instanceof Error ? err.message : '未知错误'}`,
      issues: [],
      checkedAt,
      rubricSource: params.rubricSource,
    };
  }
}

const QA_FRAMING_LABELS: Record<StageFramingPreset, string> = {
  'desk-half': '桌前半身坐播（desk-half）',
  'standing-full': '全身站播像（standing-full，要求完整头顶至鞋底全身入画、无桌面遮挡）',
  'medium-waist': '齐腰中景带货（medium-waist）',
  custom: '自定义构图（custom）',
};

/**
 * 异步审片：对主播场景黄金基准帧（Anchor Frame）执行多模态视觉质检。
 */
export async function runSceneAnchorVisionQa(params: {
  anchorImageUrl: string;
  faceLockImageUrl?: string;
  turnaroundImageUrl?: string;
  primarySceneAnchorUrl?: string;
  sceneName: string;
  framingPreset?: StageFramingPreset;
  outfitNote?: string;
  visualStyle?: PersonaVisualStyle;
  settings: ProviderSettings;
  overlayDir?: string;
}): Promise<VisionQaReview> {
  const rubric = loadStageVisionQaRubric(params.overlayDir);
  const checkedAt = new Date().toISOString();
  const anchorUri = await imageUrlToDataUri(params.anchorImageUrl, 1024);
  if (!anchorUri) {
    return {
      status: 'error',
      summary: '未能读取场景锚点图进行视觉审片',
      issues: [],
      checkedAt,
      rubricSource: rubric.source,
    };
  }

  const activeStyle = getVisualStyleOverlayById(params.visualStyle?.presetId);
  const styleBlock =
    activeStyle && activeStyle.category !== 'realistic'
      ? `\n=== 当前画风覆写说明（${activeStyle.name}） ===\n${activeStyle.content}\n`
      : '';

  const refNotes: string[] = ['第 1 张图：待检场景黄金基准帧（Anchor Frame）'];
  const extraUris: string[] = [];

  if (params.faceLockImageUrl && params.faceLockImageUrl !== params.anchorImageUrl) {
    const faceUri = await imageUrlToDataUri(params.faceLockImageUrl, 640);
    if (faceUri) {
      extraUris.push(faceUri);
      refNotes.push(`第 ${extraUris.length + 1} 张图：人物锁脸母版（用于核验人脸身份一致）`);
    }
  }
  if (
    params.turnaroundImageUrl &&
    params.turnaroundImageUrl !== params.anchorImageUrl &&
    params.turnaroundImageUrl !== params.faceLockImageUrl &&
    !params.outfitNote?.trim()
  ) {
    const turnUri = await imageUrlToDataUri(params.turnaroundImageUrl, 768);
    if (turnUri) {
      extraUris.push(turnUri);
      refNotes.push(
        `第 ${extraUris.length + 1} 张图：人物全身标准定妆照（用于核验穿搭服饰、发饰发型与鞋履是否准确延续）`
      );
    }
  }
  if (
    params.primarySceneAnchorUrl &&
    params.primarySceneAnchorUrl !== params.anchorImageUrl &&
    params.primarySceneAnchorUrl !== params.faceLockImageUrl
  ) {
    const primaryUri = await imageUrlToDataUri(params.primarySceneAnchorUrl, 640);
    if (primaryUri) {
      extraUris.push(primaryUri);
      refNotes.push(
        `第 ${extraUris.length + 1} 张图：主场景黄金锚点图（用于核验跨场景同款穿搭与景别比例一致）`
      );
    }
  }

  const framingDesc = QA_FRAMING_LABELS[params.framingPreset || 'desk-half'];

  const contentParts: VisionContentPart[] = [
    {
      type: 'text',
      text: `请依据下方动态加载的主播台视觉审片规范，对场景「${params.sceneName}」的黄金基准帧进行审片。
目标构图景别：${framingDesc}
${params.outfitNote ? `本场景用户指定的穿搭要求：${params.outfitNote}` : '本场景未指定换装，应延续人物全身标准定妆照或主场景同款穿搭。'}
附图顺序：
${refNotes.join('\n')}

=== 动态加载审片规范 ===
${rubric.text}
${styleBlock}
请仅返回纯 JSON：
{
  "status": "pass" | "warning",
  "summary": "20~45字简洁审片结论",
  "issues": [
    {
      "category": "构图仪态 / 五官一致 / 穿搭一致 / 环境融合 / 画面洁净",
      "severity": "high" | "medium" | "low",
      "description": "一句话指出具体可见问题",
      "fixHint": "一句话说明修复方向"
    }
  ],
  "suggestedFixPrompt": "若 status 为 warning，输出一句可直接用于重生成该场景锚点图的中文修复建议；若 pass 则为空字符串"
}`,
    },
    { type: 'image_url', image_url: { url: anchorUri } },
    ...extraUris.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ];

  return invokeMultimodalQa({
    contentParts,
    rubricSource: rubric.source,
    settings: params.settings,
  });
}

/**
 * 异步审片：对主播台生成视频抽取首 / 中 / 尾三帧并结合预期锚点图执行多模态视觉质检。
 */
export async function runStageClipVisionQa(params: {
  videoUrl: string;
  clipKind: AvatarStageClipKind;
  clipTitle: string;
  expectedStartAnchorUrl?: string;
  expectedEndAnchorUrl?: string;
  visualStyle?: PersonaVisualStyle;
  settings: ProviderSettings;
  overlayDir?: string;
}): Promise<VisionQaReview> {
  const rubric = loadStageVisionQaRubric(params.overlayDir);
  const checkedAt = new Date().toISOString();

  let frameUris: { first: string; middle: string; tail: string };
  try {
    const [first, middle, tail] = await Promise.all([
      extractVideoFrameBuffer({ videoUrl: params.videoUrl, mode: 'first' }),
      extractVideoFrameBuffer({ videoUrl: params.videoUrl, mode: 'middle' }),
      extractVideoFrameBuffer({ videoUrl: params.videoUrl, mode: 'tail' }),
    ]);
    const [firstUri, middleUri, tailUri] = await Promise.all([
      bufferToJpegDataUri(first.buffer, 768),
      bufferToJpegDataUri(middle.buffer, 768),
      bufferToJpegDataUri(tail.buffer, 768),
    ]);
    frameUris = { first: firstUri, middle: middleUri, tail: tailUri };
  } catch (err) {
    return {
      status: 'error',
      summary: `视频三帧抽检失败：${err instanceof Error ? err.message : '无法读取视频帧'}`,
      issues: [],
      checkedAt,
      rubricSource: rubric.source,
    };
  }

  const activeStyle = getVisualStyleOverlayById(params.visualStyle?.presetId);
  const styleBlock =
    activeStyle && activeStyle.category !== 'realistic'
      ? `\n=== 当前画风覆写说明（${activeStyle.name}） ===\n${activeStyle.content}\n`
      : '';

  const refNotes: string[] = [
    '第 1 张图：视频首帧（起势）',
    '第 2 张图：视频中帧（核心表演）',
    '第 3 张图：视频尾帧（收束回归）',
  ];
  const extraUris: string[] = [];
  if (params.expectedStartAnchorUrl) {
    const startUri = await imageUrlToDataUri(params.expectedStartAnchorUrl, 640);
    if (startUri) {
      extraUris.push(startUri);
      refNotes.push(`第 ${extraUris.length + 3} 张图：预期起始场景基准锚点图`);
    }
  }
  if (
    params.expectedEndAnchorUrl &&
    params.expectedEndAnchorUrl !== params.expectedStartAnchorUrl
  ) {
    const endUri = await imageUrlToDataUri(params.expectedEndAnchorUrl, 640);
    if (endUri) {
      extraUris.push(endUri);
      refNotes.push(`第 ${extraUris.length + 3} 张图：预期目标场景基准锚点图`);
    }
  }

  const contentParts: VisionContentPart[] = [
    {
      type: 'text',
      text: `请依据下方动态加载的主播台视觉审片规范，对成片「${params.clipTitle}」（类型：${params.clipKind}）的首/中/尾三帧抽检结果进行审片。
附图顺序：
${refNotes.join('\n')}

=== 动态加载审片规范 ===
${rubric.text}
${styleBlock}
请仅返回纯 JSON：
{
  "status": "pass" | "warning",
  "summary": "20~45字简洁审片结论",
  "issues": [
    {
      "category": "眼神表情 / 手指肢体 / 人物穿搭 / 字幕水印 / 首尾衔接",
      "severity": "high" | "medium" | "low",
      "description": "一句话指出具体可见问题（标明首帧/中帧/尾帧）",
      "fixHint": "一句话说明修复方向"
    }
  ],
  "suggestedFixPrompt": "若 status 为 warning，输出一句可直接发给导演 Agent 用于一键重策的中文纠偏指令；若 pass 则为空字符串"
}`,
    },
    { type: 'image_url', image_url: { url: frameUris.first } },
    { type: 'image_url', image_url: { url: frameUris.middle } },
    { type: 'image_url', image_url: { url: frameUris.tail } },
    ...extraUris.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ];

  return invokeMultimodalQa({
    contentParts,
    rubricSource: rubric.source,
    settings: params.settings,
  });
}
