import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POSES_PUBLIC_DIR, POSE_LIBRARY_DIR } from '../paths.js';
import {
  computePhotoShootContentSignature,
  computeSkillAndOverlayContentSignature,
  getPoseLibraryCatalogForClient,
  getPoseLibraryItemById,
  loadPoseLibraryItems,
  scanAllSkills,
} from '../skills/skillRegistry.js';
import {
  loadImageUrlAsBuffer,
  resolvePoseImagePath,
} from '../providers/imageProvider.js';
import { resolveLocalMediaFilePath } from '../video/mediaPipeline.js';
import {
  buildPhotoShootDirectorContext,
  buildPhotoShootReferenceSlots,
  enforcePhotoShootSlotCap,
} from '../agents/photoShootAgent.js';
import { buildCompositionPlan } from '../refine/compositionPlan.js';
import type { PersonaEntity, PersonaVariant } from '../types.js';

function makeMockPersona(): PersonaEntity {
  const now = new Date().toISOString();
  const faceVariant: PersonaVariant = {
    id: 'var-face',
    personaId: 'persona-pose-test',
    name: '锁脸母版',
    variantLabel: '3:4 锁脸正面母版',
    contextNote: '',
    characterStandard: 'tt-face-master',
    aspectRatio: '3:4',
    viewSpec: '3:4 单人正面肖像',
    preferredSkillId: 'custom_character_face_lock_skill',
    isFaceLockMaster: true,
    prompt: '',
    generationStatus: 'idle',
    committedImageUrl: '/lookbook/cafe-terrace.jpg',
    candidates: [],
    createdAt: now,
    updatedAt: now,
  };
  const lookVariant: PersonaVariant = {
    id: 'var-look',
    personaId: 'persona-pose-test',
    name: '日常定妆',
    variantLabel: '标准定妆照',
    contextNote: '',
    characterStandard: 'model-gray-9head',
    aspectRatio: '16:9',
    viewSpec: '16:9 三视图',
    preferredSkillId: 'tt-character-designer',
    isFaceLockMaster: false,
    prompt: '',
    generationStatus: 'idle',
    committedImageUrl: '/lookbook/paris-street-style.jpg',
    candidates: [],
    createdAt: now,
    updatedAt: now,
  };
  return {
    id: 'persona-pose-test',
    name: '林夏',
    tagline: '都市极简穿搭主理人',
    roleBadge: '时尚博主',
    faceLockVariantId: 'var-face',
    profile: {
      gender: 'female',
      archetype: '松弛法式感',
      countryAndEthnicity: '中国东亚女性',
      ageAndIdentity: '25岁时尚博主',
      backgroundAndOrigin: '上海',
      personalityAndTension: '松弛自然',
      temperamentAndAppeal: '清冷温柔',
      facialAndBodyAnchor: '鹅蛋脸',
      hairstyleSummary: ['深棕色微卷长发'],
      outfitSummary: ['米色风衣'],
      colorPaletteNotes: '低饱和暖灰',
      tags: ['穿搭', '生活'],
    },
    variants: [faceVariant, lookVariant],
    chatMessages: [],
    createdAt: now,
    updatedAt: now,
  };
}

test('姿势库 1：首批 48 张姿势卡与白底 3D 灰模 WebP 完整存在，且不污染角色 Skill 目录', () => {
  const items = loadPoseLibraryItems();
  assert.equal(items.length, 48, `应加载全部 48 张精选姿势卡，实际 ${items.length}`);
  assert.equal(
    scanAllSkills().some((s) => s.id === 'pose-library'),
    false,
    'pose-library 不应被误识别为角色 Skill 包'
  );

  const catIds = new Set(items.map((i) => i.category));
  assert.equal(catIds.size, 8, '应覆盖 8 大姿势分类');

  for (const item of items) {
    assert.ok(item.imageUrl.startsWith('/poses/'), `${item.id} 应指向 /poses/`);
    const absPath = resolvePoseImagePath(item.imageUrl);
    assert.ok(absPath && fs.existsSync(absPath), `缺少姿势图文件: ${item.imageUrl}`);
    const stat = fs.statSync(absPath);
    assert.ok(stat.size > 4000, `姿势图文件过小 (${stat.size}B): ${item.imageUrl}`);
  }

  const clientCatalog = getPoseLibraryCatalogForClient({ scope: 'photo-shoot' });
  assert.ok(clientCatalog.items.length >= 40);
  assert.ok(clientCatalog.categories.length >= 6);
  const firstClient = clientCatalog.items[0] as unknown as Record<string, unknown>;
  assert.equal('filePath' in firstClient, false, '返回前端必须剥离 filePath');
  assert.equal('contentHash' in firstClient, false, '返回前端必须剥离 contentHash');
});

