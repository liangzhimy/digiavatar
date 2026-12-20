import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, MEDIA_DIR, STORE_FILE_PATH } from './paths.js';
import type {
  AppStoreData,
  CharacterStandardId,
  ImageChannelConfig,
  ImageRoutingStrategy,
  PersonaEntity,
  PersonaProfile,
  PersonaVariant,
  ProviderSettings,
} from './types.js';
import {
  CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
  getCharacterStandardMeta,
  TT_CHARACTER_DESIGNER_SKILL_ID,
} from './skills/characterStandard.js';
import { getVisualStyleOverlayById } from './skills/skillRegistry.js';
import { normalizeIpStrategy } from './ip/ipStrategy.js';
import { formatBodyProfileSummary, normalizeBodyProfile } from './bodyProfile.js';

let storeCache: AppStoreData | null = null;

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

function normalizeChannelBaseUrlKey(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return 'https://api.openai.com/v1';
  if (/\/v1$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

export function deriveImageChannelId(
  baseUrl: string,
  index: number,
  explicitName?: string
): string {
  const custom = (explicitName || '').trim();
  if (custom) return custom;
  try {
    const host = new URL(normalizeChannelBaseUrlKey(baseUrl)).hostname;
    if (host) return `${host}#${index}`;
  } catch {
    // ignore URL parse error
  }
  return `image-channel-${index}`;
}

function parseOptionalPositiveInt(raw?: string): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.max(1, Math.min(16, Math.round(n)));
}

function parseOptionalBool(raw?: string): boolean | undefined {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return undefined;
  if (clean === 'false' || clean === '0' || clean === 'no' || clean === 'off') {
    return false;
  }
  if (clean === 'true' || clean === '1' || clean === 'yes' || clean === 'on') {
    return true;
  }
  return undefined;
}

export function parseImageChannelsFromEnv(
  env: Record<string, string | undefined>,
  primary: { baseUrl: string; apiKey: string; model: string }
): ImageChannelConfig[] {
  const rawList: ImageChannelConfig[] = [];
  const primaryKey = (primary.apiKey || '').trim();
  const primaryBase = normalizeChannelBaseUrlKey(primary.baseUrl);
  const primaryModel = (primary.model || '').trim() || 'gpt-image-2.6';

  if (primaryKey) {
    rawList.push({
      id: deriveImageChannelId(primaryBase, 1, env.OPENAI_IMAGE_NAME || env.OPENAI_IMAGE_1_NAME),
      baseUrl: primaryBase,
      apiKey: primaryKey,
      model: primaryModel,
      maxConcurrency: parseOptionalPositiveInt(
        env.OPENAI_IMAGE_MAX_CONCURRENCY || env.OPENAI_IMAGE_1_MAX_CONCURRENCY
      ),
      supportsInputFidelity: parseOptionalBool(
        env.OPENAI_IMAGE_SUPPORTS_INPUT_FIDELITY || env.OPENAI_IMAGE_1_SUPPORTS_INPUT_FIDELITY
      ),
    });
  }

  // 支持编号式环境变量：OPENAI_IMAGE_1_* .. OPENAI_IMAGE_10_*
  for (let i = 1; i <= 10; i++) {
    const prefix = `OPENAI_IMAGE_${i}_`;
    const key = (env[`${prefix}API_KEY`] || '').trim();
    if (!key) continue;
    const base = normalizeChannelBaseUrlKey(env[`${prefix}BASE_URL`] || primaryBase);
    const model = (env[`${prefix}MODEL`] || '').trim() || primaryModel;
    rawList.push({
      id: deriveImageChannelId(base, i, env[`${prefix}NAME`]),
      baseUrl: base,
      apiKey: key,
      model,
      maxConcurrency: parseOptionalPositiveInt(env[`${prefix}MAX_CONCURRENCY`]),
      supportsInputFidelity: parseOptionalBool(env[`${prefix}SUPPORTS_INPUT_FIDELITY`]),
    });
  }

  // 支持 JSON 数组式环境变量：OPENAI_IMAGE_CHANNELS
  const rawJson = (env.OPENAI_IMAGE_CHANNELS || '').trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (Array.isArray(parsed)) {
        parsed.forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          const rec = item as Record<string, unknown>;
          const key = typeof rec.apiKey === 'string' ? rec.apiKey.trim() : '';
          if (!key) return;
          const base = normalizeChannelBaseUrlKey(
            typeof rec.baseUrl === 'string' && rec.baseUrl.trim() ? rec.baseUrl : primaryBase
          );
          const model =
            typeof rec.model === 'string' && rec.model.trim()
              ? rec.model.trim()
              : primaryModel;
          const explicitName =
            typeof rec.id === 'string'
              ? rec.id
              : typeof rec.name === 'string'
                ? rec.name
                : undefined;
          const maxConcurrency =
            typeof rec.maxConcurrency === 'number' && Number.isFinite(rec.maxConcurrency)
              ? Math.max(1, Math.min(16, Math.round(rec.maxConcurrency)))
              : undefined;
          const supportsInputFidelity =
            typeof rec.supportsInputFidelity === 'boolean'
              ? rec.supportsInputFidelity
              : undefined;
          rawList.push({
            id: deriveImageChannelId(base, rawList.length + idx + 1, explicitName),
            baseUrl: base,
            apiKey: key,
            model,
            maxConcurrency,
            supportsInputFidelity,
          });
        });
      }
    } catch {
      // ignore invalid JSON in OPENAI_IMAGE_CHANNELS
    }
  }

  // 按 (baseUrl, apiKey, model) 去重，同时保证 id 唯一
  const deduped: ImageChannelConfig[] = [];
  const seenSig = new Set<string>();
  const usedIds = new Set<string>();
  for (const ch of rawList) {
    const sig = `${ch.baseUrl}|${ch.apiKey}|${ch.model}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    let uniqueId = ch.id;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${ch.id}-${suffix++}`;
    }
    usedIds.add(uniqueId);
    deduped.push({ ...ch, id: uniqueId });
  }
  return deduped;
}

