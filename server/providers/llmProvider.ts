import OpenAI from 'openai';
import {
  OpenAIProvider,
  setTracingDisabled,
  type ModelProvider,
} from '@openai/agents';
import type { ProviderSettings } from '../types.js';

setTracingDisabled(true);

export interface ActiveLlmChannel {
  provider: 'openai' | 'deepseek';
  baseUrl: string;
  apiKey: string;
  modelName: string;
  isDeepseekOfficial: boolean;
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return 'https://api.openai.com/v1';
  if (/\/v1$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

export function resolveActiveLlmChannel(
  settings: ProviderSettings
): ActiveLlmChannel | null {
  if (settings.agentProvider === 'deepseek' && settings.deepseekApiKey.trim()) {
    const baseUrl = normalizeBaseUrl(settings.deepseekBaseUrl);
    return {
      provider: 'deepseek',
      baseUrl,
      apiKey: settings.deepseekApiKey.trim(),
      modelName: settings.deepseekModel.trim() || 'deepseek-chat',
      isDeepseekOfficial: /api\.deepseek\.com/i.test(baseUrl),
    };
  }
  const openaiKey = settings.openaiApiKey.trim();
  if (openaiKey) {
    return {
      provider: 'openai',
      baseUrl: normalizeBaseUrl(settings.openaiBaseUrl),
      apiKey: openaiKey,
      modelName: settings.openaiModel.trim() || 'gpt-5.4',
      isDeepseekOfficial: false,
    };
  }
  if (settings.deepseekApiKey.trim()) {
    const baseUrl = normalizeBaseUrl(settings.deepseekBaseUrl);
    return {
      provider: 'deepseek',
      baseUrl,
      apiKey: settings.deepseekApiKey.trim(),
      modelName: settings.deepseekModel.trim() || 'deepseek-chat',
      isDeepseekOfficial: /api\.deepseek\.com/i.test(baseUrl),
    };
  }
  return null;
}

function createCompatFetch(opts: {
  isDeepseekOfficial: boolean;
  modelName: string;
  signal?: AbortSignal;
}): typeof globalThis.fetch {
  return async (input, init) => {
    let body = init?.body;
    if (typeof body === 'string') {
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        // 兼容中转站与 DeepSeek：移除 store 字段
        if ('store' in parsed) delete parsed.store;
        const isReasoningModel =
          !opts.isDeepseekOfficial && /^(o1|o3|o4|gpt-5|gpt-6)/i.test(opts.modelName);
        if (isReasoningModel) {
          if (typeof parsed.max_tokens === 'number') {
            if (parsed.max_completion_tokens === undefined) {
              parsed.max_completion_tokens = parsed.max_tokens;
            }
            delete parsed.max_tokens;
          }
          if (parsed.reasoning_effort === undefined) {
            parsed.reasoning_effort = 'low';
          }
        }
        if (opts.isDeepseekOfficial && typeof parsed.max_tokens === 'number') {
          parsed.max_tokens = Math.min(8192, parsed.max_tokens);
        }
        body = JSON.stringify(parsed);
      } catch {
        // leave body unchanged
      }
    }

    const retryStatuses = new Set([429, 502, 503, 504]);
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(new Error('LLM_TIMEOUT')), 90_000);
      const onOuterAbort = () => ctrl.abort(opts.signal?.reason);
      opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const res = await fetch(input, {
          ...init,
          body,
          signal: ctrl.signal,
        });
        if (retryStatuses.has(res.status) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (opts.signal?.aborted || attempt >= 2) throw err;
        await new Promise((r) => setTimeout(r, 1000));
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onOuterAbort);
      }
    }
    throw lastErr;
  };
}

export function createAgentsModelProvider(
  settings: ProviderSettings,
  signal?: AbortSignal
): { modelProvider: ModelProvider; channel: ActiveLlmChannel } {
  const channel = resolveActiveLlmChannel(settings);
  if (!channel) {
    throw new Error('尚未配置大模型 API Key，请先在右上角「设置」中填入 OpenAI 或 DeepSeek 密钥');
  }
  const client = new OpenAI({
    apiKey: channel.apiKey,
    baseURL: channel.baseUrl,
    fetch: createCompatFetch({
      isDeepseekOfficial: channel.isDeepseekOfficial,
      modelName: channel.modelName,
      signal,
    }),
  });
  const modelProvider = new OpenAIProvider({
    openAIClient: client,
    useResponses: false,
  });
  return { modelProvider, channel };
}

export function createOpenAiSdkClient(
  settings: ProviderSettings,
  signal?: AbortSignal
): { client: OpenAI; channel: ActiveLlmChannel } {
  const channel = resolveActiveLlmChannel(settings);
  if (!channel) {
    throw new Error('尚未配置大模型 API Key');
  }
  const client = new OpenAI({
    apiKey: channel.apiKey,
    baseURL: channel.baseUrl,
    fetch: createCompatFetch({
      isDeepseekOfficial: channel.isDeepseekOfficial,
      modelName: channel.modelName,
      signal,
    }),
  });
  return { client, channel };
}

export function tryParseJsonFromLlm<T>(raw: string): T | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : text;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
