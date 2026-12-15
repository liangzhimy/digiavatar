import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeIpPlatformContentSignature,
  getIpPlatformCardById,
  listPublicIpPlatformCards,
  scanAllSkills,
  scanDiskOverlays,
  scanIpPlatformCards,
} from '../skills/skillRegistry.js';
import {
  computeIpStrategyCompleteness,
  normalizeIpStrategy,
  resolvePersonaIpStrategy,
  validateIpStrategyCompliance,
} from '../ip/ipStrategy.js';
import { buildIpStrategyPlannerContext } from '../agents/ipStrategyAgent.js';
import { buildPersonaExportMarkdown, createPersonaEntity, loadStore } from '../store.js';
import { sanitizePersonaForClient } from '../index.js';

const BUILTIN_PLATFORM_IDS = [
  'xiaohongshu',
  'douyin-channels',
  'wechat-official',
  'wechat-moments',
  'bilibili',
  'instagram-x',
];

test('IP 底座 1：首批 6 张平台定位卡从磁盘 .md 动态扫描且画幅元数据有效', () => {
  const cards = scanIpPlatformCards();
  const ids = cards.map((c) => c.id);
  for (const id of BUILTIN_PLATFORM_IDS) {
    assert.ok(ids.includes(id), `缺少内置平台卡 ${id}`);
  }
  const xhs = getIpPlatformCardById('xiaohongshu');
  assert.equal(xhs?.defaultAspectRatio, '3:4');
  assert.equal(getIpPlatformCardById('douyin-channels')?.defaultAspectRatio, '9:16');
  assert.equal(getIpPlatformCardById('wechat-official')?.defaultAspectRatio, '16:9');
  for (const c of cards) {
    assert.ok(c.supportedAspectRatios.includes(c.defaultAspectRatio));
    assert.ok(c.contentForms.length > 0);
    assert.ok(c.content.length > 100, `${c.id} 平台规则正文不应为空`);
  }
  // 平台卡目录不能被误识别为 Skill 包
  assert.equal(scanAllSkills().some((s) => s.id === 'ip-platforms'), false);
});

