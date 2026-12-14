import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { MEDIA_DIR } from '../paths.js';
import { createOpenAiSdkClient, normalizeBaseUrl } from '../providers/llmProvider.js';
import { scanDiskOverlays } from '../skills/skillRegistry.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import type {
  AvatarStageEntity,
  PersonaEntity,
  PersonaGender,
  ProviderSettings,
} from '../types.js';
import {
  addAvatarStageClip,
  dispatchAvatarStageCommand,
  getAvatarStageById,
  resolveSeamlessPlaybackPlan,
  subscribeAvatarStageCommands,
  type StageCommandEvent,
} from './avatarStageService.js';

export type StageCommandPriority = 'normal' | 'high';

export interface StageLivePolicy {
  cooldownSec: number;
  allowHighPriorityBypass: boolean;
}

export interface StageLiveQaItem {
  id: string;
  stageId: string;
  viewerName: string;
  question: string;
  answer: string;
  audioUrl?: string;
  ttsModel?: string;
  ttsVoice?: string;
  ttsError?: string;
  savedClipId?: string;
  createdAt: string;
}

export interface StageCooldownCheckResult {
  allowed: boolean;
  throttled: boolean;
  bypassedByPriority: boolean;
  retryAfterMs: number;
  retryAfterSec: number;
  policy: StageLivePolicy;
}

export interface StageLiveRouteDeps {
  sanitizeAvatarStageForClient: (stage: AvatarStageEntity) => unknown;
  customStorePath?: string;
  mediaDir?: string;
  fetchImpl?: typeof globalThis.fetch;
  llmReplyFn?: (input: StageLiveQaLlmInput) => Promise<string>;
}

export interface StageLiveQaLlmInput {
  stage: AvatarStageEntity;
  persona?: PersonaEntity;
  question: string;
  viewerName: string;
  policyMarkdown: string;
  settings: ProviderSettings;
}

export interface StageLiveQaResult {
  qaItem: StageLiveQaItem;
  stage?: AvatarStageEntity;
}

const DEFAULT_LIVE_POLICY: StageLivePolicy = {
  cooldownSec: 3,
  allowHighPriorityBypass: true,
};

type TtsReplyListener = (event: StageLiveQaItem) => void;

const livePolicies = new Map<string, StageLivePolicy>();
const lastCommandAtMap = new Map<string, number>();
let currentDispatchPriority: StageCommandPriority = 'normal';
const ttsSubscribers = new Map<string, Set<TtsReplyListener>>();
const qaHistoryMap = new Map<string, StageLiveQaItem[]>();

export function generateStageWebhookToken(): string {
  return `avs_${crypto.randomBytes(18).toString('base64url')}`;
}

export function ensureStageWebhookToken(
  stageId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  const existing = getAvatarStageById(stageId, customStorePath);
  if (!existing) return null;
  if (existing.webhookToken && existing.webhookToken.trim()) {
    return existing;
  }
  return mutateStore((store) => {
    const target = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!target) return null;
    if (!target.webhookToken || !target.webhookToken.trim()) {
      target.webhookToken = generateStageWebhookToken();
      target.updatedAt = new Date().toISOString();
    }
    return target;
  }, customStorePath);
}

export function ensureAllStagesWebhookTokens(customStorePath?: string): void {
  const store = loadStore(customStorePath);
  const stages = store.avatarStages || [];
  if (!stages.some((s) => !s.webhookToken || !s.webhookToken.trim())) {
    return;
  }
  mutateStore((s) => {
    const now = new Date().toISOString();
    for (const st of s.avatarStages || []) {
      if (!st.webhookToken || !st.webhookToken.trim()) {
        st.webhookToken = generateStageWebhookToken();
        st.updatedAt = now;
      }
    }
  }, customStorePath);
}

export function rotateStageWebhookToken(
  stageId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const target = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!target) return null;
    target.webhookToken = generateStageWebhookToken();
    target.updatedAt = new Date().toISOString();
    return target;
  }, customStorePath);
}

export function extractStageTokenFromRequest(req: express.Request): string {
  const headerToken = req.headers['x-stage-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1]?.trim()) {
      return m[1].trim();
    }
  }
  const bodyToken = (req.body as Record<string, unknown> | undefined)?.token;
  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }
  const queryToken = req.query?.token;
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  return '';
}

