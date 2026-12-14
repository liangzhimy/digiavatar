import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { sanitizeAvatarStageForClient } from '../index.js';
import { scanDiskOverlays } from '../skills/skillRegistry.js';
import { createPersonaEntity, loadStore, saveStore } from '../store.js';
import { createAvatarStage } from '../video/avatarStageService.js';
import {
  registerAvatarStageLiveRoutes,
  resetStageLiveRuntimeState,
  runStageLiveQa,
  subscribeStageLiveTtsReplies,
  type StageLiveQaItem,
} from '../video/stageLiveHub.js';

function setupTempStageEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-stage-live-test-'));
  const storePath = path.join(dir, 'store.json');
  const mediaDir = path.join(dir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/test-face.png',
    profile: {
      gender: 'female',
      archetype: '温柔专业带货主播',
      personalityAndTension: '真诚亲和、回答利落',
      visualStyle: { category: 'realistic', presetId: 'realistic-film' },
    },
  });

  saveStore(
    {
      version: 1,
      personas: [persona],
      videoClips: [],
      avatarStages: [],
      favoriteYoliokuIds: [],
      settings: {
        openaiApiKey: 'sk-test-mock-key',
        openaiBaseUrl: 'https://mock-openai.local/v1',
      },
      updatedAt: new Date().toISOString(),
    },
    storePath
  );

  const stage = createAvatarStage({ personaId: persona.id }, storePath);
  return { dir, storePath, mediaDir, persona, stage };
}

