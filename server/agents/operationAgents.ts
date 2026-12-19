import { Agent, Runner } from '@openai/agents';
import { z } from 'zod';
import type { PersonaEntity, ProviderSettings } from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import {
  getIpPlatformCardById,
  getOperationSkillById,
} from '../skills/skillRegistry.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';
import type {
  ContentLayoutMode,
  OperationContentPlanRecord,
  OperationLifeEventRecord,
  OperationMemoryRecord,
  OperationProfileRecord,
  PhotographyMethodId,
  PhotoStyleTag,
  ShotNarrativeRole,
} from '../operation/types.js';

// ==================== Zod Schemas ====================

export const PlannedLifeEventItemSchema = z.object({
  tempKey: z.string().trim().min(1).max(40),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  title: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(30).default('daily'),
  location: z.string().trim().min(1).max(80),
  participants: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  props: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  actionSummary: z.string().trim().min(1).max(240),
  moodImpact: z.number().int().min(-30).max(30).default(0),
  energyImpact: z.number().int().min(-40).max(40).default(0),
  dependsOnTempKey: z.string().trim().nullable().optional(),
});

export const PlannedLifeDaySchema = z.object({
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mood: z.string().trim().min(1).max(40),
  energy: z.number().int().min(0).max(100),
  weather: z.string().trim().min(1).max(40).default('晴'),
  statusSummary: z.string().trim().min(1).max(160),
  events: z.array(PlannedLifeEventItemSchema).min(1).max(4),
});

export const SevenDayLifePlanOutputSchema = z.object({
  arcTitle: z.string().trim().min(1).max(80),
  days: z.array(PlannedLifeDaySchema).min(1).max(7),
});

export type SevenDayLifePlanOutput = z.infer<typeof SevenDayLifePlanOutputSchema>;

export const LifeReplanOutputSchema = z.object({
  replanReason: z.string().trim().min(1).max(200),
  updatedEvents: z.array(
    z.object({
      eventId: z.string().trim().min(1),
      title: z.string().trim().min(1).max(80),
      location: z.string().trim().min(1).max(80),
      participants: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
      props: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
      actionSummary: z.string().trim().min(1).max(240),
    })
  ),
});

export type LifeReplanOutput = z.infer<typeof LifeReplanOutputSchema>;

export const TopicCandidateRawSchema = z.object({
  candidateKey: z.string().trim().min(1).max(40),
  eventId: z.string().trim().min(1),
  pillar: z.string().trim().min(1).max(40),
  angle: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(60),
  cameraSignature: z.string().trim().min(1).max(60),
  layoutMode: z.enum(['life_album', 'knowledge_card']).default('life_album'),
  rationale: z.string().trim().min(1).max(240),
  scores: z.object({
    personaFit: z.number().min(0).max(10),
    audienceValue: z.number().min(0).max(10),
    storyContinuity: z.number().min(0).max(10),
    visualDiversity: z.number().min(0).max(10),
    budgetEfficiency: z.number().min(0).max(10),
  }),
  riskFlags: z.array(z.string().trim().min(1).max(60)).max(8).default([]),
});

export const DailyTopicPlanOutputSchema = z.object({
  shouldCreate: z.boolean(),
  skipReason: z.string().trim().max(200).default(''),
  candidates: z.array(TopicCandidateRawSchema).max(8).default([]),
});

export type DailyTopicPlanOutput = z.infer<typeof DailyTopicPlanOutputSchema>;

export const PhotographyMethodIdSchema = z.enum([
  'front_selfie',
  'mirror_selfie',
  'full_body_mirror_selfie',
  'rear_timer_selfie',
  'phone_stand_shot',
  'friend_candid',
  'natural_candid',
  'distant_street',
  'back_view',
  'first_person_pov',
  'hand_pov',
  'detail_closeup',
  'food_photo',
  'still_life',
  'empty_environment',
  'pet_photo',
  'fixed_camera',
  'life_fragment',
  'video_frame_style',
  'group_photo',
]);

