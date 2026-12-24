import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_SKILLS_DIR,
  IP_PLATFORMS_DIR,
  LIBRARY_SKILLS_DIR,
  OPERATIONS_SKILLS_DIR,
  OVERLAYS_DIR,
  PHOTO_CHANNELS_DIR,
  PHOTO_LOOKBOOK_DIR,
  PHOTO_REALISM_DIR,
  PHOTO_SCENES_DIR,
  POSE_LIBRARY_DIR,
  SKILLS_ROOT_DIR,
  STAGE_TEMPLATES_DIR,
  STYLE_OVERLAYS_DIR,
} from '../paths.js';
import type {
  AspectRatio,
  AvatarStageClipKind,
  ColabPhotoRefinerPresetPublic,
  IpContentForm,
  IpPlatformCardMetadata,
  IpPlatformCardPublic,
  OverlayMetadata,
  PhotoChannelMetadata,
  PhotoChannelPublic,
  PhotoChannelTopic,
  PhotoDegradePreset,
  PhotoLookbookCategory,
  PhotoLookbookItemMetadata,
  PhotoLookbookItemPublic,
  PhotoRealismRefinerStrength,
  PhotoRealismSkillMetadata,
  PhotoRealismSkillPublic,
  PhotoReferenceFusionMode,
  PhotoSceneCategory,
  PhotoSceneTemplateMetadata,
  PhotoSceneTemplatePublic,
  PhotoShootDirectorStrategy,
  PoseAngleKey,
  PoseFraming,
  PoseLibraryCatalogResponse,
  PoseLibraryCategory,
  PoseLibraryItemMetadata,
  PoseLibraryItemPublic,
  PoseScope,
  PoseStyleVariant,
  PoseVariantImages,
  SkillMetadata,
  SkillStage,
  StageActionTemplateCategory,
  StageActionTemplateMetadata,
  StageActionTemplatePublic,
  StageFramingPreset,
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
const IGNORED_DROPIN_DIRS = new Set([
  'builtin',
  'library',
  'overlays',
  'stage-templates',
  'ip-platforms',
  'photo-scenes',
  'photo-lookbook',
  'pose-library',
  'photo-channels',
  'photo-realism',
  'operations',
]);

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

const VALID_STAGE_TEMPLATE_CATEGORIES = new Set<StageActionTemplateCategory>([
  'general',
  'ecommerce',
  'fashion-full',
  'knowledge',
  'transition',
]);

const VALID_STAGE_CLIP_KINDS = new Set<AvatarStageClipKind>([
  'idle_loop',
  'action_clip',
  'scene_transition',
  'talking_script',
]);

const VALID_FRAMING_PRESETS = new Set<StageFramingPreset>([
  'desk-half',
  'standing-full',
  'medium-waist',
  'custom',
]);

/**
 * 零文件名白名单动态扫描 server/skills/stage-templates/*.md 热插拔动作与内容模板库。
 * 新增、编辑或删除任意 .md 文件即可立即生效，无需修改业务代码。
 */
export function scanStageActionTemplates(
  customDir?: string
): StageActionTemplateMetadata[] {
  const dir = customDir || STAGE_TEMPLATES_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: StageActionTemplateMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const baseId = ent.name.replace(/\.md$/i, '');
    const id =
      typeof fields.id === 'string' && fields.id.trim() ? fields.id.trim() : baseId;
    const rawCat = String(fields.category || 'general').trim() as StageActionTemplateCategory;
    const category: StageActionTemplateCategory = VALID_STAGE_TEMPLATE_CATEGORIES.has(rawCat)
      ? rawCat
      : 'general';
    const rawKind = String(fields.kind || 'action_clip').trim() as AvatarStageClipKind;
    const kind: AvatarStageClipKind = VALID_STAGE_CLIP_KINDS.has(rawKind)
      ? rawKind
      : 'action_clip';
    const name =
      typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const commandKey =
      typeof fields.commandKey === 'string' && fields.commandKey.trim()
        ? fields.commandKey.trim()
        : baseId.replace(/[^a-zA-Z0-9_]+/g, '_');
    const commandLabel =
      typeof fields.commandLabel === 'string' && fields.commandLabel.trim()
        ? fields.commandLabel.trim()
        : name;
    const durationSec = Math.max(
      4,
      Math.min(30, Math.round(Number(fields.durationSec) || 7))
    );
    const rawFramings = Array.isArray(fields.recommendedFramings)
      ? fields.recommendedFramings
      : typeof fields.recommendedFramings === 'string' && fields.recommendedFramings.trim()
        ? [fields.recommendedFramings.trim()]
        : ['desk-half'];
    const recommendedFramings = rawFramings
      .map((f) => f.trim() as StageFramingPreset)
      .filter((f) => VALID_FRAMING_PRESETS.has(f));
    const tags = Array.isArray(fields.tags)
      ? fields.tags
      : typeof fields.tags === 'string' && fields.tags.trim()
        ? [fields.tags.trim()]
        : [];
    const defaultSpeechScript =
      typeof fields.defaultSpeechScript === 'string' && fields.defaultSpeechScript.trim()
        ? fields.defaultSpeechScript.trim()
        : undefined;
    const supportsProductImage = fields.supportsProductImage === true;
    const order = Number(fields.order) || 100;
    const synopsis =
      typeof fields.synopsis === 'string' && fields.synopsis.trim()
        ? fields.synopsis.trim()
        : body.replace(/\s+/g, ' ').trim();

    out.push({
      id,
      name,
      category,
      kind,
      commandKey,
      commandLabel,
      durationSec,
      recommendedFramings:
        recommendedFramings.length > 0 ? recommendedFramings : ['desk-half'],
      synopsis: synopsis || name,
      defaultSpeechScript,
      supportsProductImage: supportsProductImage || undefined,
      tags,
      order,
      filePath: fp,
      contentHash: hashFileList([fp]),
      directorNotes: body,
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getStageActionTemplateById(
  templateId: string,
  customDir?: string
): StageActionTemplateMetadata | null {
  const clean = (templateId || '').trim();
  if (!clean) return null;
  const all = scanStageActionTemplates(customDir);
  return (
    all.find((t) => t.id === clean) ||
    all.find((t) => t.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/**
 * 面向前端脱敏的公开动作模板目录：严禁泄露 filePath、contentHash 与内部导演全文。
 */
export function listPublicStageActionTemplates(
  customDir?: string
): StageActionTemplatePublic[] {
  return scanStageActionTemplates(customDir).map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    kind: t.kind,
    commandKey: t.commandKey,
    commandLabel: t.commandLabel,
    durationSec: t.durationSec,
    recommendedFramings: t.recommendedFramings,
    synopsis: t.synopsis,
    defaultSpeechScript: t.defaultSpeechScript,
    supportsProductImage: t.supportsProductImage,
    tags: t.tags,
    order: t.order,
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
    includeBodyOverlay?: boolean;
    bodyProfileSignature?: string;
    includePoseOverlay?: boolean;
    poseRefId?: string;
    poseLibraryDir?: string;
  }
): string {
  const resolved = resolveSkillIdAlias(skillId);
  const mainSkill = getSkillById(resolved, opts?.extraDirs);
  const effectiveStage: SkillStage = opts?.stage || mainSkill?.stage || 'character';
  const costumeSkill =
    effectiveStage === 'character'
      ? getSkillById(TT_COSTUME_DESIGNER_SKILL_ID, opts?.extraDirs)
      : null;
  const baseScopes = opts?.scopes && opts.scopes.length > 0 ? opts.scopes : ['generation'];
  const scopeSet = new Set(baseScopes);
  if (opts?.includeBodyOverlay || opts?.bodyProfileSignature) {
    scopeSet.add('body_profile');
  }
  if (opts?.includePoseOverlay || opts?.poseRefId) {
    scopeSet.add('pose');
  }
  const effectiveScopes = Array.from(scopeSet);
  const overlays = scanDiskOverlays({
    stage: effectiveStage,
    skillId: resolved,
    scopes: effectiveScopes,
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
  if (opts?.bodyProfileSignature) {
    h.update(`body:${opts.bodyProfileSignature}\n`);
  }
  if (opts?.poseRefId) {
    const poseItem = getPoseLibraryItemById(opts.poseRefId, opts.poseLibraryDir);
    h.update(`pose:${poseItem?.id || opts.poseRefId}:${poseItem?.contentHash || 'none'}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

// ==================== 个人 IP 平台定位卡（server/skills/ip-platforms/*.md 零白名单热插拔） ====================

const VALID_ASPECT_RATIOS = new Set<AspectRatio>(['16:9', '3:4', '4:3', '9:16', '1:1']);
const VALID_CONTENT_FORMS = new Set<IpContentForm>(['photo', 'post', 'video']);

function toStringList(raw: string | string[] | boolean | undefined): string[] {
  if (Array.isArray(raw)) return raw.map((v) => v.trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  return [];
}

/**
 * 动态扫描平台定位卡目录：拖入任意新平台 .md 即自动生效，无需改代码。
 * frontmatter 只承载结构化元数据（画幅、内容形态、排序），平台运营规则全部写在 .md 正文中。
 */
export function scanIpPlatformCards(customDir?: string): IpPlatformCardMetadata[] {
  const dir = customDir || IP_PLATFORMS_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: IpPlatformCardMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const shortLabel =
      typeof fields.shortLabel === 'string' && fields.shortLabel.trim()
        ? fields.shortLabel.trim()
        : name;
    const tagline =
      typeof fields.tagline === 'string' && fields.tagline.trim() ? fields.tagline.trim() : '';
    const region: 'domestic' | 'overseas' = fields.region === 'overseas' ? 'overseas' : 'domestic';
    const order = Number(fields.order) || 100;

    const supportedAspectRatios = toStringList(fields.supportedAspectRatios).filter(
      (r): r is AspectRatio => VALID_ASPECT_RATIOS.has(r as AspectRatio)
    );
    const rawDefault = typeof fields.defaultAspectRatio === 'string' ? fields.defaultAspectRatio.trim() : '';
    const defaultAspectRatio: AspectRatio = VALID_ASPECT_RATIOS.has(rawDefault as AspectRatio)
      ? (rawDefault as AspectRatio)
      : supportedAspectRatios[0] || '3:4';
    if (!supportedAspectRatios.includes(defaultAspectRatio)) {
      supportedAspectRatios.unshift(defaultAspectRatio);
    }
    const contentForms = toStringList(fields.contentForms).filter((f): f is IpContentForm =>
      VALID_CONTENT_FORMS.has(f as IpContentForm)
    );

    out.push({
      id,
      name,
      shortLabel,
      tagline,
      region,
      order,
      defaultAspectRatio,
      supportedAspectRatios,
      contentForms: contentForms.length > 0 ? contentForms : ['photo', 'post', 'video'],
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

export function getIpPlatformCardById(
  platformId: string,
  customDir?: string
): IpPlatformCardMetadata | null {
  const clean = (platformId || '').trim();
  if (!clean) return null;
  const all = scanIpPlatformCards(customDir);
  return (
    all.find((c) => c.id === clean) ||
    all.find((c) => c.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/** 面向前端的脱敏平台目录：严禁泄露 filePath、contentHash 与平台运营规则正文。 */
export function listPublicIpPlatformCards(customDir?: string): IpPlatformCardPublic[] {
  return scanIpPlatformCards(customDir).map((c) => ({
    id: c.id,
    name: c.name,
    shortLabel: c.shortLabel,
    tagline: c.tagline,
    region: c.region,
    order: c.order,
    defaultAspectRatio: c.defaultAspectRatio,
    supportedAspectRatios: c.supportedAspectRatios,
    contentForms: c.contentForms,
  }));
}

/**
 * 平台定位卡 + IP 相关 Overlay 的内容哈希签名：任何平台 .md / IP 规划 .md 被编辑即触发缓存过期。
 */
export function computeIpPlatformContentSignature(
  platformIds: string[],
  opts?: { platformDir?: string; overlayDir?: string }
): string {
  const h = crypto.createHash('sha256');
  const wanted = new Set(platformIds.map((p) => p.trim()).filter(Boolean));
  for (const card of scanIpPlatformCards(opts?.platformDir)) {
    if (!wanted.has(card.id)) continue;
    h.update(`platform:${card.id}:${card.contentHash}\n`);
  }
  for (const ov of scanDiskOverlays({ stage: 'ip', overlayDir: opts?.overlayDir, scopes: ['strategy'] })) {
    h.update(`overlay:${ov.id}:${ov.contentHash}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

// ==================== 场景写真模板库（server/skills/photo-scenes/*.md 零白名单热插拔） ====================

const VALID_PHOTO_SCENE_CATEGORIES = new Set<PhotoSceneCategory>([
  'lifestyle',
  'fashion',
  'workplace',
  'commerce',
  'outdoor',
]);

/**
 * 动态扫描场景写真模板目录：拖入任意新场景 .md 即可热生效，零代码修改。
 */
export function scanPhotoSceneTemplates(customDir?: string): PhotoSceneTemplateMetadata[] {
  const dir = customDir || PHOTO_SCENES_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: PhotoSceneTemplateMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const rawCat = String(fields.category || 'lifestyle').trim() as PhotoSceneCategory;
    const category: PhotoSceneCategory = VALID_PHOTO_SCENE_CATEGORIES.has(rawCat)
      ? rawCat
      : 'lifestyle';
    const tagline =
      typeof fields.tagline === 'string' && fields.tagline.trim() ? fields.tagline.trim() : '';
    const order = Number(fields.order) || 100;
    const recommendedRatios = toStringList(fields.recommendedRatios).filter(
      (r): r is AspectRatio => VALID_ASPECT_RATIOS.has(r as AspectRatio)
    );
    const supportsProductImage = fields.supportsProductImage === true;
    const tags = toStringList(fields.tags);

    out.push({
      id,
      name,
      category,
      tagline,
      order,
      recommendedRatios: recommendedRatios.length > 0 ? recommendedRatios : ['3:4'],
      supportsProductImage: supportsProductImage || undefined,
      tags,
      filePath: fp,
      contentHash: hashFileList([fp]),
      directorNotes: body,
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getPhotoSceneTemplateById(
  sceneId: string,
  customDir?: string
): PhotoSceneTemplateMetadata | null {
  const clean = (sceneId || '').trim();
  if (!clean) return null;
  const all = scanPhotoSceneTemplates(customDir);
  return (
    all.find((s) => s.id === clean) ||
    all.find((s) => s.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/** 面向前端的脱敏场景写真模板目录：严禁泄露 filePath、contentHash 与内部摄影指引全文。 */
export function listPublicPhotoSceneTemplates(customDir?: string): PhotoSceneTemplatePublic[] {
  return scanPhotoSceneTemplates(customDir).map((s) => ({
    id: s.id,
    name: s.name,
    category: s.category,
    tagline: s.tagline,
    order: s.order,
    recommendedRatios: s.recommendedRatios,
    supportsProductImage: s.supportsProductImage,
    tags: s.tags,
  }));
}

// ==================== 实拍灵感图墙（server/skills/photo-lookbook/*.md 零白名单热插拔） ====================

const VALID_PHOTO_LOOKBOOK_CATEGORIES = new Set<PhotoLookbookCategory>([
  'cafe',
  'street',
  'travel',
  'home',
  'outdoor',
]);

/**
 * 动态扫描实拍灵感图墙目录（零文件名白名单热插拔）：
 * 拖入任意新 .md 卡片即可自动加载生效，无需改代码。
 */
export function loadPhotoLookbookItems(customDir?: string): PhotoLookbookItemMetadata[] {
  const dir = customDir || PHOTO_LOOKBOOK_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: PhotoLookbookItemMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const title =
      typeof fields.title === 'string' && fields.title.trim() ? fields.title.trim() : id;
    const rawCat = String(fields.category || 'cafe').trim().toLowerCase() as PhotoLookbookCategory;
    const category: PhotoLookbookCategory = VALID_PHOTO_LOOKBOOK_CATEGORIES.has(rawCat)
      ? rawCat
      : 'cafe';
    const tagline =
      typeof fields.tagline === 'string' && fields.tagline.trim() ? fields.tagline.trim() : '';
    const imageUrl =
      typeof fields.imageUrl === 'string' && fields.imageUrl.trim() ? fields.imageUrl.trim() : '';
    const rawRatio = typeof fields.recommendedRatio === 'string' ? fields.recommendedRatio.trim() : '';
    const recommendedRatio: AspectRatio = VALID_ASPECT_RATIOS.has(rawRatio as AspectRatio)
      ? (rawRatio as AspectRatio)
      : '9:16';
    const rawFusionMode =
      typeof fields.defaultFusionMode === 'string' ? fields.defaultFusionMode.trim() : '';
    const defaultFusionMode: PhotoReferenceFusionMode =
      rawFusionMode === 'close_vibe' ? 'close_vibe' : 'original';
    const vibeTags = toStringList(fields.vibeTags);
    const lightingHint =
      typeof fields.lightingHint === 'string' && fields.lightingHint.trim()
        ? fields.lightingHint.trim()
        : '';
    const cameraHint =
      typeof fields.cameraHint === 'string' && fields.cameraHint.trim()
        ? fields.cameraHint.trim()
        : '';
    const sampleIdea =
      typeof fields.sampleIdea === 'string' && fields.sampleIdea.trim()
        ? fields.sampleIdea.trim()
        : '';
    const outfitHint =
      typeof fields.outfitHint === 'string' && fields.outfitHint.trim()
        ? fields.outfitHint.trim()
        : '';
    const sourceCredit =
      typeof fields.sourceCredit === 'string' && fields.sourceCredit.trim()
        ? fields.sourceCredit.trim()
        : 'Unsplash CC0';
    const parsedOrder = Number(fields.order);
    const order = Number.isFinite(parsedOrder) ? parsedOrder : 100;

    out.push({
      id,
      title,
      category,
      tagline,
      imageUrl,
      recommendedRatio,
      defaultFusionMode,
      vibeTags,
      lightingHint,
      cameraHint,
      sampleIdea,
      outfitHint,
      sourceCredit,
      order,
      atmosphereNotes: body || undefined,
      filePath: fp,
      contentHash: hashFileList([fp]),
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getPhotoLookbookItem(
  id: string,
  customDir?: string
): PhotoLookbookItemMetadata | null {
  const clean = (id || '').trim();
  if (!clean) return null;
  const all = loadPhotoLookbookItems(customDir);
  return (
    all.find((item) => item.id === clean) ||
    all.find((item) => item.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/** 面向前端的脱敏灵感图墙目录：严格剥离 filePath 与 contentHash */
export function getPhotoLookbookCatalogForClient(opts?: {
  category?: string;
  customDir?: string;
}): PhotoLookbookItemPublic[] {
  const cleanCat = (opts?.category || '').trim().toLowerCase();
  const items = loadPhotoLookbookItems(opts?.customDir);
  const filtered =
    cleanCat && cleanCat !== 'all'
      ? items.filter((item) => item.category === cleanCat)
      : items;
  return filtered.map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    tagline: item.tagline,
    imageUrl: item.imageUrl,
    recommendedRatio: item.recommendedRatio,
    defaultFusionMode: item.defaultFusionMode,
    vibeTags: item.vibeTags,
    lightingHint: item.lightingHint,
    cameraHint: item.cameraHint,
    sampleIdea: item.sampleIdea,
    outfitHint: item.outfitHint,
    sourceCredit: item.sourceCredit,
    order: item.order,
    atmosphereNotes: item.atmosphereNotes,
  }));
}

// ==================== 版权自有姿势库（server/skills/pose-library/*.md 零白名单热插拔） ====================

export const POSE_CATEGORY_ORDER: ReadonlyArray<{
  id: PoseLibraryCategory;
  label: string;
}> = [
  { id: 'everyday', label: '日常松弛' },
  { id: 'fashion', label: '街头时尚' },
  { id: 'standing', label: '标准站姿' },
  { id: 'sitting-chair', label: '咖啡/座椅' },
  { id: 'sitting-floor', label: '地面/居家' },
  { id: 'upper-body', label: '半身特写' },
  { id: 'action-sport', label: '动感运动' },
  { id: 'cinematic-dance', label: '电影/舞蹈' },
];

const POSE_CATEGORY_LABEL_MAP = new Map<PoseLibraryCategory, string>(
  POSE_CATEGORY_ORDER.map((c) => [c.id, c.label])
);
const VALID_POSE_CATEGORIES = new Set<PoseLibraryCategory>(
  POSE_CATEGORY_ORDER.map((c) => c.id)
);
const VALID_POSE_FRAMINGS = new Set<PoseFraming>(['full-body', 'half-body', 'close-up']);
const VALID_POSE_SCOPES = new Set<PoseScope>(['photo-shoot', 'persona', 'gnm-lab', 'video']);
const VALID_POSE_STYLES = new Set<PoseStyleVariant>(['mannequin', 'line']);
const VALID_POSE_ANGLES = new Set<PoseAngleKey>(['front', 'threeQuarter', 'side']);

/**
 * 动态扫描姿势库目录（零文件名白名单热插拔）：
 * 拖入任意新 .md 姿势卡即可自动加载生效，支持 3D 灰模 / 线稿 × 多视角变体扩展。
 */
export function loadPoseLibraryItems(customDir?: string): PoseLibraryItemMetadata[] {
  const dir = customDir || POSE_LIBRARY_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: PoseLibraryItemMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const title =
      typeof fields.title === 'string' && fields.title.trim() ? fields.title.trim() : id;
    const rawCat = String(fields.category || 'everyday').trim().toLowerCase() as PoseLibraryCategory;
    const category: PoseLibraryCategory = VALID_POSE_CATEGORIES.has(rawCat)
      ? rawCat
      : 'everyday';
    const categoryLabel = POSE_CATEGORY_LABEL_MAP.get(category) || category;

    const rawFraming = String(fields.framing || 'full-body').trim().toLowerCase() as PoseFraming;
    const framing: PoseFraming = VALID_POSE_FRAMINGS.has(rawFraming) ? rawFraming : 'full-body';

    const rawStyle = String(fields.defaultStyle || 'mannequin').trim().toLowerCase() as PoseStyleVariant;
    const defaultStyle: PoseStyleVariant = VALID_POSE_STYLES.has(rawStyle)
      ? rawStyle
      : 'mannequin';

    const rawAngle = String(fields.defaultAngle || 'front').trim() as PoseAngleKey;
    const defaultAngle: PoseAngleKey = VALID_POSE_ANGLES.has(rawAngle) ? rawAngle : 'front';

    const variants: PoseVariantImages = {};
    const assignVariant = (style: PoseStyleVariant, angle: PoseAngleKey, rawVal: unknown) => {
      if (typeof rawVal !== 'string' || !rawVal.trim()) return;
      if (!variants[style]) variants[style] = {};
      variants[style]![angle] = rawVal.trim();
    };
    assignVariant('mannequin', 'front', fields.mannequinFront);
    assignVariant('mannequin', 'threeQuarter', fields.mannequinThreeQuarter);
    assignVariant('mannequin', 'side', fields.mannequinSide);
    assignVariant('line', 'front', fields.lineFront);
    assignVariant('line', 'threeQuarter', fields.lineThreeQuarter);
    assignVariant('line', 'side', fields.lineSide);

    const explicitImageUrl =
      typeof fields.imageUrl === 'string' && fields.imageUrl.trim()
        ? fields.imageUrl.trim()
        : '';
    const imageUrl =
      explicitImageUrl ||
      variants[defaultStyle]?.[defaultAngle] ||
      variants.mannequin?.front ||
      variants.mannequin?.threeQuarter ||
      variants.mannequin?.side ||
      variants.line?.front ||
      `/poses/${id}-mannequin-front.webp`;

    if (!variants[defaultStyle]?.[defaultAngle] && imageUrl) {
      if (!variants[defaultStyle]) variants[defaultStyle] = {};
      variants[defaultStyle]![defaultAngle] = imageUrl;
    }

    const rawRatio =
      typeof fields.recommendedRatio === 'string' ? fields.recommendedRatio.trim() : '';
    const recommendedRatio: AspectRatio = VALID_ASPECT_RATIOS.has(rawRatio as AspectRatio)
      ? (rawRatio as AspectRatio)
      : '3:4';

    const tags = toStringList(fields.tags);
    const parsedScopes = toStringList(fields.applicableScopes)
      .map((s) => s.trim().toLowerCase() as PoseScope)
      .filter((s) => VALID_POSE_SCOPES.has(s));
    const applicableScopes: PoseScope[] =
      parsedScopes.length > 0 ? parsedScopes : ['photo-shoot', 'persona', 'gnm-lab', 'video'];

    const promptSpec =
      typeof fields.promptSpec === 'string' && fields.promptSpec.trim()
        ? fields.promptSpec.trim()
        : undefined;
    const parsedOrder = Number(fields.order);
    const order = Number.isFinite(parsedOrder) ? parsedOrder : 100;

    out.push({
      id,
      title,
      category,
      categoryLabel,
      framing,
      defaultStyle,
      defaultAngle,
      imageUrl,
      variants,
      recommendedRatio,
      tags,
      applicableScopes,
      description: body || title,
      promptSpec,
      order,
      filePath: fp,
      contentHash: hashFileList([fp]),
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getPoseLibraryItemById(
  id: string,
  customDir?: string
): PoseLibraryItemMetadata | null {
  const clean = (id || '').trim();
  if (!clean) return null;
  const all = loadPoseLibraryItems(customDir);
  return (
    all.find((item) => item.id === clean) ||
    all.find((item) => item.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/** 面向前端的脱敏姿势库目录：严格剥离 filePath 与 contentHash */
export function getPoseLibraryCatalogForClient(opts?: {
  category?: string;
  framing?: string;
  scope?: string;
  q?: string;
  customDir?: string;
}): PoseLibraryCatalogResponse {
  const all = loadPoseLibraryItems(opts?.customDir);
  const cleanScope = (opts?.scope || '').trim().toLowerCase() as PoseScope | '';
  const scopedItems =
    cleanScope && cleanScope !== ('all' as unknown)
      ? all.filter((item) => item.applicableScopes.includes(cleanScope as PoseScope))
      : all;

  const countByCat = new Map<PoseLibraryCategory, number>();
  for (const item of scopedItems) {
    countByCat.set(item.category, (countByCat.get(item.category) || 0) + 1);
  }
  const categories = POSE_CATEGORY_ORDER.map((c) => ({
    id: c.id,
    label: c.label,
    count: countByCat.get(c.id) || 0,
  })).filter((c) => c.count > 0);

  const cleanCat = (opts?.category || '').trim().toLowerCase();
  const cleanFraming = (opts?.framing || '').trim().toLowerCase();
  const cleanQ = (opts?.q || '').trim().toLowerCase();

  const filtered = scopedItems.filter((item) => {
    if (cleanCat && cleanCat !== 'all' && item.category !== cleanCat) return false;
    if (cleanFraming && cleanFraming !== 'all' && item.framing !== cleanFraming) return false;
    if (cleanQ) {
      const hay = [
        item.id,
        item.title,
        item.categoryLabel,
        item.description,
        item.promptSpec || '',
        ...item.tags,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(cleanQ)) return false;
    }
    return true;
  });

  const items: PoseLibraryItemPublic[] = filtered.map((item) => ({
    id: item.id,
    title: item.title,
    category: item.category,
    categoryLabel: item.categoryLabel,
    framing: item.framing,
    defaultStyle: item.defaultStyle,
    defaultAngle: item.defaultAngle,
    imageUrl: item.imageUrl,
    variants: item.variants,
    recommendedRatio: item.recommendedRatio,
    tags: item.tags,
    applicableScopes: item.applicableScopes,
    description: item.description,
    promptSpec: item.promptSpec,
    order: item.order,
  }));

  return {
    items,
    categories,
    total: scopedItems.length,
  };
}

// ==================== 动态流行场景频道库（server/skills/photo-channels/*.md 零白名单热插拔） ====================

function parsePhotoChannelTopics(body: string): PhotoChannelTopic[] {
  const section = extractMarkdownSection(body, 'Topics') || body;
  const fenced =
    section.match(/```json\s*([\s\S]*?)```/i) ||
    section.match(/```\s*([\s\S]*?)```/);
  const raw = (fenced ? fenced[1] : '').trim();
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { topics?: unknown }).topics)
      ? (parsed as { topics: unknown[] }).topics
      : [];

  const topics: PhotoChannelTopic[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const query = typeof obj.query === 'string' ? obj.query.trim() : label;
    if (!label || !query) continue;
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `topic-${i + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const femaleQuery =
      typeof obj.femaleQuery === 'string' && obj.femaleQuery.trim()
        ? obj.femaleQuery.trim()
        : undefined;
    const maleQuery =
      typeof obj.maleQuery === 'string' && obj.maleQuery.trim()
        ? obj.maleQuery.trim()
        : undefined;

    topics.push({
      id,
      label,
      query,
      femaleQuery,
      maleQuery,
    });
  }
  return topics;
}

/**
 * 零文件名白名单动态扫描流行场景频道（server/skills/photo-channels/*.md）。
 * 拖入或修改任意频道 .md 文件即可零改代码立即生效。
 */
export function loadPhotoChannels(customDir?: string): PhotoChannelMetadata[] {
  const dir = customDir || PHOTO_CHANNELS_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: PhotoChannelMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const name =
      typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const tagline =
      typeof fields.tagline === 'string' && fields.tagline.trim() ? fields.tagline.trim() : '';
    const parsedOrder = Number(fields.order);
    const order = Number.isFinite(parsedOrder) ? parsedOrder : 100;
    const topics = parsePhotoChannelTopics(body);

    out.push({
      id,
      name,
      tagline,
      order,
      enabled: true,
      topics,
      filePath: fp,
      contentHash: hashFileList([fp]),
    });
  }

  return out.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function getPhotoChannelById(
  id: string,
  customDir?: string
): PhotoChannelMetadata | null {
  const clean = (id || '').trim();
  if (!clean) return null;
  const all = loadPhotoChannels(customDir);
  return (
    all.find((c) => c.id === clean) ||
    all.find((c) => c.id.toLowerCase() === clean.toLowerCase()) ||
    null
  );
}

/** 面向前端的脱敏流行场景频道目录：严格剥离 filePath 与 contentHash */
export function getPhotoChannelsForClient(customDir?: string): PhotoChannelPublic[] {
  return loadPhotoChannels(customDir).map((ch) => ({
    id: ch.id,
    name: ch.name,
    tagline: ch.tagline,
    order: ch.order,
    topics: ch.topics.map((t) => ({
      id: t.id,
      label: t.label,
      query: t.query,
      femaleQuery: t.femaleQuery,
      maleQuery: t.maleQuery,
    })),
  }));
}

// ==================== 去 AI 感摄影 Skill 库（server/skills/photo-realism 零白名单热插拔 · 支持目录包 + 单文件 + 外带 Overlay） ====================

export const PHOTO_REALISM_NONE_ID = 'none';

const VALID_DEGRADE_PRESETS = new Set<PhotoDegradePreset>([
  'off',
  'phone',
  'portrait',
  'daylight',
  'event',
  'film',
]);

function normalizeDegradePreset(raw: unknown): PhotoDegradePreset {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VALID_DEGRADE_PRESETS.has(val as PhotoDegradePreset)
    ? (val as PhotoDegradePreset)
    : 'off';
}

function normalizeDegradeStrength(raw: unknown, preset: PhotoDegradePreset): number {
  if (preset === 'off') return 0;
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 0) {
    return Math.max(0, Math.min(1.2, Number(num.toFixed(2))));
  }
  return 0.6;
}

interface RealismSidecarOverlay {
  id: string;
  name: string;
  appliesTo: string[];
  isSpecific: boolean;
  filePath: string;
  fields: Record<string, string | string[] | boolean>;
  content: string;
}

function scanPhotoRealismOverlays(overlayDir?: string): RealismSidecarOverlay[] {
  const dir = overlayDir || OVERLAYS_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: RealismSidecarOverlay[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.md') || ent.name.startsWith('.')) continue;
    const fp = path.join(dir, ent.name);
    let raw = '';
    try {
      raw = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;
    const stage = typeof fields.stage === 'string' ? fields.stage.trim() : '';
    if (stage !== 'photo-realism') continue;
    const scopes = Array.isArray(fields.scope)
      ? fields.scope
      : typeof fields.scope === 'string' && fields.scope
        ? [fields.scope.trim()]
        : ['generation'];
    if (!scopes.includes('all') && !scopes.includes('generation')) continue;

    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const appliesTo = Array.isArray(fields.appliesTo)
      ? fields.appliesTo.map((v) => v.trim()).filter(Boolean)
      : typeof fields.appliesTo === 'string' && fields.appliesTo.trim()
        ? [fields.appliesTo.trim()]
        : ['*'];
    const isSpecific = appliesTo.length > 0 && !appliesTo.includes('*');

    out.push({
      id,
      name,
      appliesTo,
      isSpecific,
      filePath: fp,
      fields,
      content: body,
    });
  }

  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function pickStringField(
  ...candidates: Array<string | string[] | boolean | undefined>
): string | undefined {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return undefined;
}

function buildPhotoRealismSkillEntry(params: {
  id: string;
  packageFormat: 'directory' | 'single-file';
  filePath: string;
  packageDir: string | null;
  availableSubfiles: string[];
  fields: Record<string, string | string[] | boolean>;
  body: string;
  allOverlays: RealismSidecarOverlay[];
}): PhotoRealismSkillMetadata {
  const { id, packageFormat, filePath, packageDir, availableSubfiles, fields, body, allOverlays } =
    params;

  const matchedOverlays = allOverlays.filter(
    (ov) =>
      ov.appliesTo.includes('*') ||
      ov.appliesTo.includes(id) ||
      ov.appliesTo.some((t) => t.toLowerCase() === id.toLowerCase())
  );
  // 通用适配层在前，专属适配层在后；元数据覆盖优先取专属外带 Overlay（保持原版 SKILL.md 只读不魔改）
  const orderedOverlays = [
    ...matchedOverlays.filter((o) => !o.isSpecific),
    ...matchedOverlays.filter((o) => o.isSpecific),
  ];
  const specificMeta = orderedOverlays.find((o) => o.isSpecific)?.fields || {};

  const name =
    pickStringField(specificMeta.displayName, fields.displayName, fields.title, fields.name) || id;
  const shortLabel =
    pickStringField(specificMeta.shortLabel, fields.shortLabel, specificMeta.displayName, name) ||
    id;
  const tagline =
    pickStringField(
      specificMeta.tagline,
      fields.tagline,
      fields.description,
      extractFirstDescription(fields, body)
    ) || '';
  const sourceLabel =
    pickStringField(specificMeta.sourceLabel, fields.sourceLabel) ||
    (packageFormat === 'directory' ? `开源目录包 (${id})` : '自定义去 AI 感规范');
  const sourceUrl = pickStringField(specificMeta.sourceUrl, fields.sourceUrl);

  const recommendedFor =
    toStringList(specificMeta.recommendedFor).length > 0
      ? toStringList(specificMeta.recommendedFor)
      : toStringList(fields.recommendedFor);

  const rawOrder =
    specificMeta.order !== undefined
      ? Number(specificMeta.order)
      : fields.order !== undefined
        ? Number(fields.order)
        : 100;
  const order = Number.isFinite(rawOrder) ? rawOrder : 100;

  const isDefault =
    specificMeta.isDefault === true ||
    (specificMeta.isDefault !== false && fields.isDefault === true);

  const degradePreset = normalizeDegradePreset(
    specificMeta.degradePreset !== undefined ? specificMeta.degradePreset : fields.degradePreset
  );
  const degradeStrength = normalizeDegradeStrength(
    specificMeta.degradeStrength !== undefined
      ? specificMeta.degradeStrength
      : fields.degradeStrength,
    degradePreset
  );

  const rawPhotoShootDegradePreset =
    specificMeta.photoShootDegradePreset !== undefined
      ? specificMeta.photoShootDegradePreset
      : fields.photoShootDegradePreset;
  const photoShootDegradePreset =
    rawPhotoShootDegradePreset !== undefined
      ? normalizeDegradePreset(rawPhotoShootDegradePreset)
      : degradePreset;
  const rawPhotoShootDegradeStrength =
    specificMeta.photoShootDegradeStrength !== undefined
      ? specificMeta.photoShootDegradeStrength
      : fields.photoShootDegradeStrength;
  const photoShootDegradeStrength =
    photoShootDegradePreset === 'off'
      ? 0
      : rawPhotoShootDegradeStrength !== undefined
        ? normalizeDegradeStrength(rawPhotoShootDegradeStrength, photoShootDegradePreset)
        : degradeStrength;

  const filesForHash: string[] = [
    filePath,
    ...(packageDir ? availableSubfiles.map((sf) => path.join(packageDir, sf)) : []),
    ...orderedOverlays.map((ov) => ov.filePath),
  ];

  const overlayContent = orderedOverlays
    .map((ov) => `### 外带适配规范：${ov.name} (${ov.id})\n${ov.content}`)
    .join('\n\n');

  return {
    id,
    name,
    shortLabel,
    tagline,
    sourceLabel,
    sourceUrl,
    recommendedFor,
    order,
    isDefault,
    packageFormat,
    subfileCount: availableSubfiles.length,
    packageDir,
    availableSubfiles,
    degradePreset,
    degradeStrength,
    photoShootDegradePreset,
    photoShootDegradeStrength,
    filePath,
    contentHash: hashFileList(filesForHash),
    content: body,
    overlayIds: orderedOverlays.map((o) => o.id),
    overlayContent,
  };
}

/**
 * 动态扫描去 AI 感摄影 Skill 目录（零文件名白名单热插拔）：
 * - 支持拖入完整开源目录包（<dir>/SKILL.md + references/* + templates/* + examples/*）
 * - 同时向后兼容单文件 *.md
 * - 自动叠加匹配的 server/skills/overlays/*.md（stage: photo-realism），原版目录包只读不魔改
 */
export function scanPhotoRealismSkills(
  customDir?: string,
  overlayDir?: string
): PhotoRealismSkillMetadata[] {
  const dir = customDir || PHOTO_REALISM_DIR;
  if (!fs.existsSync(dir)) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const allOverlays = scanPhotoRealismOverlays(overlayDir);
  const byId = new Map<string, PhotoRealismSkillMetadata>();

  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;

    if (ent.isDirectory()) {
      const pkgDir = path.join(dir, ent.name);
      const skillMdPath = path.join(pkgDir, 'SKILL.md');
      if (!fs.existsSync(skillMdPath)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(skillMdPath, 'utf8');
      } catch {
        continue;
      }
      const { fields, body } = parseMarkdownFrontmatter(raw);
      if (fields.enabled === false) continue;

      const id =
        typeof fields.id === 'string' && fields.id.trim()
          ? fields.id.trim()
          : typeof fields.name === 'string' && /^[a-z0-9_-]+$/i.test(fields.name.trim())
            ? fields.name.trim()
            : ent.name;
      const availableSubfiles = listPackageSubfiles(pkgDir);
      byId.set(
        id,
        buildPhotoRealismSkillEntry({
          id,
          packageFormat: 'directory',
          filePath: skillMdPath,
          packageDir: pkgDir,
          availableSubfiles,
          fields,
          body,
          allOverlays,
        })
      );
      continue;
    }

    if (ent.isFile() && ent.name.endsWith('.md')) {
      const fp = path.join(dir, ent.name);
      let raw = '';
      try {
        raw = fs.readFileSync(fp, 'utf8');
      } catch {
        continue;
      }
      const { fields, body } = parseMarkdownFrontmatter(raw);
      if (fields.enabled === false) continue;

      const id =
        typeof fields.id === 'string' && fields.id.trim()
          ? fields.id.trim()
          : ent.name.replace(/\.md$/i, '');
      // 同名目录包优先于旧单文件
      if (byId.has(id)) continue;
      byId.set(
        id,
        buildPhotoRealismSkillEntry({
          id,
          packageFormat: 'single-file',
          filePath: fp,
          packageDir: null,
          availableSubfiles: [],
          fields,
          body,
          allOverlays,
        })
      );
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function readPhotoRealismReferenceFile(
  skill: PhotoRealismSkillMetadata,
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
 * 动态发现目录包内用于视觉质检的缺陷/复核子页（零文件名白名单，按语义后缀匹配）。
 */
export function collectPhotoRealismQaRubrics(skill: PhotoRealismSkillMetadata): Array<{
  relPath: string;
  content: string;
}> {
  if (skill.packageFormat !== 'directory' || !skill.packageDir) return [];
  const qaSubfiles = skill.availableSubfiles.filter((sf) =>
    /(?:defect|failure|qa|critique|rubric)/i.test(sf)
  );
  const out: Array<{ relPath: string; content: string }> = [];
  for (const sf of qaSubfiles.slice(0, 2)) {
    const content = readPhotoRealismReferenceFile(skill, sf);
    if (content && content.trim()) {
      out.push({ relPath: sf, content: content.trim() });
    }
  }
  return out;
}

export function getDefaultPhotoRealismSkill(
  customDir?: string,
  overlayDir?: string
): PhotoRealismSkillMetadata | null {
  const all = scanPhotoRealismSkills(customDir, overlayDir);
  if (all.length === 0) return null;
  return all.find((s) => s.isDefault) || all[0] || null;
}

/**
 * 解析当前生效的去 AI 感摄影 Skill：
 * - 显式传入 `'none'` 时返回 `null`（关闭去 AI 感，用于效果对比）；
 * - 传入具体 id 时优先精确匹配，未命中则回落到默认 Skill；
 * - 未传或空串时自动返回标记 `isDefault: true` 的默认 Skill。
 */
export function resolvePhotoRealismSkill(
  realismSkillId?: string,
  customDir?: string,
  overlayDir?: string
): PhotoRealismSkillMetadata | null {
  const clean = (realismSkillId || '').trim();
  if (clean.toLowerCase() === PHOTO_REALISM_NONE_ID) return null;
  const all = scanPhotoRealismSkills(customDir, overlayDir);
  if (all.length === 0) return null;
  if (clean) {
    const exact =
      all.find((s) => s.id === clean) ||
      all.find((s) => s.id.toLowerCase() === clean.toLowerCase());
    if (exact) return exact;
  }
  return all.find((s) => s.isDefault) || all[0] || null;
}

/**
 * 统一解析场景写真工坊实际生效的后处理方式（唯一真相源：由磁盘 .md frontmatter `photoShootDegradePreset` 驱动，缺省回退 `degradePreset`）。
 * - 图文工坊（ipPostService）与非写实画风继续沿用各自原有逻辑，不受此函数影响。
 */
export function resolvePhotoShootEffectiveFinish(
  skill:
    | Pick<
        PhotoRealismSkillMetadata,
        'degradePreset' | 'degradeStrength' | 'photoShootDegradePreset' | 'photoShootDegradeStrength'
      >
    | null
    | undefined
): {
  mode: 'original' | 'degrade';
  degradePreset: PhotoDegradePreset;
  degradeStrength?: number;
  realismDegrade?: {
    preset: PhotoDegradePreset;
    strength?: number;
  };
} {
  if (!skill) {
    return {
      mode: 'original',
      degradePreset: 'off',
    };
  }
  const effectivePreset =
    skill.photoShootDegradePreset !== undefined
      ? skill.photoShootDegradePreset
      : skill.degradePreset;
  if (effectivePreset === 'off') {
    return {
      mode: 'original',
      degradePreset: 'off',
    };
  }
  const effectiveStrength =
    skill.photoShootDegradeStrength !== undefined
      ? skill.photoShootDegradeStrength
      : skill.degradeStrength;
  return {
    mode: 'degrade',
    degradePreset: effectivePreset,
    degradeStrength: effectiveStrength,
    realismDegrade: {
      preset: effectivePreset,
      strength: effectiveStrength,
    },
  };
}

export function listPublicPhotoRealismSkills(
  customDir?: string,
  overlayDir?: string
): PhotoRealismSkillPublic[] {
  return scanPhotoRealismSkills(customDir, overlayDir).map((s) => {
    const shootFinish = resolvePhotoShootEffectiveFinish(s);
    return {
      id: s.id,
      name: s.name,
      shortLabel: s.shortLabel,
      tagline: s.tagline,
      sourceLabel: s.sourceLabel,
      sourceUrl: s.sourceUrl,
      recommendedFor: s.recommendedFor,
      order: s.order,
      isDefault: s.isDefault,
      packageFormat: s.packageFormat,
      subfileCount: s.subfileCount,
      degradePreset: s.degradePreset,
      degradeStrength: s.degradeStrength,
      photoShootDegradePreset: shootFinish.degradePreset,
      photoShootDegradeStrength: shootFinish.degradeStrength,
      photoShootFinishMode: shootFinish.mode,
    };
  });
}

export interface ColabRefinerPresetConfig extends ColabPhotoRefinerPresetPublic {
  steps: number;
  sampler: string;
  scheduler: string;
  primaryLoraStrength: number;
  secondaryLoraStrength: number;
}

export interface ColabPhotoRefinerOverlayConfig {
  overlayIds: string[];
  contentHash: string;
  presets: Record<Exclude<PhotoRealismRefinerStrength, 'off'>, ColabRefinerPresetConfig>;
  preferredModels: {
    checkpoints: string[];
    primaryLoras: string[];
    secondaryLoras: string[];
    maxTotalMegapixels: number;
  };
  positivePromptBase: string;
  negativePromptBase: string;
}

function extractMarkdownSection(body: string, heading: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  let capturing = false;
  const buf: string[] = [];
  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      if (capturing) break;
      if (h2[1]!.trim().toLowerCase() === heading.trim().toLowerCase()) {
        capturing = true;
      }
      continue;
    }
    if (capturing) buf.push(line);
  }
  return buf.join('\n').trim();
}

function extractJsonBlockFromSection(section: string): Record<string, any> | null {
  if (!section) return null;
  const fenced = section.match(/```json\s*([\s\S]*?)```/i) || section.match(/```\s*([\s\S]*?)```/);
  const raw = (fenced ? fenced[1] : section) || '';
  try {
    const parsed = JSON.parse(raw.trim());
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

/**
 * 动态扫描 server/skills/overlays/*.md 中 stage=photo-shoot & scope=colab-refiner 的调优规范。
 * 所有档位参数、模型优先级与 FLUX 实拍提示词词库均来自磁盘 .md，热编辑立即生效且零硬编码。
 */
export function loadColabPhotoRefinerConfig(
  overlayDir?: string
): ColabPhotoRefinerOverlayConfig {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['colab-refiner'],
    overlayDir,
  });

  const defaultPreset = (
    id: Exclude<PhotoRealismRefinerStrength, 'off'>,
    denoise: number
  ): ColabRefinerPresetConfig => ({
    id,
    label: id,
    tagline: '',
    denoise,
    guidance: 2.2,
    steps: 20,
    sampler: 'euler',
    scheduler: 'simple',
    primaryLoraStrength: 0.8,
    secondaryLoraStrength: 0.35,
  });

  const presets: Record<Exclude<PhotoRealismRefinerStrength, 'off'>, ColabRefinerPresetConfig> = {
    light: defaultPreset('light', 0.28),
    standard: defaultPreset('standard', 0.36),
    deep: defaultPreset('deep', 0.44),
  };

  let checkpoints: string[] = [];
  let primaryLoras: string[] = [];
  let secondaryLoras: string[] = [];
  let maxTotalMegapixels = 1.35;
  let positivePromptBase = '';
  let negativePromptBase = '';

  const h = crypto.createHash('sha256');
  for (const ov of overlays) {
    h.update(`overlay:${ov.id}:${ov.contentHash}\n`);
    const presetJson = extractJsonBlockFromSection(extractMarkdownSection(ov.content, 'Presets'));
    if (presetJson) {
      for (const key of ['light', 'standard', 'deep'] as const) {
        const entry = presetJson[key];
        if (!entry || typeof entry !== 'object') continue;
        const cur = presets[key];
        presets[key] = {
          id: key,
          label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : cur.label,
          tagline: typeof entry.tagline === 'string' ? entry.tagline.trim() : cur.tagline,
          denoise: Number.isFinite(Number(entry.denoise))
            ? Math.max(0.12, Math.min(0.65, Number(entry.denoise)))
            : cur.denoise,
          guidance: Number.isFinite(Number(entry.guidance))
            ? Math.max(1.0, Math.min(5.0, Number(entry.guidance)))
            : cur.guidance,
          steps: Number.isFinite(Number(entry.steps))
            ? Math.max(8, Math.min(40, Math.round(Number(entry.steps))))
            : cur.steps,
          sampler:
            typeof entry.sampler === 'string' && entry.sampler.trim()
              ? entry.sampler.trim()
              : cur.sampler,
          scheduler:
            typeof entry.scheduler === 'string' && entry.scheduler.trim()
              ? entry.scheduler.trim()
              : cur.scheduler,
          primaryLoraStrength: Number.isFinite(Number(entry.primaryLoraStrength))
            ? Math.max(0, Math.min(1.5, Number(entry.primaryLoraStrength)))
            : cur.primaryLoraStrength,
          secondaryLoraStrength: Number.isFinite(Number(entry.secondaryLoraStrength))
            ? Math.max(0, Math.min(1.5, Number(entry.secondaryLoraStrength)))
            : cur.secondaryLoraStrength,
        };
      }
    }

    const modelsJson = extractJsonBlockFromSection(
      extractMarkdownSection(ov.content, 'Preferred Models')
    );
    if (modelsJson) {
      if (Array.isArray(modelsJson.checkpoints)) {
        checkpoints = modelsJson.checkpoints.map((x: unknown) => String(x || '').trim()).filter(Boolean);
      }
      if (Array.isArray(modelsJson.primaryLoras)) {
        primaryLoras = modelsJson.primaryLoras.map((x: unknown) => String(x || '').trim()).filter(Boolean);
      }
      if (Array.isArray(modelsJson.secondaryLoras)) {
        secondaryLoras = modelsJson.secondaryLoras
          .map((x: unknown) => String(x || '').trim())
          .filter(Boolean);
      }
      if (Number.isFinite(Number(modelsJson.maxTotalMegapixels))) {
        maxTotalMegapixels = Math.max(0.5, Math.min(2.4, Number(modelsJson.maxTotalMegapixels)));
      }
    }

    const pos = extractMarkdownSection(ov.content, 'Positive Prompt Base');
    if (pos) positivePromptBase = pos.replace(/\s+/g, ' ').trim();
    const neg = extractMarkdownSection(ov.content, 'Negative Prompt Base');
    if (neg) negativePromptBase = neg.replace(/\s+/g, ' ').trim();
  }

  return {
    overlayIds: overlays.map((o) => o.id),
    contentHash: overlays.length > 0 ? h.digest('hex').slice(0, 16) : 'none',
    presets,
    preferredModels: {
      checkpoints,
      primaryLoras,
      secondaryLoras,
      maxTotalMegapixels,
    },
    positivePromptBase,
    negativePromptBase,
  };
}

export function listPublicColabRefinerPresets(
  overlayDir?: string
): ColabPhotoRefinerPresetPublic[] {
  const cfg = loadColabPhotoRefinerConfig(overlayDir);
  return (['light', 'standard', 'deep'] as const).map((id) => {
    const p = cfg.presets[id];
    return {
      id: p.id,
      label: p.label,
      tagline: p.tagline,
      denoise: p.denoise,
      guidance: p.guidance,
    };
  });
}

/**
 * 场景写真内容哈希签名：绑定当前场景 .md + 目标平台 .md + 画风 .md + 去 AI 感 Skill .md + photo-shoot 阶段 Overlays .md。
 * 任一 .md 文件修改即立即改变签名。
 */
export function computePhotoShootContentSignature(opts: {
  sceneId?: string;
  platformId?: string;
  stylePresetId?: string;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  hasStyleReference?: boolean;
  hasMoodboardRefs?: boolean;
  storylineMode?: boolean;
  styleReferenceMode?: 'original' | 'close_vibe';
  colabRefinerStrength?: PhotoRealismRefinerStrength;
  useGnm3dGuidance?: boolean;
  candidStoryMode?: boolean;
  includeExpressionTweak?: boolean;
  hasPoseReference?: boolean;
  poseRefId?: string;
  poseLibraryDir?: string;
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): string {
  const h = crypto.createHash('sha256');
  const scene = opts.sceneId ? getPhotoSceneTemplateById(opts.sceneId, opts.sceneDir) : null;
  h.update(`scene:${scene?.id || opts.sceneId || 'custom'}:${scene?.contentHash || 'none'}\n`);

  const platform = opts.platformId
    ? getIpPlatformCardById(opts.platformId, opts.platformDir)
    : null;
  if (platform) {
    h.update(`platform:${platform.id}:${platform.contentHash}\n`);
  }

  const style =
    opts.stylePresetId || opts.styleOverlayDir
      ? getVisualStyleOverlayById(opts.stylePresetId, opts.styleOverlayDir)
      : null;
  if (style) {
    h.update(`style:${style.id}:${style.contentHash}\n`);
  }

  const realism = resolvePhotoRealismSkill(
    opts.realismSkillId,
    opts.realismSkillDir,
    opts.overlayDir
  );
  if (realism) {
    h.update(`realism:${realism.id}:${realism.contentHash}\n`);
  } else {
    h.update(`realism:${PHOTO_REALISM_NONE_ID}\n`);
  }

  const scopes = ['generation', 'qa', 'campaign-plan', 'multishot'];
  if (opts.directorStrategy === 'structured_plan') {
    h.update(`directorStrategy:${opts.directorStrategy}\n`);
    scopes.push('shot-plan');
  }
  if (opts.hasStyleReference || opts.hasMoodboardRefs) {
    h.update(`styleRefMode:${opts.styleReferenceMode || 'original'}\n`);
    scopes.push('reference-fusion', 'reference-dna');
  }
  if (opts.hasMoodboardRefs) {
    h.update('moodboard:on\n');
    scopes.push('moodboard');
  }
  if (opts.storylineMode) {
    h.update('storyline:on\n');
    scopes.push('storyline');
  }
  if (opts.colabRefinerStrength && opts.colabRefinerStrength !== 'off') {
    h.update(`colabRefiner:${opts.colabRefinerStrength}\n`);
    scopes.push('colab-refiner');
  }
  if (opts.useGnm3dGuidance !== false || opts.candidStoryMode) {
    h.update(`gnm3dGuidance:${opts.useGnm3dGuidance !== false ? 'on' : 'off'}:candid:${opts.candidStoryMode ? 'on' : 'off'}\n`);
    scopes.push('gnm-guidance');
  }
  if (opts.includeExpressionTweak) {
    h.update('expressionTweak:on\n');
    scopes.push('expression-tweak');
  }
  if (opts.hasPoseReference || opts.poseRefId) {
    const poseItem = opts.poseRefId
      ? getPoseLibraryItemById(opts.poseRefId, opts.poseLibraryDir)
      : null;
    h.update(`poseRef:${poseItem?.id || opts.poseRefId || 'custom'}:${poseItem?.contentHash || 'none'}\n`);
    scopes.push('pose-guidance');
  }

  for (const ov of scanDiskOverlays({
    stage: 'photo-shoot',
    scopes,
    overlayDir: opts.overlayDir,
  })) {
    h.update(`overlay:${ov.id}:${ov.contentHash}\n`);
  }

  return h.digest('hex').slice(0, 16);
}

/**
 * 动态从 photo-shoot 阶段磁盘 Overlays 中读取指定模板并填充槽位（零文件名白名单，完全 Skill-First）。
 */
export function renderPhotoShootOverlayTemplateFromDisk(params: {
  scope: string;
  templateName: string;
  slots: Record<string, string>;
  overlayDir?: string;
}): { prompt: string; overlaySignature: string } {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: [params.scope],
    overlayDir: params.overlayDir,
  });
  const startTag = `<!-- template:${params.templateName}:start -->`;
  const endTag = `<!-- template:${params.templateName}:end -->`;
  for (const ov of overlays) {
    const startIdx = ov.content.indexOf(startTag);
    if (startIdx < 0) continue;
    const bodyStart = startIdx + startTag.length;
    const endIdx = ov.content.indexOf(endTag, bodyStart);
    if (endIdx < 0) continue;
    let rendered = ov.content.slice(bodyStart, endIdx).trim();
    for (const [k, v] of Object.entries(params.slots)) {
      rendered = rendered.split(`{{${k}}}`).join(v);
    }
    return { prompt: rendered.trim(), overlaySignature: ov.contentHash };
  }
  throw new Error(`photo-shoot 磁盘规范（scope=${params.scope}）中缺少模板：${params.templateName}`);
}

/**
 * 爆款图文策划内容哈希签名：绑定目标平台卡 .md + 画风 .md + 去 AI 感 Skill .md + ip-post 阶段 Overlays .md。
 */
export function computeIpPostContentSignature(opts: {
  platformId: string;
  stylePresetId?: string;
  realismSkillId?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): string {
  const h = crypto.createHash('sha256');
  const platform = getIpPlatformCardById(opts.platformId, opts.platformDir);
  h.update(`platform:${platform?.id || opts.platformId}:${platform?.contentHash || 'none'}\n`);

  const style =
    opts.stylePresetId || opts.styleOverlayDir
      ? getVisualStyleOverlayById(opts.stylePresetId, opts.styleOverlayDir)
      : null;
  if (style) {
    h.update(`style:${style.id}:${style.contentHash}\n`);
  }

  const realism = resolvePhotoRealismSkill(
    opts.realismSkillId,
    opts.realismSkillDir,
    opts.overlayDir
  );
  if (realism) {
    h.update(`realism:${realism.id}:${realism.contentHash}\n`);
  } else {
    h.update(`realism:${PHOTO_REALISM_NONE_ID}\n`);
  }

  for (const ov of scanDiskOverlays({
    stage: 'ip-post',
    scopes: ['planning'],
    overlayDir: opts.overlayDir,
  })) {
    h.update(`overlay:${ov.id}:${ov.contentHash}\n`);
  }

  return h.digest('hex').slice(0, 16);
}

export interface OperationSkillMetadata {
  id: string;
  name: string;
  stage: string;
  scope: string;
  order: number;
  filePath: string;
  contentHash: string;
  content: string;
}

/**
 * 零文件名白名单动态扫描自主运营 Skill（server/skills/operations/*.md）。
 */
export function scanOperationSkills(
  opts?: { scope?: string; operationsDir?: string }
): OperationSkillMetadata[] {
  const dir = opts?.operationsDir || OPERATIONS_SKILLS_DIR;
  if (!fs.existsSync(dir)) return [];

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: OperationSkillMetadata[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
    const fp = path.join(dir, ent.name);
    const raw = fs.readFileSync(fp, 'utf8');
    const { fields, body } = parseMarkdownFrontmatter(raw);
    if (fields.enabled === false) continue;
    const id =
      typeof fields.id === 'string' && fields.id.trim()
        ? fields.id.trim()
        : ent.name.replace(/\.md$/i, '');
    const scope = typeof fields.scope === 'string' && fields.scope.trim() ? fields.scope.trim() : id;
    if (opts?.scope && scope !== opts.scope && id !== opts.scope) continue;
    const name =
      typeof fields.name === 'string' && fields.name.trim() ? fields.name.trim() : id;
    const order =
      typeof fields.order === 'string' && Number.isFinite(Number(fields.order))
        ? Number(fields.order)
        : 100;
    out.push({
      id,
      name,
      stage: typeof fields.stage === 'string' && fields.stage.trim() ? fields.stage.trim() : 'operation',
      scope,
      order,
      filePath: fp,
      contentHash: hashFileList([fp]),
      content: body,
    });
  }

  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function getOperationSkillById(
  id: string,
  operationsDir?: string
): OperationSkillMetadata | null {
  const clean = (id || '').trim();
  if (!clean) return null;
  return scanOperationSkills({ operationsDir }).find((s) => s.id === clean) || null;
}

export function computeOperationSkillSignature(
  skillIds: string[],
  operationsDir?: string
): string {
  const h = crypto.createHash('sha256');
  const all = scanOperationSkills({ operationsDir });
  const wanted = new Set(skillIds);
  const selected = wanted.size > 0 ? all.filter((s) => wanted.has(s.id)) : all;
  for (const s of selected) {
    h.update(`${s.id}:${s.contentHash}\n`);
  }
  return h.digest('hex').slice(0, 16);
}
