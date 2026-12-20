import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeBodyProfileSignature,
  formatBodyProfileSummary,
  hasConfiguredBodyProfile,
  normalizeBodyProfile,
} from '../bodyProfile.js';
import { buildCompositionPlan } from '../refine/compositionPlan.js';
import {
  computeSkillAndOverlayContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  buildPersonaExportMarkdown,
  createPersonaEntity,
  loadStore,
  mutateStore,
} from '../store.js';
import { app } from '../index.js';
import { buildPhotoShootDirectorContext } from '../agents/photoShootAgent.js';

test('身材档案默认零侵入：空值或默认选项归一化为 undefined，常规 generation 阶段不加载身材 Overlay', () => {
  assert.equal(normalizeBodyProfile(undefined), undefined);
  assert.equal(normalizeBodyProfile({}), undefined);
  assert.equal(
    normalizeBodyProfile({ garmentFit: 'as_outfit', detailsNote: '   ' }),
    undefined
  );
  assert.equal(hasConfiguredBodyProfile({}), false);
  assert.equal(computeBodyProfileSignature({}), '');

  const genOverlays = scanDiskOverlays({
    stage: 'character',
    skillId: 'tt-character-designer',
    scopes: ['generation'],
  });
  assert.equal(
    genOverlays.some((o) => o.id === 'character-body-proportions'),
    false,
    '未启用身材定制时，默认 generation 不应加载身材 Overlay 以保证零额外开销'
  );

  const bodyOverlays = scanDiskOverlays({
    stage: 'character',
    skillId: 'tt-character-designer',
    scopes: ['body_profile'],
  });
  assert.equal(
    bodyOverlays.some((o) => o.id === 'character-body-proportions'),
    true,
    '启用 body_profile scope 时必须自动从磁盘发现 character-body-proportions.md'
  );

  const qaOverlays = scanDiskOverlays({
    stage: 'character',
    scopes: ['body_qa'],
  });
  assert.equal(
    qaOverlays.some((o) => o.id === 'character-body-proportions'),
    true,
    '启用 body_qa scope 时必须自动从磁盘发现身材审图规范'
  );
});

test('身材档案局部勾选与性别适配格式化', () => {
  const partial = normalizeBodyProfile({
    upperVolume: 'prominent',
    lowerCurve: 'curvy_hip',
    garmentFit: 'tailored_contour',
  });
  assert.deepEqual(partial, {
    upperVolume: 'prominent',
    lowerCurve: 'curvy_hip',
    garmentFit: 'tailored_contour',
  });
  assert.equal(hasConfiguredBodyProfile(partial), true);

  const femaleSummary = formatBodyProfileSummary(partial, 'female');
  assert.match(femaleSummary, /上围饱满突显/);
  assert.match(femaleSummary, /饱满圆润腰臀/);
  assert.match(femaleSummary, /略修身剪裁/);

  const maleSummary = formatBodyProfileSummary({ upperVolume: 'prominent' }, 'male');
  assert.match(maleSummary, /宽厚倒三角胸肩体量/);
});

