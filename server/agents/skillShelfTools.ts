import { tool, type FunctionTool } from '@openai/agents';
import { z } from 'zod';
import type { PhotoRealismSkillMetadata, SkillStage } from '../types.js';
import {
  getSkillById,
  readPhotoRealismReferenceFile,
  readSkillMainMarkdown,
  readSkillReferenceFile,
  scanAllSkills,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';

export interface SkillShelfTrace {
  activatedSkills: string[];
  readReferences: string[];
  loadedOverlays: string[];
}

export function buildSkillCatalogSummary(stages?: SkillStage[]): string {
  const all = scanAllSkills();
  const filtered =
    stages && stages.length > 0 ? all.filter((s) => stages.includes(s.stage)) : all;
  if (filtered.length === 0) return '（暂无已注册 Skill）';
  return filtered
    .map((s) => {
      const def = s.isDefaultForStage ? ' [默认]' : '';
      const refs =
        s.availableSubfiles.length > 0
          ? `（可按需翻阅 ${s.availableSubfiles.length} 份子文档：${s.availableSubfiles.join(', ')}）`
          : '（单文件规范）';
      return `- \`${s.id}\`（v${s.version} · ${s.stage}${def}）：${s.description} ${refs}`;
    })
    .join('\n');
}

export function activateSkillPayload(params: {
  skillId: string;
  scopes?: string[];
  trace?: SkillShelfTrace;
}): string {
  const skill = getSkillById(params.skillId);
  if (!skill) {
    const avail = scanAllSkills()
      .map((s) => s.id)
      .join(', ');
    return `未找到 Skill "${params.skillId}"。可用 Skill：${avail}`;
  }

  if (params.trace && !params.trace.activatedSkills.includes(skill.id)) {
    params.trace.activatedSkills.push(skill.id);
  }

  const parts: string[] = [
    `# 已激活 Skill：${skill.name} (id: ${skill.id}, v${skill.version})`,
    readSkillMainMarkdown(skill),
  ];

  if (skill.availableSubfiles.length > 0) {
    parts.push(
      `---\n### 可按需翻阅子页清单（请按当前任务需要调用 \`read_skill_reference\` 读取，无需通读无关页）\n${skill.availableSubfiles
        .map((f) => `- \`${f}\``)
        .join('\n')}`
    );
  }

  const overlays = scanDiskOverlays({
    stage: skill.stage,
    skillId: skill.id,
    scopes: params.scopes || ['generation'],
  });
  if (overlays.length > 0) {
    parts.push('---\n### 外带补充规范（Overlays · 动态扫描加载，仅补充不覆写原版）');
    for (const ov of overlays) {
      if (params.trace && !params.trace.loadedOverlays.includes(ov.id)) {
        params.trace.loadedOverlays.push(ov.id);
      }
      parts.push(`#### ${ov.name} (${ov.id})\n${ov.content}`);
    }
  }

  return parts.join('\n\n');
}

