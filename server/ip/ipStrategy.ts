import type {
  IpIdentitySource,
  IpStrategy,
  PersonaEntity,
} from '../types.js';
import { scanIpPlatformCards } from '../skills/skillRegistry.js';

const MAX_TEXT = 200;
const MAX_LIST = 8;

function cleanText(raw: unknown, max = MAX_TEXT): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

function cleanList(raw: unknown, maxItems = MAX_LIST, maxLen = 60): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,，、;；\n]/)
      : [];
  const out: string[] = [];
  for (const item of arr) {
    const v = typeof item === 'string' ? item.trim().slice(0, maxLen) : '';
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeIdentitySource(raw: unknown): IpIdentitySource {
  return raw === 'real_twin' ? 'real_twin' : 'virtual_ip';
}

/**
 * 统一规整 IP 运营定位：兼容旧数据缺省、字符串/数组混填，并把主攻平台过滤为磁盘上真实存在的平台卡 id。
 */
export function normalizeIpStrategy(
  raw: unknown,
  opts?: { platformDir?: string; fallback?: IpStrategy }
): IpStrategy {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof IpStrategy, unknown>>;
  const base = opts?.fallback;
  const validIds = new Set(scanIpPlatformCards(opts?.platformDir).map((c) => c.id));
  const pick = <K extends keyof IpStrategy>(key: K): unknown =>
    key in src && src[key] !== undefined ? src[key] : base?.[key];

  const identitySource = normalizeIdentitySource(pick('identitySource'));
  const primaryPlatforms = cleanList(pick('primaryPlatforms'), MAX_LIST, 64).filter((id) =>
    validIds.has(id)
  );
  const consentRaw = cleanText(pick('portraitConsentAt'), 40);

  return {
    identitySource,
    bioOneLiner: cleanText(pick('bioOneLiner'), 80),
    niche: cleanText(pick('niche'), 80),
    targetAudience: cleanText(pick('targetAudience')),
    voiceTone: cleanText(pick('voiceTone')),
    catchphrases: cleanList(pick('catchphrases'), 6, 40),
    contentPillars: cleanList(pick('contentPillars'), 6, 40),
    primaryPlatforms,
    forbiddenWords: cleanList(pick('forbiddenWords'), 12, 30),
    ...(identitySource === 'real_twin' && consentRaw ? { portraitConsentAt: consentRaw } : {}),
  };
}

/** 读取人物的 IP 定位：旧数据无 ipStrategy 时按「虚拟主理人 IP」空定位兜底，零报错。 */
export function resolvePersonaIpStrategy(
  persona: Pick<PersonaEntity, 'profile'>,
  opts?: { platformDir?: string }
): IpStrategy {
  return normalizeIpStrategy(persona.profile?.ipStrategy, opts);
}

/**
 * 真人数字分身必须带肖像授权确认；返回错误文案或 null。
 */
export function validateIpStrategyCompliance(strategy: IpStrategy): string | null {
  if (strategy.identitySource === 'real_twin' && !strategy.portraitConsentAt) {
    return '创建真人数字分身前，请先确认该肖像为本人或已获得本人授权';
  }
  return null;
}

/** IP 定位完整度（0~100），用于 IP 档案室引导用户补全。 */
export function computeIpStrategyCompleteness(strategy: IpStrategy): number {
  const checks = [
    Boolean(strategy.niche),
    Boolean(strategy.targetAudience),
    Boolean(strategy.voiceTone),
    Boolean(strategy.bioOneLiner),
    strategy.contentPillars.length > 0,
    strategy.primaryPlatforms.length > 0,
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}
