import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OVERLAYS_DIR } from '../paths.js';

export type GnmLabTemplateName =
  | 'gnm-prior-shoot-guided'
  | 'gnm-prior-shoot-baseline'
  | 'gnm-blend-3d-portrait'
  | 'gnm-original-3d-portrait'
  | 'gnm-pose-steal-shoot'
  | 'gnm-pose-library-shoot'
  | 'gnm-multiview-realistic'
  | 'gnm-sticker-realistic'
  | 'gnm-sticker-film-anime'
  | 'gnm-sticker-chibi-3d'
  | 'gnm-sticker-crayon-doodle'
  | 'gnm-sticker-retro-pixel'
  | 'gnm-sticker-plush-felt'
  | 'gnm-sticker-ink-meme'
  | 'gnm-sticker-duo-realistic'
  | 'gnm-sticker-duo-film-anime'
  | 'gnm-sticker-duo-chibi-3d'
  | 'gnm-sticker-duo-crayon-doodle'
  | 'gnm-sticker-duo-retro-pixel'
  | 'gnm-sticker-duo-plush-felt'
  | 'gnm-sticker-duo-ink-meme'
  | 'gnm-sticker-script-planner'
  | 'gnm-sticker-caption-remix'
  | 'gnm-sticker-pack-caption-rewrite'
  | 'gnm-sticker-meme-steal-vision'
  | 'gnm-sticker-style-spec-realistic'
  | 'gnm-sticker-style-spec-film-anime'
  | 'gnm-sticker-style-spec-chibi-3d'
  | 'gnm-sticker-style-spec-crayon-doodle'
  | 'gnm-sticker-style-spec-retro-pixel'
  | 'gnm-sticker-style-spec-plush-felt'
  | 'gnm-sticker-style-spec-ink-meme'
  | 'gnm-sticker-pose-guide-solo'
  | 'gnm-sticker-pose-guide-duo'
  | 'gnm-sticker-direct-solo'
  | 'gnm-sticker-direct-duo'
  | 'gnm-mirror-3view'
  | 'gnm-mirror-3view-direct'
  | 'gnm-open-lab-ai-pose';

function extractMarkedTemplate(markdown: string, name: string): string {
  const startTag = `<!-- template:${name}:start -->`;
  const endTag = `<!-- template:${name}:end -->`;
  const startIdx = markdown.indexOf(startTag);
  if (startIdx < 0) return '';
  const bodyStart = startIdx + startTag.length;
  const endIdx = markdown.indexOf(endTag, bodyStart);
  if (endIdx < 0) return '';
  return markdown.slice(bodyStart, endIdx).trim();
}

function loadAllGnmLabOverlayMarkdowns(overlayDir = OVERLAYS_DIR): string[] {
  if (!fs.existsSync(overlayDir)) return [];
  const docs: string[] = [];
  for (const ent of fs.readdirSync(overlayDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    const raw = fs.readFileSync(path.join(overlayDir, ent.name), 'utf8');
    if (/^stage:\s*gnm-lab(?:-[a-z0-9-]+)?\s*$/m.test(raw)) {
      docs.push(raw);
    }
  }
  return docs;
}

function renderSlots(template: string, slots: Record<string, string>): string {
  let result = template;
  for (const [key, val] of Object.entries(slots)) {
    result = result.split(`{{${key}}}`).join(val);
  }
  return result.trim();
}

export function renderGnmLabPromptFromDisk(params: {
  templateName: GnmLabTemplateName;
  slots: Record<string, string>;
  overlayDir?: string;
}): string {
  const docs = loadAllGnmLabOverlayMarkdowns(params.overlayDir);
  if (docs.length === 0) {
    throw new Error('未找到 GNM 实验室提示词规范文件（stage: gnm-lab*）');
  }
  for (const md of docs) {
    const tpl = extractMarkedTemplate(md, params.templateName);
    if (tpl) {
      return renderSlots(tpl, params.slots);
    }
  }
  throw new Error(`GNM 实验室规范文件中缺少模板：${params.templateName}`);
}

export function computeGnmLabOverlaySignature(overlayDir = OVERLAYS_DIR): string {
  const h = crypto.createHash('sha256');
  if (!fs.existsSync(overlayDir)) {
    return h.update('empty').digest('hex').slice(0, 16);
  }
  const files = fs
    .readdirSync(overlayDir, { withFileTypes: true })
    .filter((ent) => ent.isFile() && ent.name.endsWith('.md'))
    .map((ent) => ent.name)
    .sort();
  for (const name of files) {
    const raw = fs.readFileSync(path.join(overlayDir, name), 'utf8');
    if (/^stage:\s*gnm-lab(?:-[a-z0-9-]+)?\s*$/m.test(raw)) {
      h.update(`${name}:${raw}\n`);
    }
  }
  return h.digest('hex').slice(0, 16);
}
