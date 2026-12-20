import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { createPersonaEntity } from '../store.js';
import { buildCompositionPlan } from '../refine/compositionPlan.js';
import { buildDirectFaceBlendPrompt } from '../refine/directFaceBlend.js';
import {
  deleteVariantCandidate,
  isUploadedCandidate,
} from '../refine/variantCandidates.js';
import { prepareRefImageBuffer } from '../providers/imageProvider.js';

test('多槽位编排：生成 16:9 造型时自动挂载 3:4 锁脸母版为 <Picture 1>', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/linzhi-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;

  const plan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '按档案生成标准三视图',
  });

  assert.equal(plan.hasFaceLockSlot, true);
  assert.equal(plan.slots[0]?.role, 'face_lock_master');
  assert.equal(plan.slots[0]?.imageUrl, '/media/linzhi-face.png');
  assert.equal(plan.cropRightFaceUrls.size, 0, '3:4 竖版母版无需裁切右侧');
});

test('多槽位编排：整套换装自动丢弃旧三视图底图，仅保留 3:4 锁脸母版 + 外部服装参考图', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/linzhi-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  lookVar.committedImageUrl = '/media/linzhi-old-turnaround.png';

  const plan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '严格锁死五官和发型，将上下装穿搭替换为参考图中的黑色晚礼服',
    attachments: [
      {
        id: 'att-1',
        name: '黑色丝绒鱼尾晚礼服',
        imageUrl: '/yolioku-media/gown.webp',
        source: 'yolioku',
        partHint: 'outfit',
      },
    ],
  });

  assert.equal(plan.isFullOutfitSwap, true);
  assert.equal(plan.hasFaceLockSlot, true);
  assert.equal(plan.hasSelfBaseSlot, false, '整套换装必须丢弃旧三视图防止旧衣服串台');
  assert.deepEqual(
    plan.slots.map((s) => s.role),
    ['face_lock_master', 'external_outfit']
  );
});

test('多槽位编排：仅换发型时保留当前造型底图以锁住服饰不变', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/linzhi-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  lookVar.committedImageUrl = '/media/linzhi-old-turnaround.png';

  const plan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '保持衣服不变，只把发型换成参考图里的低盘发',
    attachments: [
      {
        id: 'att-hair',
        name: '新中式低盘发',
        imageUrl: '/yolioku-media/hair.webp',
        source: 'yolioku',
        partHint: 'hair',
      },
    ],
  });

  assert.equal(plan.isHairSwap, true);
  assert.equal(plan.isFullOutfitSwap, false);
  assert.equal(plan.hasSelfBaseSlot, true, '换发型需保留当前造型底图稳住原服装');
  assert.deepEqual(
    plan.slots.map((s) => s.role),
    ['face_lock_master', 'self_base', 'external_hair']
  );
});

test('多槽位编排：换头时绕过旧锁脸母版并保留当前底图服饰', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/linzhi-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  lookVar.committedImageUrl = '/media/linzhi-old-turnaround.png';

  const plan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '换头：保持当前服装与身材比例不变，将人物整个头部替换为参考图肖像',
    attachments: [
      {
        id: 'att-head',
        name: '马尾女孩',
        imageUrl: '/yolioku-media/idol.png',
        source: 'yolioku',
        partHint: 'face',
      },
    ],
  });

  assert.equal(plan.hasFaceLockSlot, false, '显式换头时不应再用旧锁脸母版干扰新头部');
  assert.equal(plan.hasSelfBaseSlot, true, '换头需保留当前造型底图稳住身体和衣服');
  assert.deepEqual(
    plan.slots.map((s) => s.role),
    ['self_base', 'external_face']
  );
});

test('多槽位编排：融脸同时挂载当前脸 + 第二张脸，且强制全新重绘低像素锁定防发糊', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/linzhi-face.png',
  });
  const faceVar = persona.variants.find((v) => v.isFaceLockMaster)!;

  const plan = buildCompositionPlan({
    persona,
    variant: faceVar,
    directorInstruction:
      '融脸（双脸融合·全新高清重绘）：将当前人物脸部与参考图「马尾女孩」均衡融合，重新生成一张高清新图',
    attachments: [
      {
        id: 'att-blend-2',
        name: '马尾女孩',
        imageUrl: '/yolioku-media/idol.png',
        source: 'yolioku',
        partHint: 'face',
      },
    ],
  });

  assert.equal(plan.isFaceBlend, true);
  assert.equal(plan.hasSelfBaseSlot, false, '融脸严禁把原图当作像素修改底图');
  assert.equal(plan.inputFidelity, 'low', '融脸应采用低像素锁定配合全新重绘指令避免发糊');
  assert.deepEqual(
    plan.slots.map((s) => s.role),
    ['blend_face_a', 'blend_face_b']
  );
  assert.deepEqual(plan.genRefUrls, ['/media/linzhi-face.png', '/yolioku-media/idol.png']);
  assert.equal(plan.faceBlendRatio, 'balanced');
  assert.equal(plan.faceCropModes.get('/media/linzhi-face.png'), 'studio_headshot');
  assert.equal(plan.faceCropModes.get('/yolioku-media/idol.png'), 'external_face');
});

