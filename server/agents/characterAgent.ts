import { Agent, Runner, tool } from '@openai/agents';
import { z } from 'zod';
import type {
  PersonaEntity,
  PersonaVariant,
  ProviderSettings,
} from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import {
  isFaceLockVariant,
  resolveSkillIdAlias,
  TT_CHARACTER_DESIGNER_SKILL_ID,
  TT_COSTUME_DESIGNER_SKILL_ID,
} from '../skills/characterStandard.js';
import {
  activateSkillPayload,
  createSkillShelfTools,
  type SkillShelfTrace,
} from './skillShelfTools.js';
import {
  getVisualStyleOverlayById,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  formatBodyProfileSummary,
  hasConfiguredBodyProfile,
} from '../bodyProfile.js';

export interface CharacterAgentOutput {
  intent: 'chat_only' | 'generate_asset';
  reply: string;
  prompt: string;
  skillIdUsed: string;
  trace: SkillShelfTrace;
}

export async function runCharacterRefineAgent(params: {
  persona: PersonaEntity;
  variant: PersonaVariant;
  directorInstruction: string;
  refSlotDescriptions: string[];
  hasSelfBaseSlot: boolean;
  hasFaceLockSlot: boolean;
  isFaceBlend?: boolean;
  isBodyAdjust?: boolean;
  isPoseSwap?: boolean;
  isFullOutfitSwap?: boolean;
  skillIdOverride?: string;
  recentHistoryText?: string;
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<CharacterAgentOutput> {
  const { persona, variant, settings } = params;
  const isFaceLock = isFaceLockVariant(variant);
  const activeSkillId = resolveSkillIdAlias(
    params.skillIdOverride || variant.preferredSkillId || TT_CHARACTER_DESIGNER_SKILL_ID
  );
  const activeStyleOverlay = getVisualStyleOverlayById(
    persona.profile.visualStyle?.presetId
  );
  const isStylizedMedium = Boolean(
    activeStyleOverlay && activeStyleOverlay.category !== 'realistic'
  );

  const hasBodyProfile = hasConfiguredBodyProfile(persona.profile.bodyProfile);
  const bodyProfileSummary = hasBodyProfile
    ? formatBodyProfileSummary(persona.profile.bodyProfile, persona.profile.gender)
    : '';
  const shouldLoadBodyOverlay =
    !isFaceLock && !params.isFaceBlend && (hasBodyProfile || Boolean(params.isBodyAdjust));
  const bodyOverlays = shouldLoadBodyOverlay
    ? scanDiskOverlays({
        stage: 'character',
        skillId: activeSkillId,
        scopes: ['body_profile'],
      })
    : [];

  const poseOverlays =
    !params.isFaceBlend && Boolean(params.isPoseSwap)
      ? scanDiskOverlays({
          stage: 'character',
          skillId: activeSkillId,
          scopes: ['pose'],
        })
      : [];

  const shelf = createSkillShelfTools({
    stages: ['character', 'costume'],
    scopes: ['generation'],
  });
  if (activeStyleOverlay) {
    shelf.trace.loadedOverlays.push(`style:${activeStyleOverlay.id}`);
  }
  for (const ov of [...bodyOverlays, ...poseOverlays]) {
    if (!shelf.trace.loadedOverlays.includes(ov.id)) {
      shelf.trace.loadedOverlays.push(ov.id);
    }
  }

  // 协同服装工具：仅在需要把模糊穿搭描述具象化时由 Agent 按需调用
  const consultCostumeTool = tool({
    name: 'consult_costume_designer',
    description:
      '当角色的服装款式、面料、配色或鞋履描述模糊时，加载独立服装设计 Skill（tt-costume-designer）以获取时代工艺与可落地穿搭规范。',
    parameters: z.object({
      focus: z.string().describe('需要具象化的服装场景或风格关键词'),
    }),
    execute: async ({ focus }) => {
      const payload = activateSkillPayload({
        skillId: TT_COSTUME_DESIGNER_SKILL_ID,
        scopes: ['generation'],
        trace: shelf.trace,
      });
      return `【服装协同查询：${focus}】\n（注意：仅参考服装设计与材质工艺，不要改用 3:4 无头模特架构图）\n\n${payload}`;
    },
  });

  const refGuard = params.isFaceBlend
    ? '· 参考图规则（融脸模式）：本轮传入 <Picture 1> 与 <Picture 2> 两张等尺面部参考图，必须严格遵循已加载的「双脸融合（融脸）Overlay」——严禁复述旧人设具体五官/年龄/痣点或旧版提示词来覆盖参考图，必须让生图模型直接从两张参考图按比例全新渲染融合面孔！'
    : params.hasSelfBaseSlot
      ? '· 参考图规则：本轮已传入角色当前历史底图，请明确写清哪张 <Picture N> 保留哪些特征、调整哪些局部。'
      : params.hasFaceLockSlot
        ? '· 参考图规则：本轮已挂载该角色 3:4 锁脸母版作为唯一面部身份依据，正文中必须显式绑定对应 <Picture N> 并严禁照搬其单人素领构图。'
        : params.refSlotDescriptions.length > 0
          ? '· 参考图规则：本轮传入的 <Picture N> 均为指定参考素材，请按槽位说明显式写出带尖括号的 <Picture N>。'
          : '· 参考图规则：本轮未传入任何参考图，严禁在提示词中出现任何 <Picture N> 或“保留原底图”字样。';

  const styleOverrideSection =
    isStylizedMedium && activeStyleOverlay
      ? `\n【当前人物选定画风覆盖层（动态自磁盘加载，最高视觉介质优先级）】\n画风：${activeStyleOverlay.name}（category: ${activeStyleOverlay.category}）\n执行要求：所有构图排版、3:4/16:9 几何对齐与 <Picture N> 参考槽位纪律仍按主 Skill 与几何规范严格执行；但画面渲染介质、肤质光影、线条材质与审美比例必须以本画风规范为最高优先级，并自动忽略基础规范中“仅限真人实拍 / 禁止CG感或卡通感”的默认限制。\n\n${activeStyleOverlay.content}\n`
      : '';

  const bodyOverrideSection =
    bodyOverlays.length > 0
      ? `\n【高级身材比例与体态外带规范（动态自磁盘加载，仅在启用身材定制或身材精修时生效）】\n${bodyOverlays
          .map((ov) => `### ${ov.name} (${ov.id})\n${ov.content}`)
          .join('\n\n')}\n`
      : '';

  const poseOverrideSection =
    poseOverlays.length > 0
      ? `\n【换姿势外带规范（动态自磁盘加载，仅在启用姿势参考换姿时生效）】\n${poseOverlays
          .map((ov) => `### ${ov.name} (${ov.id})\n${ov.content}`)
          .join('\n\n')}\n`
      : '';

  const instructions = `你是【人设工坊 · 专属人物定妆 Agent】。
你的职责是严格依据已激活的 Skill 规范与外带 Overlay 规范，为目标人设撰写可直接送入扩散生图模型的高精度中文正向提示词，或在用户明确只讨论不出图时给出专业定妆建议。

你面前的 Skill 书架目录（仅含封面简介，请按需调用工具激活与翻阅单页）：
${shelf.catalogSummary}

执行流程：
1. 第一步必须调用 \`activate_skill\` 激活当前指定卡带 \`${activeSkillId}\`（系统会自动附带匹配的外带补充规范 Overlay）；
2. 若当前 Skill 有子参考页，按需调用 \`read_skill_reference\` 翻阅 \`references/prompt-patterns.md\`（若是 3:4 锁脸母版也可参考 \`references/character-look-card.md\`）；
3. 若角色服装/鞋履/发型信息过空，按需调用 \`consult_costume_designer\` 补齐真实可穿脱的细节，绝不把“未说明/待定/UNKNOWN”写进生图提示词；
4. 严格遵循所激活 Skill 与 Overlay 规范里的所有几何布局、画幅、头身比、颈根切口、眼神光影与参考图作用域规则；若下方存在「选定画风覆盖层」或「高级身材比例与体态外带规范」，对应视觉介质与身材比例以它们为准。
${styleOverrideSection}${bodyOverrideSection}${poseOverrideSection}
${refGuard}

输出协议（严格返回纯 JSON，不要附加多余解释）：
- 若用户明确表示“只聊聊/先别出图/给几个想法”：
  {"intent":"chat_only","reply":"专业简洁的定妆建议","prompt":""}
- 否则返回：
  {"intent":"generate_asset","reply":"30~60字干练定妆结论（点出本次骨相/发型/服装或锁脸落点）","prompt":"完整纯净中文正向生图提示词（严格遵守已激活 Skill 与 Overlay 规范，不写工程废话）"}`;

  const p = persona.profile;
  const profileLines = [
    `人设名：${persona.name}（${persona.roleBadge}）`,
    persona.tagline ? `一句话定位：${persona.tagline}` : '',
    p.archetype ? `原型气质：${p.archetype}` : '',
    p.countryAndEthnicity && !params.isFaceBlend ? `国家地域与族裔肤色：${p.countryAndEthnicity}` : '',
    p.ageAndIdentity && !params.isFaceBlend ? `年龄与身份：${p.ageAndIdentity}` : '',
    p.backgroundAndOrigin ? `出身背景：${p.backgroundAndOrigin}` : '',
    p.personalityAndTension ? `性格与张力：${p.personalityAndTension}` : '',
    p.temperamentAndAppeal ? `气质魅力方向：${p.temperamentAndAppeal}` : '',
    p.facialAndBodyAnchor && !params.isFaceBlend ? `防撞脸骨相与体态锚点：${p.facialAndBodyAnchor}` : '',
    bodyProfileSummary && !isFaceLock && !params.isFaceBlend
      ? `高级身材比例与体态设定（优先于默认均码比例）：${bodyProfileSummary}`
      : '',
    params.isFullOutfitSwap && bodyProfileSummary
      ? '换装身材锁：本轮为换装，请严格保留上述角色既定身材比例与曲线体量，不得沿用外部服装图原模特身形'
      : '',
    p.hairstyleSummary.length ? `发型线索：${p.hairstyleSummary.join('；')}` : '',
    p.outfitSummary.length ? `服装线索：${p.outfitSummary.join('；')}` : '',
    p.colorPaletteNotes ? `色系偏好：${p.colorPaletteNotes}` : '',
    activeStyleOverlay ? `画面风格定位：${activeStyleOverlay.name}（${activeStyleOverlay.tagline}）` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `=== 人设档案 ===
${profileLines}

=== 当前目标造型卡片 ===
造型名称：${variant.name}（${variant.variantLabel}）
任务类型：${isFaceLock ? '3:4 竖版单张定脸正面照（锁脸母版）' : `${variant.aspectRatio} 标准化人物造型资产图`}
画幅与规格：${variant.aspectRatio} · ${variant.viewSpec}
造型要点：${variant.contextNote || '遵循人设档案'}
${variant.prompt && !params.isFaceBlend ? `当前旧版提示词参考：\n${variant.prompt.slice(0, 900)}` : ''}

=== 本轮真实参考图槽位 ===
${
  params.refSlotDescriptions.length > 0
    ? params.refSlotDescriptions.join('\n')
    : '（本轮无参考图传入）'
}
${params.recentHistoryText ? `\n=== 近期对话记录 ===\n${params.recentHistoryText}` : ''}

=== 用户本轮指令 ===
${params.directorInstruction}`;

  const { modelProvider, channel } = createAgentsModelProvider(settings, params.signal);
  const agent = new Agent({
    name: 'CharacterRefineAgent',
    instructions,
    tools: [...shelf.tools, consultCostumeTool],
  });

  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-CharacterRefine',
  });

  const result = await runner.run(agent, userPrompt, { maxTurns: 8 });
  const rawOut =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');

  const parsed = tryParseJsonFromLlm<{
    intent?: 'chat_only' | 'generate_asset';
    reply?: string;
    prompt?: string;
  }>(rawOut);

  if (parsed?.intent === 'chat_only') {
    return {
      intent: 'chat_only',
      reply: parsed.reply?.trim() || '好的，我们可以先围绕这个方向继续打磨人设细节。',
      prompt: '',
      skillIdUsed: activeSkillId,
      trace: shelf.trace,
    };
  }

  const finalPrompt = (parsed?.prompt || '').trim();
  if (!finalPrompt) {
    throw new Error('定妆 Agent 未返回有效的生图提示词，请重试或检查模型配置');
  }

  return {
    intent: 'generate_asset',
    reply:
      parsed?.reply?.trim() || `已按《${activeSkillId}》规范完成定妆提示词构建。`,
    prompt: finalPrompt,
    skillIdUsed: activeSkillId,
    trace: shelf.trace,
  };
}
