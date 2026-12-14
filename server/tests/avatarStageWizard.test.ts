import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PROJECT_ROOT } from '../paths.js';
import type { AvatarStageEntity, StageActionTemplatePublic } from '../../src/types.js';
import {
  DEFAULT_SIMPLE_OVERRIDES,
  computeWizardProgress,
  countActiveSimpleOverrides,
  findMatchingSceneForFraming,
  findMatchingStageForPersona,
  findReadyTemplateCommandKeys,
  needsSceneAnchorGeneration,
  orchestrateOneClickClipGenerate,
  orchestrateSimpleBatchTemplatesGenerate,
  orchestrateSimpleDigitalHumanGenerate,
  resolveDefaultWizardStep,
  resolvePreferredFramingForTemplate,
  shouldAutoPlanBeforeGenerate,
  sortTemplatesForSimpleMode,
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

test('前端主播台向导与极简生成组件防泄露门禁：严禁暴露底层模型名与 Skill ID', () => {
  const wizardFiles = [
    'src/components/StageWizardStepper.tsx',
    'src/components/StageStepAnchorSetup.tsx',
    'src/components/StageStepActions.tsx',
    'src/components/StageAdvancedDrawer.tsx',
    'src/components/StageSimpleGenerator.tsx',
    'src/components/StageSimpleOptionsDrawer.tsx',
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

function makeTemplateFixture(
  overrides: Partial<StageActionTemplatePublic> = {}
): StageActionTemplatePublic {
  return {
    id: 'tpl-talk-ecommerce-15s',
    name: '离线带货 · 15 秒爆款核心卖点口播',
    category: 'ecommerce',
    kind: 'talking_script',
    commandKey: 'ecommerce_pitch_15s',
    commandLabel: '15秒带货口播',
    durationSec: 15,
    recommendedFramings: ['desk-half', 'medium-waist'],
    synopsis: '亲和自然口播带货',
    defaultSpeechScript: '家人们看过来，今天这款真的绝了！',
    supportsProductImage: true,
    tags: ['口播', '带货'],
    order: 50,
    ...overrides,
  };
}

test('极简数字人生成：模板排序、景别自动推断与高级选项修改计数', () => {
  const templates = [
    makeTemplateFixture({ id: 't-idle', kind: 'idle_loop', order: 10 }),
    makeTemplateFixture({ id: 't-trans', kind: 'scene_transition', order: 60 }),
    makeTemplateFixture({ id: 't-act', kind: 'action_clip', order: 20, recommendedFramings: ['standing-full'] }),
    makeTemplateFixture({ id: 't-talk', kind: 'talking_script', order: 50 }),
  ];

  const sorted = sortTemplatesForSimpleMode(templates);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ['t-talk', 't-act', 't-idle', 't-trans']
  );

  assert.equal(resolvePreferredFramingForTemplate(sorted[1], 'auto'), 'standing-full');
  assert.equal(resolvePreferredFramingForTemplate(sorted[1], 'desk-half'), 'desk-half');

  assert.equal(countActiveSimpleOverrides(DEFAULT_SIMPLE_OVERRIDES), 0);
  assert.equal(
    countActiveSimpleOverrides({
      ...DEFAULT_SIMPLE_OVERRIDES,
      resolution: '720p',
      aspectRatio: '16:9',
      durationSec: 20,
      productImageDataUrl: 'data:image/png;base64,AAA',
    }),
    4
  );
});

test('极简数字人生成编排：新人物自动建台 → 自动生成场景定妆照 → 模板建片 → 编排 → 渲染', async () => {
  const calls: string[] = [];
  const phases: string[] = [];
  const now = new Date().toISOString();

  const tpl = makeTemplateFixture({
    id: 'tpl-action-fullbody-turn',
    kind: 'action_clip',
    commandLabel: '全身转身展示',
    durationSec: 8,
    recommendedFramings: ['standing-full'],
  });

  const makeStage = (anchorSource: 'persona_face' | 'generated'): AvatarStageEntity => ({
    ...makeStageFixture({ hasAnchor: true, hasVideo: false }),
    id: 'stage-new-1',
    personaId: 'persona-new',
    scenes: [
      {
        id: 'scn-full-1',
        name: '全身穿搭直播厅',
        description: '开阔展厅',
        framingPreset: 'standing-full',
        anchorImageUrl: anchorSource === 'generated' ? '/media/full-anchor.png' : '/media/face.png',
        anchorSource,
        anchorStatus: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ],
  });

  let stageState = makeStage('persona_face');

  const out = await orchestrateSimpleDigitalHumanGenerate({
    personaId: 'persona-new',
    template: tpl,
    scriptText: '给大家慢转一圈看看上身版型！',
    overrides: DEFAULT_SIMPLE_OVERRIDES,
    existingStage: null,
    onPhaseChange: (p) => phases.push(p),
    createStage: async (payload) => {
      calls.push(`createStage:${payload.framingPreset}`);
      stageState = makeStage('persona_face');
      return stageState;
    },
    updateStage: async () => {
      calls.push('updateStage');
      return stageState;
    },
    addScene: async () => {
      calls.push('addScene');
      return stageState;
    },
    uploadSceneBackground: async () => {
      calls.push('uploadBg');
      return stageState;
    },
    generateSceneAnchor: async (_sid, sceneId) => {
      calls.push(`generateAnchor:${sceneId}`);
      stageState = makeStage('generated');
      return stageState;
    },
    addClipFromTemplate: async (_sid, payload) => {
      calls.push(`addClip:${payload.templateId}:${payload.durationSec}`);
      return { stage: stageState, clipId: 'clip-gen-1' };
    },
    uploadClipProduct: async () => {
      calls.push('uploadProduct');
      return stageState;
    },
    planClip: async (_sid, cid) => {
      calls.push(`plan:${cid}`);
      return stageState;
    },
    generateClip: async (_sid, cid) => {
      calls.push(`generate:${cid}`);
      return { creditsCost: 8 };
    },
  });

  assert.equal(out.didCreateStage, true);
  assert.equal(out.didGenerateAnchor, true);
  assert.equal(out.clipId, 'clip-gen-1');
  assert.deepEqual(calls, [
    'createStage:standing-full',
    'generateAnchor:scn-full-1',
    'addClip:tpl-action-fullbody-turn:8',
    'plan:clip-gen-1',
    'generate:clip-gen-1',
  ]);
  assert.deepEqual(phases, ['stage', 'anchor', 'planning', 'generating']);
});

test('极简数字人生成编排：已有对应景别定妆照时跳过定妆，支持高级选项背景图与商品图', async () => {
  const calls: string[] = [];
  const now = new Date().toISOString();
  const baseStage: AvatarStageEntity = {
    ...makeStageFixture({ hasAnchor: true, hasVideo: true }),
    scenes: [
      {
        id: 'scn-desk-1',
        name: '精致带货直播间',
        description: '暖光直播间',
        framingPreset: 'desk-half',
        anchorImageUrl: '/media/desk-anchor.png',
        anchorSource: 'generated',
        anchorStatus: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  assert.equal(findMatchingStageForPersona([baseStage], 'persona-1')?.id, baseStage.id);
  assert.equal(findMatchingSceneForFraming(baseStage, 'desk-half')?.id, 'scn-desk-1');
  assert.equal(needsSceneAnchorGeneration(baseStage.scenes[0], false), false);

  // 1) 无自定义背景：应直接复用已有定妆照跳过 anchor 步骤
  const r1 = await orchestrateSimpleDigitalHumanGenerate({
    personaId: 'persona-1',
    template: makeTemplateFixture(),
    scriptText: '今天这款护肤精华真的很清爽！',
    overrides: DEFAULT_SIMPLE_OVERRIDES,
    existingStage: baseStage,
    createStage: async () => {
      calls.push('createStage');
      return baseStage;
    },
    updateStage: async () => {
      calls.push('updateStage');
      return baseStage;
    },
    addScene: async () => {
      calls.push('addScene');
      return baseStage;
    },
    uploadSceneBackground: async () => {
      calls.push('uploadBg');
      return baseStage;
    },
    generateSceneAnchor: async () => {
      calls.push('generateAnchor');
      return baseStage;
    },
    addClipFromTemplate: async () => {
      calls.push('addClip');
      return { stage: baseStage, clipId: 'clip-fast-1' };
    },
    uploadClipProduct: async () => {
      calls.push('uploadProduct');
      return baseStage;
    },
    planClip: async () => {
      calls.push('plan');
      return baseStage;
    },
    generateClip: async () => {
      calls.push('generate');
      return { ok: true };
    },
  });

  assert.equal(r1.didCreateStage, false);
  assert.equal(r1.didGenerateAnchor, false);
  assert.deepEqual(calls, ['addClip', 'plan', 'generate']);

  // 2) 高级选项上传了自定义背景图 + 商品图：应上传背景并触发重定妆 + 上传商品图
  const calls2: string[] = [];
  const r2 = await orchestrateSimpleDigitalHumanGenerate({
    personaId: 'persona-1',
    template: makeTemplateFixture(),
    scriptText: '来实景门店看看这款产品！',
    overrides: {
      ...DEFAULT_SIMPLE_OVERRIDES,
      resolution: '720p',
      customBgDataUrl: 'data:image/png;base64,BG',
      productImageDataUrl: 'data:image/png;base64,PROD',
    },
    existingStage: baseStage,
    createStage: async () => baseStage,
    updateStage: async () => {
      calls2.push('updateStage');
      return { ...baseStage, resolution: '720p' };
    },
    addScene: async () => baseStage,
    uploadSceneBackground: async () => {
      calls2.push('uploadBg');
      return baseStage;
    },
    generateSceneAnchor: async () => {
      calls2.push('generateAnchor');
      return baseStage;
    },
    addClipFromTemplate: async () => {
      calls2.push('addClip');
      return { stage: baseStage, clipId: 'clip-adv-1' };
    },
    uploadClipProduct: async () => {
      calls2.push('uploadProduct');
      return baseStage;
    },
    planClip: async () => {
      calls2.push('plan');
      return baseStage;
    },
    generateClip: async () => {
      calls2.push('generate');
      return { ok: true };
    },
  });

  assert.equal(r2.didGenerateAnchor, true);
  assert.deepEqual(calls2, [
    'updateStage',
    'uploadBg',
    'generateAnchor',
    'addClip',
    'uploadProduct',
    'plan',
    'generate',
  ]);
});

test('一键生成全部模板编排：同景别定妆照自动去重、仅商品模板挂载商品图并一次性推入 3~5 并发队列', async () => {
  const calls: string[] = [];
  const now = new Date().toISOString();

  const templates: StageActionTemplatePublic[] = [
    makeTemplateFixture({
      id: 'tpl-talk-15s',
      commandKey: 'ecommerce_pitch_15s',
      commandLabel: '15秒带货口播',
      kind: 'talking_script',
      durationSec: 15,
      recommendedFramings: ['desk-half'],
      supportsProductImage: true,
    }),
    makeTemplateFixture({
      id: 'tpl-heart',
      commandKey: 'heart_gesture',
      commandLabel: '比小心心',
      kind: 'action_clip',
      durationSec: 7,
      recommendedFramings: ['desk-half'],
      supportsProductImage: false,
    }),
    makeTemplateFixture({
      id: 'tpl-full-turn',
      commandKey: 'fullbody_turn',
      commandLabel: '全身转身展示',
      kind: 'action_clip',
      durationSec: 8,
      recommendedFramings: ['standing-full'],
      supportsProductImage: false,
    }),
    makeTemplateFixture({
      id: 'tpl-trans-standup',
      commandKey: 'to_fullbody',
      commandLabel: '起身看全身',
      kind: 'scene_transition',
      durationSec: 7,
      recommendedFramings: ['desk-half', 'standing-full'],
      supportsProductImage: false,
    }),
  ];

  let stageState: AvatarStageEntity = {
    ...makeStageFixture({ hasAnchor: true, hasVideo: false }),
    id: 'stage-all-1',
    scenes: [
      {
        id: 'scn-desk',
        name: '精致带货直播间',
        description: '半身直播间',
        framingPreset: 'desk-half',
        anchorImageUrl: '/media/face.png',
        anchorSource: 'persona_face',
        anchorStatus: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  let clipCounter = 0;
  let enqueuedPayload: { stageId: string; clipIds: string[]; concurrency: number } | null = null;

  const out = await orchestrateSimpleBatchTemplatesGenerate({
    personaId: 'persona-1',
    templates,
    overrides: {
      ...DEFAULT_SIMPLE_OVERRIDES,
      resolution: '720p',
      productImageDataUrl: 'data:image/png;base64,PROD',
    },
    existingStage: null,
    concurrency: 4,
    createStage: async (payload) => {
      calls.push(`createStage:${payload.framingPreset}:${payload.resolution}`);
      stageState = { ...stageState, resolution: payload.resolution };
      return stageState;
    },
    updateStage: async () => {
      calls.push('updateStage');
      return stageState;
    },
    addScene: async (_sid, payload) => {
      calls.push(`addScene:${payload.framingPreset}`);
      stageState = {
        ...stageState,
        scenes: [
          ...stageState.scenes,
          {
            id: `scn-${payload.framingPreset}`,
            name: payload.name,
            description: payload.description,
            framingPreset: payload.framingPreset,
            anchorImageUrl: undefined,
            anchorStatus: 'idle',
            createdAt: now,
            updatedAt: now,
          },
        ],
      };
      return stageState;
    },
    uploadSceneBackground: async () => {
      calls.push('uploadBg');
      return stageState;
    },
    generateSceneAnchor: async (_sid, sceneId) => {
      calls.push(`generateAnchor:${sceneId}`);
      stageState = {
        ...stageState,
        scenes: stageState.scenes.map((sc) =>
          sc.id === sceneId
            ? { ...sc, anchorImageUrl: `/media/anchor-${sceneId}.png`, anchorSource: 'generated' }
            : sc
        ),
      };
      return stageState;
    },
    addClipFromTemplate: async (_sid, payload) => {
      clipCounter += 1;
      const cid = `clip-batch-${clipCounter}`;
      calls.push(
        `addClip:${payload.templateId}:${payload.sceneId}${payload.targetSceneId ? `->${payload.targetSceneId}` : ''}`
      );
      return { stage: stageState, clipId: cid };
    },
    uploadClipProduct: async (_sid, cid) => {
      calls.push(`uploadProduct:${cid}`);
      return stageState;
    },
    enqueueClips: async (stageId, clipIds, concurrency) => {
      enqueuedPayload = { stageId, clipIds, concurrency };
      calls.push(`enqueue:${clipIds.length}:c${concurrency}`);
      return { ok: true };
    },
  });

  assert.equal(out.didCreateStage, true);
  assert.equal(out.generatedAnchorCount, 2, '4 个模板覆盖 2 种景别，场景定妆照应去重仅生成 2 次');
  assert.equal(out.clipIds.length, 4);
  assert.deepEqual(enqueuedPayload, {
    stageId: 'stage-all-1',
    clipIds: ['clip-batch-1', 'clip-batch-2', 'clip-batch-3', 'clip-batch-4'],
    concurrency: 4,
  });
  assert.deepEqual(calls, [
    'createStage:desk-half:720p',
    'addScene:standing-full',
    'generateAnchor:scn-desk',
    'generateAnchor:scn-standing-full',
    'addClip:tpl-talk-15s:scn-desk',
    'uploadProduct:clip-batch-1',
    'addClip:tpl-heart:scn-desk',
    'addClip:tpl-full-turn:scn-standing-full',
    'addClip:tpl-trans-standup:scn-desk->scn-standing-full',
    'enqueue:4:c4',
  ]);

  // 验证已有成片模板识别
  const stageWithReady = makeStageFixture({ hasAnchor: true, hasVideo: true });
  const readyKeys = findReadyTemplateCommandKeys(stageWithReady);
  assert.equal(readyKeys.has('idle'), true);
  assert.equal(readyKeys.has('heart_gesture'), false);
});

test('极简页交互门禁：生成按钮不得因预览片 generating 锁死，且包含一键生成全部模板与队列面板', () => {
  const simpleCode = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src/components/StageSimpleGenerator.tsx'),
    'utf8'
  );
  const btnMatch = simpleCode.match(
    /className="btn-primary avs-simple-generate-btn"[\s\S]{0,400}data-testid="simple-generate-btn"/
  );
  assert.ok(btnMatch, '应存在主生成按钮 simple-generate-btn');
  assert.equal(
    btnMatch[0].includes("generationStatus === 'generating'"),
    false,
    '主生成按钮的 disabled 条件不应因预览片处于 generating 而锁死'
  );
  assert.equal(
    simpleCode.includes('data-testid="simple-generate-all-btn"'),
    true,
    '应提供一键生成全部模板入口按钮'
  );
  assert.equal(
    simpleCode.includes('data-testid="simple-render-queue"'),
    true,
    '应提供可视化并行渲染队列面板'
  );
});
