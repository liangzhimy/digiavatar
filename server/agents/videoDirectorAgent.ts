import { Agent, Runner } from '@openai/agents';
import type {
  PersonaEntity,
  ProviderSettings,
  StageFramingPreset,
  VideoClipEntity,
  VideoStoryBeat,
} from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { resolveEffectiveVideoProvider } from '../providers/videoProvider.js';
import {
  getVisualStyleOverlayById,
  scanDiskOverlays,
  VIDEO_MINIMAX_H3_SKILL_ID,
  VIDEO_SEEDANCE_SKILL_ID,
} from '../skills/skillRegistry.js';
import {
  formatBodyProfileSummary,
  hasConfiguredBodyProfile,
} from '../bodyProfile.js';
import {
  createSkillShelfTools,
  type SkillShelfTrace,
} from './skillShelfTools.js';

export interface VideoDirectorOutput {
  title: string;
  directorSummary: string;
  storyBeats: VideoStoryBeat[];
  enginePrompt: string;
  skillIdUsed: string;
  trace: SkillShelfTrace;
}

export function resolveActiveVideoSkillId(settings: ProviderSettings): string {
  const provider = resolveEffectiveVideoProvider(settings);
  return provider === 'minimax-h3'
    ? VIDEO_MINIMAX_H3_SKILL_ID
    : VIDEO_SEEDANCE_SKILL_ID;
}

function normalizeStoryBeats(
  raw: unknown,
  durationSec: number,
  fallbackSynopsis: string
): VideoStoryBeat[] {
  if (Array.isArray(raw) && raw.length > 0) {
    const cleaned: VideoStoryBeat[] = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const visualSummary = String(obj.visualSummary || obj.visual || obj.action || '').trim();
      if (!visualSummary) continue;
      const timeRange = String(obj.timeRange || obj.time || '').trim() || `镜头 ${cleaned.length + 1}`;
      const shotType = String(obj.shotType || obj.scale || '中近景').trim();
      const dialogue = typeof obj.dialogue === 'string' && obj.dialogue.trim()
        ? obj.dialogue.trim()
        : undefined;
      cleaned.push({
        shotIndex: cleaned.length + 1,
        timeRange,
        shotType,
        visualSummary,
        dialogue,
      });
    }
    if (cleaned.length > 0) return cleaned;
  }

  return [
    {
      shotIndex: 1,
      timeRange: `0-${Math.max(4, Math.round(durationSec || 5))}s`,
      shotType: '中近景',
      visualSummary: fallbackSynopsis || '人物在自然光影中完成流畅动作与情绪表达。',
    },
  ];
}

function summarizePersonaForDirector(
  p: PersonaEntity,
  omitOutfitAndHair = false
): string {
  const pr = p.profile;
  const bodySummary = hasConfiguredBodyProfile(pr.bodyProfile)
    ? formatBodyProfileSummary(pr.bodyProfile, pr.gender)
    : '';
  return [
    `角色名：${p.name}（${p.roleBadge}）`,
    p.tagline ? `定位：${p.tagline}` : '',
    pr.ageAndIdentity ? `身份年龄：${pr.ageAndIdentity}` : '',
    pr.personalityAndTension ? `性格气质：${pr.personalityAndTension}` : '',
    pr.facialAndBodyAnchor ? `骨相外貌：${pr.facialAndBodyAnchor}` : '',
    bodySummary ? `身材比例与体态：${bodySummary}` : '',
    !omitOutfitAndHair && pr.hairstyleSummary.length
      ? `发型：${pr.hairstyleSummary.join('；')}`
      : '',
    !omitOutfitAndHair && pr.outfitSummary.length
      ? `服饰：${pr.outfitSummary.join('；')}`
      : '',
  ]
    .filter(Boolean)
    .join(' | ');
}

export type AvatarStageClipKind =
  | 'idle_loop'
  | 'action_clip'
  | 'scene_transition'
  | 'talking_script';

export interface AvatarStageDirectorContext {
  clipKind: AvatarStageClipKind;
  sceneName: string;
  sceneAtmosphere?: string;
  framingPreset?: StageFramingPreset;
  targetSceneName?: string;
  targetSceneAtmosphere?: string;
  targetFramingPreset?: StageFramingPreset;
  commandLabel?: string;
  speechScript?: string;
  voiceDescriptor?: string;
  strictFirstLastFrame?: boolean;
}

const FRAMING_PRESET_LABELS: Record<StageFramingPreset, string> = {
  'desk-half': 'desk-half（桌前半身坐播）',
  'standing-full': 'standing-full（全身站播 / 完整穿搭入画）',
  'medium-waist': 'medium-waist（齐腰中景带货）',
  custom: 'custom（自定义构图）',
};