test('内容哈希与缓存失效：身材字段变更与磁盘 Overlay .md 编辑均触发签名变化', () => {
  const sigDefault = computeSkillAndOverlayContentSignature('tt-character-designer', {
    stylePresetId: 'realistic-film',
  });
  const sigFull = computeSkillAndOverlayContentSignature('tt-character-designer', {
    stylePresetId: 'realistic-film',
    includeBodyOverlay: true,
    bodyProfileSignature: computeBodyProfileSignature({ upperVolume: 'full' }),
  });
  const sigProminent = computeSkillAndOverlayContentSignature('tt-character-designer', {
    stylePresetId: 'realistic-film',
    includeBodyOverlay: true,
    bodyProfileSignature: computeBodyProfileSignature({ upperVolume: 'prominent' }),
  });

  assert.notEqual(sigDefault, sigFull, '启用身材档案后内容签名必须与默认不同');
  assert.notEqual(sigFull, sigProminent, '修改身材选项档位后内容签名必须立即变化');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-body-ov-'));
  try {
    const ovPath = path.join(tmpDir, 'character-body-proportions.md');
    fs.writeFileSync(
      ovPath,
      '---\nid: character-body-proportions\nname: 身材外带规范\nstage: character\nscope: ["body_profile", "body_qa"]\nappliesTo: ["*"]\nenabled: true\n---\n版本 v1 规则',
      'utf8'
    );
    const hashV1 = computeSkillAndOverlayContentSignature('tt-character-designer', {
      overlayDir: tmpDir,
      includeBodyOverlay: true,
      bodyProfileSignature: computeBodyProfileSignature({ lowerCurve: 'curvy_hip' }),
    });
    fs.writeFileSync(
      ovPath,
      '---\nid: character-body-proportions\nname: 身材外带规范\nstage: character\nscope: ["body_profile", "body_qa"]\nappliesTo: ["*"]\nenabled: true\n---\n版本 v2 曲线规则更新',
      'utf8'
    );
    const hashV2 = computeSkillAndOverlayContentSignature('tt-character-designer', {
      overlayDir: tmpDir,
      includeBodyOverlay: true,
      bodyProfileSignature: computeBodyProfileSignature({ lowerCurve: 'curvy_hip' }),
    });
    assert.notEqual(hashV1, hashV2, '编辑身材 Overlay .md 必须立即触发签名变更');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('精修槽位编排：换装锁身材 + 身材微调解锁底图体量 + 身材参考图识别', () => {
  const persona = createPersonaEntity({
    name: '林绯',
    profile: {
      gender: 'female',
      bodyProfile: {
        heightRatio: 'tall_slender',
        upperVolume: 'prominent',
        lowerCurve: 'curvy_hip',
      },
    },
  });
  const faceVar = persona.variants.find((v) => v.isFaceLockMaster)!;
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  faceVar.committedImageUrl = '/media/face-master.png';
  lookVar.committedImageUrl = '/media/look-v1.png';

  // 1) 换衣服时，外部服装参考槽位应明确排除原模特偏瘦身材并保留角色身材
  const outfitSwapPlan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '换衣服：替换为参考图连衣裙',
    attachments: [
      {
        id: 'att-dress',
        name: '高定礼服',
        imageUrl: '/media/ref-dress.png',
        source: 'upload',
        partHint: 'outfit',
      },
    ],
  });
  assert.equal(outfitSwapPlan.isFullOutfitSwap, true);
  const outfitSlot = outfitSwapPlan.slots.find((s) => s.role === 'external_outfit');
  assert.ok(outfitSlot);
  assert.match(outfitSlot.descriptionForLlm, /完整保留本角色已设定的身材比例与曲线体量/);

  // 2) 纯文字调整身材时，isBodyAdjust=true，允许重塑旧底图体量且保真度降为 low
  const bodyTweakPlan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '胸再丰满一点，臀线更饱满翘一点，侧面立体一些',
  });
  assert.equal(bodyTweakPlan.isBodyAdjust, true);
  assert.equal(bodyTweakPlan.inputFidelity, 'low');
  const selfSlot = bodyTweakPlan.slots.find((s) => s.role === 'self_base');
  assert.ok(selfSlot);
  assert.match(selfSlot.descriptionForLlm, /严禁锁死旧底图体型/);

  // 3) 附带身材参考图时，槽位识别为 external_body
  const bodyRefPlan = buildCompositionPlan({
    persona,
    variant: lookVar,
    directorInstruction: '参考附图的身材比例',
    attachments: [
      {
        id: 'att-body',
        name: '体态参考',
        imageUrl: '/media/ref-body.png',
        source: 'upload',
        partHint: 'body',
      },
    ],
  });
  assert.equal(bodyRefPlan.isBodyAdjust, true);
  assert.ok(bodyRefPlan.slots.some((s) => s.role === 'external_body'));
});

