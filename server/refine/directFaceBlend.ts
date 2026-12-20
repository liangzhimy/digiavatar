import type { PersonaEntity } from '../types.js';
import type { SkillShelfTrace } from '../agents/skillShelfTools.js';
import {
  getVisualStyleOverlayById,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import type { FaceBlendRatioMode } from './compositionPlan.js';

export interface DirectFaceBlendResult {
  prompt: string;
  reply: string;
  trace: SkillShelfTrace;
}

function extractMarkedBlock(
  markdown: string,
  kind: 'template' | 'snippet',
  name: string
): string {
  const startTag = `<!-- ${kind}:${name}:start -->`;
  const endTag = `<!-- ${kind}:${name}:end -->`;
  const startIdx = markdown.indexOf(startTag);
  if (startIdx < 0) return '';
  const bodyStart = startIdx + startTag.length;
  const endIdx = markdown.indexOf(endTag, bodyStart);
  if (endIdx < 0) return '';
  return markdown.slice(bodyStart, endIdx).trim();
}

export function extractFaceBlendExtraNote(directorInstruction: string): string {
  const raw = (directorInstruction || '').trim();
  if (!raw) return '';

  const explicitMatch = raw.match(/[；;]\s*补充要求[：:]\s*([\s\S]+)$/);
  if (explicitMatch?.[1]) {
    return explicitMatch[1].trim();
  }

  // 前端内置标准融脸模板指令不含额外补充需求时返回空，避免重复套话干扰生图模型
  if (/^融脸（双脸融合/.test(raw)) {
    return '';
  }

  return raw;
}

export function buildDirectFaceBlendPrompt(params: {
  persona: PersonaEntity;
  ratioMode: FaceBlendRatioMode;
  directorInstruction: string;
  overlayDir?: string;
  styleOverlayDir?: string;
}): DirectFaceBlendResult | null {
  const overlays = scanDiskOverlays({
    stage: 'character',
    scopes: ['generation'],
    overlayDir: params.overlayDir,
  });
  const blendOverlay = overlays.find((o) => o.id === 'character-face-blend');
  if (!blendOverlay) return null;

  const template = extractMarkedBlock(
    blendOverlay.content,
    'template',
    'direct-face-blend-3x4'
  );
  if (!template) return null;

  const ratioSnippetKey =
    params.ratioMode === 'keep_more'
      ? 'ratio-keep-more'
      : params.ratioMode === 'new_more'
        ? 'ratio-new-more'
        : 'ratio-balanced';
  const ratioClause =
    extractMarkedBlock(blendOverlay.content, 'snippet', ratioSnippetKey) ||
    extractMarkedBlock(blendOverlay.content, 'snippet', 'ratio-balanced');

  const activeStyle = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isStylized = Boolean(activeStyle && activeStyle.category !== 'realistic');

  let styleClause = '';
  if (isStylized && activeStyle) {
    const stylizedTpl = extractMarkedBlock(
      blendOverlay.content,
      'snippet',
      'style-stylized'
    );
    styleClause = stylizedTpl
      .replace(/\{\{STYLE_NAME\}\}/g, activeStyle.name)
      .replace(/\{\{STYLE_TAGLINE\}\}/g, activeStyle.tagline || activeStyle.category);
    if (styleClause) styleClause += '\n';
  } else {
    const realisticTpl = extractMarkedBlock(
      blendOverlay.content,
      'snippet',
      'style-realistic'
    );
    if (realisticTpl) styleClause = `${realisticTpl}\n`;
  }

  const hairSummary = (params.persona.profile.hairstyleSummary?.[0] || '').trim();
  let hairClause = '';
  if (hairSummary) {
    const hairTpl = extractMarkedBlock(blendOverlay.content, 'snippet', 'hair-clue');
    if (hairTpl) {
      hairClause = `${hairTpl.replace(/\{\{HAIR_SUMMARY\}\}/g, hairSummary)}\n`;
    }
  }

  const extraText = extractFaceBlendExtraNote(params.directorInstruction);
  let userExtraNote = '';
  if (extraText) {
    const extraTpl = extractMarkedBlock(
      blendOverlay.content,
      'snippet',
      'user-extra-note'
    );
    if (extraTpl) {
      userExtraNote = extraTpl.replace(/\{\{EXTRA_TEXT\}\}/g, extraText);
    }
  }

  const prompt = template
    .replace(/\{\{RATIO_CLAUSE\}\}/g, ratioClause)
    .replace(/\{\{STYLE_CLAUSE\}\}/g, styleClause)
    .replace(/\{\{HAIR_CLAUSE\}\}/g, hairClause)
    .replace(/\{\{USER_EXTRA_NOTE\}\}/g, userExtraNote)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!prompt) return null;

  const ratioLabel =
    params.ratioMode === 'keep_more'
      ? '7:3（偏当前脸）'
      : params.ratioMode === 'new_more'
        ? '3:7（偏参考脸）'
        : '5:5（均衡融合）';

  const loadedOverlays = [blendOverlay.id];
  if (activeStyle) {
    loadedOverlays.push(`style:${activeStyle.id}`);
  }

  return {
    prompt,
    reply: `已按 ${ratioLabel} 走 0-LLM 原图直通模式，将两张脸等尺紧裁后直接送入生图模型全新重绘。`,
    trace: {
      activatedSkills: ['direct-face-blend'],
      readReferences: [],
      loadedOverlays,
    },
  };
}
