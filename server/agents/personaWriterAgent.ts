import { Agent, Runner } from '@openai/agents';
import type {
  PersonaProfile,
  PersonaVisualStyle,
  ProviderSettings,
} from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import {
  getVisualStyleOverlayById,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';

export interface ExpandedPersonaDraft {
  name: string;
  tagline: string;
  roleBadge: string;
  profile: PersonaProfile;
}

export async function expandPersonaFromBrief(params: {
  brief: string;
  visualStyle?: PersonaVisualStyle;
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<ExpandedPersonaDraft> {
  const aestheticsOverlays = scanDiskOverlays({
    stage: 'character',
    scopes: ['generation'],
  }).filter((o) => o.id.includes('casting') || o.id.includes('aesthetic'));

  const activeStyle = getVisualStyleOverlayById(params.visualStyle?.presetId);
  const styleSection =
    activeStyle && activeStyle.category !== 'realistic'
      ? `\n当前目标画面风格（动态加载，请让人设骨相、造型与视觉语言完全契合此风格）：\n### ${activeStyle.name}（${activeStyle.tagline}）\n${activeStyle.content}\n`
      : '';

  const overlaySection = aestheticsOverlays
    .map((o) => `### ${o.name}\n${o.content}`)
    .join('\n\n');

  const instructions = `你是【人设工坊 · 首席选角与人设策划师】。
请根据用户的一句话创意，扩写出一份立体、高辨识度、可直接用于高品质定妆生图的人设档案。
必须给出具体可观察的骨相/五官/体型/发色发型/穿搭材质细节，绝不写空洞抽象套话或“未说明”。

${overlaySection ? `参考选角审美与视觉转译准则（动态加载）：\n${overlaySection}\n` : ''}${styleSection}
严格返回纯 JSON（不要 markdown 围栏外文字）：
{
  "name": "富有记忆点的角色中文名或英文名",
  "tagline": "12~24字高质感一句话人设钩子",
  "roleBadge": "例如 核心女主 / 豪门男主 / 反差配角 / 虚拟博主",
  "profile": {
    "archetype": "人设原型气质标签",
    "gender": "female" | "male" | "nonbinary" | "unspecified",
    "ageAndIdentity": "具体视觉年龄 + 职业身份",
    "countryAndEthnicity": "国家地域与族裔肤色基调",
    "backgroundAndOrigin": "出身背景与人生经历关键词",
    "personalityAndTension": "核心性格与反差戏剧张力",
    "temperamentAndAppeal": "视觉气质与镜头魅力方向",
    "facialAndBodyAnchor": "防撞脸面部骨相（脸型/眉眼/鼻梁/唇形/眼神光）与身高体型比例锚点",
    "hairstyleSummary": ["具体发色、发长、卷度、刘海与造型方式"],
    "outfitSummary": ["一套可直接落地的具体上下装款式、材质、配色与鞋履"],
    "colorPaletteNotes": "专属人设主辅色盘",
    "tags": ["3~6个精炼风格标签"]
  }
}`;

  const { modelProvider, channel } = createAgentsModelProvider(
    params.settings,
    params.signal
  );

  const agent = new Agent({
    name: 'PersonaWriterAgent',
    instructions,
  });

  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PersonaExpand',
  });

  const result = await runner.run(agent, `用户创意简述：\n${params.brief}`, {
    maxTurns: 3,
  });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<ExpandedPersonaDraft>(raw);

  if (!parsed?.name || !parsed?.profile) {
    throw new Error('人设扩写返回格式异常，请稍后重试');
  }

  return {
    name: parsed.name.trim(),
    tagline: (parsed.tagline || parsed.profile.archetype || '').trim(),
    roleBadge: (parsed.roleBadge || '原创人设').trim(),
    profile: {
      archetype: parsed.profile.archetype || '原创高辨识度人设',
      gender: parsed.profile.gender || 'unspecified',
      ageAndIdentity: parsed.profile.ageAndIdentity || '25岁',
      countryAndEthnicity: parsed.profile.countryAndEthnicity || '当代东亚',
      backgroundAndOrigin: parsed.profile.backgroundAndOrigin || '',
      personalityAndTension: parsed.profile.personalityAndTension || '',
      temperamentAndAppeal: parsed.profile.temperamentAndAppeal || '',
      facialAndBodyAnchor: parsed.profile.facialAndBodyAnchor || '',
      hairstyleSummary: Array.isArray(parsed.profile.hairstyleSummary)
        ? parsed.profile.hairstyleSummary.filter(Boolean)
        : [],
      outfitSummary: Array.isArray(parsed.profile.outfitSummary)
        ? parsed.profile.outfitSummary.filter(Boolean)
        : [],
      colorPaletteNotes: parsed.profile.colorPaletteNotes || '',
      visualStyle: activeStyle
        ? { category: activeStyle.category, presetId: activeStyle.id }
        : params.visualStyle,
      tags: Array.isArray(parsed.profile.tags)
        ? parsed.profile.tags.filter(Boolean).slice(0, 6)
        : [],
    },
  };
}