export const PlannedAlbumShotSchema = z.object({
  shotId: z.string().trim().min(1).max(40),
  methodId: PhotographyMethodIdSchema,
  photoStyle: z.enum(['natural', 'film', 'video_frame', 'polaroid']).default('natural'),
  shotTitle: z.string().trim().min(1).max(60),
  cameraOwner: z.enum(['self', 'friend', 'tripod', 'fixed', 'none']),
  device: z.string().trim().min(1).max(40),
  distance: z.string().trim().min(1).max(40),
  angle: z.string().trim().min(1).max(40),
  framing: z.string().trim().min(1).max(40),
  action: z.string().trim().min(1).max(160),
  expression: z.string().trim().max(100).default(''),
  outfit: z.string().trim().max(120).default(''),
  location: z.string().trim().min(1).max(80),
  lighting: z.string().trim().min(1).max(100),
  subject: z.string().trim().min(1).max(100),
  requiresPerson: z.boolean(),
  requiresFaceLock: z.boolean(),
  assetIds: z.array(z.string().trim().min(1).max(60)).max(6).default([]),
  narrativeRole: z.enum(['opening', 'process', 'detail', 'climax', 'closing']).default('process'),
  required: z.boolean().default(true),
  sceneDetail: z.string().trim().min(1).max(260),
});

export const MixedAlbumShotPlanOutputSchema = z.object({
  albumTitle: z.string().trim().min(1).max(80),
  directorSummary: z.string().trim().min(1).max(240),
  sharedOutfit: z.string().trim().min(1).max(140),
  sharedLighting: z.string().trim().min(1).max(120),
  shots: z.array(PlannedAlbumShotSchema).min(3).max(8),
});

export type MixedAlbumShotPlanOutput = z.infer<typeof MixedAlbumShotPlanOutputSchema>;

export const GroundedPostOutputSchema = z.object({
  title: z.string().trim().min(1).max(60),
  titleOptions: z.array(z.string().trim().min(1).max(60)).min(1).max(5),
  body: z.string().trim().min(10).max(4000),
  hashtags: z.array(z.string().trim().min(1).max(30)).min(1).max(12),
  spokenScript: z.string().trim().max(1200).default(''),
  slideCaptions: z.array(z.string().trim().max(160)).default([]),
  disclosureText: z.string().trim().min(4).max(180),
});

export type GroundedPostOutput = z.infer<typeof GroundedPostOutputSchema>;

/**
 * 可替换的自主运营 AI 适配器接口：
 * - 生产环境默认使用真实 `@openai/agents` 大模型链路；
 * - 自动化测试允许显式注入隔离的模型替身（禁止写死到生产逻辑中）。
 */
export interface OperationAiAdapter {
  planSevenDayLife?: (input: PlanSevenDayLifeInput) => Promise<SevenDayLifePlanOutput>;
  replanDependentEvents?: (input: ReplanDependentEventsInput) => Promise<LifeReplanOutput>;
  planDailyTopics?: (input: PlanDailyTopicsInput) => Promise<DailyTopicPlanOutput>;
  planMixedAlbumShots?: (input: PlanMixedAlbumShotsInput) => Promise<MixedAlbumShotPlanOutput>;
  planGroundedPost?: (input: PlanGroundedPostInput) => Promise<GroundedPostOutput>;
}

export interface PlanMixedAlbumShotsInput {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  contentPlan: OperationContentPlanRecord;
  event: OperationLifeEventRecord;
  shotCount: number;
  availableMethodIds: PhotographyMethodId[];
  availableWardrobeItems?: Array<{ id: string; name: string; description: string }>;
  availableSpaces?: Array<{ id: string; name: string; layoutNote: string }>;
  settings: ProviderSettings;
  operationsSkillDir?: string;
}

export interface PlanGroundedPostInput {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  contentPlan: OperationContentPlanRecord;
  event: OperationLifeEventRecord;
  selectedPhotos: Array<{
    candidateId: string;
    index: number;
    methodId: PhotographyMethodId;
    shotTitle: string;
    sceneDetail: string;
    requiresPerson: boolean;
    narrativeRole: ShotNarrativeRole;
  }>;
  layoutMode: ContentLayoutMode;
  confirmedMemories: OperationMemoryRecord[];
  manualEditedParagraphs?: string[];
  settings: ProviderSettings;
  operationsSkillDir?: string;
}

export interface PlanSevenDayLifeInput {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  dates: Array<{ localDate: string; weekday: number; isRestDay: boolean }>;
  memories: OperationMemoryRecord[];
  recentEventTitles: string[];
  settings: ProviderSettings;
  operationsSkillDir?: string;
}

export interface ReplanDependentEventsInput {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  changedEvent: OperationLifeEventRecord;
  changeReason: string;
  replacementHint?: string;
  dependentEvents: OperationLifeEventRecord[];
  activeMemories: OperationMemoryRecord[];
  settings: ProviderSettings;
  operationsSkillDir?: string;
}