async function startTestServer(
  registerFn: (app: express.Express) => void
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const testApp = express();
  testApp.use(express.json());
  registerFn(testApp);
  const server = http.createServer(testApp);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('无法获取测试服务器端口');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('Skill-First 门禁：实时弹幕问答规范 video-avatar-stage-live-qa.md 按 live-qa scope 动态发现且与常规视频隔离', () => {
  const liveQaDocs = scanDiskOverlays({ stage: 'video', scopes: ['live-qa'] });
  assert.ok(
    liveQaDocs.some((d) => d.id === 'video-avatar-stage-live-qa'),
    '应动态扫描到 video-avatar-stage-live-qa.md'
  );
  const genDocs = scanDiskOverlays({ stage: 'video', scopes: ['generation'] });
  assert.equal(
    genDocs.some((d) => d.id === 'video-avatar-stage-live-qa'),
    false,
    'live-qa 规范不应混入常规视频 generation scope'
  );
});

test('Webhook Token 安全鉴权：自动签发、401 拦截、多通道传参放行、一键轮换与旧数据兼容', async () => {
  const { dir, storePath, mediaDir, stage } = setupTempStageEnv();
  resetStageLiveRuntimeState(stage.id);

  assert.ok(stage.webhookToken?.startsWith('avs_'), '新建主播台应默认签发 avs_ 高熵令牌');
  const initialToken = stage.webhookToken!;

  const srv = await startTestServer((testApp) => {
    registerAvatarStageLiveRoutes(testApp, {
      sanitizeAvatarStageForClient,
      customStorePath: storePath,
      mediaDir,
    });
    testApp.get('/api/avatar-stages/:id', (req, res) => {
      const store = loadStore(storePath);
      const hit = (store.avatarStages || []).find((s) => s.id === req.params.id);
      if (!hit) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      res.json({ stage: sanitizeAvatarStageForClient(hit) });
    });
  });

  try {
    // 关闭冷却以便连续测试各种鉴权通道
    await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/live-policy`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cooldownSec: 0 }),
    });

    // 1. 无令牌 -> 401
    const noTokenRes = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(noTokenRes.status, 401);
    const noTokenBody = (await noTokenRes.json()) as { code?: string };
    assert.equal(noTokenBody.code, 'INVALID_STAGE_TOKEN');

    // 2. 错误令牌 -> 401
    const badTokenRes = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-stage-token': 'avs_wrong_token_value',
      },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(badTokenRes.status, 401);

    // 3. 正确 x-stage-token -> 200
    const headerOk = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-stage-token': initialToken,
      },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(headerOk.status, 200);

    // 4. Authorization: Bearer -> 200
    const bearerOk = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initialToken}`,
      },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(bearerOk.status, 200);

    // 5. body.token -> 200
    const bodyOk = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandKey: 'heart', token: initialToken }),
    });
    assert.equal(bodyOk.status, 200);

    // 6. 轮换令牌 -> 旧令牌 401，新令牌 200
    const rotateRes = await fetch(
      `${srv.baseUrl}/api/avatar-stages/${stage.id}/webhook-token/rotate`,
      { method: 'POST' }
    );
    assert.equal(rotateRes.status, 200);
    const rotated = (await rotateRes.json()) as { webhookToken: string };
    assert.ok(rotated.webhookToken.startsWith('avs_'));
    assert.notEqual(rotated.webhookToken, initialToken);

    const oldAfterRotate = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-stage-token': initialToken,
      },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(oldAfterRotate.status, 401, '轮换后旧令牌必须立刻失效');

    const newAfterRotate = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-stage-token': rotated.webhookToken,
      },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(newAfterRotate.status, 200, '轮换后新令牌应立即放行');

    // 7. 老数据无 webhookToken：首次 GET 访问自动补发高熵令牌
    const rawStore = loadStore(storePath);
    delete rawStore.avatarStages![0]!.webhookToken;
    saveStore(rawStore, storePath);

    // 未访问 GET 前直接调 /command 兼容旧测试放行
    const legacyDirect = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandKey: 'heart' }),
    });
    assert.equal(legacyDirect.status, 200, '历史未设 token 的旧数据直接调 /command 应向后兼容');

    // 首次 GET 自动补发 token
    const getRes = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}`);
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as { stage: { webhookToken?: string } };
    assert.ok(getBody.stage.webhookToken?.startsWith('avs_'), '首次访问旧数据应自动补发 webhookToken');
  } finally {
    await srv.close();
    resetStageLiveRuntimeState(stage.id);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('导播防刷屏冷却（Cooldown）与高优先级穿透机制', async () => {
  const { dir, storePath, mediaDir, stage } = setupTempStageEnv();
  resetStageLiveRuntimeState(stage.id);
  const token = stage.webhookToken!;

  const srv = await startTestServer((testApp) => {
    registerAvatarStageLiveRoutes(testApp, {
      sanitizeAvatarStageForClient,
      customStorePath: storePath,
      mediaDir,
    });
  });

  try {
    const policyRes = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/live-policy`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cooldownSec: 10, allowHighPriorityBypass: true }),
    });
    assert.equal(policyRes.status, 200);

    // 第一次普通指令放行
    const first = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-stage-token': token },
      body: JSON.stringify({ commandKey: 'heart', priority: 'normal' }),
    });
    assert.equal(first.status, 200);

    // 冷却期内第二次普通指令返回 429 throttled
    const second = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-stage-token': token },
      body: JSON.stringify({ commandKey: 'heart', priority: 'normal' }),
    });
    assert.equal(second.status, 429);
    const secondBody = (await second.json()) as {
      throttled?: boolean;
      code?: string;
      retryAfterMs?: number;
    };
    assert.equal(secondBody.throttled, true);
    assert.equal(secondBody.code, 'COMMAND_COOLDOWN');
    assert.ok((secondBody.retryAfterMs || 0) > 0);

    // 高优先级指令穿透冷却放行
    const high = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-stage-token': token },
      body: JSON.stringify({ commandKey: 'heart', priority: 'high', source: 'vip-gift' }),
    });
    assert.equal(high.status, 200);
    const highBody = (await high.json()) as {
      bypassedCooldown?: boolean;
      priority?: string;
    };
    assert.equal(highBody.bypassedCooldown, true);
    assert.equal(highBody.priority, 'high');

    // 关闭高优穿透后，高优先级同样受限流保护
    await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/live-policy`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cooldownSec: 10, allowHighPriorityBypass: false }),
    });
    const highBlocked = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-stage-token': token },
      body: JSON.stringify({ commandKey: 'heart', priority: 'high' }),
    });
    assert.equal(highBlocked.status, 429);
  } finally {
    await srv.close();
    resetStageLiveRuntimeState(stage.id);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('实时弹幕问答与服务端 TTS（/v1/audio/speech 成功落盘广播、失败显式报错不降级、一键转存口播片段）', async () => {
  const { dir, storePath, mediaDir, stage } = setupTempStageEnv();
  resetStageLiveRuntimeState(stage.id);

  let capturedTtsUrl = '';
  let capturedTtsPayload: Record<string, unknown> = {};
  let shouldFailTts = false;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    capturedTtsUrl = String(input);
    capturedTtsPayload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    if (shouldFailTts) {
      return new Response('upstream tts overloaded', { status: 503 });
    }
    const fakeMp3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x0fMOCK_MP3_BYTES');
    return new Response(fakeMp3, {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  };

  let capturedPolicyMarkdown = '';
  const mockLlm = async (input: { policyMarkdown: string; viewerName: string; question: string }) => {
    capturedPolicyMarkdown = input.policyMarkdown;
    return `谢谢${input.viewerName || '宝子'}提问，这款面料冰感透气，夏天穿完全不闷热，可以放心拍！`;
  };

  const receivedSseTts: StageLiveQaItem[] = [];
  const unsub = subscribeStageLiveTtsReplies(stage.id, (ev) => {
    receivedSseTts.push(ev);
  });

  const srv = await startTestServer((testApp) => {
    registerAvatarStageLiveRoutes(testApp, {
      sanitizeAvatarStageForClient,
      customStorePath: storePath,
      mediaDir,
      fetchImpl: mockFetch,
      llmReplyFn: mockLlm,
    });
  });

  try {
    // 1. 成功路径：LLM 答复 + /audio/speech MP3 落盘 + SSE 广播 + 自动转存固定口播片段
    const okResult = await runStageLiveQa({
      stageId: stage.id,
      viewerName: '小明',
      question: '这款夏天穿热不热？',
      speak: true,
      saveAsClip: true,
      settings: {
        ...loadStore(storePath).settings,
        agentProvider: 'openai',
        openaiBaseUrl: 'https://mock-openai.local/v1',
        openaiApiKey: 'sk-test-tts',
        openaiModel: 'gpt-5.4',
        deepseekBaseUrl: '',
        deepseekApiKey: '',
        deepseekModel: '',
        imageBaseUrl: '',
        imageApiKey: '',
        imageModel: '',
        videoProvider: 'volcengine-seedance',
        seedanceBaseUrl: '',
        seedanceApiKey: '',
        seedanceModel: '',
        seedanceApiFormat: 'auto',
        minimaxBaseUrl: '',
        minimaxSteps: 8,
        defaultVideoResolution: '480p',
        defaultBatchCount: 1,
        enableVisionQa: false,
        theme: 'atelier-light',
      },
      customStorePath: storePath,
      mediaDir,
      fetchImpl: mockFetch,
      llmReplyFn: mockLlm,
    });

    assert.ok(capturedPolicyMarkdown.includes('实时弹幕问答'), '应动态载入磁盘 live-qa Overlay 规范');
    assert.ok(capturedTtsUrl.endsWith('/audio/speech'), `应请求标准 /audio/speech，实际 ${capturedTtsUrl}`);
    assert.equal(capturedTtsPayload.voice, 'nova', '女性人设默认应自动选用 nova 音色');
    assert.equal(capturedTtsPayload.response_format, 'mp3');
    assert.equal(okResult.qaItem.ttsError, undefined);
    assert.ok(okResult.qaItem.audioUrl?.startsWith('/media/stage-tts-'));
    const writtenName = path.basename(okResult.qaItem.audioUrl!);
    assert.equal(fs.existsSync(path.join(mediaDir, writtenName)), true, 'MP3 音频文件应真实落盘');
    assert.equal(receivedSseTts.length, 1, '成功后应通过 SSE 广播 tts_reply 事件');
    assert.equal(receivedSseTts[0]?.audioUrl, okResult.qaItem.audioUrl);
    assert.ok(okResult.qaItem.savedClipId, 'saveAsClip=true 时应返回新建口播片段 ID');
    const savedClip = okResult.stage?.clips.find((c) => c.id === okResult.qaItem.savedClipId);
    assert.equal(savedClip?.kind, 'talking_script');
    assert.equal(savedClip?.speechScript, okResult.qaItem.answer);

    // 2. 失败路径：服务端 TTS 503 报错时，显式返回 ttsError 且不降级、仍保留文本答复、不广播假语音
    shouldFailTts = true;
    const failRes = await fetch(`${srv.baseUrl}/api/avatar-stages/${stage.id}/live-qa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        viewerName: '小红',
        question: '发货快不快？',
        speak: true,
      }),
    });
    assert.equal(failRes.status, 200);
    const failBody = (await failRes.json()) as { qaItem: StageLiveQaItem };
    assert.ok(failBody.qaItem.answer.includes('小红'), 'TTS 失败时仍应完整返回已生成的文本答复');
    assert.equal(failBody.qaItem.audioUrl, undefined, 'TTS 失败时不应伪造 audioUrl');
    assert.ok(
      failBody.qaItem.ttsError && failBody.qaItem.ttsError.includes('503'),
      `应向前端明确透出服务端 TTS 失败原因，实际：${failBody.qaItem.ttsError}`
    );
    assert.equal(receivedSseTts.length, 1, 'TTS 失败时不应广播 tts_reply');

    // 3. 通过独立接口将历史答复一键转存为固定口播片段
    const saveClipRes = await fetch(
      `${srv.baseUrl}/api/avatar-stages/${stage.id}/live-qa/save-clip`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qaId: failBody.qaItem.id,
          viewerName: failBody.qaItem.viewerName,
          question: failBody.qaItem.question,
          answer: failBody.qaItem.answer,
        }),
      }
    );
    assert.equal(saveClipRes.status, 201);
    const saveClipBody = (await saveClipRes.json()) as {
      clipId: string;
      stage: { clips: Array<{ id: string; kind: string; speechScript?: string }> };
    };
    const clip2 = saveClipBody.stage.clips.find((c) => c.id === saveClipBody.clipId);
    assert.equal(clip2?.kind, 'talking_script');
    assert.equal(clip2?.speechScript, failBody.qaItem.answer);
  } finally {
    unsub();
    await srv.close();
    resetStageLiveRuntimeState(stage.id);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