export function verifyStageWebhookToken(
  stage: AvatarStageEntity,
  suppliedToken: string
): { ok: boolean; mode: 'verified' | 'legacy-open' | 'rejected'; reason?: string } {
  const expected = (stage.webhookToken || '').trim();
  if (!expected) {
    return { ok: true, mode: 'legacy-open' };
  }
  const candidate = (suppliedToken || '').trim();
  if (!candidate) {
    return {
      ok: false,
      mode: 'rejected',
      reason: '缺少主播台指令令牌（请通过 x-stage-token 请求头、Authorization: Bearer 或 body.token 传入）',
    };
  }
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      mode: 'rejected',
      reason: '主播台指令令牌无效或已轮换',
    };
  }
  return { ok: true, mode: 'verified' };
}

export function getStageLivePolicy(stageId: string): StageLivePolicy {
  return {
    ...(livePolicies.get(stageId) || DEFAULT_LIVE_POLICY),
  };
}

export function updateStageLivePolicy(
  stageId: string,
  patch: Partial<StageLivePolicy>
): StageLivePolicy {
  const current = getStageLivePolicy(stageId);
  const nextCooldown =
    typeof patch.cooldownSec === 'number' && Number.isFinite(patch.cooldownSec)
      ? Math.max(0, Math.min(30, Math.round(patch.cooldownSec)))
      : current.cooldownSec;
  const nextBypass =
    typeof patch.allowHighPriorityBypass === 'boolean'
      ? patch.allowHighPriorityBypass
      : current.allowHighPriorityBypass;
  const next: StageLivePolicy = {
    cooldownSec: nextCooldown,
    allowHighPriorityBypass: nextBypass,
  };
  livePolicies.set(stageId, next);
  return next;
}

export function evaluateStageCommandCooldown(
  stageId: string,
  priority: StageCommandPriority = 'normal',
  nowMs = Date.now()
): StageCooldownCheckResult {
  const policy = getStageLivePolicy(stageId);
  const cooldownMs = policy.cooldownSec * 1000;
  const lastAt = lastCommandAtMap.get(stageId) || 0;
  const elapsedMs = lastAt > 0 ? nowMs - lastAt : Number.POSITIVE_INFINITY;

  if (cooldownMs > 0 && elapsedMs < cooldownMs) {
    if (priority === 'high' && policy.allowHighPriorityBypass) {
      lastCommandAtMap.set(stageId, nowMs);
      return {
        allowed: true,
        throttled: false,
        bypassedByPriority: true,
        retryAfterMs: 0,
        retryAfterSec: 0,
        policy,
      };
    }
    const retryAfterMs = Math.max(1, cooldownMs - elapsedMs);
    return {
      allowed: false,
      throttled: true,
      bypassedByPriority: false,
      retryAfterMs,
      retryAfterSec: Math.ceil(retryAfterMs / 1000),
      policy,
    };
  }

  lastCommandAtMap.set(stageId, nowMs);
  return {
    allowed: true,
    throttled: false,
    bypassedByPriority: false,
    retryAfterMs: 0,
    retryAfterSec: 0,
    policy,
  };
}

export function resetStageLiveRuntimeState(stageId?: string): void {
  if (stageId) {
    livePolicies.delete(stageId);
    lastCommandAtMap.delete(stageId);
    qaHistoryMap.delete(stageId);
    return;
  }
  livePolicies.clear();
  lastCommandAtMap.clear();
  currentDispatchPriority = 'normal';
  qaHistoryMap.clear();
}

export function subscribeStageLiveTtsReplies(
  stageId: string,
  listener: TtsReplyListener
): () => void {
  let set = ttsSubscribers.get(stageId);
  if (!set) {
    set = new Set();
    ttsSubscribers.set(stageId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      ttsSubscribers.delete(stageId);
    }
  };
}