export interface PlanDailyTopicsInput {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  localDate: string;
  events: OperationLifeEventRecord[];
  memories: OperationMemoryRecord[];
  recentTopics: Array<{ localDate: string; title: string; cameraSignature: string; pillar: string }>;
  remainingDailyUnits: number;
  remainingMonthlyUnits: number;
  settings: ProviderSettings;
  operationsSkillDir?: string;
}

function loadSkillSections(skillIds: string[], operationsSkillDir?: string): string {
  const sections: string[] = [];
  for (const id of skillIds) {
    const sk = getOperationSkillById(id, operationsSkillDir);
    if (sk) {
      sections.push(`## ${sk.name} (${sk.id})\n${sk.content}`);
    }
  }
  return sections.join('\n\n');
}

async function runStructuredOperationAgent<T>(params: {
  agentName: string;
  workflowName: string;
  instructions: string;
  inputPayload: unknown;
  schema: z.ZodType<T>;
  settings: ProviderSettings;
}): Promise<T> {
  const { modelProvider, channel } = createAgentsModelProvider(params.settings);
  const agent = new Agent({
    name: params.agentName,
    instructions: params.instructions,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: params.workflowName,
  });
  const result = await runner.run(agent, JSON.stringify(params.inputPayload, null, 2), {
    maxTurns: 4,
  });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<unknown>(raw);
  if (!parsed) {
    throw new Error(`${params.agentName} 返回内容无法解析为合法 JSON`);
  }
  const validated = params.schema.safeParse(parsed);
  if (!validated.success) {
    throw new Error(
      `${params.agentName} 输出未通过结构化校验：${validated.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('；')}`
    );
  }
  return validated.data;
}

export function buildSevenDayLifePlannerContext(input: PlanSevenDayLifeInput): {
  instructions: string;
  payload: Record<string, unknown>;
} {
  const instructions = loadSkillSections(
    ['digital-personality', 'daily-life-planner'],
    input.operationsSkillDir
  );
  const strategy = resolvePersonaIpStrategy(input.persona);
  const payload = {
    persona: {
      name: input.persona.name,
      tagline: input.persona.tagline,
      roleBadge: input.persona.roleBadge,
      niche: strategy.niche,
      voiceTone: strategy.voiceTone,
      contentPillars: strategy.contentPillars,
      forbiddenWords: strategy.forbiddenWords,
    },
    lifeProfile: {
      autonomyMode: input.profile.autonomyMode,
      timezone: input.profile.timezone,
      extension: input.profile.personaExtension,
      lockedFields: input.profile.lockedFields,
    },
    targetDays: input.dates,
    activeMemories: input.memories.slice(0, 20).map((m) => ({
      kind: m.kind,
      factClass: m.factClass,
      title: m.title,
      content: m.content,
      eventDate: m.eventDate,
      items: m.items,
      participants: m.participants,
      places: m.places,
    })),
    recentEventTitlesToAvoidRepeating: input.recentEventTitles.slice(0, 15),
  };
  return { instructions, payload };
}

export async function planSevenDayLifeWithAi(
  input: PlanSevenDayLifeInput,
  adapter?: OperationAiAdapter
): Promise<SevenDayLifePlanOutput> {
  if (adapter?.planSevenDayLife) {
    const out = await adapter.planSevenDayLife(input);
    return SevenDayLifePlanOutputSchema.parse(out);
  }
  const ctx = buildSevenDayLifePlannerContext(input);
  return runStructuredOperationAgent({
    agentName: 'DailyLifePlannerAgent',
    workflowName: 'AvatorPlat-DailyLifePlanner',
    instructions: ctx.instructions,
    inputPayload: ctx.payload,
    schema: SevenDayLifePlanOutputSchema,
    settings: input.settings,
  });
}

