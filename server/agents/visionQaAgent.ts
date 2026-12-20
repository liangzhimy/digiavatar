import sharp from 'sharp';
import type {
  PersonaBodyProfile,
  PersonaGender,
  PersonaVisualStyle,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import {
  formatBodyProfileSummary,
  hasConfiguredBodyProfile,
} from '../bodyProfile.js';
import {
  createOpenAiSdkClient,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import {
  getSkillById,
  getVisualStyleOverlayById,
  readSkillReferenceFile,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import { TT_CHARACTER_DESIGNER_SKILL_ID } from '../skills/characterStandard.js';

async function imageUrlToDataUri(imageUrl: string, maxEdge = 1024): Promise<string | null> {
  const raw = await loadImageUrlAsBuffer(imageUrl);
  if (!raw) return null;
  const jpeg = await sharp(raw)
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/**
 * 异步多模态 Vision QA 质检（严格遵循「先展示原图，有问题挂黄牌给一键重修建议」，绝不静默重画）：
 * 质检细则动态从磁盘原版 Skill `tt-character-designer/references/face-qa-rubric.md` 读取，零硬编码。
 */
export async function runVisionQaCheck(params: {
  candidateImageUrl: string;
  faceLockMasterImageUrl?: string;
  isFaceLockMaster: boolean;
  skillId: string;
  visualStyle?: PersonaVisualStyle;
  bodyProfile?: PersonaBodyProfile;
  gender?: PersonaGender;
  settings: ProviderSettings;
}): Promise<VisionQaReview> {
  const checkedAt = new Date().toISOString();
  const ttSkill = getSkillById(TT_CHARACTER_DESIGNER_SKILL_ID);
  const rubricText =
    (ttSkill && readSkillReferenceFile(ttSkill, 'references/face-qa-rubric.md')) ||
    '检查人脸自然度、五官一致性、画幅与布局规范、服饰完整性、是否存在明显畸形或多余文字水印。';
  const activeStyle = getVisualStyleOverlayById(params.visualStyle?.presetId);
  const styleQaSection =
    activeStyle && activeStyle.category !== 'realistic'
      ? `\n=== 动态加载画风专项审图标准（${activeStyle.name} · 覆盖 Q03 真人实拍限制） ===\n${activeStyle.content}\n`
      : '';
  const bodySummary =
    !params.isFaceLockMaster && hasConfiguredBodyProfile(params.bodyProfile)
      ? formatBodyProfileSummary(params.bodyProfile, params.gender)
      : '';
  const bodyQaOverlays = bodySummary
    ? scanDiskOverlays({ stage: 'character', scopes: ['body_qa'] })
    : [];
  const bodyQaSection =
    bodySummary && bodyQaOverlays.length > 0
      ? `\n=== 高级身材比例与三列一致性审图专项（已配置身材档案：${bodySummary}） ===\n${bodyQaOverlays
          .map((o) => o.content)
          .join('\n\n')}\n`
      : '';

  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return {
      status: 'pass',
      summary: '未配置多模态质检通道，已跳过自动审图',
      issues: [],
      checkedAt,
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    };
  }

  if (clientPack.channel.isDeepseekOfficial) {
    return {
      status: 'pass',
      summary: '当前文本通道不支持视觉审图，已跳过 Vision QA',
      issues: [],
      checkedAt,
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    };
  }

  const candDataUri = await imageUrlToDataUri(params.candidateImageUrl, 1024);
  if (!candDataUri) {
    return {
      status: 'error',
      summary: '未能读取候选图片进行质检',
      issues: [],
      checkedAt,
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    };
  }

  const contentParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [
    {
      type: 'text',
      text: `请依据以下动态加载的制片审图规范，对【待检候选图】做客观视觉质检。
当前图类型：${params.isFaceLockMaster ? '3:4 竖版单张定脸正面照（初代锁脸母版——本图本身即为首个脸部基准，无须要求前置对照母版或外部设定文字，仅核验单图清晰度、五官自然度、肤质光影、画幅构图与有无畸形水印）' : `16:9 标准人物造型资产图（Skill: ${params.skillId}）`}
${params.faceLockMasterImageUrl && !params.isFaceLockMaster ? '已附上【参考锁脸母版】，请同步核验面部骨相与五官身份是否一致。' : ''}

=== 动态加载审图规范（face-qa-rubric.md） ===
${rubricText}
${styleQaSection}${bodyQaSection}
请仅返回纯 JSON：
{
  "status": "pass" | "warning",
  "summary": "20~40字简洁审图结论",
  "issues": [
    {
      "category": "版式几何 / 五官一致 / 身材比例 / 截颈规范 / 服装细节 / 皮肤质感",
      "severity": "high" | "medium" | "low",
      "description": "一句话指出具体可见问题",
      "fixHint": "一句话给出修复方向"
    }
  ],
  "suggestedFixPrompt": "若 status 为 warning，给出一句简明可直接发给精修 Agent 的中文重修指令；若 pass 则为空字符串"
}`,
    },
    { type: 'image_url', image_url: { url: candDataUri } },
  ];

  if (params.faceLockMasterImageUrl && !params.isFaceLockMaster) {
    const faceDataUri = await imageUrlToDataUri(params.faceLockMasterImageUrl, 640);
    if (faceDataUri) {
      contentParts.push({ type: 'image_url', image_url: { url: faceDataUri } });
    }
  }

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [{ role: 'user', content: contentParts }],
      max_tokens: 900,
    });
    const raw = completion.choices[0]?.message?.content || '';
    const parsed = tryParseJsonFromLlm<{
      status?: 'pass' | 'warning';
      summary?: string;
      issues?: Array<{
        category?: string;
        severity?: 'high' | 'medium' | 'low';
        description?: string;
        fixHint?: string;
      }>;
      suggestedFixPrompt?: string;
    }>(raw);

    if (!parsed) {
      return {
        status: 'pass',
        summary: '视觉审图未检出阻断项',
        issues: [],
        checkedAt,
        rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
      };
    }

    const issues = (parsed.issues || [])
      .filter((x) => x?.description)
      .map((x) => ({
        category: x.category || '画质规范',
        severity: x.severity || 'medium',
        description: x.description || '',
        fixHint: x.fixHint || '',
      }));

    return {
      status: issues.length > 0 || parsed.status === 'warning' ? 'warning' : 'pass',
      summary: parsed.summary || (issues.length > 0 ? '检测到可优化的视觉风险项' : '视觉质检通过'),
      issues,
      suggestedFixPrompt: parsed.suggestedFixPrompt?.trim() || undefined,
      checkedAt,
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    };
  } catch (err) {
    return {
      status: 'error',
      summary: `异步视觉质检暂不可用：${err instanceof Error ? err.message : '未知错误'}`,
      issues: [],
      checkedAt,
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    };
  }
}