export async function runVideoDirectorAgent(params: {
  clip: VideoClipEntity;
  referencedPersonas: PersonaEntity[];
  directorInstruction: string;
  settings: ProviderSettings;
  avatarStageContext?: AvatarStageDirectorContext;
  signal?: AbortSignal;
}): Promise<VideoDirectorOutput> {
  const { clip, referencedPersonas, settings, avatarStageContext } = params;
  const activeSkillId = resolveActiveVideoSkillId(settings);
  const activeStyle = getVisualStyleOverlayById(clip.visualStyle?.presetId);
  const isStylized = Boolean(activeStyle && activeStyle.category !== 'realistic');

  const shelf = createSkillShelfTools({
    stages: ['video'],
    scopes: avatarStageContext ? ['generation', 'avatar-stage'] : ['generation'],
  });
  if (activeStyle) {
    shelf.trace.loadedOverlays.push(`style:${activeStyle.id}`);
  }

  const slotLines =
    clip.referenceSlots.length > 0
      ? clip.referenceSlots.map((slot, idx) => {
          const roleDesc =
            slot.source === 'tail_frame'
              ? '上一段尾帧接续基准（首帧连戏）'
              : slot.source === 'persona_face'
                ? `人物「${slot.personaName || slot.name}」锁脸大头照`
                : slot.source === 'persona_turnaround'
                  ? `人物「${slot.personaName || slot.name}」造型三视图`
                  : slot.roleHint || '自定义参考图';
          return `- @图片${idx + 1}：${slot.name}（${roleDesc}）`;
        })
      : ['（当前未挂载参考图，请勿在正文中编造 @图片N 引用）'];

  const styleSection =
    isStylized && activeStyle
      ? `\n【当前片段选定画风覆盖层（最高视觉介质优先级）】\n画风：${activeStyle.name}（category: ${activeStyle.category}）\n${activeStyle.content}\n`
      : '';

  const instructions = `你是【Musea 视频工作台 · 专属导演 Agent】。
你面前是视频阶段 Skill 书架目录（仅含简介，请按需调用工具激活与翻阅）：
${shelf.catalogSummary}

执行步骤：
1. 第一步必须调用 \`activate_skill\` 激活视频规范 \`${activeSkillId}\`（系统会自动叠加工作台外带规范）；
2. 若该 Skill 有子参考页且有助于提升镜头质量，可按需调用 \`read_skill_reference\` 查阅；
3. 严格依据已激活 Skill、工作台外带规范及下方注入的画风覆盖层与参考图槽位，为创作者输出双轨 JSON 结果。
${styleSection}

严格返回纯 JSON（不要附加 Markdown 代码块之外的多余解释）：
{
  "title": "6~16字片段标题",
  "directorSummary": "25~55字干练中文导演说明（面向创作者，不出现任何底层模型名、Skill名或 @图片 代码）",
  "storyBeats": [
    {
      "shotIndex": 1,
      "timeRange": "0-3s",
      "shotType": "中近景 / 缓推",
      "visualSummary": "清晰自然的中文画面与人物动作描述（面向创作者阅读，不写 @图片1 等技术代码）",
      "dialogue": "可选：本镜人物台词（无台词可省略或留空字符串）"
    }
  ],
  "enginePrompt": "严格遵守已激活视频 Skill 结构的完整可执行视频生成提示词，精准绑定实际挂载的 @图片1..N"
}`;

  const recentMsgs = clip.directorMessages
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '创作者' : '导演'}：${m.text}`)
    .join('\n');

  const stageContextBlock = avatarStageContext
    ? `\n=== 数字主播台任务参数 ===
任务类型：${avatarStageContext.clipKind}
当前场景：${avatarStageContext.sceneName}${avatarStageContext.sceneAtmosphere ? `（${avatarStageContext.sceneAtmosphere}）` : ''}
当前场景构图景别：${FRAMING_PRESET_LABELS[avatarStageContext.framingPreset || 'desk-half']}
${avatarStageContext.targetSceneName ? `目标转场场景：${avatarStageContext.targetSceneName}${avatarStageContext.targetSceneAtmosphere ? `（${avatarStageContext.targetSceneAtmosphere}）` : ''}\n` : ''}${avatarStageContext.targetSceneName && avatarStageContext.targetFramingPreset ? `目标场景构图景别：${FRAMING_PRESET_LABELS[avatarStageContext.targetFramingPreset]}\n` : ''}${avatarStageContext.commandLabel ? `触发指令名：${avatarStageContext.commandLabel}\n` : ''}${avatarStageContext.voiceDescriptor ? `角色固定声线描述：${avatarStageContext.voiceDescriptor}\n` : ''}${avatarStageContext.speechScript ? `指定口播逐字稿（必须一字不改纳入对白预算）：${avatarStageContext.speechScript}\n` : ''}首尾帧锁定模式：${avatarStageContext.strictFirstLastFrame ? '已严格锁定首尾锚点帧（FL2V）' : '多图参考模式'}\n`
    : '';

  const userPrompt = `=== 片段基础信息 ===