test('下游透传：写真导演与人设导出仅在启用身材档案时携带身材信息与 Overlay', () => {
  const plainPersona = createPersonaEntity({
    name: '素心',
    profile: { gender: 'female' },
  });
  const plainShoot = buildPhotoShootDirectorContext({
    persona: plainPersona,
    aspectRatio: '3:4',
    slots: [
      { index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/f1.png' },
    ],
  });
  assert.equal(
    plainShoot.loadedOverlays.includes('character-body-proportions'),
    false,
    '未设身材档案时写真不加载身材 Overlay'
  );
  assert.equal(plainShoot.input.includes('bodyProfileSummary'), false);

  const curvyPersona = createPersonaEntity({
    name: '沈曼',
    profile: {
      gender: 'female',
      bodyProfile: {
        upperVolume: 'full',
        lowerCurve: 'athletic_glute',
        posture: 'graceful',
      },
    },
  });
  const curvyShoot = buildPhotoShootDirectorContext({
    persona: curvyPersona,
    aspectRatio: '3:4',
    slots: [
      { index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/f2.png' },
    ],
  });
  assert.equal(
    curvyShoot.loadedOverlays.includes('character-body-proportions'),
    true,
    '配置身材档案后写真应动态加载身材 Overlay'
  );
  assert.match(curvyShoot.input, /上围丰满立体/);
  assert.match(curvyShoot.input, /紧致翘臀/);

  const exportedMd = buildPersonaExportMarkdown(curvyPersona);
  assert.match(exportedMd, /身材比例与体态设定/);
  assert.match(exportedMd, /舒展优雅仪态/);
});

test('HTTP API 闭环：创建/修改/清空 bodyProfile 自动联动标准定妆照缓存失效且不破坏锁脸母版', async () => {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;
  let createdId = '';
  try {
    const r1 = await fetch(`${base}/api/personas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'API身材冒烟测试',
        profile: {
          gender: 'female',
          bodyProfile: {
            heightRatio: 'tall_slender',
            upperVolume: 'prominent',
            lowerCurve: 'curvy_hip',
          },
        },
      }),
    });
    assert.equal(r1.status, 201);
    const d1 = (await r1.json()) as { persona: { id: string; profile: { bodyProfile?: Record<string, string> } } };
    createdId = d1.persona.id;
    assert.equal(d1.persona.profile.bodyProfile?.upperVolume, 'prominent');
    assert.equal(d1.persona.profile.bodyProfile?.lowerCurve, 'curvy_hip');

    // 预置旧提示词，验证修改 bodyProfile 仅清除标准定妆照缓存，保留 3:4 锁脸母版提示词
    mutateStore((s) => {
      const p = s.personas.find((x) => x.id === createdId);
      if (!p) return;
      for (const v of p.variants) {
        v.prompt = v.isFaceLockMaster ? 'old-face-prompt' : 'old-turnaround-prompt';
        v.promptHashSignature = 'old-sig';
      }
    });

    const r2 = await fetch(`${base}/api/personas/${createdId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: {
          bodyProfile: { upperVolume: 'full', lowerCurve: 'athletic_glute' },
        },
      }),
    });
    assert.equal(r2.status, 200);
    const afterUpdate = loadStore().personas.find((x) => x.id === createdId)!;
    const faceVar = afterUpdate.variants.find((v) => v.isFaceLockMaster)!;
    const lookVar = afterUpdate.variants.find((v) => !v.isFaceLockMaster)!;
    assert.equal(faceVar.prompt, 'old-face-prompt', '修改身材不应清掉 3:4 锁脸大头照提示词');
    assert.equal(lookVar.prompt, '', '修改身材必须清空旧标准定妆照提示词缓存以触发重算');

    // 传空对象清空身材设定，恢复默认 undefined
    const r3 = await fetch(`${base}/api/personas/${createdId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { bodyProfile: {} } }),
    });
    assert.equal(r3.status, 200);
    const d3 = (await r3.json()) as { persona: { profile: { bodyProfile?: unknown } } };
    assert.equal(d3.persona.profile.bodyProfile, undefined);
  } finally {
    if (createdId) {
      await fetch(`${base}/api/personas/${createdId}`, { method: 'DELETE' }).catch(() => {});
    }
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
