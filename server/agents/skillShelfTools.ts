import { tool, type FunctionTool } from '@openai/agents';
import { z } from 'zod';
import type { SkillStage } from '../types.js';
import {
  getSkillById,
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