export function getEffectiveSettings(
  overrides?: Partial<ProviderSettings>
): ProviderSettings {
  const saved = overrides ?? loadStore().settings ?? {};
  const imageBaseUrl =
    saved.imageBaseUrl ||
    process.env.OPENAI_IMAGE_BASE_URL ||
    saved.openaiBaseUrl ||
    process.env.OPENAI_BASE_URL ||
    'https://api.openai.com/v1';
  const imageApiKey =
    saved.imageApiKey ||
    process.env.OPENAI_IMAGE_API_KEY ||
    saved.openaiApiKey ||
    process.env.OPENAI_API_KEY ||
    (process.env.OPENAI_API_KEYS || '').split(',')[0]?.trim() ||
    '';
  const imageModel =
    saved.imageModel || process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6';

  const hasExplicitSingleOverride = Boolean(
    overrides && (overrides.imageBaseUrl !== undefined || overrides.imageApiKey !== undefined)
  );
  const imageChannels: ImageChannelConfig[] =
    saved.imageChannels && saved.imageChannels.length > 0
      ? saved.imageChannels
      : hasExplicitSingleOverride
        ? imageApiKey.trim()
          ? [
              {
                id: deriveImageChannelId(imageBaseUrl, 1),
                baseUrl: normalizeChannelBaseUrlKey(imageBaseUrl),
                apiKey: imageApiKey.trim(),
                model: imageModel.trim() || 'gpt-image-2.6',
              },
            ]
          : []
        : parseImageChannelsFromEnv(process.env, {
            baseUrl: imageBaseUrl,
            apiKey: imageApiKey,
            model: imageModel,
          });

  const envStrategy = (process.env.OPENAI_IMAGE_ROUTING_STRATEGY || '').trim().toLowerCase();
  const imageRoutingStrategy: ImageRoutingStrategy =
    saved.imageRoutingStrategy === 'failover' || saved.imageRoutingStrategy === 'round-robin'
      ? saved.imageRoutingStrategy
      : envStrategy === 'failover'
        ? 'failover'
        : 'round-robin';

  return {
    agentProvider:
      saved.agentProvider ||
      (process.env.AGENT_PROVIDER === 'deepseek' ? 'deepseek' : 'openai'),
    openaiBaseUrl:
      saved.openaiBaseUrl ||
      process.env.OPENAI_BASE_URL ||
      'https://api.openai.com/v1',
    openaiApiKey:
      saved.openaiApiKey ||
      process.env.OPENAI_API_KEY ||
      (process.env.OPENAI_API_KEYS || '').split(',')[0]?.trim() ||
      '',
    openaiModel: saved.openaiModel || process.env.OPENAI_MODEL || 'gpt-5.4',
    deepseekBaseUrl:
      saved.deepseekBaseUrl ||
      process.env.DEEPSEEK_BASE_URL ||
      'https://api.deepseek.com/v1',
    deepseekApiKey: saved.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '',
    deepseekModel: saved.deepseekModel || process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    imageBaseUrl,
    imageApiKey,
    imageModel,
    imageChannels,
    imageRoutingStrategy,
    videoProvider:
      saved.videoProvider ||
      (process.env.VIDEO_PROVIDER === 'minimax-h3' ? 'minimax-h3' : 'volcengine-seedance'),
    seedanceBaseUrl:
      saved.seedanceBaseUrl ||
      process.env.SEEDANCE_BASE_URL ||
      process.env.ARK_BASE_URL ||
      'https://ark.ap-southeast.bytepluses.com/api/v3',
    seedanceApiKey:
      saved.seedanceApiKey ||
      process.env.ARK_API_KEY ||
      process.env.SEEDANCE_API_KEY ||
      '',
    seedanceModel:
      saved.seedanceModel ||
      process.env.SEEDANCE_MODEL ||
      'dreamina-seedance-2-5-260628',
    seedanceApiFormat:
      saved.seedanceApiFormat ||
      (process.env.SEEDANCE_API_FORMAT === 'ark-tasks' ||
      process.env.SEEDANCE_API_FORMAT === 'openai-videos'
        ? process.env.SEEDANCE_API_FORMAT
        : 'auto'),
    minimaxBaseUrl:
      saved.minimaxBaseUrl || process.env.MINIMAX_H3_BASE_URL || '',
    minimaxSteps:
      saved.minimaxSteps || Number(process.env.MINIMAX_H3_STEPS || 8) || 8,
    defaultVideoResolution:
      saved.defaultVideoResolution ||
      (process.env.SEEDANCE_RESOLUTION === '720p' ||
      process.env.SEEDANCE_RESOLUTION === '1080p'
        ? process.env.SEEDANCE_RESOLUTION
        : '480p'),
    defaultBatchCount: saved.defaultBatchCount || 1,
    enableVisionQa: saved.enableVisionQa !== false,
    theme: saved.theme || 'atelier-light',
  };
}

