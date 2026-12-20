import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { MEDIA_DIR } from '../paths.js';
import {
  generateImageWithProvider,
  getImageChannelHealthSnapshot,
  resetImageChannelRouterState,
  setImageMaxConcurrencyOverride,
} from '../providers/imageProvider.js';
import { parseImageChannelsFromEnv, sanitizeSettingsForClient } from '../store.js';
import { buildDryRunSummary, parseEvalCliArgs } from '../../scripts/eval-photo-realism.js';
import type { ImageChannelConfig, ProviderSettings } from '../types.js';

async function makeTinyPngBase64(): Promise<string> {
  const buf = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 210, g: 80, b: 80 } },
  })
    .png()
    .toBuffer();
  return buf.toString('base64');
}

function makeBaseSettings(
  channels: ImageChannelConfig[],
  strategy: 'round-robin' | 'failover' = 'round-robin'
): ProviderSettings {
  return {
    agentProvider: 'openai',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiApiKey: 'test-llm-key',
    openaiModel: 'gpt-5.4',
    deepseekBaseUrl: 'https://api.deepseek.com/v1',
    deepseekApiKey: '',
    deepseekModel: 'deepseek-chat',
    imageBaseUrl: channels[0]?.baseUrl || 'https://beeapi.ai/v1',
    imageApiKey: channels[0]?.apiKey || '',
    imageModel: channels[0]?.model || 'gpt-image-2.6-sunburst',
    imageChannels: channels,
    imageRoutingStrategy: strategy,
    videoProvider: 'volcengine-seedance',
    seedanceBaseUrl: 'https://example.com',
    seedanceApiKey: '',
    seedanceModel: 'test',
    seedanceApiFormat: 'auto',
    minimaxBaseUrl: '',
    minimaxSteps: 8,
    defaultVideoResolution: '480p',
    defaultBatchCount: 1,
    enableVisionQa: false,
    theme: 'atelier-light',
  };
}

async function cleanupMediaUrl(url?: string): Promise<void> {
  if (!url || !url.startsWith('/media/')) return;
  const rel = url.slice('/media/'.length);
  await fs.rm(path.join(MEDIA_DIR, rel), { force: true }).catch(() => {});
}

test('多通道配置解析：支持编号式 OPENAI_IMAGE_2_* + JSON 去重 + 严格脱敏', () => {
  const channels = parseImageChannelsFromEnv(
    {
      OPENAI_IMAGE_NAME: 'beeapi',
      OPENAI_IMAGE_2_NAME: 'kkai',
      OPENAI_IMAGE_2_BASE_URL: 'https://image.kkai.win',
      OPENAI_IMAGE_2_API_KEY: 'sk-kkai-secret-1234567890',
      OPENAI_IMAGE_2_MODEL: 'gpt-image-2.6',
      OPENAI_IMAGE_3_BASE_URL: 'https://image.kkai.win/v1',
      OPENAI_IMAGE_3_API_KEY: 'sk-kkai-secret-1234567890',
      OPENAI_IMAGE_3_MODEL: 'gpt-image-2.6',
      OPENAI_IMAGE_CHANNELS: JSON.stringify([
        {
          name: 'backup-3',
          baseUrl: 'https://relay3.example.com',
          apiKey: 'sk-relay3-secret-9999',
          model: 'gpt-image-2.6-flare',
          maxConcurrency: 2,
        },
      ]),
    },
    {
      baseUrl: 'https://beeapi.ai/v1',
      apiKey: 'sk-beeapi-secret-abcdef',
      model: 'gpt-image-2.6-sunburst',
    }
  );

  assert.equal(channels.length, 3, '重复渠道应自动去重，保留 3 个独立渠道');
  assert.deepEqual(
    channels.map((c) => ({ id: c.id, baseUrl: c.baseUrl, model: c.model })),
    [
      { id: 'beeapi', baseUrl: 'https://beeapi.ai/v1', model: 'gpt-image-2.6-sunburst' },
      { id: 'kkai', baseUrl: 'https://image.kkai.win/v1', model: 'gpt-image-2.6' },
      { id: 'backup-3', baseUrl: 'https://relay3.example.com/v1', model: 'gpt-image-2.6-flare' },
    ]
  );

  const sanitized = sanitizeSettingsForClient(makeBaseSettings(channels));
  const serialized = JSON.stringify(sanitized);
  assert.equal(sanitized.imageConfigured, true);
  assert.equal(sanitized.imageChannelCount, 3);
  assert.equal(serialized.includes('sk-beeapi-secret-abcdef'), false, '严禁泄露通道 1 原始密钥');
  assert.equal(serialized.includes('sk-kkai-secret-1234567890'), false, '严禁泄露通道 2 原始密钥');
  assert.equal(serialized.includes('sk-relay3-secret-9999'), false, '严禁泄露通道 3 原始密钥');
});

