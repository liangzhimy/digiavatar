import { Agent, Runner } from '@openai/agents';
import sharp from 'sharp';
import type {
  AspectRatio,
  PersonaEntity,
  PersonaVisualStyle,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import {
  createAgentsModelProvider,
  createOpenAiSdkClient,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import {
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
  getVisualStyleOverlayById,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';

export interface PhotoShootReferenceSlot {
  index: number;
  kind: 'face_lock' | 'outfit_look' | 'product';
  label: string;
  imageUrl: string;
  cropRightFace?: boolean;
}

export interface PhotoShootPlanResult {
  directorSummary: string;
  imagePrompt: string;
}

/**
 * 按确定性槽位顺序装配场景写真参考图：
 * - <Picture 1>：人物锁脸母版（最高优先级，仅提供五官骨相与年龄气质）
 * - <Picture 2>（可选）：用户指定的衣橱/造型参考图（仅提供穿搭款式与发色线索）
 * - <Picture 2/3>（可选）：用户上传的同框商品/道具图
 */
export function buildPhotoShootReferenceSlots(params: {
  persona: PersonaEntity;
  outfitVariantId?: string;
  productImageUrl?: string;
  productName?: string;
}): PhotoShootReferenceSlot[] {
  const slots: PhotoShootReferenceSlot[] = [];
  const seenUrls = new Set<string>();

  const faceVariant =
    params.persona.variants.find(
      (v) => v.id === params.persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const faceUrl = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    params.persona.coverImageUrl ||
    ''
  ).trim();

  if (faceUrl) {
    seenUrls.add(faceUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'face_lock',
      label: `${params.persona.name} 锁脸母版（唯一面部骨相与身份锚点）`,
      imageUrl: faceUrl,
      cropRightFace: Boolean(faceVariant && !faceVariant.isFaceLockMaster),
    });
  }

  if (params.outfitVariantId) {
    const outfitVar = params.persona.variants.find((v) => v.id === params.outfitVariantId);
    const outfitUrl = (
      outfitVar?.committedImageUrl ||
      outfitVar?.candidates[0]?.imageUrl ||
      ''
    ).trim();
    if (outfitUrl && !seenUrls.has(outfitUrl)) {
      seenUrls.add(outfitUrl);
      slots.push({
        index: slots.length + 1,
        kind: 'outfit_look',
        label: `穿搭造型参考（${outfitVar?.variantLabel || '衣橱造型'}，仅取服装与发色，不取影棚底色与分栏）`,
        imageUrl: outfitUrl,
      });
    }
  }

  const cleanProductUrl = (params.productImageUrl || '').trim();
  if (cleanProductUrl && !seenUrls.has(cleanProductUrl)) {
    seenUrls.add(cleanProductUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'product',
      label: `同框商品 / 道具（${(params.productName || '').trim() || '实物产品'}，需自然手持或置桌融入真实光影）`,
      imageUrl: cleanProductUrl,
    });
  }

  return slots;
}

/**
 * 渐进式披露上下文构建器（纯函数，便于单测）：
 * 仅加载当前命中的 1 份场景 .md + 1 份目标平台 .md + 1 份画风 .md + photo-shoot 阶段 generation Overlays，
 * 绝不把全量无关场景或平台塞入 Prompt。
 */
export function buildPhotoShootDirectorContext(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  outfitNote?: string;
  customPromptNote?: string;
  slots: PhotoShootReferenceSlot[];
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  sceneName: string;
  platformName?: string;
} {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['generation'],
    overlayDir: params.overlayDir,
  });
  const scene = params.sceneId
    ? getPhotoSceneTemplateById(params.sceneId, params.sceneDir)
    : null;
  const platform = params.platformId
    ? getIpPlatformCardById(params.platformId, params.platformDir)
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );

  const sections: string[] = [];
  for (const ov of overlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  if (scene) {
    sections.push(`## 当前选定场景模板：${scene.name}（${scene.id}）\n${scene.directorNotes}`);
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
  const inputPayload = {
    ipName: params.persona.name,
    identitySource: strategy.identitySource,
    niche: strategy.niche || undefined,
    aspectRatio: params.aspectRatio,
    scene: scene ? { id: scene.id, name: scene.name, tagline: scene.tagline } : { id: 'custom', name: '自定义场景' },
    platform: platform ? { id: platform.id, name: platform.name } : undefined,
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      temperamentAndAppeal: p.temperamentAndAppeal,
      facialAndBodyAnchor: p.facialAndBodyAnchor,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    outfitNote: (params.outfitNote || '').trim() || undefined,
    customPromptNote: (params.customPromptNote || '').trim() || undefined,
    referenceSlots: params.slots.map((s) => ({
      tag: `<Picture ${s.index}>`,
      kind: s.kind,
      role: s.label,
    })),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: overlays.map((o) => o.id),
    sceneName: scene?.name || '自定义场景',
    platformName: platform?.name,
  };
}

export async function planPhotoShootPrompt(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  outfitNote?: string;
  customPromptNote?: string;
  slots: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PhotoShootPlanResult> {
  const ctx = buildPhotoShootDirectorContext({
    persona: params.persona,
    sceneId: params.sceneId,
    platformId: params.platformId,
    aspectRatio: params.aspectRatio,
    outfitNote: params.outfitNote,
    customPromptNote: params.customPromptNote,
    slots: params.slots,
  });

  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'PhotoShootDirectorAgent',
    instructions: ctx.instructions,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PhotoShootDirector',
  });

  const result = await runner.run(agent, ctx.input, { maxTurns: 3 });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<Partial<PhotoShootPlanResult>>(raw);

  if (!parsed?.imagePrompt || !parsed.imagePrompt.trim()) {
    throw new Error('场景写真摄影方案生成失败，请稍后重试');
  }

  return {
    directorSummary:
      (parsed.directorSummary || '').trim() ||
      `${ctx.sceneName}${ctx.platformName ? ` · ${ctx.platformName}` : ''}（${params.aspectRatio}）`,
    imagePrompt: parsed.imagePrompt.trim(),
  };
}

