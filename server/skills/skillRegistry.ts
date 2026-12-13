import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_SKILLS_DIR,
  LIBRARY_SKILLS_DIR,
  OVERLAYS_DIR,
  SKILLS_ROOT_DIR,
  STYLE_OVERLAYS_DIR,
} from '../paths.js';
import type {
  OverlayMetadata,
  SkillMetadata,
  SkillStage,
  VisualStyleCategory,
  VisualStyleOverlayMetadata,
  VisualStylePresetPublic,
} from '../types.js';
import {
  CHARACTER_CLASSIC_SHEET_SKILL_ID,
  CHARACTER_MODEL_STANDARD_SKILL_ID,
  CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
  resolveSkillIdAlias,
  TT_CHARACTER_DESIGNER_SKILL_ID,
  TT_COSTUME_DESIGNER_SKILL_ID,
} from './characterStandard.js';

export const VIDEO_SEEDANCE_SKILL_ID = 'custom_video_sd25_official_skill';
export const VIDEO_MINIMAX_H3_SKILL_ID = 'default_video_h3_skill';

const SUBFILE_DIRS = ['references', 'templates', 'examples'] as const;
const ALLOWED_SUBFILE_EXT_RE = /\.(?:md|txt|ya?ml|json|csv)$/i;
const IGNORED_DROPIN_DIRS = new Set(['builtin', 'library', 'overlays']);

interface ParsedFrontmatter {
  fields: Record<string, string | string[] | boolean>;
  body: string;
}

export function parseMarkdownFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = (raw || '').replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { fields: {}, body: normalized.trim() };
  }
  const yamlBlock = match[1] || '';
  const body = (match[2] || '').trim();
  const fields: Record<string, string | string[] | boolean> = {};

  for (const line of yamlBlock.split('\n')) {
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!.trim();
    const rawVal = m[2]!.trim();
    if (rawVal === 'true') {
      fields[key] = true;
    } else if (rawVal === 'false') {
      fields[key] = false;
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      fields[key] = inner
        ? inner
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean)
        : [];
    } else {
      fields[key] = rawVal.replace(/^["']|["']$/g, '');
    }
  }
  return { fields, body };
}

function listPackageSubfiles(pkgDir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(pkgDir)) return out;
  for (const sub of SUBFILE_DIRS) {
    const subDir = path.join(pkgDir, sub);
    if (!fs.existsSync(subDir)) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(subDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || ent.name.startsWith('.')) continue;
      if (!ALLOWED_SUBFILE_EXT_RE.test(ent.name)) continue;
      out.push(`${sub}/${ent.name}`);
    }
  }
  return out.sort();
}

function hashFileList(filePaths: string[]): string {
  const h = crypto.createHash('sha256');
  for (const fp of [...filePaths].sort()) {
    if (!fs.existsSync(fp)) continue;
    h.update(fp);
    h.update('\0');
    h.update(fs.readFileSync(fp));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 16);
}

function extractFirstDescription(
  fields: Record<string, string | string[] | boolean>,
  body: string
): string {
  const explicit = fields.description || fields.summary;
  if (typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim().slice(0, 200);
  }
  const firstPara = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#') && !l.startsWith('---') && !l.startsWith('>'));
  return (firstPara || '').slice(0, 160);
}

function inferSkillGroup(id: string, isDropIn: boolean): 'default' | 'legacy' | 'custom' {
  if (isDropIn) return 'custom';
  if (
    id === TT_CHARACTER_DESIGNER_SKILL_ID ||
    id === CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID ||
    id === TT_COSTUME_DESIGNER_SKILL_ID ||
    id === VIDEO_SEEDANCE_SKILL_ID ||
    id === VIDEO_MINIMAX_H3_SKILL_ID
  ) {
    return 'default';
  }
  if (
    id === CHARACTER_MODEL_STANDARD_SKILL_ID ||
    id === CHARACTER_CLASSIC_SHEET_SKILL_ID
  ) {
    return 'legacy';
  }
  return 'custom';
}

