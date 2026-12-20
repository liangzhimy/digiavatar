import fs from 'node:fs';
import path from 'node:path';
import { OVERLAYS_DIR } from '../paths.js';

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

function loadGnmLabOverlayMarkdown(overlayDir = OVERLAYS_DIR): string {
  if (!fs.existsSync(overlayDir)) return '';
  for (const ent of fs.readdirSync(overlayDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    const raw = fs.readFileSync(path.join(overlayDir, ent.name), 'utf8');
    if (/^stage:\s*gnm-lab\s*$/m.test(raw)) {
      return raw;
    }
  }
  return '';
}

function renderSlots(template: string, slots: Record<string, string>): string {
  let result = template;
  for (const [key, val] of Object.entries(slots)) {
    result = result.split(`{{${key}}}`).join(val);
  }
  return result.trim();
}

export function renderGnmLabPromptFromDisk(params: {
  templateName:
    | 'gnm-prior-shoot-guided'
    | 'gnm-prior-shoot-baseline'
    | 'gnm-blend-3d-portrait'
    | 'gnm-original-3d-portrait';
  slots: Record<string, string>;
  overlayDir?: string;
}): string {
  const md = loadGnmLabOverlayMarkdown(params.overlayDir);
  if (!md) {
    throw new Error('未找到 GNM 实验室提示词规范文件（stage: gnm-lab）');
  }
  const tpl = extractMarkedTemplate(md, params.templateName);
  if (!tpl) {
    throw new Error(`GNM 实验室规范文件中缺少模板：${params.templateName}`);
  }
  return renderSlots(tpl, params.slots);
}