export function createSkillShelfTools(opts?: {
  stages?: SkillStage[];
  scopes?: string[];
}): {
  tools: FunctionTool<any, any, any>[];
  catalogSummary: string;
  trace: SkillShelfTrace;
} {
  const trace: SkillShelfTrace = {
    activatedSkills: [],
    readReferences: [],
    loadedOverlays: [],
  };

  const activateSkillTool = tool({
    name: 'activate_skill',
    description:
      '激活一个指定 ID 的 Skill，读取其主规范（SKILL.md）以及匹配的外带补充规范（overlays/*.md）与可翻阅子页清单。',
    parameters: z.object({
      skillId: z.string().describe('要激活的 Skill ID，例如 tt-character-designer'),
    }),
    execute: async ({ skillId }) => {
      return activateSkillPayload({
        skillId,
        scopes: opts?.scopes || ['generation'],
        trace,
      });
    },
  });

  const readSkillRefTool = tool({
    name: 'read_skill_reference',
    description:
      '按需读取某个已激活 Skill 文件夹内的单页子参考文档（例如 references/prompt-patterns.md、references/character-look-card.md、references/face-qa-rubric.md）。',
    parameters: z.object({
      skillId: z.string().describe('Skill ID'),
      referencePath: z
        .string()
        .describe('相对路径，如 references/prompt-patterns.md'),
    }),
    execute: async ({ skillId, referencePath }) => {
      const skill = getSkillById(skillId);
      if (!skill) return `未找到 Skill "${skillId}"`;
      const content = readSkillReferenceFile(skill, referencePath);
      if (!content) {
        return `未找到子文件 "${referencePath}"。可用子文件：${skill.availableSubfiles.join(', ') || '无'}`;
      }
      const refKey = `${skill.id}:${referencePath}`;
      if (!trace.readReferences.includes(refKey)) {
        trace.readReferences.push(refKey);
      }
      return `# ${skill.id} / ${referencePath}\n\n${content}`;
    },
  });

  return {
    tools: [activateSkillTool, readSkillRefTool],
    catalogSummary: buildSkillCatalogSummary(opts?.stages),
    trace,
  };
}

/**
 * 构建去 AI 感目录包 Skill 的渐进式披露段落：
 * 仅放入 SKILL.md 主干 + 匹配的外带适配 Overlay + 子文档索引清单，
 * 严禁一次性把整包 references/* 万字文档硬塞入首轮系统提示词。
 */
export function buildPhotoRealismPromptSection(skill: PhotoRealismSkillMetadata): string {
  const parts: string[] = [
    `## 当前去 AI 感摄影 Skill：${skill.name}（${skill.id} · ${skill.packageFormat === 'directory' ? '多文件开源目录包' : '单文件规范'}）`,
    skill.content,
  ];
  if (skill.overlayContent) {
    parts.push(skill.overlayContent);
  }
  if (skill.packageFormat === 'directory' && skill.availableSubfiles.length > 0) {
    parts.push(
      [
        '### 可按需翻阅的子参考页（渐进式披露 · 必须按当前场景调用 `read_realism_reference` 翻阅 1~2 份最相关页面后再动笔写词）',
        ...skill.availableSubfiles.map((sf) => `- \`${sf}\``),
      ].join('\n')
    );
  }
  return parts.join('\n\n');
}

/**
 * 为去 AI 感目录包 Skill 创建按需翻阅工具（单文件 Skill 返回空工具数组，零额外轮次开销）。
 */
export function createPhotoRealismShelfTools(skill: PhotoRealismSkillMetadata | null): {
  tools: FunctionTool<any, any, any>[];
  trace: SkillShelfTrace;
} {
  const trace: SkillShelfTrace = {
    activatedSkills: skill ? [skill.id] : [],
    readReferences: [],
    loadedOverlays: skill ? [...skill.overlayIds] : [],
  };

  if (!skill || skill.packageFormat !== 'directory' || skill.availableSubfiles.length === 0) {
    return { tools: [], trace };
  }

  const readRealismRefTool = tool({
    name: 'read_realism_reference',
    description:
      '按需翻阅当前去 AI 感摄影 Skill 目录包内的单页子参考文档（例如情境机位表、破完美模块、自拍信号表、测光模板等），只读当前任务最需要的 1~2 页。',
    parameters: z.object({
      referencePath: z
        .string()
        .describe('子文档相对路径，必须来自上方可翻阅清单（例如 references/genres.md）'),
    }),
    execute: async ({ referencePath }) => {
      const content = readPhotoRealismReferenceFile(skill, referencePath);
      if (!content) {
        return `未找到子文档 "${referencePath}"。可用子文档：${skill.availableSubfiles.join(', ')}`;
      }
      const key = `${skill.id}:${referencePath}`;
      if (!trace.readReferences.includes(key)) {
        trace.readReferences.push(key);
      }
      return `# ${skill.id} / ${referencePath}\n\n${content}`;
    },
  });

  return {
    tools: [readRealismRefTool],
    trace,
  };
}