function loadDirectorySkill(
  dirPath: string,
  opts: { readonly: boolean; isDropIn: boolean }
): SkillMetadata | null {
  const skillMdPath = path.join(dirPath, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) return null;
  const raw = fs.readFileSync(skillMdPath, 'utf8');
  const { fields, body } = parseMarkdownFrontmatter(raw);
  const folderName = path.basename(dirPath);
  const id =
    typeof fields.id === 'string' && fields.id.trim()
      ? fields.id.trim()
      : typeof fields.name === 'string' && /^[a-z0-9_-]+$/i.test(fields.name.trim())
        ? fields.name.trim()
        : folderName;

  const displayName =
    id === TT_CHARACTER_DESIGNER_SKILL_ID
      ? 'TT 人物标准定妆（默认 · 16:9 浅灰底）'
      : id === CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID
        ? '3:4 单张定脸正面照（锁脸母版）'
        : id === TT_COSTUME_DESIGNER_SKILL_ID
          ? 'TT 独立服装设计协同'
          : typeof fields.title === 'string' && fields.title.trim()
            ? fields.title.trim()
            : typeof fields.name === 'string' && fields.name.trim()
              ? fields.name.trim()
              : id;

  const stage: SkillStage =
    fields.stage === 'video' || id.includes('video')
      ? 'video'
      : id.includes('costume') || fields.stage === 'costume'
        ? 'costume'
        : 'character';
  const subfiles = listPackageSubfiles(dirPath);
  const allFilesForHash = [skillMdPath, ...subfiles.map((sf) => path.join(dirPath, sf))];

  return {
    id,
    name: displayName,
    version: typeof fields.version === 'string' ? fields.version : '1.0.0',
    stage,
    readonly: opts.readonly,
    isDefaultForStage:
      id === TT_CHARACTER_DESIGNER_SKILL_ID ||
      id === TT_COSTUME_DESIGNER_SKILL_ID ||
      id === VIDEO_SEEDANCE_SKILL_ID,
    packageFormat: 'directory',
    description: extractFirstDescription(fields, body) || displayName,
    filePath: skillMdPath,
    packageDir: dirPath,
    availableSubfiles: subfiles,
    contentHash: hashFileList(allFilesForHash),
    group: inferSkillGroup(id, opts.isDropIn),
  };
}

function loadSingleFileSkill(filePath: string, readonly: boolean): SkillMetadata | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const { fields, body } = parseMarkdownFrontmatter(raw);
  const baseName = path.basename(filePath).replace(/\.skill\.md$/i, '').replace(/\.md$/i, '');
  const id = resolveSkillIdAlias(
    typeof fields.id === 'string' && fields.id.trim() ? fields.id.trim() : baseName
  );
  const displayName =
    id === CHARACTER_MODEL_STANDARD_SKILL_ID
      ? '旧版九头身时尚模特标准（16:9 浅灰底）'
      : id === CHARACTER_CLASSIC_SHEET_SKILL_ID
        ? '经典多视角身份板（16:9 纯白底 · 3全身+5大头）'
        : typeof fields.name === 'string' && fields.name.trim()
          ? fields.name.trim()
          : id;

  return {
    id,
    name: displayName,
    version: typeof fields.version === 'string' ? fields.version : '1.0.0',
    stage: 'character',
    readonly,
    isDefaultForStage: false,
    packageFormat: 'single-file',
    description: extractFirstDescription(fields, body) || displayName,
    filePath,
    packageDir: null,
    availableSubfiles: [],
    contentHash: hashFileList([filePath]),
    group: inferSkillGroup(id, false),
  };
}

/**
 * 零文件名白名单动态扫描全部 Skill：
 * 1) builtin/ 目录包与 *.skill.md 单文件
 * 2) library/ 目录包
 * 3) server/skills/<dropin>/ 热插拔目录包（同名覆盖优先）
 */
