import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PROJECT_ROOT } from '../paths.js';
import type {
  AvatarStageEntity,
  IpPhotoShootEntity,
  IpPostEntity,
  PersonaEntity,
  VideoClipEntity,
} from '../../src/types.js';
import {
  SIDEBAR_WORKSHOP_GROUPS,
  countWorkspaceItemsForPersona,
  doesVideoClipMatchPersona,
  filterPersonasByQuery,
  getPersonaAvatarUrl,
  getPersonaRoleSummary,
  isPersonaFaceLocked,
  resolvePersonaSwitchOutcome,
} from '../../src/utils/personaWorkspace.js';

function makePersonaFixture(opts: {
  id: string;
  name: string;
  faceLocked?: boolean;
  niche?: string;
  identitySource?: 'virtual_ip' | 'real_twin';
}): PersonaEntity {
  const now = new Date().toISOString();
  return {
    id: opts.id,
    name: opts.name,
    tagline: `${opts.name}的主页签名`,
    roleBadge: '原创人物',
    coverImageUrl: `/media/${opts.id}-cover.png`,
    faceLockVariantId: `${opts.id}-face`,
    profile: {
      archetype: '时尚博主',
      gender: 'female',
      ageAndIdentity: '25岁',
      countryAndEthnicity: '中国',
      backgroundAndOrigin: '上海',
      personalityAndTension: '松弛干练',
      temperamentAndAppeal: '自然高级',
      facialAndBodyAnchor: '鹅蛋脸',
      hairstyleSummary: ['黑长直'],
      outfitSummary: ['简约风衣'],
      tags: ['生活', opts.niche || '穿搭'],
      ipStrategy: {
        identitySource: opts.identitySource || 'virtual_ip',
        bioOneLiner: '',
        niche: opts.niche || '',
        targetAudience: '',
        voiceTone: '',
        catchphrases: [],
        contentPillars: [],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: [],
      },
    },
    variants: [
      {
        id: `${opts.id}-face`,
        personaId: opts.id,
        name: '锁脸母版',
        variantLabel: '正面锁脸',
        isFaceLockMaster: true,
        characterStandard: 'tt-face-master',
        aspectRatio: '1:1',
        viewSpec: 'front',
        committedImageUrl: opts.faceLocked ? `/media/${opts.id}-face.png` : undefined,
        candidates: [],
        generationStatus: opts.faceLocked ? 'ready' : 'idle',
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function makeStage(id: string, personaId: string): AvatarStageEntity {
  const now = new Date().toISOString();
  return {
    id,
    name: `主播台 ${id}`,
    personaId,
    personaName: personaId,
    voiceDescriptor: '自然女声',
    aspectRatio: '9:16',
    resolution: '480p',
    defaultSceneId: 's1',
    scenes: [],
    clips: [],
    exports: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeVideoClip(
  id: string,
  primaryPersonaId?: string,
  referencedPersonaIds: string[] = []
): VideoClipEntity {
  const now = new Date().toISOString();
  return {
    id,
    title: `视频 ${id}`,
    synopsis: '',
    primaryPersonaId,
    referencedPersonaIds,
    aspectRatio: '9:16',
    durationSec: 5,
    resolution: '480p',
    referenceSlots: [],
    storyBeats: [],
    directorSummary: '',
    directorMessages: [],
    hasPlannedScript: false,
    candidates: [],
    generationStatus: 'idle',
    createdAt: now,
    updatedAt: now,
  };
}

test('切换数字人时永远停留在当前工坊，不再踢回 IP 档案室，并自动对齐主播台与视频', () => {
  const stages = [makeStage('st-a', 'p-a'), makeStage('st-b', 'p-b')];
  const clips = [
    makeVideoClip('clip-a', 'p-a', ['p-a']),
    makeVideoClip('clip-b', 'p-b', ['p-b']),
  ];

  for (const mode of [
    'ip-home',
    'persona',
    'photo-shoot',
    'post-studio',
    'video',
    'avatar-stage',
    'asset-hub',
  ] as const) {
    const out = resolvePersonaSwitchOutcome({
      currentWorkspaceMode: mode,
      targetPersonaId: 'p-b',
      avatarStages: stages,
      videoClips: clips,
    });
    assert.equal(out.nextWorkspaceMode, mode, `工坊 ${mode} 切人后应留在原工坊`);
    assert.equal(out.nextPersonaId, 'p-b');
    assert.equal(out.matchedStageId, 'st-b');
    assert.equal(out.matchedClipId, 'clip-b');
  }
});

test('侧边栏角标统计统一按当前数字人口径汇总', () => {
  const now = new Date().toISOString();
  const shoots: IpPhotoShootEntity[] = [
    {
      id: 'sh-1',
      personaId: 'p-a',
      personaName: 'A',
      title: '写真1',
      sceneId: 's1',
      sceneName: '咖啡馆',
      aspectRatio: '3:4',
      candidates: [],
      generationStatus: 'ready',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sh-2',
      personaId: 'p-b',
      personaName: 'B',
      title: '写真2',
      sceneId: 's1',
      sceneName: '街拍',
      aspectRatio: '3:4',
      candidates: [],
      generationStatus: 'ready',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const posts: IpPostEntity[] = [
    {
      id: 'post-1',
      personaId: 'p-a',
      personaName: 'A',
      platformId: 'xiaohongshu',
      platformName: '小红书',
      aspectRatio: '3:4',
      topic: '穿搭',
      title: '秋季穿搭',
      titleOptions: [],
      body: '正文',
      hashtags: [],
      spokenScript: '',
      slides: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
  const clips = [
    makeVideoClip('clip-1', 'p-a', ['p-a']),
    makeVideoClip('clip-2', 'p-b', ['p-b', 'p-a']),
    makeVideoClip('clip-3', 'p-b', ['p-b']),
  ];
  const stages = [makeStage('st-1', 'p-a'), makeStage('st-2', 'p-b')];

  const countsA = countWorkspaceItemsForPersona({
    personaId: 'p-a',
    photoShoots: shoots,
    ipPosts: posts,
    videoClips: clips,
    avatarStages: stages,
  });
  assert.deepEqual(countsA, {
    photoShoot: 1,
    postStudio: 1,
    video: 2, // clip-1 (主人物) + clip-2 (同框引用)
    avatarStage: 1,
  });

  assert.equal(doesVideoClipMatchPersona(clips[2]!, 'p-a'), false);
  assert.equal(doesVideoClipMatchPersona(clips[1]!, 'p-a'), true);
});

test('数字人头像、锁脸状态、角色摘要与搜索过滤逻辑', () => {
  const lockedTwin = makePersonaFixture({
    id: 'p-1',
    name: '绯月绫',
    faceLocked: true,
    identitySource: 'real_twin',
    niche: '职场穿搭',
  });
  const unlockedVirtual = makePersonaFixture({
    id: 'p-2',
    name: '林知夏',
    faceLocked: false,
    identitySource: 'virtual_ip',
    niche: '咖啡探店',
  });

  assert.equal(isPersonaFaceLocked(lockedTwin), true);
  assert.equal(isPersonaFaceLocked(unlockedVirtual), false);
  assert.equal(getPersonaAvatarUrl(lockedTwin), '/media/p-1-face.png');
  assert.equal(getPersonaAvatarUrl(unlockedVirtual), '/media/p-2-cover.png');
  assert.equal(getPersonaRoleSummary(lockedTwin), '真人分身 · 职场穿搭');
  assert.equal(getPersonaRoleSummary(unlockedVirtual), '虚拟 IP · 咖啡探店');

  const hitByName = filterPersonasByQuery([lockedTwin, unlockedVirtual], '绯月');
  assert.deepEqual(hitByName.map((p) => p.id), ['p-1']);
  const hitByNiche = filterPersonasByQuery([lockedTwin, unlockedVirtual], '咖啡');
  assert.deepEqual(hitByNiche.map((p) => p.id), ['p-2']);
});

test('静态源码门禁：各工坊接入可交互数字人切换器且无踢回首页或过期「人物资产」文案', () => {
  const readSrc = (rel: string) => fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf8');

  const appSrc = readSrc('src/App.tsx');
  assert.match(appSrc, /sidebar-persona-switcher/);
  assert.match(appSrc, /persona-stage-switcher/);
  assert.doesNotMatch(appSrc, /if \(isGlobalWorkspace\) setWorkspaceMode\('ip-home'\)/);

  // 所有主要工坊都必须使用交互式 PersonaSwitcher，不得退回静态不可点 <span className="ps-ip-pill">
  for (const rel of [
    'src/components/PhotoShootView.tsx',
    'src/components/PostStudioView.tsx',
    'src/components/AssetHubView.tsx',
    'src/components/IpHomeView.tsx',
    'src/components/StageSimpleGenerator.tsx',
    'src/components/VideoWorkbenchView.tsx',
  ]) {
    const src = readSrc(rel);
    assert.match(src, /<PersonaSwitcher\b/, `${rel} 应使用可交互的 PersonaSwitcher`);
    assert.doesNotMatch(src, /<span className="ps-ip-pill">/, `${rel} 不应残留静态不可点胶囊`);
  }

  // 全站不应残留过期术语「人物资产」
  for (const rel of [
    'src/components/AvatarStageView.tsx',
    'src/components/StageSimpleGenerator.tsx',
    'src/components/StageStepAnchorSetup.tsx',
  ]) {
    assert.doesNotMatch(readSrc(rel), /人物资产/, `${rel} 不应残留过期文案「人物资产」`);
  }

  // 侧边栏分组完整覆盖全部 7 个工坊入口
  const allModes = SIDEBAR_WORKSHOP_GROUPS.flatMap((g) => g.modes);
  assert.deepEqual(allModes.sort(), [
    'asset-hub',
    'avatar-stage',
    'ip-home',
    'persona',
    'photo-shoot',
    'post-studio',
    'video',
  ]);
});