export function buildLifeReplanContext(input: ReplanDependentEventsInput): {
  instructions: string;
  payload: Record<string, unknown>;
} {
  const instructions = loadSkillSections(
    ['digital-personality', 'life-event-generator'],
    input.operationsSkillDir
  );
  const payload = {
    personaName: input.persona.name,
    autonomyMode: input.profile.autonomyMode,
    extension: input.profile.personaExtension,
    lockedFields: input.profile.lockedFields,
    changedEvent: {
      id: input.changedEvent.id,
      localDate: input.changedEvent.localDate,
      title: input.changedEvent.title,
      state: input.changedEvent.state,
      location: input.changedEvent.location,
      props: input.changedEvent.props,
      actionSummary: input.changedEvent.actionSummary,
    },
    changeReason: input.changeReason,
    replacementHint: input.replacementHint || '',
    dependentEventsToReplan: input.dependentEvents.map((e) => ({
      eventId: e.id,
      localDate: e.localDate,
      title: e.title,
      location: e.location,
      participants: e.participants,
      props: e.props,
      actionSummary: e.actionSummary,
    })),
    validActiveMemories: input.activeMemories.slice(0, 15).map((m) => ({
      kind: m.kind,
      title: m.title,
      content: m.content,
      items: m.items,
    })),
  };
  return { instructions, payload };
}

export async function replanDependentEventsWithAi(
  input: ReplanDependentEventsInput,
  adapter?: OperationAiAdapter
): Promise<LifeReplanOutput> {
  if (adapter?.replanDependentEvents) {
    const out = await adapter.replanDependentEvents(input);
    return LifeReplanOutputSchema.parse(out);
  }
  const ctx = buildLifeReplanContext(input);
  return runStructuredOperationAgent({
    agentName: 'LifeEventReplanAgent',
    workflowName: 'AvatorPlat-LifeReplan',
    instructions: ctx.instructions,
    inputPayload: ctx.payload,
    schema: LifeReplanOutputSchema,
    settings: input.settings,
  });
}

