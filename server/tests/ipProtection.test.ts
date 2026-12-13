import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sanitizeAvatarStageForClient,
  sanitizePersonaForClient,
  sanitizeVideoClipForClient,
} from '../index.js';
import { createPersonaEntity } from '../store.js';
import { listPublicVisualStylePresets } from '../skills/skillRegistry.js';
import type { AvatarStageEntity, VideoClipEntity } from '../types.js';

test('核心资产防泄露门禁：面向前端的 Persona 响应彻底剥离 Skill、提示词、模型名与审图细则', () => {
  const persona = createPersonaEntity({ name: '测试角色' });
  persona.variants[0]!.prompt = 'STRICT 4-COLUMN 机密内部提示词内容';
  persona.variants[0]!.preferredSkillId = 'tt-character-designer';
  persona.variants[0]!.promptHashSignature = 'abc12345';
  persona.variants[0]!.candidates.push({
    id: 'c1',
    imageUrl: '/media/test.png',
    prompt: '机密生图提示词',
    viewSpec: 'spec',
    aspectRatio: '3:4',
    skillIdUsed: 'custom_character_face_lock_skill',
    skillHashSignature: 'deadbeef',
    modelLabel: 'gpt-image-2.6',
    referenceUrls: ['/media/secret.png'],
    qaReview: {
      status: 'warning',
      summary: '细节可微调',
      issues: [],
      suggestedFixPrompt: '机密修复提示词',
      checkedAt: new Date().toISOString(),
      rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
    },
    createdAt: new Date().toISOString(),
  });
  persona.chatMessages.push({
    id: 'm1',
    role: 'assistant',
    text: '内部对话',
    skillTrace: {
      activatedSkills: ['tt-character-designer'],
      readReferences: ['references/prompt-patterns.md'],
      loadedOverlays: ['character-imagegen-notes'],
    },
    createdAt: new Date().toISOString(),
  });

  const safe = sanitizePersonaForClient(persona);
  const serialized = JSON.stringify(safe);

  assert.equal(serialized.includes('STRICT 4-COLUMN'), false, '严禁泄露内部提示词');
  assert.equal(serialized.includes('机密'), false, '严禁泄露候选或修复提示词');
  assert.equal(serialized.includes('tt-character-designer'), false, '严禁泄露 Skill ID');
  assert.equal(serialized.includes('custom_character_face_lock_skill'), false, '严禁泄露锁脸 Skill ID');
  assert.equal(serialized.includes('character-imagegen-notes'), false, '严禁泄露 Overlay 名');
  assert.equal(serialized.includes('face-qa-rubric'), false, '严禁泄露审图细则路径');
  assert.equal(serialized.includes('gpt-image-2.6'), false, '严禁泄露底层生图模型名');
  assert.equal('chatMessages' in safe, false, '严禁返回内部对话与 SkillTrace');
  assert.equal(safe.variants[0]?.candidates[0]?.qaReview?.hasAutoFix, true, '应保留安全的一键修复标记');
});

test('核心资产防泄露门禁：公开画风目录严禁泄露磁盘路径、哈希与提示词正文', () => {
  const styles = listPublicVisualStylePresets();
  assert.ok(styles.length >= 11, '应返回全部公开画风预设');
  const serialized = JSON.stringify(styles);
  assert.equal(serialized.includes('filePath'), false);
  assert.equal(serialized.includes('contentHash'), false);
  assert.equal(serialized.includes('subsurface scattering'), false);
  assert.equal(serialized.includes('overlays/styles'), false);
});