当前标题：${clip.title}
剧情想法：${clip.synopsis || '围绕主角展现自然电影级动态镜头'}
目标总时长：${clip.durationSec}秒
目标画幅：${clip.aspectRatio}
画风定位：${activeStyle ? `${activeStyle.name}（${activeStyle.tagline}）` : '电影真人实拍'}
${clip.continueFromClipId ? '连拍模式：本段承接上一段结尾画面，请保持动作、站位、光影与服装自然接续。' : ''}${stageContextBlock}

=== 出场人物档案 ===
${
  referencedPersonas.length > 0
    ? referencedPersonas
        .map((p) =>
          summarizePersonaForDirector(
            p,
            Boolean(avatarStageContext?.strictFirstLastFrame)
          )
        )
        .join('\n')
    : '（未关联特定人物档案，按参考图与剧情想法自由发挥）'
}
${
  avatarStageContext?.strictFirstLastFrame
    ? '（重要穿搭锁：服装与发型100%以首尾锚点图画面为准，严禁编造或替换为西装、外套等其他服饰）'
    : ''
}

=== 本轮真实挂载参考图槽位（共 ${clip.referenceSlots.length} 张） ===
${slotLines.join('\n')}

${
  clip.storyBeats.length > 0
    ? `=== 当前已有分镜大纲（在此基础上迭代优化） ===\n${clip.storyBeats
        .map((b) => `[${b.timeRange}] ${b.shotType}：${b.visualSummary}${b.dialogue ? ` 台词：“${b.dialogue}”` : ''}`)
        .join('\n')}\n`
    : ''
}
${recentMsgs ? `=== 近期导演沟通 ===\n${recentMsgs}\n` : ''}
=== 创作者本轮要求 ===
${params.directorInstruction}`;

  const { modelProvider, channel } = createAgentsModelProvider(settings, params.signal);
  const agent = new Agent({
    name: 'VideoDirectorAgent',
    instructions,
    tools: shelf.tools,
  });

  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-VideoDirector',
  });

  const result = await runner.run(agent, userPrompt, { maxTurns: 6 });
  const rawOut =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');

  const parsed = tryParseJsonFromLlm<{
    title?: string;
    directorSummary?: string;
    storyBeats?: unknown;
    enginePrompt?: string;
  }>(rawOut);

  const enginePrompt = (parsed?.enginePrompt || '').trim();
  if (!enginePrompt) {
    throw new Error('导演 Agent 未生成有效的分镜方案，请重试或补充剧情想法');
  }

  return {
    title: (parsed?.title || '').trim() || clip.title,
    directorSummary:
      (parsed?.directorSummary || '').trim() ||
      `已围绕主角与 ${clip.durationSec} 秒节奏完成分镜编排，可直接点击生成视频。`,
    storyBeats: normalizeStoryBeats(parsed?.storyBeats, clip.durationSec, clip.synopsis),
    enginePrompt,
    skillIdUsed: activeSkillId,
    trace: shelf.trace,
  };
}

/**
 * 基于磁盘 character-stage-anchor.md 外带规范，生成多场景统一构图的“黄金锚点帧”生图提示词。
 */
export async function buildSceneAnchorImagePrompt(params: {
  persona: PersonaEntity;
  sceneName: string;
  sceneDescription: string;
  framingPreset?: StageFramingPreset;
  outfitNote?: string;
  turnaroundImageUrl?: string;
  primarySceneAnchorUrl?: string;
  backgroundRefUrl?: string;
  qaFixNote?: string;
  visualStylePresetId?: string;
  settings: ProviderSettings;
}): Promise<{ prompt: string; overlayHash: string }> {
  const hasBodyProfile = hasConfiguredBodyProfile(params.persona.profile.bodyProfile);
  const anchorOverlays = scanDiskOverlays({
    stage: 'character',
    scopes: hasBodyProfile ? ['anchor', 'body_profile'] : ['anchor'],
  });
  const activeStyle = getVisualStyleOverlayById(
    params.visualStylePresetId || params.persona.profile.visualStyle?.presetId
  );
  const overlayBody = anchorOverlays.map((o) => o.content).join('\n\n');
  const overlayHash = anchorOverlays.map((o) => o.contentHash).join(':') || 'none';
  const styleBlock =
    activeStyle && activeStyle.category !== 'realistic'
      ? `\n【画风介质覆盖层】\n${activeStyle.content}\n`
      : '';

  const { modelProvider, channel } = createAgentsModelProvider(params.settings);
  const agent = new Agent({
    name: 'SceneAnchorPromptAgent',
    instructions: `你是数字主播黄金基准帧生图提示词专家。严格遵循以下磁盘外带规范与画风覆盖层，输出一段可直接用于图生图的高清中文/英文提示词纯文本（不要 JSON、不要标题、不要解释）：\n\n${overlayBody}${styleBlock}`,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-SceneAnchorPrompt',
  });

  const framingPreset: StageFramingPreset = params.framingPreset || 'desk-half';
  const hasTurnaroundRef = Boolean(params.turnaroundImageUrl?.trim());
  const hasPrimaryAnchorRef = Boolean(params.primarySceneAnchorUrl?.trim());
  const hasBackgroundRef = Boolean(params.backgroundRefUrl?.trim());
  const refParts: string[] = [
    `参考图 @图片1 为人物「${params.persona.name}」的锁脸主图（仅锁定面部五官骨相与气质）`,
  ];
  let nextSlot = 2;
  let turnaroundSlot = 0;
  let primaryAnchorSlot = 0;
  let backgroundSlot = 0;
  if (hasTurnaroundRef) {
    turnaroundSlot = nextSlot++;
    refParts.push(
      `参考图 @图片${turnaroundSlot} 为人物「${params.persona.name}」已定稿的全身标准定妆照（请严格提取其完整服饰、发饰发型、下装鞋履与身材比例，仅输出单人实景画面、彻底去除原图的灰底与多视角分栏）`
    );
  }
  if (hasPrimaryAnchorRef) {
    primaryAnchorSlot = nextSlot++;
    refParts.push(
      `参考图 @图片${primaryAnchorSlot} 为主场景黄金基准帧（严格延续 @图片${primaryAnchorSlot} 的同款穿搭、配饰、发型与身份连续性）`
    );
  }
  if (hasBackgroundRef) {
    backgroundSlot = nextSlot++;
    refParts.push(
      `参考图 @图片${backgroundSlot} 为用户指定的目标真实背景空景图（请完整保留 @图片${backgroundSlot} 的房间结构、家具陈设、透视与环境光，将人物自然融合置入其中）`
    );
  }
  const refLine = `${refParts.join('；')}。`;

  const outfitLine = params.outfitNote?.trim()
    ? `本场景指定穿搭要求：${params.outfitNote.trim()}`
    : hasPrimaryAnchorRef
      ? `本场景未指定换装：严格延续 @图片${primaryAnchorSlot} 中的同款服装、配饰与发型${
          hasTurnaroundRef
            ? `（全身穿搭、下装与鞋履细节同步对齐 @图片${turnaroundSlot} 的定妆造型）`
            : ''
        }，仅按目标构图景别自然融入目标场景环境光中。`
      : hasTurnaroundRef
        ? `本场景未指定换装：严格穿着 @图片${turnaroundSlot} 中的全套定妆服饰、发型发饰与鞋履，切勿回退为 @图片1 锁脸大头照中的素色基础打底衣。`
        : '延续人物原穿搭与发型。';
  const qaLine = params.qaFixNote?.trim()
    ? `\n上版审片纠偏要求（务必优先修正）：${params.qaFixNote.trim()}`
    : '';

  const userPrompt = `${refLine}
人物档案：${summarizePersonaForDirector(params.persona)}
目标构图景别（framingPreset）：${FRAMING_PRESET_LABELS[framingPreset]}
目标直播/播报场景名：${params.sceneName}
目标场景环境与灯光要求：${params.sceneDescription}${hasBackgroundRef ? `（优先以 @图片${backgroundSlot} 真实背景为准）` : ''}
${outfitLine}${qaLine}
请严格遵循上述磁盘外带规范中对应构图景别与背景融合规则，生成本场景的单张「黄金基准帧」生图提示词。`;

  const result = await runner.run(agent, userPrompt, { maxTurns: 2 });
  const text =
    typeof result.finalOutput === 'string'
      ? result.finalOutput.trim()
      : String(result.finalOutput ?? '').trim();

  if (!text) {
    throw new Error('未能生成有效的场景锚点图提示词');
  }
  return { prompt: text, overlayHash };
}
