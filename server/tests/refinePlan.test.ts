import assert from 'node:assert/strict';
import test from 'node:test';
import { createPersonaEntity } from '../store.js';
import { buildCompositionPlan } from '../refine/compositionPlan.js';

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
});