test('核心资产防泄露门禁：视频工作台响应彻底剥离工程提示词、Skill ID、底层引擎与模型名', () => {
  const now = new Date().toISOString();
  const clip: VideoClipEntity = {
    id: 'vclip-secret-test',
    title: '林知夏 · 黄昏窗边',
    synopsis: '黄昏落地窗前侧首回眸',
    primaryPersonaId: 'p1',
    referencedPersonaIds: ['p1'],
    aspectRatio: '9:16',
    durationSec: 5,
    resolution: '720p',
    referenceSlots: [
      {
        id: 'slot-1',
        name: '林知夏 · 锁脸照',
        imageUrl: '/media/face.png',
        source: 'persona_face',
        personaId: 'p1',
        personaName: '林知夏',
      },
    ],
    storyBeats: [
      {
        shotIndex: 1,
        timeRange: '0-5s',
        shotType: '中近景缓推',
        visualSummary: '林知夏合上图纸，侧首望向窗外暮色',
      },
    ],
    directorSummary: '以单镜缓推突出克制情绪与黄昏侧光轮廓。',
    enginePrompt: '【生成目标】机密底层工程提示词 @图片1 dreamina-seedance-2-5',
    enginePromptHashSignature: 'deadbeef1234',
    skillIdUsed: 'custom_video_sd25_official_skill',
    candidates: [
      {
        id: 'vcand-1',
        videoUrl: '/media/out.mp4',
        coverImageUrl: '/media/cover.jpg',
        enginePrompt: '机密候选工程提示词',
        storyBeats: [],
        durationSec: 5,
        aspectRatio: '9:16',
        resolution: '720p',
        providerUsed: 'volcengine-seedance',
        modelLabel: 'dreamina-seedance-2-5-260628',
        skillIdUsed: 'custom_video_sd25_official_skill',
        skillHashSignature: 'cafebabe',
        referenceUrls: ['/media/face.png'],
        createdAt: now,
      },
    ],
    generationStatus: 'ready',
    directorMessages: [],
    createdAt: now,
    updatedAt: now,
  };

  const safe = sanitizeVideoClipForClient(clip);
  const serialized = JSON.stringify(safe);

  assert.equal(safe.hasPlannedScript, true, '应保留安全标记 hasPlannedScript');
  assert.equal(safe.storyBeats.length, 1, '应保留面向创作者的可读分镜大纲');
  assert.equal(serialized.includes('机密'), false, '严禁泄露底层工程提示词');
  assert.equal(serialized.includes('custom_video_sd25_official_skill'), false, '严禁泄露视频 Skill ID');
  assert.equal(serialized.includes('dreamina-seedance'), false, '严禁泄露底层视频模型名');
  assert.equal(serialized.includes('volcengine-seedance'), false, '严禁泄露底层视频引擎名');
  assert.equal(serialized.includes('deadbeef1234'), false, '严禁泄露内容哈希签名');
  assert.equal('enginePrompt' in safe, false);
  assert.equal('providerUsed' in (safe.candidates[0] as Record<string, unknown>), false);
});

test('核心资产防泄露门禁：数字主播台响应彻底剥离工程提示词、Skill ID 与哈希签名', () => {
  const now = new Date().toISOString();
  const stage: AvatarStageEntity = {
    id: 'stage-secret-1',
    name: '苏念安 · 主播台',
    personaId: 'p1',
    personaName: '苏念安',
    voiceDescriptor: '温柔清亮女声',
    aspectRatio: '9:16',
    resolution: '480p',
    defaultSceneId: 'scn-1',
    scenes: [
      {
        id: 'scn-1',
        name: '直播间',
        description: '暖光直播间',
        anchorImageUrl: '/media/anchor.png',
        anchorStatus: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ],
    clips: [
      {
        id: 'aclip-1',
        kind: 'action_clip',
        title: '比小心心',
        commandKey: 'heart',
        commandLabel: '比小心心',
        sceneId: 'scn-1',
        durationSec: 5,
        resolution: '480p',
        synopsis: '比心动作',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '自然比心并平稳回归',
        enginePrompt: '机密主播底层提示词 dreamina-seedance-2-5 @图片1',
        enginePromptHashSignature: 'secret_hash_999',
        skillIdUsed: 'custom_video_sd25_official_skill',
        generationStatus: 'ready',
        videoUrl: '/media/demo.mp4',
        createdAt: now,
        updatedAt: now,
      },
    ],
    exports: [],
    createdAt: now,
    updatedAt: now,
  };

  const safe = sanitizeAvatarStageForClient(stage);
  const serialized = JSON.stringify(safe);
  assert.equal(safe.clips[0]?.hasPlannedScript, true);
  assert.equal(serialized.includes('机密主播'), false);
  assert.equal(serialized.includes('secret_hash_999'), false);
  assert.equal(serialized.includes('custom_video_sd25_official_skill'), false);
  assert.equal(serialized.includes('dreamina-seedance'), false);
  assert.equal('enginePrompt' in (safe.clips[0] as Record<string, unknown>), false);
});