export function scanAllSkills(extraDirs: string[] = []): SkillMetadata[] {
  const byId = new Map<string, SkillMetadata>();

  const scanRoot = (rootDir: string, readonly: boolean, isDropIn: boolean) => {
    if (!fs.existsSync(rootDir)) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const fullPath = path.join(rootDir, ent.name);
      if (ent.isDirectory()) {
        if (isDropIn && IGNORED_DROPIN_DIRS.has(ent.name)) continue;
        const loaded = loadDirectorySkill(fullPath, { readonly, isDropIn });
        if (loaded) byId.set(loaded.id, loaded);
      } else if (ent.isFile() && /\.skill\.md$/i.test(ent.name)) {
        const loaded = loadSingleFileSkill(fullPath, readonly);
        if (loaded) byId.set(loaded.id, loaded);
      }
    }
  };

  scanRoot(BUILTIN_SKILLS_DIR, true, false);
  scanRoot(LIBRARY_SKILLS_DIR, true, false);
  scanRoot(SKILLS_ROOT_DIR, false, true);
  for (const extra of extraDirs) {
    if (fs.existsSync(path.join(extra, 'SKILL.md'))) {
      const loaded = loadDirectorySkill(extra, { readonly: false, isDropIn: true });
      if (loaded) byId.set(loaded.id, loaded);
    } else {
      scanRoot(extra, false, true);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const order = { default: 0, legacy: 1, custom: 2 };
    if (order[a.group] !== order[b.group]) return order[a.group] - order[b.group];
    if (a.isDefaultForStage !== b.isDefaultForStage) return a.isDefaultForStage ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export function getSkillById(
  skillId: string,
  extraDirs: string[] = []
): SkillMetadata | null {
  const resolved = resolveSkillIdAlias(skillId);
  const all = scanAllSkills(extraDirs);
  return (
    all.find((s) => s.id === resolved) ||
    all.find((s) => s.id.toLowerCase() === resolved.toLowerCase()) ||
    null
  );
}

export function readSkillMainMarkdown(skill: SkillMetadata): string {
  if (!fs.existsSync(skill.filePath)) return '';
  const raw = fs.readFileSync(skill.filePath, 'utf8');
  return parseMarkdownFrontmatter(raw).body;
}

export function readSkillReferenceFile(
  skill: SkillMetadata,
  relPath: string
): string | null {
  if (!skill.packageDir) return null;
  const cleanRel = (relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..')) return null;
  const fullPath = path.join(skill.packageDir, cleanRel);
  if (!fullPath.startsWith(skill.packageDir + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath, 'utf8');
}

/**
 * 动态扫描 server/skills/overlays/*.md（零文件名白名单）
 */
export function scanDiskOverlays(opts?: {
  stage?: string;
  skillId?: string;
  scopes?: string[];
  overlayDir?: string;
}): OverlayMetadata[] {
  const dir = opts?.overlayDir || OVERLAYS_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: OverlayMetadata[] = [];
  const targetSkill = opts?.skillId ? resolveSkillIdAlias(opts.skillId) : undefined;
  const targetScopes = opts?.scopes && opts.scopes.length > 0 ? new Set(opts.scopes) : null;

  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.md') || ent.name.startsWith('.')) continue;
    const fp = path.join(dir, ent.name);
    const raw = fs.readFileSync(fp, 'utf8');
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const stage = typeof fields.stage === 'string' ? fields.stage.trim() : 'character';
    const appliesTo = Array.isArray(fields.appliesTo)
      ? fields.appliesTo.map((v) => resolveSkillIdAlias(v))
      : typeof fields.appliesTo === 'string' && fields.appliesTo
        ? [resolveSkillIdAlias(fields.appliesTo)]
        : [];
    const scopes = Array.isArray(fields.scope)
      ? fields.scope
      : typeof fields.scope === 'string' && fields.scope
        ? [fields.scope.trim()]
        : ['generation'];

    if (opts?.stage && stage !== 'all' && stage !== opts.stage) continue;
    if (
      targetSkill &&
      appliesTo.length > 0 &&
      !appliesTo.includes('*') &&
      !appliesTo.includes(targetSkill)
    ) {
      continue;
    }
    if (
      targetScopes &&
      !scopes.includes('all') &&
      !scopes.some((sc) => targetScopes.has(sc))
    ) {
      continue;
    }

    out.push({
      id,
      name,
      stage,
      appliesTo,
      scopes,
      filePath: fp,
      contentHash: hashFileList([fp]),
      content: body,
    });
  }

  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function normalizeVisualStyleCategory(raw: unknown): VisualStyleCategory {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'cg' || val === 'comic' || val === 'realistic') {
    return val;
  }
  return 'realistic';
}

/**
 * 动态扫描 server/skills/overlays/styles/*.md（零文件名白名单热插拔画风库）：
 * 新增任意风格 .md 文件即可自动出现在前端画风选项中并供 Agent / Vision QA 按需单份加载。
 */
export function scanVisualStyleOverlays(styleDir?: string): VisualStyleOverlayMetadata[] {
  const dir = styleDir || STYLE_OVERLAYS_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: VisualStyleOverlayMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.md') || ent.name.startsWith('.')) continue;
    const fp = path.join(dir, ent.name);
    const raw = fs.readFileSync(fp, 'utf8');
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const category = normalizeVisualStyleCategory(fields.category);
    const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const shortLabel =
      typeof fields.shortLabel === 'string' && fields.shortLabel.trim()
        ? fields.shortLabel.trim()
        : name;
    const tagline =
      typeof fields.tagline === 'string' && fields.tagline.trim() ? fields.tagline.trim() : '';
    const parsedOrder =
      typeof fields.order === 'string' && /^\d+$/.test(fields.order.trim())
        ? Number(fields.order.trim())
        : 999;
    const isDefault = fields.isDefault === true;

    out.push({
      id,
      category,
      name,
      shortLabel,
      tagline,
      order: parsedOrder,
      isDefault,
      filePath: fp,
      contentHash: hashFileList([fp]),
      content: body,
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getVisualStyleOverlayById(
  presetId?: string | null,
  styleDir?: string
): VisualStyleOverlayMetadata | null {
  const all = scanVisualStyleOverlays(styleDir);
  if (all.length === 0) return null;
  const cleanId = (presetId || '').trim();
  if (cleanId) {
    const exact =
      all.find((s) => s.id === cleanId) ||
      all.find((s) => s.id.toLowerCase() === cleanId.toLowerCase());
    if (exact) return exact;
  }
  return all.find((s) => s.isDefault) || all.find((s) => s.category === 'realistic') || all[0] || null;
}

export function listPublicVisualStylePresets(styleDir?: string): VisualStylePresetPublic[] {
  return scanVisualStyleOverlays(styleDir).map((s) => ({
    id: s.id,
    category: s.category,
    name: s.name,
    shortLabel: s.shortLabel,
    tagline: s.tagline,
    order: s.order,
    isDefault: s.isDefault || undefined,
  }));
}

/**
 * 计算当前生效主 Skill（含全部子文件）+ 协同服装 Skill + 匹配磁盘 Overlays + 当前生效画风 .md 的实时内容哈希签名，
 * 一旦任何 .md 规范文件被编辑、热替换或角色切换画风，旧提示词立即自动标为 stale 提示用户按新规范重出。
 */
export function computeSkillAndOverlayContentSignature(
  skillId: string,
  opts?: {
    extraDirs?: string[];
    overlayDir?: string;
    stylePresetId?: string;
    styleOverlayDir?: string;
    stage?: SkillStage;
    scopes?: string[];
  }
): string {
  const resolved = resolveSkillIdAlias(skillId);
  const mainSkill = getSkillById(resolved, opts?.extraDirs);
  const effectiveStage: SkillStage = opts?.stage || mainSkill?.stage || 'character';
  const costumeSkill =
    effectiveStage === 'character'
      ? getSkillById(TT_COSTUME_DESIGNER_SKILL_ID, opts?.extraDirs)
      : null;
  const overlays = scanDiskOverlays({
    stage: effectiveStage,
    skillId: resolved,
    scopes: opts?.scopes && opts.scopes.length > 0 ? opts.scopes : ['generation'],
    overlayDir: opts?.overlayDir,
  });
  const activeStyle =
    opts?.stylePresetId || opts?.styleOverlayDir
      ? getVisualStyleOverlayById(opts?.stylePresetId, opts?.styleOverlayDir)
      : null;

  const h = crypto.createHash('sha256');
  h.update(`main:${mainSkill?.id || resolved}:${mainSkill?.contentHash || 'none'}\n`);
  if (costumeSkill) {
    h.update(`costume:${costumeSkill.id}:${costumeSkill.contentHash}\n`);
  }
  for (const ov of overlays) {
    h.update(`overlay:${ov.id}:${ov.contentHash}\n`);
  }
  if (activeStyle) {
    h.update(`style:${activeStyle.id}:${activeStyle.contentHash}\n`);
  }
  return h.digest('hex').slice(0, 16);
}
