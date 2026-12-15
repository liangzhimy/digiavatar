import { Agent, Runner, tool } from '@openai/agents';
import { z } from 'zod';
import type { IpStrategy, PersonaEntity, ProviderSettings } from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import {
  getIpPlatformCardById,
  scanDiskOverlays,
  scanIpPlatformCards,
} from '../skills/skillRegistry.js';
import { normalizeIpStrategy, resolvePersonaIpStrategy } from '../ip/ipStrategy.js';

export interface IpStrategyPlannerTrace {
  loadedOverlays: string[];
  readPlatformCards: string[];
}

/**
 * 组装 IP 定位策划 Agent 的上下文（纯函数，便于单测）：
 * - 角色职责、写作规则与输出 JSON 契约全部来自磁盘 overlays（stage: ip, scope: strategy）.md；
 * - 平台定位卡只放 id / 名称 / 一句话摘要目录，正文由 Agent 调用 read_platform_card 按需翻阅（渐进式披露）。
 */
export function buildIpStrategyPlannerContext(params: {
  persona: Pick<PersonaEntity, 'name' | 'tagline' | 'roleBadge' | 'profile'>;
  platformIds?: string[];
  userHint?: string;
  platformDir?: string;
  overlayDir?: string;
}): {
  instructions: string;
  input: string;
  candidatePlatformIds: string[];
  loadedOverlays: string[];
} {
  const overlays = scanDiskOverlays({
    stage: 'ip',
    scopes: ['strategy'],
    overlayDir: params.overlayDir,
  });
  const allCards = scanIpPlatformCards(params.platformDir);
  const current = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const requested = (params.platformIds && params.platformIds.length > 0
    ? params.platformIds
    : current.primaryPlatforms
  ).filter((id) => allCards.some((c) => c.id === id));
  const candidateCards = requested.length > 0 ? allCards.filter((c) => requested.includes(c.id)) : allCards;

  const catalog = candidateCards
    .map((c) => `- \`${c.id}\`｜${c.name}｜默认画幅 ${c.defaultAspectRatio}｜${c.tagline}`)
    .join('\n');

  const instructions = [
    ...overlays.map((o) => `## ${o.name}\n${o.content}`),
    `## 可翻阅的平台定位卡目录（需要某个平台的详细规则时调用 read_platform_card 读取，勿臆测）\n${catalog || '（暂无平台卡）'}`,
  ].join('\n\n');

  const p = params.persona.profile;
  const input = JSON.stringify(
    {
      ipName: params.persona.name,
      tagline: params.persona.tagline,
      roleBadge: params.persona.roleBadge,
      identitySource: current.identitySource,
      persona: {
        archetype: p.archetype,
        gender: p.gender,
        ageAndIdentity: p.ageAndIdentity,
        backgroundAndOrigin: p.backgroundAndOrigin,
        personalityAndTension: p.personalityAndTension,
        temperamentAndAppeal: p.temperamentAndAppeal,
        tags: p.tags,
      },
      currentStrategy: {
        bioOneLiner: current.bioOneLiner,
        niche: current.niche,
        targetAudience: current.targetAudience,
        voiceTone: current.voiceTone,
        catchphrases: current.catchphrases,
        contentPillars: current.contentPillars,
        forbiddenWords: current.forbiddenWords,
      },
      requestedPlatforms: candidateCards.map((c) => c.id),
      userHint: (params.userHint || '').trim().slice(0, 500),
    },
    null,
    2
  );

  return {
    instructions,
    input,
    candidatePlatformIds: candidateCards.map((c) => c.id),
    loadedOverlays: overlays.map((o) => o.id),
  };
}

export async function suggestIpStrategy(params: {
  persona: PersonaEntity;
  platformIds?: string[];
  userHint?: string;
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<{ strategy: IpStrategy; trace: IpStrategyPlannerTrace }> {
  const ctx = buildIpStrategyPlannerContext({
    persona: params.persona,
    platformIds: params.platformIds,
    userHint: params.userHint,
  });
  const trace: IpStrategyPlannerTrace = {
    loadedOverlays: ctx.loadedOverlays,
    readPlatformCards: [],
  };

  const readPlatformCardTool = tool({
    name: 'read_platform_card',
    description: '按需读取一个平台定位卡的完整运营规则（画幅、视觉调性、文案节奏、禁忌）。',
    parameters: z.object({
      platformId: z.string().describe('平台定位卡 id，必须来自目录清单'),
    }),
    execute: async ({ platformId }) => {
      if (!ctx.candidatePlatformIds.includes(platformId)) {
        return `平台 "${platformId}" 不在本次可读目录内。可读：${ctx.candidatePlatformIds.join(', ')}`;
      }
      const card = getIpPlatformCardById(platformId);
      if (!card) return `未找到平台 "${platformId}"`;
      if (!trace.readPlatformCards.includes(card.id)) trace.readPlatformCards.push(card.id);
      return `# ${card.name}（${card.id}）\n${card.content}`;
    },
  });

  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'IpStrategyPlannerAgent',
    instructions: ctx.instructions,
    tools: [readPlatformCardTool],
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-IpStrategy',
  });
  const result = await runner.run(agent, ctx.input, { maxTurns: 8 });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<Partial<IpStrategy>>(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('IP 定位建议返回格式异常，请稍后重试');
  }

  const current = resolvePersonaIpStrategy(params.persona);
  const strategy = normalizeIpStrategy(
    {
      ...parsed,
      // 身份来源与肖像授权只能由用户本人设置，Agent 无权改写
      identitySource: current.identitySource,
      portraitConsentAt: current.portraitConsentAt,
      primaryPlatforms:
        Array.isArray(parsed.primaryPlatforms) && parsed.primaryPlatforms.length > 0
          ? parsed.primaryPlatforms
          : ctx.candidatePlatformIds,
    },
    { fallback: current }
  );
  return { strategy, trace };
}