test('多通道路由 1：round-robin 交替分发并使用各通道独立模型与密钥', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  const calls: Array<{ url: string; auth: string; model: string }> = [];
  const createdUrls: string[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
    calls.push({ url, auth: headers.Authorization || '', model: body.model || '' });
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const settings = makeBaseSettings(
    [
      {
        id: 'beeapi',
        baseUrl: 'https://beeapi.ai/v1',
        apiKey: 'sk-key-1',
        model: 'gpt-image-2.6-sunburst',
      },
      {
        id: 'kkai',
        baseUrl: 'https://image.kkai.win/v1',
        apiKey: 'sk-key-2',
        model: 'gpt-image-2.6-flare',
      },
    ],
    'round-robin'
  );

  try {
    for (let i = 0; i < 4; i++) {
      const out = await generateImageWithProvider({
        prompt: `test prompt ${i}`,
        aspectRatio: '1:1',
        settings,
        fetchImpl: mockFetch,
      });
      createdUrls.push(out.imageUrl);
      assert.equal(out.channelId, i % 2 === 0 ? 'beeapi' : 'kkai');
      assert.equal(out.modelLabel, i % 2 === 0 ? 'gpt-image-2.6-sunburst' : 'gpt-image-2.6-flare');
    }

    assert.deepEqual(
      calls.map((c) => [c.url, c.auth, c.model]),
      [
        ['https://beeapi.ai/v1/images/generations', 'Bearer sk-key-1', 'gpt-image-2.6-sunburst'],
        ['https://image.kkai.win/v1/images/generations', 'Bearer sk-key-2', 'gpt-image-2.6-flare'],
        ['https://beeapi.ai/v1/images/generations', 'Bearer sk-key-1', 'gpt-image-2.6-sunburst'],
        ['https://image.kkai.win/v1/images/generations', 'Bearer sk-key-2', 'gpt-image-2.6-flare'],
      ]
    );
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('多通道路由 2：单通道 503/网络断开自动 failover + 短时冷却跳过 + 到期恢复', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  let fakeNow = 1_000_000;
  let beeapiBroken = true;
  const hitLog: string[] = [];
  const createdUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('beeapi.ai')) {
      hitLog.push('beeapi');
      if (beeapiBroken) {
        return new Response(
          JSON.stringify({ error: { message: 'temporarily unavailable' } }),
          { status: 503 }
        );
      }
    } else {
      hitLog.push('kkai');
    }
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings(
    [
      {
        id: 'beeapi',
        baseUrl: 'https://beeapi.ai/v1',
        apiKey: 'sk-key-1',
        model: 'gpt-image-2.6-sunburst',
      },
      {
        id: 'kkai',
        baseUrl: 'https://image.kkai.win/v1',
        apiKey: 'sk-key-2',
        model: 'gpt-image-2.6-sunburst',
      },
    ],
    'failover'
  );

  try {
    // 第 1 次：beeapi 503 -> 无缝切到 kkai 成功，并把 beeapi 标记冷却 60s
    const r1 = await generateImageWithProvider({
      prompt: 'shot 1',
      aspectRatio: '1:1',
      settings,
      fetchImpl: mockFetch,
      nowMs: () => fakeNow,
    });
    createdUrls.push(r1.imageUrl);
    assert.equal(r1.channelId, 'kkai');
    assert.deepEqual(hitLog, ['beeapi', 'kkai']);
    const health = getImageChannelHealthSnapshot(fakeNow);
    assert.equal(health.length, 1);
    assert.equal(health[0]?.channelId, 'beeapi');

    // 第 2 次（10s 后，仍在冷却期内）：直接跳过 beeapi，0 次无效请求
    fakeNow += 10_000;
    const r2 = await generateImageWithProvider({
      prompt: 'shot 2',
      aspectRatio: '1:1',
      settings,
      fetchImpl: mockFetch,
      nowMs: () => fakeNow,
    });
    createdUrls.push(r2.imageUrl);
    assert.equal(r2.channelId, 'kkai');
    assert.deepEqual(hitLog, ['beeapi', 'kkai', 'kkai']);

    // 第 3 次（超过 60s 冷却期且 beeapi 恢复）：自动恢复命中 beeapi
    fakeNow += 61_000;
    beeapiBroken = false;
    const r3 = await generateImageWithProvider({
      prompt: 'shot 3',
      aspectRatio: '1:1',
      settings,
      fetchImpl: mockFetch,
      nowMs: () => fakeNow,
    });
    createdUrls.push(r3.imageUrl);
    assert.equal(r3.channelId, 'beeapi');
    assert.deepEqual(hitLog, ['beeapi', 'kkai', 'kkai', 'beeapi']);
    assert.equal(getImageChannelHealthSnapshot(fakeNow).length, 0);
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('多通道路由 3：/images/edits 遇到泛化 400 自动去掉 input_fidelity 重试并记忆免二次探测', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  const refDataUrl = `data:image/png;base64,${tinyB64}`;
  const seenFidelityFlags: boolean[] = [];
  const createdUrls: string[] = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const form = init?.body as FormData;
    const hasFidelity = form.has('input_fidelity');
    seenFidelityFlags.push(hasFidelity);
    if (hasFidelity) {
      return new Response(
        JSON.stringify({
          error: {
            message: 'The image service could not process this request.',
            type: 'invalid_request_error',
          },
        }),
        { status: 400 }
      );
    }
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings([
    {
      id: 'kkai',
      baseUrl: 'https://image.kkai.win/v1',
      apiKey: 'sk-kkai',
      model: 'gpt-image-2.6-sunburst',
    },
  ]);

  try {
    // 第 1 次：先带 input_fidelity 收到泛化 400 -> 自动去掉重试成功
    const r1 = await generateImageWithProvider({
      prompt: 'edit 1',
      aspectRatio: '1:1',
      referenceUrls: [refDataUrl],
      inputFidelity: 'high',
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r1.imageUrl);
    assert.deepEqual(seenFidelityFlags, [true, false]);

    // 第 2 次：已记忆该 host 不支持 input_fidelity，直接 1 次成功
    const r2 = await generateImageWithProvider({
      prompt: 'edit 2',
      aspectRatio: '1:1',
      referenceUrls: [refDataUrl],
      inputFidelity: 'high',
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r2.imageUrl);
    assert.deepEqual(seenFidelityFlags, [true, false, false]);
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('多通道路由 4：双通道各自拥有独立并发槽位，总吞吐并发翻倍', async () => {
  resetImageChannelRouterState();
  setImageMaxConcurrencyOverride(1);
  const tinyB64 = await makeTinyPngBase64();
  let active = 0;
  let peak = 0;
  const createdUrls: string[] = [];

  const mockFetch: typeof fetch = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 40));
    active -= 1;
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings(
    [
      {
        id: 'beeapi',
        baseUrl: 'https://beeapi.ai/v1',
        apiKey: 'sk-1',
        model: 'gpt-image-2.6-sunburst',
      },
      {
        id: 'kkai',
        baseUrl: 'https://image.kkai.win/v1',
        apiKey: 'sk-2',
        model: 'gpt-image-2.6-sunburst',
      },
    ],
    'round-robin'
  );

  try {
    const results = await Promise.all([
      generateImageWithProvider({
        prompt: 'p1',
        aspectRatio: '1:1',
        settings,
        fetchImpl: mockFetch,
      }),
      generateImageWithProvider({
        prompt: 'p2',
        aspectRatio: '1:1',
        settings,
        fetchImpl: mockFetch,
      }),
    ]);
    results.forEach((r) => createdUrls.push(r.imageUrl));
    assert.equal(peak, 2, '每通道上限 1 时，双通道应可同时并行执行 2 个生图请求');
  } finally {
    setImageMaxConcurrencyOverride(null);
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('多通道路由 5：支持透传 quality 参数，并在旧中转站拒绝 quality 时自动降级记忆', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  const seenQualityValues: Array<string | null> = [];
  const createdUrls: string[] = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}')) as { quality?: string };
    seenQualityValues.push(body.quality ?? null);
    if (body.quality) {
      return new Response(
        JSON.stringify({
          error: { message: 'unknown_parameter: quality is unsupported' },
        }),
        { status: 400 }
      );
    }
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings([
    {
      id: 'legacy-relay',
      baseUrl: 'https://legacy-relay.example.com/v1',
      apiKey: 'sk-legacy',
      model: 'gpt-image-2.6-sunburst',
    },
  ]);

  try {
    const r1 = await generateImageWithProvider({
      prompt: 'portrait 1',
      aspectRatio: '9:16',
      quality: 'high',
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r1.imageUrl);
    assert.deepEqual(seenQualityValues, ['high', null]);

    const r2 = await generateImageWithProvider({
      prompt: 'portrait 2',
      aspectRatio: '9:16',
      quality: 'high',
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r2.imageUrl);
    assert.deepEqual(seenQualityValues, ['high', null, null]);
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('写真缺失首张参考图时停止请求，防止商品被当成锁脸图', async () => {
  const settings = makeBaseSettings([]);
  settings.imageApiKey = 'test';
  let requested = false;
  await assert.rejects(generateImageWithProvider({
    settings,
    aspectRatio: '3:4',
    prompt: 'Keep identity from <Picture 1> and product from <Picture 2>',
    requireAllReferences: true,
    referenceUrls: ['/media/missing-face-test.png', 'data:image/png;base64,' + await makeTinyPngBase64()],
    fetchImpl: async () => {
      requested = true;
      throw new Error('unexpected request');
    },
  }), /写真参考图读取不完整/);
  assert.equal(requested, false);
});

test('生图诊断记录（P0 Task 02）：完整记录模型、尺寸、质量/保真发送状态、重试次数、耗时与未知上游执行', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  const createdUrls: string[] = [];
  let fakeNow = 50_000;
  let callNum = 0;

  const mockFetch: typeof fetch = async () => {
    callNum += 1;
    fakeNow += 250;
    if (callNum === 1) {
      return new Response(
        JSON.stringify({ error: { message: 'unsupported parameter: input_fidelity' } }),
        { status: 400 }
      );
    }
    if (callNum === 2) {
      return new Response(
        JSON.stringify({ error: { message: 'invalid_value: size 1152x1536' } }),
        { status: 400 }
      );
    }
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings([
    {
      id: 'diag-ch',
      baseUrl: 'https://diag-relay.example.com/v1',
      apiKey: 'sk-diag',
      model: 'gpt-image-2.6-sunburst',
    },
  ]);

  try {
    const out = await generateImageWithProvider({
      prompt: 'Edit <Picture 1>',
      aspectRatio: '3:4',
      referenceUrls: [`data:image/png;base64,${tinyB64}`],
      inputFidelity: 'high',
      quality: 'high',
      settings,
      fetchImpl: mockFetch,
      nowMs: () => fakeNow,
    });
    createdUrls.push(out.imageUrl);
    assert.ok(out.diagnostics);
    assert.equal(out.diagnostics.channelId, 'diag-ch');
    assert.equal(out.diagnostics.model, 'gpt-image-2.6-sunburst');
    assert.equal(out.diagnostics.mode, 'edit');
    assert.equal(out.diagnostics.requestedSize, '1152x1536');
    assert.equal(out.diagnostics.actualRequestSize, '1024x1536');
    assert.equal(out.diagnostics.sizeFallbackUsed, true);
    assert.equal(out.diagnostics.qualitySent, true);
    assert.equal(out.diagnostics.inputFidelitySent, false);
    assert.equal(out.diagnostics.upstreamExecutionConfirmed, 'unknown');
    assert.equal(out.diagnostics.retries, 2);
    assert.equal(out.diagnostics.failedChannelAttempts, 0);
    assert.equal(out.diagnostics.elapsedMs, 750);
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});

test('同条件对照脚本（P0 Task 02）：默认 dry-run 零外部请求，准确输出 6 场景 12 首图与待确认单价', () => {
  const opts = parseEvalCliArgs([]);
  assert.equal(opts.dryRun, true);
  assert.equal(opts.live, false);
  const summary = buildDryRunSummary(opts);
  assert.equal(summary.mode, 'dry-run');
  assert.equal(summary.scenarioCount, 6);
  assert.equal(summary.plannedRequests.firstPassImages, 12);
  assert.equal(summary.plannedRequests.directorCalls, 12);
  assert.equal(summary.estimatedCostUsd, '待确认单价');
  assert.ok(summary.outputDir.includes('eval-runs'));

  const priced = buildDryRunSummary(
    parseEvalCliArgs(['--unit-price-image', '0.08', '--unit-price-llm', '0.01', '--enable-qa', '--unit-price-qa', '0.01'])
  );
  assert.equal(priced.plannedRequests.qaCalls, 12);
  assert.equal(priced.estimatedCostUsd, 1.2);
});

test('多通道路由 6：preferInputFidelitySupport 优先命中支持 input_fidelity=low 的通道并保留自动降级', async () => {
  resetImageChannelRouterState();
  const tinyB64 = await makeTinyPngBase64();
  const createdUrls: string[] = [];
  const hitChannels: string[] = [];
  let beeapiBroken = false;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const form = init?.body as FormData;
    const isBee = url.includes('beeapi.ai');
    hitChannels.push(isBee ? `beeapi:${form.get('input_fidelity') ?? 'none'}` : `kkai:${form.get('input_fidelity') ?? 'none'}`);
    if (isBee && beeapiBroken) {
      return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 429 });
    }
    return new Response(JSON.stringify({ data: [{ b64_json: tinyB64 }] }), { status: 200 });
  };

  const settings = makeBaseSettings(
    [
      {
        id: 'kkai',
        baseUrl: 'https://image.kkai.win/v1',
        apiKey: 'sk-kkai',
        model: 'gpt-image-2.6-sunburst',
        supportsInputFidelity: false,
      },
      {
        id: 'beeapi',
        baseUrl: 'https://beeapi.ai/v1',
        apiKey: 'sk-beeapi',
        model: 'gpt-image-2.6-sunburst',
      },
    ],
    'round-robin'
  );

  try {
    // 连续两次都应优先路由到支持 input_fidelity=low 的 beeapi，不被 kkai 抢走
    const r1 = await generateImageWithProvider({
      prompt: 'Blend <Picture 1> and <Picture 2>',
      aspectRatio: '3:4',
      referenceUrls: [`data:image/png;base64,${tinyB64}`, `data:image/png;base64,${tinyB64}`],
      inputFidelity: 'low',
      preferInputFidelitySupport: true,
      settings,
      fetchImpl: mockFetch,
    });
    const r2 = await generateImageWithProvider({
      prompt: 'Blend <Picture 1> and <Picture 2>',
      aspectRatio: '3:4',
      referenceUrls: [`data:image/png;base64,${tinyB64}`, `data:image/png;base64,${tinyB64}`],
      inputFidelity: 'low',
      preferInputFidelitySupport: true,
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r1.imageUrl, r2.imageUrl);
    assert.equal(r1.channelId, 'beeapi');
    assert.equal(r2.channelId, 'beeapi');

    // 当 beeapi 繁忙 429 时仍自动无缝降级到 kkai
    beeapiBroken = true;
    const r3 = await generateImageWithProvider({
      prompt: 'Blend <Picture 1> and <Picture 2>',
      aspectRatio: '3:4',
      referenceUrls: [`data:image/png;base64,${tinyB64}`, `data:image/png;base64,${tinyB64}`],
      inputFidelity: 'low',
      preferInputFidelitySupport: true,
      settings,
      fetchImpl: mockFetch,
    });
    createdUrls.push(r3.imageUrl);
    assert.equal(r3.channelId, 'kkai');
    assert.deepEqual(hitChannels, ['beeapi:low', 'beeapi:low', 'beeapi:low', 'kkai:none']);
  } finally {
    await Promise.all(createdUrls.map(cleanupMediaUrl));
    resetImageChannelRouterState();
  }
});