export function maskSecret(secret?: string): string {
  const s = (secret || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function sanitizeSettingsForClient(settings: ProviderSettings): ProviderSettings & {
  openaiConfigured: boolean;
  deepseekConfigured: boolean;
  imageConfigured: boolean;
  imageChannelCount: number;
  seedanceConfigured: boolean;
  minimaxConfigured: boolean;
} {
  const sanitizedChannels = settings.imageChannels?.map((ch) => ({
    ...ch,
    apiKey: maskSecret(ch.apiKey),
  }));
  const activeChannelCount =
    settings.imageChannels && settings.imageChannels.length > 0
      ? settings.imageChannels.filter((ch) => ch.apiKey.trim()).length
      : settings.imageApiKey.trim()
        ? 1
        : 0;
  return {
    ...settings,
    openaiApiKey: maskSecret(settings.openaiApiKey),
    deepseekApiKey: maskSecret(settings.deepseekApiKey),
    imageApiKey: maskSecret(settings.imageApiKey),
    imageChannels: sanitizedChannels,
    seedanceApiKey: maskSecret(settings.seedanceApiKey),
    openaiConfigured: Boolean(settings.openaiApiKey.trim()),
    deepseekConfigured: Boolean(settings.deepseekApiKey.trim()),
    imageConfigured: activeChannelCount > 0,
    imageChannelCount: activeChannelCount,
    seedanceConfigured: Boolean(settings.seedanceApiKey.trim()),
    minimaxConfigured: Boolean(settings.minimaxBaseUrl.trim()),
  };
}

function createSeedPersonas(): PersonaEntity[] {
  const now = new Date().toISOString();
  const faceMeta = getCharacterStandardMeta('tt-face-master');
  const turnMeta = getCharacterStandardMeta('model-gray-9head');
  const p1Id = 'persona-seed-linzhi';
  const v1FaceId = 'var-seed-linzhi-face';
  const v1LookId = 'var-seed-linzhi-look1';

  return [
    {
      id: p1Id,
      name: '林知夏',
      tagline: '清冷建筑师 · 克制锋芒的都市女主原型',
      roleBadge: '核心女主',
      faceLockVariantId: v1FaceId,
      starred: true,
      profile: {
        archetype: '清冷克制 · 智性恋都市女主',
        gender: 'female',
        ageAndIdentity: '26岁，独立建筑事务所主创设计师',
        countryAndEthnicity: '中国当代都市，自然清透东亚肤色',
        backgroundAndOrigin: '江南书香世家出身，海外建筑名校归国，外柔内韧',
        personalityAndTension: '理性冷静、不轻易表露情绪，关键时刻锋芒毕露',
        temperamentAndAppeal: '高智清冷感、东方留白骨相、静谧而极具镜头穿透力',
        facialAndBodyAnchor:
          '标准三庭五眼古典鹅蛋脸，高挺直鼻，微挑细长瑞凤杏眼配清澈眼神光，下颌线利落清晰，身高约169cm修长匀称',
        hairstyleSummary: ['低饱和黑茶色及腰柔顺长发，常做松弛低盘发配耳畔两缕自然碎发'],
        outfitSummary: ['米白色精纺羊毛西装马甲配垂坠阔腿西裤、焦糖色极简皮带与尖头低跟鞋'],
        colorPaletteNotes: '暖灰、燕麦白、深胡桃棕与克制酒红点缀',
        tags: ['都市女主', '清冷智性', '现代职场', '高辨识骨相'],
      },
      variants: [
        {
          id: v1FaceId,
          personaId: p1Id,
          name: '林知夏 · 3:4 锁脸母版',
          variantLabel: '定妆大头照（锁脸母版）',
          isFaceLockMaster: true,
          characterStandard: 'tt-face-master',
          preferredSkillId: CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
          aspectRatio: '3:4',
          viewSpec: faceMeta.defaultViewSpec,
          contextNote: '锁定林知夏唯一不变的正面面部骨相、清冷眼神光与低盘发发际线特征',
          prompt: '',
          candidates: [],
          generationStatus: 'idle',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: v1LookId,
          personaId: p1Id,
          name: '林知夏 · 建筑事务所日常造型',
          variantLabel: '造型一 · 职场日常',
          isFaceLockMaster: false,
          characterStandard: 'model-gray-9head',
          preferredSkillId: TT_CHARACTER_DESIGNER_SKILL_ID,
          aspectRatio: '16:9',
          viewSpec: turnMeta.defaultViewSpec,
          contextNote: '米白色精纺羊毛马甲套装配极简皮带与低跟尖头鞋，优雅干练',
          prompt: '',
          candidates: [],
          generationStatus: 'idle',
          createdAt: now,
          updatedAt: now,
        },
      ],
      chatMessages: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function loadStore(customPath?: string): AppStoreData {
  if (!customPath && storeCache) return storeCache;
  ensureDirs();
  const target = customPath || STORE_FILE_PATH;
  if (fs.existsSync(target)) {
    try {
      const raw = fs.readFileSync(target, 'utf8');
      const parsed = JSON.parse(raw) as AppStoreData;
      if (parsed && Array.isArray(parsed.personas)) {
        if (!Array.isArray(parsed.videoClips)) {
          parsed.videoClips = [];
        }
        if (!Array.isArray(parsed.photoShoots)) {
          parsed.photoShoots = [];
        }
        if (!Array.isArray(parsed.photoCampaigns)) {
          parsed.photoCampaigns = [];
        }
        if (!Array.isArray(parsed.photoReferences)) {
          parsed.photoReferences = [];
        }
        if (!Array.isArray(parsed.ipPosts)) {
          parsed.ipPosts = [];
        }
        if (!customPath) storeCache = parsed;
        return parsed;
      }
    } catch {
      // fall through to fresh store
    }
  }
  const initial: AppStoreData = {
    version: 1,
    personas: createSeedPersonas(),
    videoClips: [],
    photoShoots: [],
    photoCampaigns: [],
    photoReferences: [],
    ipPosts: [],
    favoriteYoliokuIds: [],
    settings: {},
    updatedAt: new Date().toISOString(),
  };
  saveStore(initial, customPath);
  return initial;
}

export function saveStore(data: AppStoreData, customPath?: string): void {
  ensureDirs();
  const target = customPath || STORE_FILE_PATH;
  data.updatedAt = new Date().toISOString();
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, target);
  if (!customPath) {
    storeCache = data;
  }
}

export function mutateStore<T>(
  mutator: (store: AppStoreData) => T,
  customPath?: string
): T {
  const store = loadStore(customPath);
  const result = mutator(store);
  saveStore(store, customPath);
  return result;
}

export function createPersonaEntity(input: {
  name: string;
  tagline?: string;
  roleBadge?: string;
  profile?: Partial<PersonaProfile>;
  initialImageUrl?: string;
  createFaceLockFirst?: boolean;
  defaultStandard?: CharacterStandardId;
}): PersonaEntity {
  const now = new Date().toISOString();
  const personaId = `persona-${crypto.randomUUID().slice(0, 8)}`;
  const faceVariantId = `var-${crypto.randomUUID().slice(0, 8)}`;
  const mainVariantId = `var-${crypto.randomUUID().slice(0, 8)}`;

  const faceMeta = getCharacterStandardMeta('tt-face-master');
  const mainStandard: CharacterStandardId = input.defaultStandard || 'model-gray-9head';
  const mainMeta = getCharacterStandardMeta(mainStandard);

  const resolvedStyle = getVisualStyleOverlayById(input.profile?.visualStyle?.presetId);
  const profile: PersonaProfile = {
    archetype: input.profile?.archetype || '现代高辨识度原创人设',
    gender: input.profile?.gender || 'unspecified',
    ageAndIdentity: input.profile?.ageAndIdentity || '25岁青年主角',
    countryAndEthnicity: input.profile?.countryAndEthnicity || '东亚当代',
    backgroundAndOrigin: input.profile?.backgroundAndOrigin || '',
    personalityAndTension: input.profile?.personalityAndTension || '',
    temperamentAndAppeal: input.profile?.temperamentAndAppeal || '',
    facialAndBodyAnchor: input.profile?.facialAndBodyAnchor || '',
    hairstyleSummary: input.profile?.hairstyleSummary || [],
    outfitSummary: input.profile?.outfitSummary || [],
    colorPaletteNotes: input.profile?.colorPaletteNotes || '',
    visualStyle: resolvedStyle
      ? { category: resolvedStyle.category, presetId: resolvedStyle.id }
      : input.profile?.visualStyle || { category: 'realistic', presetId: 'realistic-film' },
    bodyProfile: normalizeBodyProfile(input.profile?.bodyProfile),
    tags: input.profile?.tags || [],
    ipStrategy: normalizeIpStrategy(input.profile?.ipStrategy),
  };

  const faceVariant: PersonaVariant = {
    id: faceVariantId,
    personaId,
    name: `${input.name} · 3:4 锁脸母版`,
    variantLabel: '定妆大头照（锁脸母版）',
    isFaceLockMaster: true,
    characterStandard: 'tt-face-master',
    preferredSkillId: CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
    aspectRatio: '3:4',
    viewSpec: faceMeta.defaultViewSpec,
    contextNote: profile.facialAndBodyAnchor || '单张正面高精锁脸大头照母版',
    prompt: '',
    committedImageUrl: input.initialImageUrl,
    candidates: input.initialImageUrl
      ? [
          {
            id: `cand-init-${crypto.randomUUID().slice(0, 6)}`,
            imageUrl: input.initialImageUrl,
            prompt: '初始参考肖像底图',
            viewSpec: faceMeta.defaultViewSpec,
            aspectRatio: '3:4',
            skillIdUsed: CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
            skillHashSignature: '',
            modelLabel: '导入参考',
            referenceUrls: [],
            createdAt: now,
          },
        ]
      : [],
    generationStatus: input.initialImageUrl ? 'ready' : 'idle',
    createdAt: now,
    updatedAt: now,
  };

  const lookVariant: PersonaVariant = {
    id: mainVariantId,
    personaId,
    name: `${input.name} · 主造型三视图`,
    variantLabel: '造型一 · 基础定妆',
    isFaceLockMaster: false,
    characterStandard: mainStandard,
    preferredSkillId: mainMeta.skillId,
    aspectRatio: mainMeta.defaultAspectRatio,
    viewSpec: mainMeta.defaultViewSpec,
    contextNote: profile.outfitSummary.join('；') || '按人设档案落定经典主造型',
    prompt: '',
    candidates: [],
    generationStatus: 'idle',
    createdAt: now,
    updatedAt: now,
  };

  return {
    id: personaId,
    name: input.name.trim() || '未命名人设',
    tagline: (input.tagline || profile.archetype || '').trim(),
    roleBadge: (input.roleBadge || '原创人设').trim(),
    coverImageUrl: input.initialImageUrl,
    faceLockVariantId: faceVariantId,
    profile,
    variants: [faceVariant, lookVariant],
    chatMessages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function buildIpStrategyMarkdownLines(profile: PersonaProfile): string[] {
  if (!profile.ipStrategy) return [];
  const s = normalizeIpStrategy(profile.ipStrategy);
  const items = [
    `- **IP 类型**：${s.identitySource === 'real_twin' ? '真人数字分身' : '虚拟主理人 IP'}`,
    s.bioOneLiner ? `- **主页签名**：${s.bioOneLiner}` : '',
    s.niche ? `- **内容赛道**：${s.niche}` : '',
    s.targetAudience ? `- **目标受众**：${s.targetAudience}` : '',
    s.voiceTone ? `- **说话口吻**：${s.voiceTone}` : '',
    s.catchphrases.length ? `- **口头禅**：${s.catchphrases.join(' / ')}` : '',
    s.contentPillars.length ? `- **内容支柱**：${s.contentPillars.join(' / ')}` : '',
    s.primaryPlatforms.length ? `- **主攻平台**：${s.primaryPlatforms.join(' / ')}` : '',
    s.forbiddenWords.length ? `- **禁忌**：${s.forbiddenWords.join(' / ')}` : '',
  ].filter(Boolean);
  return ['## IP 运营定位', '', ...items, ''];
}

export function buildPersonaExportMarkdown(persona: PersonaEntity): string {
  const p = persona.profile;
  const lines: string[] = [
    `# 人设档案：${persona.name}`,
    '',
    `> ${persona.tagline || p.archetype}`,
    '',
    `- **角色定位**：${persona.roleBadge}`,
    `- **原型气质**：${p.archetype}`,
    `- **年龄与身份**：${p.ageAndIdentity}`,
    `- **国家地域与族裔**：${p.countryAndEthnicity}`,
    p.backgroundAndOrigin ? `- **出身与背景**：${p.backgroundAndOrigin}` : '',
    p.personalityAndTension ? `- **性格与戏剧张力**：${p.personalityAndTension}` : '',
    p.temperamentAndAppeal ? `- **气质与魅力方向**：${p.temperamentAndAppeal}` : '',
    p.facialAndBodyAnchor ? `- **防撞脸骨相与体态锚点**：${p.facialAndBodyAnchor}` : '',
    formatBodyProfileSummary(p.bodyProfile, p.gender)
      ? `- **身材比例与体态设定**：${formatBodyProfileSummary(p.bodyProfile, p.gender)}`
      : '',
    p.hairstyleSummary.length ? `- **发型线索**：${p.hairstyleSummary.join('；')}` : '',
    p.outfitSummary.length ? `- **穿搭线索**：${p.outfitSummary.join('；')}` : '',
    p.tags.length ? `- **人设标签**：${p.tags.join(' / ')}` : '',
    '',
    ...buildIpStrategyMarkdownLines(p),
    '## 定妆造型清单',
    '',
  ];

  for (const v of persona.variants) {
    lines.push(`### ${v.variantLabel}（${v.aspectRatio} · ${v.preferredSkillId}）`);
    if (v.committedImageUrl) lines.push(`- 定稿图：\`${v.committedImageUrl}\``);
    lines.push(`- 造型说明：${v.contextNote || '无'}`);
    if (v.prompt) {
      lines.push('', '```text', v.prompt, '```');
    }
    lines.push('');
  }

  return lines.filter((l) => l !== undefined).join('\n');
}