export function broadcastStageTtsReply(item: StageLiveQaItem): void {
  const set = ttsSubscribers.get(item.stageId);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(item);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function listStageLiveQaHistory(stageId: string): StageLiveQaItem[] {
  return [...(qaHistoryMap.get(stageId) || [])];
}

function recordQaHistory(item: StageLiveQaItem): void {
  const prev = qaHistoryMap.get(item.stageId) || [];
  const next = [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 30);
  qaHistoryMap.set(item.stageId, next);
}

function defaultVoiceByGender(gender?: PersonaGender): string {
  if (gender === 'female') return 'nova';
  if (gender === 'male') return 'onyx';
  return 'alloy';
}

function sanitizeSpokenReply(raw: string): string {
  return (raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^["'“”「」\s]+|["'“”「」\s]+$/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function loadLiveQaGuidanceMarkdown(): string {
  const docs = scanDiskOverlays({ stage: 'video', scopes: ['live-qa'] });
  return docs.map((d) => d.content).join('\n\n').trim();
}

async function generateLiveQaReplyWithLlm(input: StageLiveQaLlmInput): Promise<string> {
  const { client, channel } = createOpenAiSdkClient(input.settings);
  const personaLines = [
    `主播名称：${input.stage.personaName}`,
    input.persona?.profile.archetype ? `人物定位：${input.persona.profile.archetype}` : '',
    input.persona?.profile.ageAndIdentity ? `身份背景：${input.persona.profile.ageAndIdentity}` : '',
    input.persona?.profile.personalityAndTension
      ? `性格特点：${input.persona.profile.personalityAndTension}`
      : '',
    input.persona?.profile.temperamentAndAppeal
      ? `气质风格：${input.persona.profile.temperamentAndAppeal}`
      : '',
    input.stage.voiceDescriptor ? `声线语气：${input.stage.voiceDescriptor}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const systemContent = [input.policyMarkdown, personaLines].filter(Boolean).join('\n\n');
  const userContent = input.viewerName
    ? `观众「${input.viewerName}」发弹幕问：${input.question}`
    : `直播间观众发弹幕问：${input.question}`;

  const completion = await client.chat.completions.create({
    model: channel.modelName,
    temperature: 0.7,
    max_tokens: 180,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent },
    ],
  });

  const text = sanitizeSpokenReply(completion.choices[0]?.message?.content || '');
  if (!text) {
    throw new Error('模型未返回有效的主播答复内容');
  }
  return text;
}

export async function synthesizeStageTtsAudio(params: {
  text: string;
  voice?: string;
  model?: string;
  gender?: PersonaGender;
  settings?: ProviderSettings;
  mediaDir?: string;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<{ audioUrl: string; filePath: string; modelUsed: string; voiceUsed: string }> {
  const settings = params.settings || getEffectiveSettings();
  const fetchFn = params.fetchImpl || globalThis.fetch;
  const rawBase =
    process.env.OPENAI_TTS_BASE_URL ||
    settings.openaiBaseUrl ||
    process.env.OPENAI_BASE_URL ||
    'https://api.openai.com/v1';
  const baseUrl = normalizeBaseUrl(rawBase);
  const apiKey = (
    process.env.OPENAI_TTS_API_KEY ||
    settings.openaiApiKey ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  if (!apiKey) {
    throw new Error(
      '尚未配置服务端 TTS API Key（请配置 OPENAI_TTS_API_KEY 或 OPENAI_API_KEY）'
    );
  }

  const explicitModel = (params.model || process.env.OPENAI_TTS_MODEL || '').trim();
  const primaryModel = explicitModel || 'gpt-4o-mini-tts';
  const voiceUsed =
    (params.voice || process.env.OPENAI_TTS_VOICE || '').trim() ||
    defaultVoiceByGender(params.gender);

  const requestSpeech = async (modelName: string) => {
    const res = await fetchFn(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: modelName,
        voice: voiceUsed,
        input: params.text,
        response_format: 'mp3',
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const snippet = errBody.slice(0, 220).replace(/\s+/g, ' ').trim();
      const err = new Error(
        `服务端 TTS 合成失败 (HTTP ${res.status}${snippet ? `: ${snippet}` : ''})`
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0) {
      throw new Error('服务端 TTS 返回了空音频文件');
    }
    return { buf, modelUsed: modelName };
  };

  let result: { buf: Buffer; modelUsed: string };
  try {
    result = await requestSpeech(primaryModel);
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (!explicitModel && primaryModel === 'gpt-4o-mini-tts' && (status === 400 || status === 404)) {
      result = await requestSpeech('tts-1');
    } else {
      throw err;
    }
  }

  const targetDir = params.mediaDir || MEDIA_DIR;
  await fs.promises.mkdir(targetDir, { recursive: true });
  const fileName = `stage-tts-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.mp3`;
  const filePath = path.join(targetDir, fileName);
  await fs.promises.writeFile(filePath, result.buf);

  return {
    audioUrl: `/media/${fileName}`,
    filePath,
    modelUsed: result.modelUsed,
    voiceUsed,
  };
}

export function estimateTalkingDurationSec(text: string): number {
  const chars = (text || '').replace(/\s+/g, '').length;
  const raw = Math.ceil(chars / 4.2) + 2;
  return Math.max(5, Math.min(30, raw));
}

export function saveLiveQaAsTalkingClip(params: {
  stageId: string;
  qaId?: string;
  question?: string;
  viewerName?: string;
  answer: string;
  sceneId?: string;
  customStorePath?: string;
}): { stage: AvatarStageEntity; clipId: string } {
  const stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) {
    throw new Error('数字主播台不存在');
  }
  const cleanAnswer = sanitizeSpokenReply(params.answer);
  if (!cleanAnswer) {
    throw new Error('口播正文不能为空');
  }
  const cleanQuestion = (params.question || '').trim().slice(0, 24);
  const viewer = (params.viewerName || '').trim();
  const targetSceneId =
    params.sceneId && stage.scenes.some((sc) => sc.id === params.sceneId)
      ? params.sceneId
      : stage.defaultSceneId;

  const durationSec = estimateTalkingDurationSec(cleanAnswer);
  const labelBase = cleanQuestion ? `问答：${cleanQuestion.slice(0, 12)}` : '弹幕口播回复';

  const updated = addAvatarStageClip(
    stage.id,
    {
      kind: 'talking_script',
      title: cleanQuestion ? `弹幕问答 · ${cleanQuestion}` : '弹幕问答 · 固定口播片段',
      commandKey: `qa_${crypto.randomUUID().slice(0, 6)}`,
      commandLabel: labelBase,
      sceneId: targetSceneId,
      durationSec,
      speechScript: cleanAnswer,
      synopsis: viewer
        ? `主播面带真诚微笑回应观众「${viewer}」的弹幕提问，自然手势配合口播解答后平稳回到锚点站姿。`
        : '主播面带真诚微笑回应观众弹幕提问，自然手势配合口播解答后平稳回到锚点站姿。',
      strictFirstLastFrame: true,
      autoPolishEdges: true,
    },
    params.customStorePath
  );
  if (!updated) {
    throw new Error('保存固定口播片段失败');
  }
  const newest = updated.clips[updated.clips.length - 1]!;
  if (params.qaId) {
    const list = qaHistoryMap.get(stage.id);
    const hit = list?.find((x) => x.id === params.qaId);
    if (hit) hit.savedClipId = newest.id;
  }
  return { stage: updated, clipId: newest.id };
}

export async function runStageLiveQa(params: {
  stageId: string;
  question: string;
  viewerName?: string;
  speak?: boolean;
  saveAsClip?: boolean;
  voice?: string;
  model?: string;
  sceneId?: string;
  settings?: ProviderSettings;
  customStorePath?: string;
  mediaDir?: string;
  fetchImpl?: typeof globalThis.fetch;
  llmReplyFn?: (input: StageLiveQaLlmInput) => Promise<string>;
}): Promise<StageLiveQaResult> {
  const question = (params.question || '').trim();
  if (!question) {
    throw new Error('请输入观众提问或弹幕内容');
  }

  const store = loadStore(params.customStorePath);
  const stage = (store.avatarStages || []).find((s) => s.id === params.stageId);
  if (!stage) {
    throw new Error('数字主播台不存在');
  }
  const persona = store.personas.find((p) => p.id === stage.personaId);
  const viewerName = (params.viewerName || '').trim().slice(0, 32);
  const settings = params.settings || getEffectiveSettings();
  const policyMarkdown = loadLiveQaGuidanceMarkdown();

  const generateFn = params.llmReplyFn || generateLiveQaReplyWithLlm;
  const answer = sanitizeSpokenReply(
    await generateFn({
      stage,
      persona,
      question,
      viewerName,
      policyMarkdown,
      settings,
    })
  );

  const qaItem: StageLiveQaItem = {
    id: `qa-${crypto.randomUUID().slice(0, 8)}`,
    stageId: stage.id,
    viewerName: viewerName || '直播间观众',
    question,
    answer,
    createdAt: new Date().toISOString(),
  };

  if (params.speak !== false) {
    try {
      const tts = await synthesizeStageTtsAudio({
        text: answer,
        voice: params.voice,
        model: params.model,
        gender: persona?.profile.gender,
        settings,
        mediaDir: params.mediaDir,
        fetchImpl: params.fetchImpl,
      });
      qaItem.audioUrl = tts.audioUrl;
      qaItem.ttsModel = tts.modelUsed;
      qaItem.ttsVoice = tts.voiceUsed;
    } catch (err) {
      qaItem.ttsError =
        err instanceof Error ? err.message : '服务端 TTS 语音合成失败';
    }
  }

  recordQaHistory(qaItem);

  if (qaItem.audioUrl) {
    broadcastStageTtsReply(qaItem);
  }

  let updatedStage: AvatarStageEntity | undefined;
  if (params.saveAsClip) {
    const saved = saveLiveQaAsTalkingClip({
      stageId: stage.id,
      qaId: qaItem.id,
      question,
      viewerName,
      answer,
      sceneId: params.sceneId,
      customStorePath: params.customStorePath,
    });
    qaItem.savedClipId = saved.clipId;
    updatedStage = saved.stage;
  }

  return { qaItem, stage: updatedStage };
}

/**
 * 统一注册真实直播间落地能力路由（鉴权、防刷屏冷却、SSE 语音插播、OBS 推流联动、动态问答 TTS）：
 * 在 server/index.ts 中仅需 1 行引入 + 1 行调用（置于基础主播台路由之前），最大程度减少对共享文件的侵入。
 */
export function registerAvatarStageLiveRoutes(
  app: express.Express,
  deps: StageLiveRouteDeps
): void {
  const { sanitizeAvatarStageForClient, customStorePath } = deps;

  // 老数据首次访问 GET /api/avatar-stages* 时自动补发高熵 webhookToken
  app.use('/api/avatar-stages', (req, _res, next) => {
    if (req.method === 'GET' && !req.path.endsWith('/events')) {
      ensureAllStagesWebhookTokens(customStorePath);
    }
    next();
  });

  // 轮换外部指令安全令牌
  app.post('/api/avatar-stages/:id/webhook-token/rotate', (req, res) => {
    const updated = rotateStageWebhookToken(req.params.id, customStorePath);
    if (!updated) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.json({
      stage: sanitizeAvatarStageForClient(updated),
      webhookToken: updated.webhookToken,
    });
  });

  // 读取 / 更新导播防刷屏冷却策略
  app.get('/api/avatar-stages/:id/live-policy', (req, res) => {
    const stage = getAvatarStageById(req.params.id, customStorePath);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.json({ policy: getStageLivePolicy(stage.id) });
  });

  app.patch('/api/avatar-stages/:id/live-policy', (req, res) => {
    const stage = getAvatarStageById(req.params.id, customStorePath);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    const body = req.body || {};
    const policy = updateStageLivePolicy(stage.id, {
      cooldownSec:
        typeof body.cooldownSec === 'number' ? body.cooldownSec : undefined,
      allowHighPriorityBypass:
        typeof body.allowHighPriorityBypass === 'boolean'
          ? body.allowHighPriorityBypass
          : undefined,
    });
    res.json({ policy });
  });

  // SSE 实时事件流（同时承载 command 指令事件与 tts_reply 实时语音播报事件）
  app.get('/api/avatar-stages/:id/events', (req, res) => {
    const stage = getAvatarStageById(req.params.id, customStorePath);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', stageId: stage.id })}\n\n`);

    const unsubCmd = subscribeAvatarStageCommands(stage.id, (ev: StageCommandEvent) => {
      const priority = currentDispatchPriority;
      res.write(
        `data: ${JSON.stringify({ type: 'command', event: { ...ev, priority } })}\n\n`
      );
    });
    const unsubTts = subscribeStageLiveTtsReplies(stage.id, (qaEvent: StageLiveQaItem) => {
      res.write(`data: ${JSON.stringify({ type: 'tts_reply', event: qaEvent })}\n\n`);
    });
    const keepalive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepalive);
      unsubCmd();
      unsubTts();
    });
  });

  // 外部远程指令触发接口（webhookToken 安全鉴权 + 冷却限流与高优先级穿透）
  app.post('/api/avatar-stages/:id/command', (req, res) => {
    const stage = getAvatarStageById(req.params.id, customStorePath);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }

    const suppliedToken = extractStageTokenFromRequest(req);
    const authResult = verifyStageWebhookToken(stage, suppliedToken);
    if (!authResult.ok) {
      res.status(401).json({
        ok: false,
        code: 'INVALID_STAGE_TOKEN',
        error: authResult.reason || '主播台指令鉴权失败',
      });
      return;
    }

    const body = req.body || {};
    const priority: StageCommandPriority = body.priority === 'high' ? 'high' : 'normal';
    const cooldown = evaluateStageCommandCooldown(stage.id, priority);
    if (!cooldown.allowed) {
      res.status(429).json({
        ok: false,
        throttled: true,
        code: 'COMMAND_COOLDOWN',
        error: `指令冷却中，请 ${cooldown.retryAfterSec} 秒后再试（高优先级指令可穿透冷却）`,
        retryAfterMs: cooldown.retryAfterMs,
        retryAfterSec: cooldown.retryAfterSec,
      });
      return;
    }

    const currentSceneId =
      typeof body.currentSceneId === 'string' && body.currentSceneId.trim()
        ? body.currentSceneId.trim()
        : stage.defaultSceneId;

    const plan = resolveSeamlessPlaybackPlan({
      stage,
      currentSceneId,
      clipId: typeof body.clipId === 'string' ? body.clipId : undefined,
      commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
      targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
    });

    currentDispatchPriority = priority;
    let event: StageCommandEvent;
    try {
      event = dispatchAvatarStageCommand({
        stageId: stage.id,
        commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
        clipId: typeof body.clipId === 'string' ? body.clipId : undefined,
        targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
        switchMode: body.switchMode === 'instant' ? 'instant' : 'beat',
        source: typeof body.source === 'string' ? body.source : 'api',
      });
    } finally {
      currentDispatchPriority = 'normal';
    }

    res.json({
      ok: true,
      priority,
      bypassedCooldown: cooldown.bypassedByPriority,
      event: { ...event, priority },
      plan: {
        stepClipIds: plan.steps.map((c) => c.id),
        stepLabels: plan.steps.map((c) => c.commandLabel),
        finalSceneId: plan.finalSceneId,
        usedBridgeCount: plan.usedBridgeCount,
        missingBridge: plan.missingBridge,
        reason: plan.reason,
      },
    });
  });

  // 查询历史实时弹幕问答记录
  app.get('/api/avatar-stages/:id/live-qa', (req, res) => {
    const stage = getAvatarStageById(req.params.id, customStorePath);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.json({ items: listStageLiveQaHistory(stage.id) });
  });

  // 实时弹幕/动态问答 + 服务端 OpenAI /v1/audio/speech TTS 插播（不降级浏览器语音）
  app.post('/api/avatar-stages/:id/live-qa', async (req, res) => {
    try {
      const body = req.body || {};
      const result = await runStageLiveQa({
        stageId: req.params.id,
        question: String(body.question || ''),
        viewerName: typeof body.viewerName === 'string' ? body.viewerName : undefined,
        speak: body.speak !== false,
        saveAsClip: body.saveAsClip === true,
        voice: typeof body.voice === 'string' ? body.voice : undefined,
        model: typeof body.model === 'string' ? body.model : undefined,
        sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
        settings: getEffectiveSettings(),
        customStorePath,
        mediaDir: deps.mediaDir,
        fetchImpl: deps.fetchImpl,
        llmReplyFn: deps.llmReplyFn,
      });

      res.json({
        qaItem: result.qaItem,
        stage: result.stage ? sanitizeAvatarStageForClient(result.stage) : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '实时问答处理失败';
      const status = message.includes('不存在') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });

  // 将历史弹幕答复一键转存为固定口播片段
  app.post('/api/avatar-stages/:id/live-qa/save-clip', (req, res) => {
    try {
      const body = req.body || {};
      const saved = saveLiveQaAsTalkingClip({
        stageId: req.params.id,
        qaId: typeof body.qaId === 'string' ? body.qaId : undefined,
        question: typeof body.question === 'string' ? body.question : undefined,
        viewerName: typeof body.viewerName === 'string' ? body.viewerName : undefined,
        answer: String(body.answer || ''),
        sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
        customStorePath,
      });
      res.status(201).json({
        stage: sanitizeAvatarStageForClient(saved.stage),
        clipId: saved.clipId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '转存固定口播片段失败';
      const status = message.includes('不存在') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });
}