test('IP 底座 2：平台卡零白名单热插拔 + 内容哈希联动', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-ip-platform-'));
  try {
    const fp = path.join(tmpDir, 'zhihu.md');
    fs.writeFileSync(
      fp,
      '---\nid: zhihu\nname: 知乎\ndefaultAspectRatio: 16:9\ncontentForms: ["post"]\norder: 5\n---\n# 知乎规则 v1',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'disabled.md'),
      '---\nid: disabled-one\nenabled: false\n---\n停用',
      'utf8'
    );
    const cards = scanIpPlatformCards(tmpDir);
    assert.deepEqual(
      cards.map((c) => c.id),
      ['zhihu'],
      '新拖入的平台 .md 应零改代码被发现，enabled:false 应被跳过'
    );
    assert.deepEqual(cards[0]!.contentForms, ['post']);

    const before = computeIpPlatformContentSignature(['zhihu'], { platformDir: tmpDir });
    fs.writeFileSync(fp, fs.readFileSync(fp, 'utf8').replace('v1', 'v2'), 'utf8');
    const after = computeIpPlatformContentSignature(['zhihu'], { platformDir: tmpDir });
    assert.notEqual(before, after, '平台 .md 正文修改必须触发内容哈希变化');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('IP 底座 3：平台目录公开接口严格脱敏（零正文 / 路径 / 哈希泄露）', () => {
  const pub = listPublicIpPlatformCards();
  assert.ok(pub.length >= 6);
  for (const card of pub) {
    const keys = Object.keys(card);
    assert.equal(keys.includes('content'), false);
    assert.equal(keys.includes('filePath'), false);
    assert.equal(keys.includes('contentHash'), false);
  }
});

test('IP 底座 4：旧人物数据无 ipStrategy 时零报错兼容，并兜底为虚拟主理人', () => {
  const tmpStore = path.join(os.tmpdir(), `avator-legacy-store-${Date.now()}.json`);
  try {
    const legacy = {
      version: 1,
      personas: [
        {
          id: 'persona-legacy',
          name: '旧角色',
          tagline: '旧数据',
          roleBadge: '核心女主',
          profile: {
            archetype: '清冷',
            gender: 'female',
            ageAndIdentity: '26岁',
            countryAndEthnicity: '东亚',
            backgroundAndOrigin: '',
            personalityAndTension: '',
            temperamentAndAppeal: '',
            facialAndBodyAnchor: '',
            hairstyleSummary: [],
            outfitSummary: [],
            tags: [],
          },
          variants: [],
          chatMessages: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      videoClips: [],
      favoriteYoliokuIds: [],
      settings: {},
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    fs.writeFileSync(tmpStore, JSON.stringify(legacy), 'utf8');
    const store = loadStore(tmpStore);
    assert.equal(store.personas.length, 1);
    const persona = store.personas[0]!;
    const strategy = resolvePersonaIpStrategy(persona);
    assert.equal(strategy.identitySource, 'virtual_ip');
    assert.deepEqual(strategy.primaryPlatforms, []);
    assert.equal(computeIpStrategyCompleteness(strategy), 0);
    // 旧数据导出与脱敏投影不受影响
    assert.ok(buildPersonaExportMarkdown(persona).includes('旧角色'));
    assert.equal(sanitizePersonaForClient(persona).profile.ipStrategy, undefined);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('IP 底座 5：定位规整过滤无效平台、裁剪超长字段，并对真人分身强制肖像授权', () => {
  const normalized = normalizeIpStrategy({
    identitySource: 'virtual_ip',
    niche: '  职场成长  ',
    catchphrases: '先说结论，别慌，我们拆开看',
    contentPillars: ['通勤穿搭', '通勤穿搭', 'AI 效率'],
    primaryPlatforms: ['xiaohongshu', 'not-a-platform', 'douyin-channels'],
    targetAudience: 'x'.repeat(500),
  });
  assert.equal(normalized.niche, '职场成长');
  assert.deepEqual(normalized.primaryPlatforms, ['xiaohongshu', 'douyin-channels']);
  assert.deepEqual(normalized.contentPillars, ['通勤穿搭', 'AI 效率']);
  assert.equal(normalized.catchphrases.length, 3);
  assert.ok(normalized.targetAudience.length <= 200);
  assert.equal(validateIpStrategyCompliance(normalized), null);

  const twinNoConsent = normalizeIpStrategy({ identitySource: 'real_twin' });
  assert.ok(validateIpStrategyCompliance(twinNoConsent), '真人分身缺授权必须被拦截');
  const twinWithConsent = normalizeIpStrategy({
    identitySource: 'real_twin',
    portraitConsentAt: '2026-12-15T00:00:00.000Z',
  });
  assert.equal(validateIpStrategyCompliance(twinWithConsent), null);
  // 虚拟 IP 不保留肖像授权字段
  assert.equal(
    normalizeIpStrategy({ identitySource: 'virtual_ip', portraitConsentAt: 'x' }).portraitConsentAt,
    undefined
  );

  const merged = normalizeIpStrategy({ voiceTone: '直接给结论' }, { fallback: normalized });
  assert.equal(merged.niche, '职场成长', 'fallback 合并应保留未修改字段');
  assert.equal(merged.voiceTone, '直接给结论');
});

test('IP 底座 6：新建人物写入规整后的 IP 定位，并导出到人设 Markdown 包', () => {
  const created = createPersonaEntity({
    name: '阿岚',
    profile: {
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '带你用 AI 把下班时间抢回来',
        niche: 'AI 效率工具',
        targetAudience: '25-35 岁互联网打工人',
        voiceTone: '像靠谱前辈',
        catchphrases: [],
        contentPillars: ['工具实测'],
        primaryPlatforms: ['xiaohongshu', 'ghost'],
        forbiddenWords: [],
      },
    },
  });
  assert.deepEqual(created.profile.ipStrategy?.primaryPlatforms, ['xiaohongshu']);
  const md = buildPersonaExportMarkdown(created);
  assert.ok(md.includes('## IP 运营定位'));
  assert.ok(md.includes('AI 效率工具'));

  const legacyStyle = createPersonaEntity({ name: '无定位' });
  assert.equal(legacyStyle.profile.ipStrategy?.identitySource, 'virtual_ip');
});

test('IP 底座 7：定位策划 Agent 规则全部来自 .md，平台正文按需翻阅（渐进式披露）', () => {
  const overlays = scanDiskOverlays({ stage: 'ip', scopes: ['strategy'] });
  assert.ok(overlays.some((o) => o.id === 'ip-strategy-planner'), '缺少 IP 定位策划 Overlay .md');
  // IP 规划规则不得串入角色 / 视频生图阶段
  assert.equal(scanDiskOverlays({ stage: 'character' }).some((o) => o.id === 'ip-strategy-planner'), false);
  assert.equal(scanDiskOverlays({ stage: 'video' }).some((o) => o.id === 'ip-strategy-planner'), false);

  const persona = createPersonaEntity({
    name: '测试 IP',
    profile: {
      ipStrategy: normalizeIpStrategy({ primaryPlatforms: ['xiaohongshu', 'bilibili'] }),
    },
  });
  const ctx = buildIpStrategyPlannerContext({ persona });
  assert.deepEqual(ctx.candidatePlatformIds.sort(), ['bilibili', 'xiaohongshu']);
  assert.ok(ctx.loadedOverlays.includes('ip-strategy-planner'));
  assert.ok(ctx.instructions.includes('read_platform_card'));

  const xhsBody = getIpPlatformCardById('xiaohongshu')!.content;
  const sampleLine = xhsBody.split('\n').find((l) => l.startsWith('- 标题'))!;
  assert.ok(sampleLine, '小红书平台卡应包含标题规则');
  assert.equal(
    ctx.instructions.includes(sampleLine),
    false,
    '平台卡正文不应一次性塞入初始上下文，需由 Agent 按需翻阅'
  );
  const input = JSON.parse(ctx.input) as { requestedPlatforms: string[]; ipName: string };
  assert.equal(input.ipName, '测试 IP');

  const explicit = buildIpStrategyPlannerContext({ persona, platformIds: ['wechat-official', 'fake'] });
  assert.deepEqual(explicit.candidatePlatformIds, ['wechat-official']);
});
