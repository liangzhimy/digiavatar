import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PROJECT_ROOT } from '../paths.js';
import type { AvatarStageEntity } from '../../src/types.js';
import {
  computeWizardProgress,
  orchestrateOneClickClipGenerate,
  resolveDefaultWizardStep,
  shouldAutoPlanBeforeGenerate,
} from '../../src/components/stageWizardUtils.js';

function makeStageFixture(opts: { hasAnchor?: boolean; hasVideo?: boolean }): AvatarStageEntity {
  const now = new Date().toISOString();
  return {
    id: 'stage-wiz-1',
    name: '林知夏 · 主播台',
    personaId: 'persona-1',
    personaName: '林知夏',
    voiceDescriptor: '温柔清亮女声',
    aspectRatio: '9:16',
    resolution: '480p',
    defaultSceneId: 'scn-1',
    scenes: [
      {
        id: 'scn-1',
        name: '直播间主场景',
        description: '暖光直播间',
        anchorImageUrl: opts.hasAnchor ? '/media/anchor-1.png' : undefined,
        anchorStatus: opts.hasAnchor ? 'ready' : 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'scn-2',
        name: '书房场景',
        description: '静谧书房',
        anchorImageUrl: undefined,
        anchorStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
    ],
    clips: [
      {
        id: 'clip-1',
        kind: 'idle_loop',
        title: '待机循环 · 默认待机',
        commandKey: 'idle',
        commandLabel: '默认待机',
        sceneId: 'scn-1',
        durationSec: 6,
        resolution: '480p',
        synopsis: '自然待机',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        hasPlannedScript: false,
        videoUrl: opts.hasVideo ? '/media/idle.mp4' : undefined,
        generationStatus: opts.hasVideo ? 'ready' : 'idle',
        createdAt: now,
        updatedAt: now,
      },
    ],
    exports: [],
    createdAt: now,
    updatedAt: now,
  };
}

test('向导默认着陆策略：无主播台/空白主播台停在第 1 步，已有就绪视频直达第 3 步', () => {
  assert.equal(resolveDefaultWizardStep(null), 1);

  const blankStage = makeStageFixture({ hasAnchor: true, hasVideo: false });
  assert.equal(resolveDefaultWizardStep(blankStage), 1);

  const readyStage = makeStageFixture({ hasAnchor: true, hasVideo: true });
  assert.equal(resolveDefaultWizardStep(readyStage), 3);

  const progress = computeWizardProgress(readyStage);
  assert.equal(progress.hasStage, true);
  assert.equal(progress.readyAnchors, 1);
  assert.equal(progress.totalScenes, 2);
  assert.equal(progress.step1Done, true);
  assert.equal(progress.readyClips, 1);
  assert.equal(progress.totalClips, 1);
  assert.equal(progress.step2Done, true);
});

test('一键生成视频编排：未策划分镜或修改文案后自动串联「保存→策划→生成」', async () => {
  const calls: string[] = [];
  const phases: string[] = [];

  const unPlannedClip = {
    id: 'clip-unplanned',
    hasPlannedScript: false,
    storyBeats: [],
  };
  assert.equal(shouldAutoPlanBeforeGenerate(unPlannedClip, false), true);

  const r1 = await orchestrateOneClickClipGenerate({
    clip: unPlannedClip,
    draftDirty: true,
    onPhaseChange: (p) => phases.push(p),
    saveDraft: async () => {
      calls.push('save');
    },
    planClip: async () => {
      calls.push('plan');
    },
    generateClip: async () => {
      calls.push('generate');
      return { ok: true };
    },
  });

  assert.equal(r1.didPlan, true);
  assert.deepEqual(calls, ['save', 'plan', 'generate']);
  assert.deepEqual(phases, ['saving', 'planning', 'generating']);
});

test('一键生成视频编排：已策划分镜且未改动文案时跳过策划直接触发生成', async () => {
  const calls: string[] = [];
  const phases: string[] = [];

  const plannedClip = {
    id: 'clip-planned',
    hasPlannedScript: true,
    storyBeats: [
      { shotIndex: 1, timeRange: '0-6s', shotType: '中景', visualSummary: '自然比心微笑' },
    ],
  };
  assert.equal(shouldAutoPlanBeforeGenerate(plannedClip, false), false);
  assert.equal(shouldAutoPlanBeforeGenerate(plannedClip, true), true);

  const r2 = await orchestrateOneClickClipGenerate({
    clip: plannedClip,
    draftDirty: false,
    onPhaseChange: (p) => phases.push(p),
    saveDraft: async () => {
      calls.push('save');
    },
    planClip: async () => {
      calls.push('plan');
    },
    generateClip: async () => {
      calls.push('generate');
      return { creditsCost: 10 };
    },
  });

  assert.equal(r2.didPlan, false);
  assert.deepEqual(calls, ['generate']);
  assert.deepEqual(phases, ['generating']);
});

test('前端主播台向导组件防泄露门禁：严禁暴露底层模型名与 Skill ID', () => {
  const wizardFiles = [
    'src/components/StageWizardStepper.tsx',
    'src/components/StageStepAnchorSetup.tsx',
    'src/components/StageStepActions.tsx',
    'src/components/StageAdvancedDrawer.tsx',
    'src/components/AvatarStageView.tsx',
    'src/components/stageWizardUtils.ts',
  ];
  const forbidden = /(dreamina-seedance|MiniMax-H3|Seedance\s*2|custom_video_sd25_official_skill|default_video_h3_skill|tt-character-designer)/i;
  for (const rel of wizardFiles) {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf8');
    assert.equal(
      forbidden.test(content),
      false,
      `${rel} 不应向前端暴露底层模型名或内部 Skill ID`
    );
  }
});
