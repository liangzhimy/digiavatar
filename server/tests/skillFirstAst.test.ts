import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { BUILTIN_SKILLS_DIR, PROJECT_ROOT } from '../paths.js';
import {
  computeSkillAndOverlayContentSignature,
  getVisualStyleOverlayById,
  listPublicVisualStylePresets,
  scanAllSkills,
  scanDiskOverlays,
  scanVisualStyleOverlays,
} from '../skills/skillRegistry.js';

function collectServerTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'tests' || ent.name === 'node_modules') continue;
      out.push(...collectServerTsFiles(full));
    } else if (ent.isFile() && ent.name.endsWith('.ts') && !ent.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

test('Skill-First 门禁 1：原版只读 Skill 目录包完整存在', () => {
  const ttCharMd = path.join(BUILTIN_SKILLS_DIR, 'tt-character-designer', 'SKILL.md');
  const ttCostumeMd = path.join(BUILTIN_SKILLS_DIR, 'tt-costume-designer', 'SKILL.md');
  assert.equal(fs.existsSync(ttCharMd), true, '缺少原版 tt-character-designer/SKILL.md');
  assert.equal(fs.existsSync(ttCostumeMd), true, '缺少原版 tt-costume-designer/SKILL.md');

  const skills = scanAllSkills();
  const ids = new Set(skills.map((s) => s.id));
  assert.equal(ids.has('tt-character-designer'), true);
  assert.equal(ids.has('custom_character_face_lock_skill'), true);
  assert.equal(ids.has('character-model-standard'), true);
  assert.equal(ids.has('character-sheet'), true);

  const overlays = scanDiskOverlays({ stage: 'character' });
  assert.ok(overlays.length >= 2, '应自动扫描到磁盘 overlays/*.md 调优层');
});

test('Skill-First 门禁 2：零文件名白名单热插拔 + .md 内容哈希联动变更', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-skill-hotplug-'));
  try {
    const customSkillDir = path.join(tmpRoot, 'my-custom-portrait-skill');
    fs.mkdirSync(path.join(customSkillDir, 'references'), { recursive: true });
    fs.writeFileSync(
      path.join(customSkillDir, 'SKILL.md'),
      '---\nid: my-custom-portrait-skill\nname: 测试热插拔卡带\nversion: 1.0.0\n---\n# 自定义规范\n测试正文',
      'utf8'
    );
    const refPath = path.join(customSkillDir, 'references', 'custom-rule.md');
    fs.writeFileSync(refPath, '初始子规则内容', 'utf8');

    const overlayDir = path.join(tmpRoot, 'overlays');
    fs.mkdirSync(overlayDir, { recursive: true });
    const ovPath = path.join(overlayDir, 'custom-extra-tuning.md');
    fs.writeFileSync(
      ovPath,
      '---\nid: custom-extra-tuning\nname: 测试外带调优\nstage: character\nscope: generation\nappliesTo: ["my-custom-portrait-skill"]\nenabled: true\n---\n初始调优规则',
      'utf8'
    );

    const discovered = scanAllSkills([tmpRoot]);
    const hit = discovered.find((s) => s.id === 'my-custom-portrait-skill');
    assert.ok(hit, '热插拔 Skill 必须零改代码自动被发现');
    assert.deepEqual(hit.availableSubfiles, ['references/custom-rule.md']);

    const hashBefore = computeSkillAndOverlayContentSignature(
      'my-custom-portrait-skill',
      { extraDirs: [tmpRoot], overlayDir }
    );

    // 修改子文件应立即变更内容哈希
    fs.writeFileSync(refPath, '更新后的子规则内容 v2', 'utf8');
    const hashAfterSubfile = computeSkillAndOverlayContentSignature(
      'my-custom-portrait-skill',
      { extraDirs: [tmpRoot], overlayDir }
    );
    assert.notEqual(hashBefore, hashAfterSubfile, '子参考页 .md 更新必须触发内容哈希变化');

    // 修改外带 Overlay 应立即变更内容哈希
    fs.writeFileSync(
      ovPath,
      '---\nid: custom-extra-tuning\nname: 测试外带调优\nstage: character\nscope: generation\nappliesTo: ["my-custom-portrait-skill"]\nenabled: true\n---\n更新后的调优规则 v2',
      'utf8'
    );
    const hashAfterOverlay = computeSkillAndOverlayContentSignature(
      'my-custom-portrait-skill',
      { extraDirs: [tmpRoot], overlayDir }
    );
    assert.notEqual(
      hashAfterSubfile,
      hashAfterOverlay,
      '外带 Overlay .md 更新必须触发内容哈希变化'
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Skill-First 门禁 3：TypeScript AST 静态源码扫描禁止硬编码提示词补丁与文件名白名单', () => {
  const serverDir = path.join(PROJECT_ROOT, 'server');
  const files = collectServerTsFiles(serverDir);
  assert.ok(files.length > 0);

  const FORBIDDEN_PROMPT_PATCH_RE =
    /STRICT\s+4-COLUMN|NO\s+HEAD,\s*NO\s+FACE|颈根平切无头|切口正上方留整整一个头高|无头立裁/;
  const violations: string[] = [];

  for (const fp of files) {
    const code = fs.readFileSync(fp, 'utf8');
    const rel = path.relative(PROJECT_ROOT, fp);
    const sf = ts.createSourceFile(fp, code, ts.ScriptTarget.Latest, true);

    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const varName = node.name.text;
        if (/_OVERLAY$/i.test(varName)) {
          violations.push(`${rel}: 禁止在 .ts 中内联定义 Overlay 常量 (${varName})`);
        }
        if (varName === 'includeReferences') {
          violations.push(`${rel}: 禁止硬编码子文件名白名单 (${varName})`);
        }
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (FORBIDDEN_PROMPT_PATCH_RE.test(node.text)) {
          violations.push(`${rel}: 检测到硬编码生图空间/无头提示词补丁片段`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepEqual(violations, [], `发现违反 Skill-First 架构铁律的代码:\n${violations.join('\n')}`);
});

test('Skill-First 门禁 4：多风格画风库（真人 / 3D CG / 漫画）零白名单热插拔与内容哈希联动', () => {
  const builtinStyles = scanVisualStyleOverlays();
  const realistic = builtinStyles.filter((s) => s.category === 'realistic');
  const cg = builtinStyles.filter((s) => s.category === 'cg');
  const comic = builtinStyles.filter((s) => s.category === 'comic');

  assert.ok(realistic.length >= 1, '应包含默认真人实拍画风');
  assert.ok(cg.length >= 5, '应包含至少 5 种 3D CG 细分画风');
  assert.ok(comic.length >= 5, '应包含至少 5 种漫画二次元细分画风');

  const tmpStyleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-style-hotplug-'));
  try {
    const customStylePath = path.join(tmpStyleDir, 'cg-clay-stopmotion.md');
    fs.writeFileSync(
      customStylePath,
      '---\nid: cg-clay-stopmotion\ncategory: cg\nname: 黏土定格动画 CG\nshortLabel: 黏土 CG\ntagline: 手工定格黏土质感 3D 渲染\norder: 55\nenabled: true\n---\n# 黏土定格动画规范\n初始内容',
      'utf8'
    );

    const scanned = scanVisualStyleOverlays(tmpStyleDir);
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0]?.id, 'cg-clay-stopmotion');
    assert.equal(scanned[0]?.category, 'cg');

    const hit = getVisualStyleOverlayById('cg-clay-stopmotion', tmpStyleDir);
    assert.ok(hit, '新放入的画风 .md 必须零改代码自动被识别');

    const sigBefore = computeSkillAndOverlayContentSignature('tt-character-designer', {
      stylePresetId: 'cg-clay-stopmotion',
      styleOverlayDir: tmpStyleDir,
    });

    // 修改画风 .md 正文，哈希必须立即变化
    fs.writeFileSync(
      customStylePath,
      '---\nid: cg-clay-stopmotion\ncategory: cg\nname: 黏土定格动画 CG\nshortLabel: 黏土 CG\ntagline: 手工定格黏土质感 3D 渲染\norder: 55\nenabled: true\n---\n# 黏土定格动画规范\n更新后的材质规范 v2',
      'utf8'
    );
    const sigAfterEdit = computeSkillAndOverlayContentSignature('tt-character-designer', {
      stylePresetId: 'cg-clay-stopmotion',
      styleOverlayDir: tmpStyleDir,
    });
    assert.notEqual(sigBefore, sigAfterEdit, '修改画风 .md 内容必须触发签名变更');

    // 切换不同内置画风，签名必须不同
    const sigRealistic = computeSkillAndOverlayContentSignature('tt-character-designer', {
      stylePresetId: 'realistic-film',
    });
    const sigCg = computeSkillAndOverlayContentSignature('tt-character-designer', {
      stylePresetId: 'cg-guoman-3d',
    });
    const sigComic = computeSkillAndOverlayContentSignature('tt-character-designer', {
      stylePresetId: 'comic-korean-webtoon',
    });
    assert.notEqual(sigRealistic, sigCg, '真人与 CG 画风内容签名必须区分');
    assert.notEqual(sigCg, sigComic, 'CG 与漫画画风内容签名必须区分');

    // 公开投影严禁泄露路径或正文提示词
    const publicList = listPublicVisualStylePresets(tmpStyleDir);
    const serialized = JSON.stringify(publicList);
    assert.equal(serialized.includes('更新后的材质规范'), false, '画风公开列表严禁泄露 .md 提示词正文');
    assert.equal(serialized.includes('cg-clay-stopmotion.md'), false, '画风公开列表严禁泄露磁盘路径');
  } finally {
    fs.rmSync(tmpStyleDir, { recursive: true, force: true });
  }
});

test('Skill-First 门禁 5：视频阶段双引擎 Skill 目录包与外带 Overlay 热插拔及哈希联动', () => {
  const skills = scanAllSkills();
  const sdSkill = skills.find((s) => s.id === 'custom_video_sd25_official_skill');
  const h3Skill = skills.find((s) => s.id === 'default_video_h3_skill');
  assert.ok(sdSkill, '应自动扫描到只读 Seedance 视频 Skill 包');
  assert.ok(h3Skill, '应自动扫描到只读 MiniMax-H3 视频 Skill 包');
  assert.equal(sdSkill.stage, 'video');
  assert.equal(h3Skill.stage, 'video');

  const videoOverlays = scanDiskOverlays({ stage: 'video' });
  assert.ok(
    videoOverlays.some((o) => o.id === 'video-persona-workbench'),
    '应自动扫描到人物视频工作台外带 Overlay .md'
  );

  const tmpOverlayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-vid-ov-'));
  try {
    const ovFile = path.join(tmpOverlayDir, 'video-custom-tuning.md');
    fs.writeFileSync(
      ovFile,
      '---\nid: video-custom-tuning\nname: 视频外带调优\nstage: video\nscope: generation\nappliesTo: ["*"]\nenabled: true\n---\n规则 v1',
      'utf8'
    );
    const sig1 = computeSkillAndOverlayContentSignature('custom_video_sd25_official_skill', {
      stage: 'video',
      overlayDir: tmpOverlayDir,
      stylePresetId: 'realistic-film',
    });
    fs.writeFileSync(
      ovFile,
      '---\nid: video-custom-tuning\nname: 视频外带调优\nstage: video\nscope: generation\nappliesTo: ["*"]\nenabled: true\n---\n规则 v2 更新',
      'utf8'
    );
    const sig2 = computeSkillAndOverlayContentSignature('custom_video_sd25_official_skill', {
      stage: 'video',
      overlayDir: tmpOverlayDir,
      stylePresetId: 'realistic-film',
    });
    assert.notEqual(sig1, sig2, '修改视频外带 Overlay .md 必须立即改变内容签名');
  } finally {
    fs.rmSync(tmpOverlayDir, { recursive: true, force: true });
  }
});
