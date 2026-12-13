import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildPersonaExportMarkdown,
  createPersonaEntity,
  loadStore,
  mutateStore,
} from '../store.js';
import {
  normalizeYoliokuAssetPath,
  queryYoliokuCatalog,
} from '../yolioku/yoliokuService.js';

test('有料仓路径安全校验：放行合法路径并拦截路径穿越与外域 URL', () => {
  assert.equal(
    normalizeYoliokuAssetPath('/api/files/abc/thumb.webp'),
    '/api/files/abc/thumb.webp'
  );
  assert.equal(
    normalizeYoliokuAssetPath('https://yolioku.com/idols/portrait-1.png?v=1'),
    '/idols/portrait-1.png'
  );
  assert.equal(normalizeYoliokuAssetPath('/api/files/../../etc/passwd'), null);
  assert.equal(normalizeYoliokuAssetPath('https://evil.example/idols/1.png'), null);
});

test('有料仓本地离线索引可正常查询与多维筛选', () => {
  const res = queryYoliokuCatalog({ part: 'all', limit: 20 });
  assert.ok(res.items.length > 0, '有料仓目录应包含本地同步素材与精选预设');
  assert.ok(res.counts.all >= res.items.length);

  const outfitRes = queryYoliokuCatalog({ part: 'outfit', limit: 10 });
  assert.ok(outfitRes.items.every((i) => i.part === 'outfit'));
});

test('人设本地持久化与 Markdown 人设包导出完整闭环', () => {
  const tmpStore = path.join(os.tmpdir(), `avator-store-${Date.now()}.json`);
  try {
    const initial = loadStore(tmpStore);
    assert.ok(initial.personas.length >= 1);

    const created = createPersonaEntity({
      name: '沈砚辞',
      tagline: '禁欲系外科医生',
      roleBadge: '核心男主',
      profile: {
        gender: 'male',
        ageAndIdentity: '29岁，胸外科主治医师',
        facialAndBodyAnchor: '冷峻折角下颌、狭长瑞凤眼、高挺鼻梁',
        tags: ['男主', '智性恋'],
      },
    });
    mutateStore((s) => {
      s.personas.unshift(created);
    }, tmpStore);

    const reloaded = loadStore(tmpStore);
    const hit = reloaded.personas.find((p) => p.id === created.id);
    assert.ok(hit);
    assert.equal(hit.variants.length, 2, '新建人设自动包含 3:4 锁脸母版 + 16:9 主造型');

    const md = buildPersonaExportMarkdown(hit);
    assert.ok(md.includes('# 人设档案：沈砚辞'));
    assert.ok(md.includes('禁欲系外科医生'));
  } finally {
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
  }
});