test('多槽位编排：融脸 3:7 偏参考脸时自动将外部参考脸提前至 <Picture 1>', () => {
  const persona = createPersonaEntity({
    name: '盛晚晴',
    initialImageUrl: '/media/sheng-face.png',
  });
  const faceVar = persona.variants.find((v) => v.isFaceLockMaster)!;

  const planNewMore = buildCompositionPlan({
    persona,
    variant: faceVar,
    directorInstruction:
      '融脸（双脸融合·全新高清重绘）：将当前人物脸部与贴入的参考脸进行自然融脸，以参考脸为主（约 30% 当前脸 + 70% 参考脸）',
    attachments: [
      {
        id: 'att-ext',
        name: 'external.png',
        imageUrl: '/media/ext-face.png',
        source: 'upload',
        partHint: 'face',
      },
    ],
  });

  assert.equal(planNewMore.isFaceBlend, true);
  assert.equal(planNewMore.faceBlendRatio, 'new_more');
  assert.deepEqual(
    planNewMore.slots.map((s) => s.role),
    ['blend_face_b', 'blend_face_a']
  );
  assert.deepEqual(planNewMore.genRefUrls, ['/media/ext-face.png', '/media/sheng-face.png']);

  const planKeepMore = buildCompositionPlan({
    persona,
    variant: faceVar,
    directorInstruction:
      '融脸（双脸融合·全新高清重绘）：将当前人物脸部与贴入的参考脸进行自然融脸，以当前人物面孔为主（约 70% 当前脸 + 30% 参考脸）',
    attachments: [
      {
        id: 'att-ext',
        name: 'external.png',
        imageUrl: '/media/ext-face.png',
        source: 'upload',
        partHint: 'face',
      },
    ],
  });

  assert.equal(planKeepMore.faceBlendRatio, 'keep_more');
  assert.deepEqual(
    planKeepMore.slots.map((s) => s.role),
    ['blend_face_a', 'blend_face_b']
  );
});

test('0-LLM 融脸模板：从磁盘 Overlay 动态拼装且绝不泄露旧人设五官硬锁', () => {
  const persona = createPersonaEntity({
    name: '盛晚晴',
    initialImageUrl: '/media/sheng-face.png',
  });
  persona.profile.ageAndIdentity = '视觉年龄40岁，北京时尚主播';
  persona.profile.facialAndBodyAnchor = '偏长鹅蛋脸，左眼下有一颗细小浅褐痣，涂缎光砖红唇膏';
  persona.profile.hairstyleSummary = ['深栗棕色中长波浪发'];

  const res = buildDirectFaceBlendPrompt({
    persona,
    ratioMode: 'balanced',
    directorInstruction:
      '融脸（双脸融合·全新高清重绘）：将当前人物脸部与贴入的参考脸进行自然融脸，两张脸均衡融合（约 50% 当前脸 + 50% 参考脸）；补充要求：气质更柔和一点',
  });

  assert.ok(res, '应成功加载磁盘 character-face-blend.md 模板');
  assert.equal(res.prompt.includes('<Picture 1>'), true);
  assert.equal(res.prompt.includes('<Picture 2>'), true);
  assert.equal(res.prompt.includes('50%'), true);
  assert.equal(res.prompt.includes('深栗棕色中长波浪发'), true, '应保留发型大类延续');
  assert.equal(res.prompt.includes('气质更柔和一点'), true, '应保留用户补充要求');
  assert.equal(res.prompt.includes('细小浅褐痣'), false, '严禁把旧脸五官锚点塞进融脸提示词覆盖参考图');
  assert.equal(res.prompt.includes('视觉年龄40岁'), false, '严禁把旧年龄硬锁塞进融脸提示词');
  assert.equal(res.trace.activatedSkills[0], 'direct-face-blend');
});