test('姿势库 2：零文件名白名单热插拔与 .md 内容哈希联动', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-pose-hotplug-'));
  const tmpOverlayDir = path.join(tmpDir, 'overlays');
  fs.mkdirSync(tmpOverlayDir, { recursive: true });
  try {
    const poseFile = path.join(tmpDir, 'custom-cool-pose.md');
    fs.writeFileSync(
      poseFile,
      `---
id: custom-cool-pose
title: 测试热插拔酷飒站姿
category: fashion
framing: full-body
imageUrl: /poses/fashion-hand-hip-stride-mannequin-front.webp
tags: ["测试", "酷飒"]
applicableScopes: ["photo-shoot", "persona"]
order: 1
enabled: true
---

初始姿势说明
`,
      'utf8'
    );

    const ovPhotoFile = path.join(tmpOverlayDir, 'pose-reference-guidance.md');
    fs.writeFileSync(
      ovPhotoFile,
      `---
id: pose-reference-guidance
name: 姿势控制规范
stage: photo-shoot
scope: pose-guidance
appliesTo: ["*"]
enabled: true
---
初始规则 v1
`,
      'utf8'
    );

    const ovCharFile = path.join(tmpOverlayDir, 'character-pose-swap.md');
    fs.writeFileSync(
      ovCharFile,
      `---
id: character-pose-swap
name: 定妆换姿势规范
stage: character
scope: pose
appliesTo: ["*"]
enabled: true
---
初始定妆换姿 v1
`,
      'utf8'
    );

    const discovered = loadPoseLibraryItems(tmpDir);
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0]?.id, 'custom-cool-pose');
    assert.ok(getPoseLibraryItemById('custom-cool-pose', tmpDir));

    const photoSigBefore = computePhotoShootContentSignature({
      hasPoseReference: true,
      poseRefId: 'custom-cool-pose',
      poseLibraryDir: tmpDir,
      overlayDir: tmpOverlayDir,
    });
    const charSigBefore = computeSkillAndOverlayContentSignature('tt-character-designer', {
      includePoseOverlay: true,
      poseRefId: 'custom-cool-pose',
      poseLibraryDir: tmpDir,
      overlayDir: tmpOverlayDir,
    });

    // 修改姿势卡正文必须刷新签名
    fs.writeFileSync(
      poseFile,
      fs.readFileSync(poseFile, 'utf8').replace('初始姿势说明', '更新后的姿势说明 v2'),
      'utf8'
    );
    const photoSigAfterPose = computePhotoShootContentSignature({
      hasPoseReference: true,
      poseRefId: 'custom-cool-pose',
      poseLibraryDir: tmpDir,
      overlayDir: tmpOverlayDir,
    });
    const charSigAfterPose = computeSkillAndOverlayContentSignature('tt-character-designer', {
      includePoseOverlay: true,
      poseRefId: 'custom-cool-pose',
      poseLibraryDir: tmpDir,
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(photoSigBefore, photoSigAfterPose, '姿势卡 .md 修改必须触发写真内容哈希变更');
    assert.notEqual(charSigBefore, charSigAfterPose, '姿势卡 .md 修改必须触发定妆内容哈希变更');

    // 修改外带 Overlay 必须刷新签名
    fs.writeFileSync(
      ovPhotoFile,
      fs.readFileSync(ovPhotoFile, 'utf8').replace('初始规则 v1', '升级规则 v2'),
      'utf8'
    );
    const photoSigAfterOverlay = computePhotoShootContentSignature({
      hasPoseReference: true,
      poseRefId: 'custom-cool-pose',
      poseLibraryDir: tmpDir,
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(photoSigAfterPose, photoSigAfterOverlay, 'pose-reference-guidance.md 修改必须刷新签名');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('姿势库 3：/poses/ 本地安全路径解析、越权拦截与 Buffer 直接加载', async () => {
  const sampleUrl = '/poses/everyday-window-chin-rest-mannequin-front.webp';
  const expectedPath = path.join(POSES_PUBLIC_DIR, 'everyday-window-chin-rest-mannequin-front.webp');

  assert.equal(resolvePoseImagePath(sampleUrl), expectedPath);
  assert.equal(resolvePoseImagePath(`${sampleUrl}?v=2`), expectedPath);
  assert.equal(resolveLocalMediaFilePath(sampleUrl), expectedPath);

  const badInputs = [
    '/poses/../package.json',
    '/poses/../../etc/passwd',
    '/poses/%2e%2e%2fpackage.json',
    '/poses/subdir/test.webp',
    '/poses/..\\package.json',
    '/poses/.env',
    '/poses/',
  ];
  for (const bad of badInputs) {
    assert.equal(resolvePoseImagePath(bad), null, `应严格拦截非法路径: ${bad}`);
  }

  const buf = await loadImageUrlAsBuffer(sampleUrl);
  assert.ok(buf && buf.byteLength > 4000, '应能直接从磁盘加载 /poses/ WebP Buffer');
});

test('姿势库 4：场景写真 pose_ref 槽位编排与 pose-guidance Overlay 自动加载', () => {
  const persona = makeMockPersona();
  const pose = getPoseLibraryItemById('fashion-over-shoulder-glance');
  assert.ok(pose);

  const slots = buildPhotoShootReferenceSlots({
    persona,
    poseRefImageUrl: pose.imageUrl,
    poseRefTitle: pose.title,
    poseRefDescription: pose.description,
    styleReferenceImageUrl: '/lookbook/cafe-terrace.jpg',
    productImageUrl: '/lookbook/cafe-latte-hands.jpg',
    productName: '冰拿铁',
  });

  const poseSlot = slots.find((s) => s.kind === 'pose_ref');
  assert.ok(poseSlot, '应注入 pose_ref 槽位');
  assert.equal(poseSlot.imageUrl, pose.imageUrl);

  // 槽位裁剪时 pose_ref 优先级应高于 style_ref
  const capped = enforcePhotoShootSlotCap(slots, 3);
  assert.equal(capped.some((s) => s.kind === 'face_lock'), true);
  assert.equal(capped.some((s) => s.kind === 'product'), true);
  assert.equal(capped.some((s) => s.kind === 'pose_ref'), true);

  const ctx = buildPhotoShootDirectorContext({
    persona,
    aspectRatio: '3:4',
    customPromptNote: '傍晚街角暖灯氛围感漫步',
    slots,
  });
  assert.equal(
    ctx.loadedOverlays.includes('pose-reference-guidance'),
    true,
    '挂载 pose_ref 后必须自动加载磁盘 pose-reference-guidance.md'
  );
});

test('姿势库 5：定妆锚点换姿势编排保留锁脸母版与当前穿搭底图，并置低底图锁', () => {
  const persona = makeMockPersona();
  const lookVariant = persona.variants[1]!;
  const pose = getPoseLibraryItemById('standing-commercial-30deg');
  assert.ok(pose);

  const plan = buildCompositionPlan({
    persona,
    variant: lookVariant,
    directorInstruction: `换姿势：按参考姿势图「${pose.title}」重绘`,
    attachments: [
      {
        id: 'att-pose-1',
        name: pose.title,
        imageUrl: pose.imageUrl,
        source: 'yolioku',
        partHint: 'pose',
      },
    ],
  });

  assert.equal(plan.isPoseSwap, true);
  assert.equal(plan.isFullOutfitSwap, false, '换姿势不应误判为整套换装而丢弃穿搭底图');
  assert.equal(plan.hasFaceLockSlot, true);
  assert.equal(plan.hasSelfBaseSlot, true);
  assert.equal(
    plan.slots.some((s) => s.role === 'external_pose' && s.imageUrl === pose.imageUrl),
    true
  );
  assert.equal(plan.inputFidelity, 'low', '换姿势必须将 inputFidelity 置为 low 以破除旧站姿锁');
  assert.ok(fs.existsSync(POSE_LIBRARY_DIR));
});