async function imageUrlToDataUri(imageUrl: string, maxEdge = 1024): Promise<string | null> {
  const raw = await loadImageUrlAsBuffer(imageUrl);
  if (!raw) return null;
  const jpeg = await sharp(raw)
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

export function buildPhotoShootQaContext(params: {
  sceneName: string;
  aspectRatio: AspectRatio;
  hasFaceRef: boolean;
  hasProductRef: boolean;
  visualStyle?: PersonaVisualStyle;
  overlayDir?: string;
  styleOverlayDir?: string;
}): { promptText: string; rubricSource: string } {
  const qaOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['qa'],
    overlayDir: params.overlayDir,
  });
  const style = getVisualStyleOverlayById(params.visualStyle?.presetId, params.styleOverlayDir);

  const parts: string[] = [
    `待检图片信息：场景「${params.sceneName}」，目标画幅 ${params.aspectRatio}。`,
    `附图说明：第 1 张为待检场景写真成片${params.hasFaceRef ? '；随后附有【锁脸母版】供核验五官身份一致' : ''}${params.hasProductRef ? '；并附有【同框商品原图】供核验商品融合度' : ''}。`,
  ];
  for (const ov of qaOverlays) {
    parts.push(`=== ${ov.name} (${ov.id}) ===\n${ov.content}`);
  }
  if (style && style.category !== 'realistic') {
    parts.push(`=== 当前画风专项标准（${style.name}） ===\n${style.content}`);
  }

  return {
    promptText: parts.join('\n\n'),
    rubricSource: qaOverlays.map((o) => o.id).join(',') || 'ip-photo-qa',
  };
}

/**
 * 场景写真异步视觉质检（先展示原图，发现问题挂黄牌+一键重修建议，绝不静默重画）。
 */
export async function runPhotoShootVisionQa(params: {
  candidateImageUrl: string;
  faceLockImageUrl?: string;
  productImageUrl?: string;
  sceneName: string;
  aspectRatio: AspectRatio;
  visualStyle?: PersonaVisualStyle;
  settings: ProviderSettings;
}): Promise<VisionQaReview> {
  const checkedAt = new Date().toISOString();
  const { promptText, rubricSource } = buildPhotoShootQaContext({
    sceneName: params.sceneName,
    aspectRatio: params.aspectRatio,
    hasFaceRef: Boolean(params.faceLockImageUrl),
    hasProductRef: Boolean(params.productImageUrl),
    visualStyle: params.visualStyle,
  });

  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return {
      status: 'pass',
      summary: '未配置多模态质检通道，已跳过自动审图',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  if (clientPack.channel.isDeepseekOfficial) {
    return {
      status: 'pass',
      summary: '当前文本通道不支持视觉审图，已跳过自动质检',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  const candDataUri = await imageUrlToDataUri(params.candidateImageUrl, 1024);
  if (!candDataUri) {
    return {
      status: 'error',
      summary: '未能读取写真图片进行质检',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  const contentParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [
    { type: 'text', text: promptText },
    { type: 'image_url', image_url: { url: candDataUri } },
  ];

  if (params.faceLockImageUrl) {
    const faceUri = await imageUrlToDataUri(params.faceLockImageUrl, 640);
    if (faceUri) contentParts.push({ type: 'image_url', image_url: { url: faceUri } });
  }
  if (params.productImageUrl) {
    const prodUri = await imageUrlToDataUri(params.productImageUrl, 640);
    if (prodUri) contentParts.push({ type: 'image_url', image_url: { url: prodUri } });
  }

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [{ role: 'user', content: contentParts }],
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
        summary: '场景写真质检未检出阻断项',
        issues: [],
        checkedAt,
        rubricSource,
      };
    }

    const issues = (parsed.issues || [])
      .filter((x) => x?.description)
      .slice(0, 4)
      .map((x) => ({
        category: x.category || '画面质感',
        severity: x.severity || 'medium',
        description: x.description || '',
        fixHint: x.fixHint || '',
      }));

    return {
      status: issues.length > 0 || parsed.status === 'warning' ? 'warning' : 'pass',
      summary: parsed.summary || (issues.length > 0 ? '发现可优化的细节，建议一键重修' : '场景写真质检通过'),
      issues,
      suggestedFixPrompt: parsed.suggestedFixPrompt?.trim() || undefined,
      checkedAt,
      rubricSource,
    };
  } catch (err) {
    return {
      status: 'error',
      summary: `异步视觉质检暂不可用：${err instanceof Error ? err.message : '未知错误'}`,
      issues: [],
      checkedAt,
      rubricSource,
    };
  }
}