test('融脸预处理：studio_headshot 与 external_face 均统一裁切规范为 512×512 等大纯面部参考', async () => {
  const studioBuf = await sharp({
    create: { width: 1152, height: 1536, channels: 3, background: { r: 190, g: 192, b: 196 } },
  })
    .png()
    .toBuffer();
  const smallExtBuf = await sharp({
    create: { width: 280, height: 345, channels: 3, background: { r: 220, g: 200, b: 190 } },
  })
    .png()
    .toBuffer();
  const tallExtBuf = await sharp({
    create: { width: 600, height: 1200, channels: 3, background: { r: 180, g: 170, b: 165 } },
  })
    .png()
    .toBuffer();

  const prepStudio = await prepareRefImageBuffer(studioBuf, { faceCropMode: 'studio_headshot' });
  const prepSmall = await prepareRefImageBuffer(smallExtBuf, { faceCropMode: 'external_face' });
  const prepTall = await prepareRefImageBuffer(tallExtBuf, { faceCropMode: 'external_face' });

  const mStudio = await sharp(prepStudio.buffer).metadata();
  const mSmall = await sharp(prepSmall.buffer).metadata();
  const mTall = await sharp(prepTall.buffer).metadata();

  assert.equal(mStudio.width, 512);
  assert.equal(mStudio.height, 512);
  assert.equal(mSmall.width, 512);
  assert.equal(mSmall.height, 512);
  assert.equal(mTall.width, 512);
  assert.equal(mTall.height, 512);
});

test('撤销/删除唯一上传底图：清空定稿状态、复位 idle 并保留锁脸封面', () => {
  const persona = createPersonaEntity({
    name: '盛晚晴',
    initialImageUrl: '/media/sheng-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  const now = new Date().toISOString();
  lookVar.candidates.unshift({
    id: 'cand-up-abc123',
    imageUrl: '/media/upload-pink-ref.jpg',
    prompt: '',
    viewSpec: lookVar.viewSpec,
    aspectRatio: lookVar.aspectRatio,
    skillIdUsed: lookVar.preferredSkillId,
    skillHashSignature: '',
    modelLabel: 'upload',
    referenceUrls: [],
    createdAt: now,
  });
  lookVar.committedCandidateId = 'cand-up-abc123';
  lookVar.committedImageUrl = '/media/upload-pink-ref.jpg';
  lookVar.generationStatus = 'ready';

  assert.equal(isUploadedCandidate(lookVar.candidates[0]!), true);

  const removed = deleteVariantCandidate(persona, lookVar.id, 'cand-up-abc123');
  assert.ok(removed, '应允许删除唯一的上传候选图');
  assert.equal(lookVar.candidates.length, 0);
  assert.equal(lookVar.committedCandidateId, undefined);
  assert.equal(lookVar.committedImageUrl, undefined);
  assert.equal(lookVar.generationStatus, 'idle');
  assert.equal(persona.coverImageUrl, '/media/sheng-face.png', '人物封面应保持锁脸母版');

  // 若人物封面恰好指向被删图（如删除了未设锁脸时的唯一图），也应自动回退
  persona.coverImageUrl = '/media/only-turnaround.png';
  lookVar.candidates.push({
    id: 'cand-gen-1',
    imageUrl: '/media/only-turnaround.png',
    prompt: 'test',
    viewSpec: lookVar.viewSpec,
    aspectRatio: lookVar.aspectRatio,
    skillIdUsed: lookVar.preferredSkillId,
    skillHashSignature: 'h1',
    modelLabel: 'gemini',
    referenceUrls: [],
    createdAt: now,
  });
  lookVar.committedCandidateId = 'cand-gen-1';
  lookVar.committedImageUrl = '/media/only-turnaround.png';
  assert.equal(isUploadedCandidate(lookVar.candidates[0]!), false);

  deleteVariantCandidate(persona, lookVar.id, 'cand-gen-1');
  assert.equal(persona.coverImageUrl, '/media/sheng-face.png', '封面应回退至锁脸母版');
});

test('多槽位编排：标准定妆照空态上传造型参考图时，<Picture 1> 锁脸 + <Picture 2> 作为造型风格参考', () => {
  const persona = createPersonaEntity({
    name: '盛晚晴',
    initialImageUrl: '/media/sheng-face.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;

  const plan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction:
      '参考所附图片的穿搭造型、配饰发型与整体风格，基于人物锁脸母版全新生成完整标准定妆照',
    attachments: [
      {
        id: 'ref-from-upload-1',
        name: '标准定妆照参考图',
        imageUrl: '/media/upload-pink-ref.jpg',
        source: 'upload',
      },
    ],
    discardSelfBase: true,
  });

  assert.equal(plan.hasFaceLockSlot, true);
  assert.equal(plan.hasSelfBaseSlot, false);
  assert.deepEqual(
    plan.slots.map((s) => s.role),
    ['face_lock_master', 'external_general']
  );
  assert.deepEqual(plan.genRefUrls, ['/media/sheng-face.png', '/media/upload-pink-ref.jpg']);
  assert.match(plan.slots[1]?.descriptionForLlm || '', /造型参考图/);
});