export function buildDailyTopicPlannerContext(input: PlanDailyTopicsInput): {
  instructions: string;
  payload: Record<string, unknown>;
} {
  const skillText = loadSkillSections(
    ['operation-director', 'content-topic-planner'],
    input.operationsSkillDir
  );
  const platform = getIpPlatformCardById(input.profile.primaryPlatformId);
  const instructions = [
    skillText,
    platform ? `## 当前目标平台定位卡 (${platform.id})\n${platform.content}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const strategy = resolvePersonaIpStrategy(input.persona);

  const payload = {
    localDate: input.localDate,
    persona: {
      name: input.persona.name,
      niche: strategy.niche,
      targetAudience: strategy.targetAudience,
      voiceTone: strategy.voiceTone,
      contentPillars: strategy.contentPillars,
      forbiddenWords: [
        ...strategy.forbiddenWords,
        ...input.profile.personaExtension.tabooZones,
      ],
    },
    currentGoal: input.profile.personaExtension.currentGoal,
    budget: {
      perPostUnits: input.profile.budget.perPostUnits,
      remainingDailyUnits: input.remainingDailyUnits,
      remainingMonthlyUnits: input.remainingMonthlyUnits,
    },
    todayEvents: input.events.map((e) => ({
      eventId: e.id,
      title: e.title,
      location: e.location,
      participants: e.participants,
      props: e.props,
      actionSummary: e.actionSummary,
      state: e.state,
      arcTitle: e.arcTitle,
    })),
    activeMemories: input.memories.slice(0, 15).map((m) => ({
      kind: m.kind,
      title: m.title,
      content: m.content,
      items: m.items,
      eventDate: m.eventDate,
    })),
    recentTopics: input.recentTopics.slice(0, 10),
  };
  return { instructions, payload };
}

export async function planDailyTopicsWithAi(
  input: PlanDailyTopicsInput,
  adapter?: OperationAiAdapter
): Promise<DailyTopicPlanOutput> {
  if (adapter?.planDailyTopics) {
    const out = await adapter.planDailyTopics(input);
    return DailyTopicPlanOutputSchema.parse(out);
  }
  const ctx = buildDailyTopicPlannerContext(input);
  return runStructuredOperationAgent({
    agentName: 'ContentTopicPlannerAgent',
    workflowName: 'AvatorPlat-TopicPlanner',
    instructions: ctx.instructions,
    inputPayload: ctx.payload,
    schema: DailyTopicPlanOutputSchema,
    settings: input.settings,
  });
}

export function buildMixedAlbumShotsContext(input: PlanMixedAlbumShotsInput): {
  instructions: string;
  payload: Record<string, unknown>;
} {
  const instructions = loadSkillSections(
    ['digital-personality', 'photography-director'],
    input.operationsSkillDir
  );
  const payload = {
    persona: {
      name: input.persona.name,
      outfitSummary: input.persona.profile.outfitSummary,
      hairstyleSummary: input.persona.profile.hairstyleSummary,
      colorPaletteNotes: input.persona.profile.colorPaletteNotes,
    },
    contentPlan: {
      title: input.contentPlan.title,
      angle: input.contentPlan.angle,
      pillar: input.contentPlan.pillar,
      cameraSignature: input.contentPlan.cameraSignature,
      layoutMode: input.contentPlan.layoutMode,
    },
    event: {
      localDate: input.event.localDate,
      startTime: input.event.startTime,
      endTime: input.event.endTime,
      title: input.event.title,
      location: input.event.location,
      participants: input.event.participants,
      props: input.event.props,
      actionSummary: input.event.actionSummary,
    },
    shotCount: input.shotCount,
    availableMethodIds: input.availableMethodIds,
    availableWardrobeItems: input.availableWardrobeItems || [],
    availableSpaces: input.availableSpaces || [],
  };
  return { instructions, payload };
}

export async function planMixedAlbumShotsWithAi(
  input: PlanMixedAlbumShotsInput,
  adapter?: OperationAiAdapter
): Promise<MixedAlbumShotPlanOutput> {
  if (adapter?.planMixedAlbumShots) {
    const out = await adapter.planMixedAlbumShots(input);
    return MixedAlbumShotPlanOutputSchema.parse(out);
  }
  const ctx = buildMixedAlbumShotsContext(input);
  return runStructuredOperationAgent({
    agentName: 'OperationPhotographyDirectorAgent',
    workflowName: 'AvatorPlat-PhotoDirector',
    instructions: ctx.instructions,
    inputPayload: ctx.payload,
    schema: MixedAlbumShotPlanOutputSchema,
    settings: input.settings,
  });
}

export function buildGroundedPostContext(input: PlanGroundedPostInput): {
  instructions: string;
  payload: Record<string, unknown>;
} {
  const skillText = loadSkillSections(['digital-personality'], input.operationsSkillDir);
  const platform = getIpPlatformCardById(input.contentPlan.platformId);
  const instructions = [
    skillText,
    platform ? `## 目标平台定位卡 (${platform.id})\n${platform.content}` : '',
    `## 输出 JSON 契约\n只输出合法 JSON 对象：{ "title": "", "titleOptions": [""], "body": "", "hashtags": [""], "spokenScript": "", "slideCaptions": [""], "disclosureText": "" }。严禁提及未在 selectedPhotos 或 confirmedEvent 中出现的物体或经历。`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const strategy = resolvePersonaIpStrategy(input.persona);
  const payload = {
    persona: {
      name: input.persona.name,
      voiceTone: strategy.voiceTone,
      catchphrases: strategy.catchphrases,
      expressionStyle: input.profile.personaExtension.expressionStyle,
      forbiddenWords: [
        ...strategy.forbiddenWords,
        ...input.profile.personaExtension.tabooZones,
      ],
    },
    disclosureRequired: input.profile.personaExtension.disclosureText,
    layoutMode: input.layoutMode,
    confirmedEvent: {
      localDate: input.event.localDate,
      title: input.event.title,
      location: input.event.location,
      participants: input.event.participants,
      props: input.event.props,
      actionSummary: input.event.actionSummary,
      outcome: input.event.outcome,
    },
    selectedPhotos: input.selectedPhotos,
    confirmedMemories: input.confirmedMemories.slice(0, 12).map((m) => ({
      title: m.title,
      content: m.content,
      items: m.items,
      eventDate: m.eventDate,
    })),
    manualEditedParagraphsToPreserve: input.manualEditedParagraphs || [],
  };
  return { instructions, payload };
}

export async function planGroundedPostWithAi(
  input: PlanGroundedPostInput,
  adapter?: OperationAiAdapter
): Promise<GroundedPostOutput> {
  if (adapter?.planGroundedPost) {
    const out = await adapter.planGroundedPost(input);
    return GroundedPostOutputSchema.parse(out);
  }
  const ctx = buildGroundedPostContext(input);
  return runStructuredOperationAgent({
    agentName: 'OperationPostEditorAgent',
    workflowName: 'AvatorPlat-GroundedPostEditor',
    instructions: ctx.instructions,
    inputPayload: ctx.payload,
    schema: GroundedPostOutputSchema,
    settings: input.settings,
  });
}

export type { ContentLayoutMode, PhotographyMethodId, PhotoStyleTag, ShotNarrativeRole };
