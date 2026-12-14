import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AvatarStageClip,
  AvatarStageEntity,
  StageCommandPriority,
  StageLiveQaItem,
} from '../types.js';

export type StageSwitchMode = 'beat' | 'instant';

export interface StagePlaybackLogEntry {
  id: string;
  time: string;
  text: string;
  kind: 'idle' | 'action' | 'transition' | 'system';
}

export interface SeamlessStagePlayerHandle {
  triggerCommand: (params: {
    clipId?: string;
    commandKey?: string;
    targetSceneId?: string;
    switchMode?: StageSwitchMode;
    priority?: StageCommandPriority;
    source?: string;
  }) => { queuedLabels: string[]; missingBridge: boolean };
  playSequence: (clipIds: string[]) => void;
  getCurrentSceneId: () => string;
  getQueue: () => AvatarStageClip[];
  clearQueue: () => void;
  removeQueueAt: (index: number) => void;
  prioritizeQueueAt: (index: number) => void;
  togglePause: () => boolean;
  isPaused: () => boolean;
}

export interface SeamlessStagePlayerProps {
  stage: AvatarStageEntity;
  switchMode: StageSwitchMode;
  muted: boolean;
  cleanFeed?: boolean;
  showSubtitles?: boolean;
  onSceneChanged?: (sceneId: string) => void;
  onActiveClipChanged?: (clip: AvatarStageClip | null) => void;
  onQueueChange?: (queue: AvatarStageClip[]) => void;
  onPausedChange?: (paused: boolean) => void;
  onAutoplayBlocked?: () => void;
  onTtsReply?: (item: StageLiveQaItem) => void;
  onLog?: (entry: StagePlaybackLogEntry) => void;
}

const MAX_BLOB_CACHE_SIZE = 8;

interface BlobCacheEntry {
  objectUrl: string;
  lastUsedAt: number;
}

interface DeckAudioNodes {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}

function nowTimeText(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

function shouldDelayPrerollForSpeech(clip: AvatarStageClip): boolean {
  // 仅对超长纯口播（talking_script）缩短静音预热窗口以防抢首字；待机/互动比心/跨场景转场均有 0.6s 视觉起势，全部走完整 Pre-Roll
  return clip.kind === 'talking_script';
}

function isSameOriginPlayableUrl(src: string): boolean {
  const clean = (src || '').trim();
  if (!clean) return false;
  if (clean.startsWith('blob:') || clean.startsWith('/')) return true;
  if (typeof window === 'undefined') return false;
  try {
    const parsed = new URL(clean, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

function findClientTransitionPath(
  stage: AvatarStageEntity,
  fromSceneId: string,
  toSceneId: string
): AvatarStageClip[] | null {
  if (fromSceneId === toSceneId) return [];
  const edges = stage.clips.filter(
    (c) => c.kind === 'scene_transition' && c.targetSceneId && c.videoUrl
  );
  const visited = new Set<string>([fromSceneId]);
  const queue: Array<{ sceneId: string; path: AvatarStageClip[] }> = [
    { sceneId: fromSceneId, path: [] },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const edge of edges) {
      if (edge.sceneId !== cur.sceneId || !edge.targetSceneId) continue;
      if (visited.has(edge.targetSceneId)) continue;
      const nextPath = [...cur.path, edge];
      if (edge.targetSceneId === toSceneId) return nextPath;
      visited.add(edge.targetSceneId);
      queue.push({ sceneId: edge.targetSceneId, path: nextPath });
    }
  }
  return null;
}

function collectScenePriorityUrls(
  stage: AvatarStageEntity,
  sceneId: string,
  queuedClips: AvatarStageClip[]
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const pushUrl = (u?: string) => {
    if (!u || seen.has(u) || ordered.length >= MAX_BLOB_CACHE_SIZE) return;
    seen.add(u);
    ordered.push(u);
  };

  for (const q of queuedClips) pushUrl(q.videoUrl);
  for (const c of stage.clips) {
    if (c.sceneId === sceneId && c.kind === 'idle_loop') pushUrl(c.videoUrl);
  }
  for (const c of stage.clips) {
    if (c.sceneId === sceneId && c.kind === 'scene_transition') pushUrl(c.videoUrl);
  }
  for (const c of stage.clips) {
    if (
      c.sceneId === sceneId &&
      c.kind !== 'idle_loop' &&
      c.kind !== 'scene_transition'
    ) {
      pushUrl(c.videoUrl);
    }
  }
  return ordered;
}

/**
 * 广播级双轨 Pre-Roll 零卡顿无缝播放器：
 * 1) 提前 0.9s 后台加载下一段视频到场景 LRU 内存 Blob 缓存（上限 8 条自动淘汰防 OOM）；
 * 2) 无对白待机/转场在 0.24s 后台预起播、0.14s 动量切轨；带口播/动作音轨在 0.06s 同步起播+淡入杜绝吞首字；
 * 3) 双 `<video>` 轨道接入 WebAudio MediaElementAudioSourceNode + GainNode，切轨做 60~100ms 交叉淡化消灭咔哒声；
 * 4) 开声时叠加极轻连续室内环境空气声（Room Tone），消除切换时的声音真空断档。
 */
export const SeamlessStagePlayer = forwardRef<
  SeamlessStagePlayerHandle,
  SeamlessStagePlayerProps
>(
  (
    {
      stage,
      switchMode,
      muted,
      cleanFeed = false,
      showSubtitles = true,
      onSceneChanged,
      onActiveClipChanged,
      onQueueChange,
      onPausedChange,
      onAutoplayBlocked,
      onTtsReply,
      onLog,
    },
    ref
  ) => {
  const deck0Ref = useRef<HTMLVideoElement | null>(null);
  const deck1Ref = useRef<HTMLVideoElement | null>(null);

  const [activeDeck, setActiveDeck] = useState<0 | 1>(0);
  const activeDeckRef = useRef<0 | 1>(0);
  const [fadingDeck, setFadingDeck] = useState<0 | 1 | null>(null);
  const [transitionMs, setTransitionMs] = useState<number>(180);
  const [currentSceneId, setCurrentSceneId] = useState<string>(stage.defaultSceneId);
  const currentSceneIdRef = useRef<string>(stage.defaultSceneId);
  const [activeClip, setActiveClip] = useState<AvatarStageClip | null>(null);
  const activeClipRef = useRef<AvatarStageClip | null>(null);
  const [queuePreview, setQueuePreview] = useState<AvatarStageClip[]>([]);
  const [preloadedCount, setPreloadedCount] = useState<number>(0);
  const [priorityTargetCount, setPriorityTargetCount] = useState<number>(0);
  const [paused, setPaused] = useState<boolean>(false);
  const pausedRef = useRef<boolean>(false);
  const [activeSubtitle, setActiveSubtitle] = useState<StageLiveQaItem | null>(null);
  const ttsSpeakingRef = useRef<boolean>(false);
  const ttsQueueRef = useRef<StageLiveQaItem[]>([]);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const subtitleTimerRef = useRef<number | null>(null);

  const stageRef = useRef<AvatarStageEntity>(stage);
  stageRef.current = stage;
  const switchModeRef = useRef<StageSwitchMode>(switchMode);
  switchModeRef.current = switchMode;
  const mutedRef = useRef<boolean>(muted);
  mutedRef.current = muted;
  const onQueueChangeRef = useRef(onQueueChange);
  onQueueChangeRef.current = onQueueChange;
  const onPausedChangeRef = useRef(onPausedChange);
  onPausedChangeRef.current = onPausedChange;
  const onAutoplayBlockedRef = useRef(onAutoplayBlocked);
  onAutoplayBlockedRef.current = onAutoplayBlocked;
  const onTtsReplyRef = useRef(onTtsReply);
  onTtsReplyRef.current = onTtsReply;

  const syncQueueState = useCallback(() => {
    const snapshot = [...queueRef.current];
    setQueuePreview(snapshot);
    onQueueChangeRef.current?.(snapshot);
  }, []);

  const queueRef = useRef<AvatarStageClip[]>([]);
  const blobCacheRef = useRef<Map<string, BlobCacheEntry>>(new Map());
  const standbyStateRef = useRef<{
    deck: 0 | 1;
    clip: AvatarStageClip;
    prerollStarted: boolean;
  } | null>(null);
  const isHandingOffRef = useRef<boolean>(false);
  const idleCursorRef = useRef<number>(0);

  // 共享 WebAudio 上下文 + 双轨 GainNode + 极轻室内氛围底噪（Room Tone）
  const audioCtxRef = useRef<AudioContext | null>(null);
  const roomToneGainRef = useRef<GainNode | null>(null);
  const deckAudioMapRef = useRef<WeakMap<HTMLVideoElement, DeckAudioNodes>>(new WeakMap());
  const deckAudioFailedRef = useRef<WeakSet<HTMLVideoElement>>(new WeakSet());

  const getDeckEl = useCallback((deck: 0 | 1) => {
    return deck === 0 ? deck0Ref.current : deck1Ref.current;
  }, []);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (typeof AudioContext === 'undefined') return null;
    if (!audioCtxRef.current) {
      try {
        audioCtxRef.current = new AudioContext();
      } catch {
        return null;
      }
    }
    return audioCtxRef.current;
  }, []);

  const ensureDeckAudioNodes = useCallback(
    (el: HTMLVideoElement | null): { ctx: AudioContext; nodes: DeckAudioNodes } | null => {
      if (!el) return null;
      if (deckAudioFailedRef.current.has(el)) return null;
      const currentUrl = el.currentSrc || el.src;
      if (currentUrl && !isSameOriginPlayableUrl(currentUrl)) return null;

      const ctx = ensureAudioContext();
      if (!ctx) return null;

      const existing = deckAudioMapRef.current.get(el);
      if (existing) {
        return { ctx, nodes: existing };
      }

      try {
        const source = ctx.createMediaElementSource(el);
        const gain = ctx.createGain();
        gain.gain.value = 0;
        source.connect(gain);
        gain.connect(ctx.destination);
        const nodes: DeckAudioNodes = { source, gain };
        deckAudioMapRef.current.set(el, nodes);
        return { ctx, nodes };
      } catch {
        deckAudioFailedRef.current.add(el);
        return null;
      }
    },
    [ensureAudioContext]
  );

  // 挂载时初始化双轨默认静音（满足浏览器自动播放策略，并由命令式音频管线接管 muted）
  useEffect(() => {
    if (deck0Ref.current) deck0Ref.current.muted = true;
    if (deck1Ref.current) deck1Ref.current.muted = true;
  }, []);

  // 同步全局静音与 Room Tone 底噪
  useEffect(() => {
    const activeEl = getDeckEl(activeDeckRef.current);
    const standbyEl = getDeckEl(activeDeckRef.current === 0 ? 1 : 0);

    if (muted) {
      const ctx = audioCtxRef.current;
      if (ctx) {
        const now = ctx.currentTime;
        for (const el of [activeEl, standbyEl]) {
          const node = el ? deckAudioMapRef.current.get(el) : undefined;
          if (node) {
            node.gain.gain.cancelScheduledValues(now);
            node.gain.gain.setTargetAtTime(0, now, 0.03);
          }
        }
      }
      if (activeEl) activeEl.muted = true;
      if (standbyEl) standbyEl.muted = true;
    } else if (activeEl) {
      const attached = ensureDeckAudioNodes(activeEl);
      if (attached) {
        if (attached.ctx.state === 'suspended') {
          void attached.ctx.resume().catch(() => {});
        }
        activeEl.muted = false;
        const now = attached.ctx.currentTime;
        attached.nodes.gain.gain.cancelScheduledValues(now);
        attached.nodes.gain.gain.setValueAtTime(attached.nodes.gain.gain.value, now);
        const targetGain = ttsSpeakingRef.current ? 0.15 : 1;
        attached.nodes.gain.gain.linearRampToValueAtTime(targetGain, now + 0.08);
        if (standbyEl) {
          const standbyNode = deckAudioMapRef.current.get(standbyEl);
          if (standbyNode) {
            standbyNode.gain.gain.cancelScheduledValues(now);
            standbyNode.gain.gain.setValueAtTime(0, now);
          }
          standbyEl.muted = true;
        }
      } else {
        activeEl.muted = false;
        activeEl.volume = ttsSpeakingRef.current ? 0.15 : 1;
        if (standbyEl) standbyEl.muted = true;
      }
      if (activeEl.paused && !pausedRef.current) {
        void activeEl.play().catch(() => {});
      }
    }

    if (ttsAudioRef.current) {
      ttsAudioRef.current.muted = muted;
      if (!muted && ttsAudioRef.current.paused && ttsSpeakingRef.current) {
        void ttsAudioRef.current.play().catch(() => {});
      }
    }

    if (muted || paused) {
      if (roomToneGainRef.current && audioCtxRef.current) {
        roomToneGainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.08);
      }
      return;
    }

    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      if (!roomToneGainRef.current) {
        const bufferSize = ctx.sampleRate * 3;
        const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99765 * b0 + white * 0.099046;
          b1 = 0.963 * b1 + white * 0.2965164;
          b2 = 0.57 * b2 + white * 1.0526913;
          data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.015;
        }
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;

        const gain = ctx.createGain();
        gain.gain.value = 0;

        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start();
        roomToneGainRef.current = gain;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      roomToneGainRef.current.gain.setTargetAtTime(
        ttsSpeakingRef.current ? 0.008 : 0.035,
        ctx.currentTime,
        0.15
      );
    } catch {
      // ignore autoplay audio context restriction
    }
  }, [ensureAudioContext, ensureDeckAudioNodes, getDeckEl, muted, paused]);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        roomToneGainRef.current = null;
      }
    };
  }, []);

  const emitLog = useCallback(
    (text: string, kind: StagePlaybackLogEntry['kind'] = 'system') => {
      onLog?.({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: nowTimeText(),
        text,
        kind,
      });
    },
    [onLog]
  );

  const readyVideoClips = useMemo(
    () => stage.clips.filter((c) => Boolean(c.videoUrl)),
    [stage.clips]
  );

  const evictLruBlobCacheIfNeeded = useCallback((protectedUrls: Set<string>) => {
    const cache = blobCacheRef.current;
    while (cache.size >= MAX_BLOB_CACHE_SIZE) {
      let victimKey: string | null = null;
      let oldestTs = Number.POSITIVE_INFINITY;

      // 第一轮：优先淘汰非当前场景/非受保护的缓存项
      for (const [key, entry] of cache.entries()) {
        if (protectedUrls.has(key)) continue;
        if (entry.lastUsedAt < oldestTs) {
          oldestTs = entry.lastUsedAt;
          victimKey = key;
        }
      }

      // 第二轮：若全在优先集合内，仅保底保护当前正在播与后台待命的两条
      if (!victimKey) {
        const hardProtected = new Set<string>();
        if (activeClipRef.current?.videoUrl) hardProtected.add(activeClipRef.current.videoUrl);
        if (standbyStateRef.current?.clip.videoUrl) {
          hardProtected.add(standbyStateRef.current.clip.videoUrl);
        }
        for (const [key, entry] of cache.entries()) {
          if (hardProtected.has(key)) continue;
          if (entry.lastUsedAt < oldestTs) {
            oldestTs = entry.lastUsedAt;
            victimKey = key;
          }
        }
      }

      if (!victimKey) break;
      const victim = cache.get(victimKey);
      if (victim) {
        URL.revokeObjectURL(victim.objectUrl);
      }
      cache.delete(victimKey);
    }
  }, []);

  // 按场景优先级 LRU 内存 Blob 预加载（上限 8 条，淘汰旧场景释放内存防 OOM）
  useEffect(() => {
    let cancelled = false;
    const validStageUrls = new Set(
      stage.clips.map((c) => c.videoUrl).filter((u): u is string => Boolean(u))
    );
    const priorityUrls = collectScenePriorityUrls(stage, currentSceneId, queueRef.current);
    setPriorityTargetCount(priorityUrls.length);

    // 清理已从当前主播台删除或已切版本的失效缓存 URL
    const hardActive = new Set<string>();
    if (activeClipRef.current?.videoUrl) hardActive.add(activeClipRef.current.videoUrl);
    if (standbyStateRef.current?.clip.videoUrl) {
      hardActive.add(standbyStateRef.current.clip.videoUrl);
    }
    for (const [rawUrl, entry] of Array.from(blobCacheRef.current.entries())) {
      if (!validStageUrls.has(rawUrl) && !hardActive.has(rawUrl)) {
        URL.revokeObjectURL(entry.objectUrl);
        blobCacheRef.current.delete(rawUrl);
      }
    }

    const protectedSet = new Set<string>(priorityUrls);
    for (const u of hardActive) protectedSet.add(u);

    const loadPriority = async () => {
      const recount = () => {
        const count = priorityUrls.filter((u) => blobCacheRef.current.has(u)).length;
        if (!cancelled) setPreloadedCount(count);
      };
      recount();

      for (const url of priorityUrls) {
        if (cancelled) break;
        const existing = blobCacheRef.current.get(url);
        if (existing) {
          existing.lastUsedAt = Date.now();
          continue;
        }
        try {
          const resp = await fetch(url);
          if (!resp.ok || cancelled) continue;
          const blob = await resp.blob();
          if (cancelled) continue;
          evictLruBlobCacheIfNeeded(protectedSet);
          const objUrl = URL.createObjectURL(blob);
          blobCacheRef.current.set(url, { objectUrl: objUrl, lastUsedAt: Date.now() });
          recount();
        } catch {
          // 降级直连播放
        }
      }
      recount();
    };

    void loadPriority();
    return () => {
      cancelled = true;
    };
  }, [currentSceneId, evictLruBlobCacheIfNeeded, stage]);

  useEffect(() => {
    return () => {
      for (const entry of blobCacheRef.current.values()) {
        URL.revokeObjectURL(entry.objectUrl);
      }
      blobCacheRef.current.clear();
    };
  }, []);

  const applyAudioDucking = useCallback(
    (ducked: boolean) => {
      ttsSpeakingRef.current = ducked;
      const activeEl = getDeckEl(activeDeckRef.current);
      const targetVol = ducked ? 0.15 : 1;
      if (activeEl && !mutedRef.current) {
        const node = deckAudioMapRef.current.get(activeEl);
        if (node && audioCtxRef.current) {
          const now = audioCtxRef.current.currentTime;
          node.gain.gain.cancelScheduledValues(now);
          node.gain.gain.setTargetAtTime(targetVol, now, 0.08);
        } else {
          activeEl.volume = targetVol;
        }
      }
      if (roomToneGainRef.current && audioCtxRef.current && !mutedRef.current && !pausedRef.current) {
        roomToneGainRef.current.gain.setTargetAtTime(
          ducked ? 0.008 : 0.035,
          audioCtxRef.current.currentTime,
          0.12
        );
      }
    },
    [getDeckEl]
  );

  const pumpTtsQueue = useCallback(() => {
    if (ttsSpeakingRef.current) return;
    const nextItem = ttsQueueRef.current.shift();
    if (!nextItem || !nextItem.audioUrl) return;

    if (subtitleTimerRef.current !== null) {
      window.clearTimeout(subtitleTimerRef.current);
      subtitleTimerRef.current = null;
    }

    applyAudioDucking(true);
    setActiveSubtitle(nextItem);

    const audio = ttsAudioRef.current || new Audio();
    ttsAudioRef.current = audio;
    audio.src = nextItem.audioUrl;
    audio.muted = mutedRef.current;
    audio.volume = 1;

    const finishItem = () => {
      audio.onended = null;
      audio.onerror = null;
      if (ttsQueueRef.current.length > 0) {
        ttsSpeakingRef.current = false;
        pumpTtsQueue();
      } else {
        applyAudioDucking(false);
        subtitleTimerRef.current = window.setTimeout(() => {
          setActiveSubtitle(null);
          subtitleTimerRef.current = null;
        }, 1200);
      }
    };

    audio.onended = finishItem;
    audio.onerror = finishItem;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      void playPromise.catch((err) => {
        const isNotAllowed = err && typeof err === 'object' && 'name' in err && err.name === 'NotAllowedError';
        if (isNotAllowed && !mutedRef.current) {
          onAutoplayBlockedRef.current?.();
          audio.muted = true;
          void audio.play().catch(finishItem);
        } else {
          finishItem();
        }
      });
    }
  }, [applyAudioDucking]);

  useEffect(() => {
    return () => {
      if (subtitleTimerRef.current !== null) {
        window.clearTimeout(subtitleTimerRef.current);
      }
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current.src = '';
        ttsAudioRef.current = null;
      }
      ttsQueueRef.current = [];
      ttsSpeakingRef.current = false;
    };
  }, []);
  const resolvePlayableUrl = useCallback((rawUrl: string) => {
    const hit = blobCacheRef.current.get(rawUrl);
    if (hit) {
      hit.lastUsedAt = Date.now();
      return hit.objectUrl;
    }
    return rawUrl;
  }, []);

  // 无副作用只读窥视下一条待机循环，杜绝 rAF 每秒 60 次狂刷游标
  const peekNextIdleForScene = useCallback((sceneId: string): AvatarStageClip | null => {
    const st = stageRef.current;
    const sceneIdles = st.clips.filter(
      (c) => c.kind === 'idle_loop' && c.sceneId === sceneId && c.videoUrl
    );
    if (sceneIdles.length > 0) {
      return sceneIdles[idleCursorRef.current % sceneIdles.length]!;
    }
    const anyInScene = st.clips.find((c) => c.sceneId === sceneId && c.videoUrl);
    if (anyInScene) return anyInScene;
    return (
      st.clips.find((c) => c.kind === 'idle_loop' && c.videoUrl) ||
      st.clips.find((c) => c.videoUrl) ||
      null
    );
  }, []);

  // 仅在真正消费切轨时递增游标
  const commitIdleCursor = useCallback(() => {
    idleCursorRef.current += 1;
  }, []);

  const loadIntoStandbyDeck = useCallback(
    (clip: AvatarStageClip): 0 | 1 => {
      const nextDeck: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
      const el = getDeckEl(nextDeck);
      if (!el || !clip.videoUrl) return nextDeck;

      if (
        standbyStateRef.current?.deck === nextDeck &&
        standbyStateRef.current.clip.id === clip.id &&
        el.readyState >= 2
      ) {
        return nextDeck;
      }

      const playable = resolvePlayableUrl(clip.videoUrl);
      el.muted = true;
      const existingNode = deckAudioMapRef.current.get(el);
      if (existingNode && audioCtxRef.current) {
        const now = audioCtxRef.current.currentTime;
        existingNode.gain.gain.cancelScheduledValues(now);
        existingNode.gain.gain.setValueAtTime(0, now);
      }
      if (el.getAttribute('data-clip-id') !== clip.id || el.src !== playable) {
        el.setAttribute('data-clip-id', clip.id);
        el.src = playable;
        el.preload = 'auto';
        el.load();
      } else {
        el.pause();
        try {
          el.currentTime = 0;
        } catch {
          // ignore
        }
      }
      standbyStateRef.current = { deck: nextDeck, clip, prerollStarted: false };
      return nextDeck;
    },
    [getDeckEl, resolvePlayableUrl]
  );

  // Pre-Roll：提前在后台静音启动解码播放，确保无对白待机/转场切换瞬间已处于流畅动态帧
  const prerollStandbyDeck = useCallback(
    (clip: AvatarStageClip) => {
      const nextDeck = loadIntoStandbyDeck(clip);
      const st = standbyStateRef.current;
      if (!st || st.deck !== nextDeck || st.clip.id !== clip.id || st.prerollStarted) {
        return;
      }
      const el = getDeckEl(nextDeck);
      if (!el || el.readyState < 2) return;
      st.prerollStarted = true;
      el.muted = true;
      try {
        if (el.currentTime > 0.08) el.currentTime = 0;
      } catch {
        // ignore
      }
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        void p.catch(() => {
          if (standbyStateRef.current?.clip.id === clip.id) {
            standbyStateRef.current.prerollStarted = false;
          }
        });
      }
    },
    [getDeckEl, loadIntoStandbyDeck]
  );

  const crossfadeDeckAudio = useCallback(
    (nextEl: HTMLVideoElement, prevEl: HTMLVideoElement | null, fadeMs: number) => {
      const fadeSec = Math.max(0.06, Math.min(0.1, fadeMs / 1000));
      if (mutedRef.current) {
        nextEl.muted = true;
        if (prevEl && prevEl !== nextEl) prevEl.muted = true;
        return;
      }

      const nextAttached = ensureDeckAudioNodes(nextEl);
      if (nextAttached) {
        const { ctx, nodes: nextNodes } = nextAttached;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        nextEl.muted = false;
        const targetGain = ttsSpeakingRef.current ? 0.15 : 1;
        const now = ctx.currentTime;
        nextNodes.gain.gain.cancelScheduledValues(now);
        nextNodes.gain.gain.setValueAtTime(0, now);
        nextNodes.gain.gain.linearRampToValueAtTime(targetGain, now + fadeSec);

        if (prevEl && prevEl !== nextEl) {
          const prevNodes = deckAudioMapRef.current.get(prevEl);
          if (prevNodes) {
            prevNodes.gain.gain.cancelScheduledValues(now);
            prevNodes.gain.gain.setValueAtTime(prevNodes.gain.gain.value, now);
            prevNodes.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
          } else {
            prevEl.muted = true;
          }
        }
      } else {
        // 安全回落：跨域或不支持 WebAudio 时降级控制 muted
        nextEl.muted = false;
        nextEl.volume = ttsSpeakingRef.current ? 0.15 : 1;
        if (prevEl && prevEl !== nextEl) {
          prevEl.muted = true;
        }
      }
    },
    [ensureDeckAudioNodes]
  );

  const commitClipPlayback = useCallback(
    async (clip: AvatarStageClip, blendDurationMs = 180) => {
      if (!clip.videoUrl) return;
      isHandingOffRef.current = true;
      try {
        const nextDeck = loadIntoStandbyDeck(clip);
        const nextEl = getDeckEl(nextDeck);
        const prevDeck = activeDeckRef.current;
        const prevEl = getDeckEl(prevDeck);
        if (!nextEl) return;

        const delayPreroll = shouldDelayPrerollForSpeech(clip);
        const alreadyRolling =
          !delayPreroll &&
          standbyStateRef.current?.deck === nextDeck &&
          standbyStateRef.current.clip.id === clip.id &&
          standbyStateRef.current.prerollStarted &&
          !nextEl.paused &&
          nextEl.readyState >= 2;

        if (!alreadyRolling) {
          if (nextEl.readyState < 2) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                nextEl.removeEventListener('canplay', done);
                nextEl.removeEventListener('loadeddata', done);
                resolve();
              };
              nextEl.addEventListener('canplay', done, { once: true });
              nextEl.addEventListener('loadeddata', done, { once: true });
              window.setTimeout(done, 350);
            });
          }
          try {
            nextEl.currentTime = 0;
          } catch {
            // ignore
          }
          const playPromise = nextEl.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            await playPromise.catch(async () => {
              if (!mutedRef.current) {
                nextEl.muted = true;
                onAutoplayBlockedRef.current?.();
                await nextEl.play().catch(() => {});
              }
            });
          }
        }

        // 平滑 60~100ms 音频交叉淡化 + GPU 硬件加速动量交叉切轨
        const audioFadeMs = Math.max(60, Math.min(100, blendDurationMs || 80));
        crossfadeDeckAudio(nextEl, prevEl, audioFadeMs);
        if (!mutedRef.current && nextEl.paused) {
          await nextEl.play().catch(async () => {
            nextEl.muted = true;
            onAutoplayBlockedRef.current?.();
            await nextEl.play().catch(() => {});
          });
        }
        // 单向 Over-Layer 盖层溶入：旧轨稳居 zIndex:2 保持 opacity:1 绝不透底，新轨在 zIndex:3 从 0→1 覆盖
        setTransitionMs(blendDurationMs);
        if (prevDeck !== nextDeck && blendDurationMs > 0) {
          setFadingDeck(prevDeck);
        } else {
          setFadingDeck(null);
        }
        activeDeckRef.current = nextDeck;
        setActiveDeck(nextDeck);
        standbyStateRef.current = null;

        activeClipRef.current = clip;
        setActiveClip(clip);
        onActiveClipChanged?.(clip);

        const nextScene =
          clip.kind === 'scene_transition' && clip.targetSceneId
            ? clip.targetSceneId
            : clip.sceneId;
        if (nextScene !== currentSceneIdRef.current) {
          currentSceneIdRef.current = nextScene;
          setCurrentSceneId(nextScene);
          onSceneChanged?.(nextScene);
        }

        // 新轨完全覆盖（opacity=1）且音频淡出结束后，再把旧轨撤到最底层 opacity:0 并暂停，杜绝透底闪烁与单帧停滞
        if (prevEl && prevEl !== nextEl) {
          window.setTimeout(() => {
            if (activeDeckRef.current !== prevDeck) {
              setFadingDeck((cur) => (cur === prevDeck ? null : cur));
              prevEl.muted = true;
              prevEl.pause();
            }
          }, Math.max(120, Math.max(blendDurationMs, audioFadeMs) + 60));
        }

        const sceneObj = stageRef.current.scenes.find((s) => s.id === nextScene);
        if (clip.kind === 'scene_transition') {
          emitLog(`无缝转场 → ${sceneObj?.name || '目标场景'}（${clip.commandLabel}）`, 'transition');
        } else if (clip.kind === 'idle_loop') {
          emitLog(`待机闭环 · ${clip.commandLabel}`, 'idle');
        } else {
          emitLog(`执行指令 · ${clip.commandLabel}`, 'action');
        }
      } finally {
        isHandingOffRef.current = false;
      }
    },
    [
      crossfadeDeckAudio,
      emitLog,
      getDeckEl,
      loadIntoStandbyDeck,
      onActiveClipChanged,
      onSceneChanged,
    ]
  );

  const advanceToNextClip = useCallback(
    (blendMs = 180) => {
      if (isHandingOffRef.current || paused) return;
      let nextClip: AvatarStageClip | null = null;
      if (queueRef.current.length > 0) {
        nextClip = queueRef.current.shift() || null;
        syncQueueState();
      } else {
        nextClip = peekNextIdleForScene(currentSceneIdRef.current);
        if (nextClip && nextClip.kind === 'idle_loop') {
          commitIdleCursor();
        }
      }
      if (nextClip) {
        void commitClipPlayback(nextClip, blendMs);
      }
    },
    [commitClipPlayback, commitIdleCursor, paused, peekNextIdleForScene, syncQueueState]
  );

  // 切换主播台或首次出现可用视频时自动启动当前场景待机循环
  useEffect(() => {
    const validScene = stage.scenes.some((s) => s.id === currentSceneIdRef.current)
      ? currentSceneIdRef.current
      : stage.defaultSceneId;
    if (validScene !== currentSceneIdRef.current) {
      currentSceneIdRef.current = validScene;
      setCurrentSceneId(validScene);
    }

    const currentStillExists =
      activeClipRef.current &&
      stage.clips.some(
        (c) =>
          c.id === activeClipRef.current?.id &&
          c.videoUrl === activeClipRef.current?.videoUrl &&
          Boolean(c.videoUrl)
      );

    if (!currentStillExists && readyVideoClips.length > 0) {
      const initial = peekNextIdleForScene(validScene);
      if (initial) {
        if (initial.kind === 'idle_loop') commitIdleCursor();
        void commitClipPlayback(initial, 0);
      }
    }
  }, [
    stage.id,
    stage.defaultSceneId,
    stage.scenes,
    stage.clips,
    readyVideoClips.length,
    peekNextIdleForScene,
    commitIdleCursor,
    commitClipPlayback,
  ]);

  // 广播级帧级调度：
  // - 无对白待机/转场：0.90s 装载首帧 → 0.24s 后台静音 Pre-Roll → 0.14s 动量切轨；
  // - 带口播/动作音轨：0.90s 装载首帧停在 0.00s → 0.06s 同步起播 + 80ms 音频淡入，杜绝提前静音吞首字！
  useEffect(() => {
    if (paused) return;
    let rafId = 0;
    const tick = () => {
      const curEl = getDeckEl(activeDeckRef.current);
      if (
        curEl &&
        !curEl.paused &&
        Number.isFinite(curEl.duration) &&
        curEl.duration > 0.6 &&
        !isHandingOffRef.current
      ) {
        const remaining = curEl.duration - curEl.currentTime;
        const peek =
          queueRef.current[0] || peekNextIdleForScene(currentSceneIdRef.current);

        if (peek) {
          if (shouldDelayPrerollForSpeech(peek)) {
            if (remaining <= 0.9 && remaining > 0.14) {
              loadIntoStandbyDeck(peek);
            } else if (remaining <= 0.14) {
              advanceToNextClip(120);
            }
          } else {
            // 待机、互动比心、跨场景转场统一走完整 Pre-Roll：提前 0.26s 后台静音起播，剩余 0.18s 启动 180ms 单向盖层溶入
            if (remaining <= 0.9 && remaining > 0.26) {
              loadIntoStandbyDeck(peek);
            } else if (remaining <= 0.26 && remaining > 0.18) {
              prerollStandbyDeck(peek);
            } else if (remaining <= 0.18) {
              advanceToNextClip(180);
            }
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    advanceToNextClip,
    getDeckEl,
    loadIntoStandbyDeck,
    paused,
    peekNextIdleForScene,
    prerollStandbyDeck,
  ]);

  const triggerCommand = useCallback(
    (params: {
      clipId?: string;
      commandKey?: string;
      targetSceneId?: string;
      switchMode?: StageSwitchMode;
      priority?: StageCommandPriority;
      source?: string;
    }) => {
      const st = stageRef.current;
      const mode = params.switchMode || switchModeRef.current;
      const isHighPriority = params.priority === 'high';
      const ready = st.clips.filter((c) => Boolean(c.videoUrl));

      let projectedSceneId = currentSceneIdRef.current;
      if (!isHighPriority && queueRef.current.length > 0) {
        const tail = queueRef.current[queueRef.current.length - 1]!;
        projectedSceneId =
          tail.kind === 'scene_transition' && tail.targetSceneId
            ? tail.targetSceneId
            : tail.sceneId;
      }

      const toEnqueue: AvatarStageClip[] = [];
      let missingBridge = false;

      if (params.targetSceneId && !params.clipId && !params.commandKey) {
        if (params.targetSceneId === projectedSceneId) {
          emitLog('当前已在目标场景待机', 'system');
          return { queuedLabels: [], missingBridge: false };
        }
        const path = findClientTransitionPath(st, projectedSceneId, params.targetSceneId);
        if (path && path.length > 0) {
          toEnqueue.push(...path);
        } else {
          missingBridge = true;
          const targetIdle = peekNextIdleForScene(params.targetSceneId);
          if (targetIdle) toEnqueue.push(targetIdle);
        }
      } else {
        const targetClip = params.clipId
          ? ready.find((c) => c.id === params.clipId)
          : params.commandKey
            ? ready.find(
                (c) => c.sceneId === projectedSceneId && c.commandKey === params.commandKey
              ) || ready.find((c) => c.commandKey === params.commandKey)
            : undefined;

        if (!targetClip) {
          emitLog('目标指令尚未生成视频，请先合成或渲染该片段', 'system');
          return { queuedLabels: [], missingBridge: false };
        }

        if (targetClip.sceneId !== projectedSceneId) {
          const path = findClientTransitionPath(st, projectedSceneId, targetClip.sceneId);
          if (path && path.length > 0) {
            toEnqueue.push(...path);
          } else {
            missingBridge = true;
          }
        }
        toEnqueue.push(targetClip);
      }

      if (toEnqueue.length === 0) {
        return { queuedLabels: [], missingBridge };
      }

      if (isHighPriority) {
        queueRef.current.unshift(...toEnqueue);
      } else {
        queueRef.current.push(...toEnqueue);
      }
      syncQueueState();
      const head = queueRef.current[0]!;
      loadIntoStandbyDeck(head);

      const cur = activeClipRef.current;
      if (
        (mode === 'instant' && (!cur || cur.kind === 'idle_loop')) ||
        !cur
      ) {
        if (shouldDelayPrerollForSpeech(head)) {
          advanceToNextClip(missingBridge ? 160 : 120);
        } else {
          prerollStandbyDeck(head);
          window.setTimeout(() => {
            advanceToNextClip(missingBridge ? 200 : 180);
          }, 70);
        }
      } else if (missingBridge && mode === 'beat') {
        emitLog('提示：两场景间暂未生成桥接转场，将在本段结束后使用平滑微叠化切换', 'system');
      }

      return {
        queuedLabels: toEnqueue.map((c) => c.commandLabel),
        missingBridge,
      };
    },
    [advanceToNextClip, emitLog, loadIntoStandbyDeck, peekNextIdleForScene, prerollStandbyDeck, syncQueueState]
  );

  const playSequence = useCallback(
    (clipIds: string[]) => {
      const st = stageRef.current;
      const seq: AvatarStageClip[] = [];
      let cursorScene: string | null = currentSceneIdRef.current;
      for (const cid of clipIds) {
        const c = st.clips.find((x) => x.id === cid && x.videoUrl);
        if (!c) continue;
        if (cursorScene && cursorScene !== c.sceneId) {
          const bridge = findClientTransitionPath(st, cursorScene, c.sceneId);
          if (bridge) seq.push(...bridge);
        }
        seq.push(c);
        cursorScene =
          c.kind === 'scene_transition' && c.targetSceneId ? c.targetSceneId : c.sceneId;
      }
      if (seq.length === 0) return;
      queueRef.current = seq;
      syncQueueState();
      emitLog(`开始整条节目单无缝预演（共 ${seq.length} 段）`, 'system');
      advanceToNextClip(100);
    },
    [advanceToNextClip, emitLog, syncQueueState]
  );

  const clearQueue = useCallback(() => {
    if (queueRef.current.length === 0) return;
    queueRef.current = [];
    standbyStateRef.current = null;
    syncQueueState();
    emitLog('已清空待播队列，本段结束后恢复自然待机', 'system');
  }, [emitLog, syncQueueState]);

  const removeQueueAt = useCallback(
    (index: number) => {
      if (index < 0 || index >= queueRef.current.length) return;
      const [removed] = queueRef.current.splice(index, 1);
      syncQueueState();
      if (index === 0) {
        standbyStateRef.current = null;
        if (queueRef.current[0]) {
          loadIntoStandbyDeck(queueRef.current[0]);
        }
      }
      if (removed) {
        emitLog(`已从待播队列移除「${removed.commandLabel}」`, 'system');
      }
    },
    [emitLog, loadIntoStandbyDeck, syncQueueState]
  );

  const prioritizeQueueAt = useCallback(
    (index: number) => {
      if (index <= 0 || index >= queueRef.current.length) return;
      const [picked] = queueRef.current.splice(index, 1);
      if (!picked) return;
      queueRef.current.unshift(picked);
      syncQueueState();
      standbyStateRef.current = null;
      loadIntoStandbyDeck(picked);
      emitLog(`已将「${picked.commandLabel}」置顶插队播放`, 'system');
    },
    [emitLog, loadIntoStandbyDeck, syncQueueState]
  );

  const togglePause = useCallback((): boolean => {
    const el = getDeckEl(activeDeckRef.current);
    const nextPaused = !pausedRef.current;
    pausedRef.current = nextPaused;
    setPaused(nextPaused);
    onPausedChangeRef.current?.(nextPaused);
    if (el) {
      if (nextPaused) {
        el.pause();
      } else {
        void el.play().catch(() => {});
      }
    }
    return nextPaused;
  }, [getDeckEl]);

  useImperativeHandle(
    ref,
    () => ({
      triggerCommand,
      playSequence,
      getCurrentSceneId: () => currentSceneIdRef.current,
      getQueue: () => [...queueRef.current],
      clearQueue,
      removeQueueAt,
      prioritizeQueueAt,
      togglePause,
      isPaused: () => pausedRef.current,
    }),
    [triggerCommand, playSequence, clearQueue, removeQueueAt, prioritizeQueueAt, togglePause]
  );

  // SSE 订阅：支持外部直播弹幕/HTTP API 毫秒级驱动主播做动作、切场景与实时 TTS 语音插播
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/avatar-stages/${encodeURIComponent(stage.id)}/events`);
    es.onmessage = (msg) => {
      try {
        const data = JSON.parse(msg.data);
        if (data?.type === 'command' && data.event) {
          const ev = data.event;
          const prioTag = ev.priority === 'high' ? ' [高优插队]' : '';
          emitLog(
            `收到外部指令（${ev.source || 'API'}${prioTag}）：${ev.commandKey || ev.targetSceneId || ev.clipId}`,
            'system'
          );
          triggerCommand({
            clipId: ev.clipId,
            commandKey: ev.commandKey,
            targetSceneId: ev.targetSceneId,
            switchMode: ev.switchMode,
            priority: ev.priority === 'high' ? 'high' : 'normal',
            source: ev.source,
          });
        } else if (data?.type === 'tts_reply' && data.event) {
          const qaEv = data.event as StageLiveQaItem;
          onTtsReplyRef.current?.(qaEv);
          emitLog(`实时语音回复「${qaEv.viewerName || '观众'}」：${qaEv.answer}`, 'action');
          if (qaEv.audioUrl) {
            ttsQueueRef.current.push(qaEv);
            pumpTtsQueue();
          }
        }
      } catch {
        // ignore parse error
      }
    };
    return () => {
      es.close();
    };
  }, [stage.id, triggerCommand, emitLog, pumpTtsQueue]);

  const currentSceneObj =
    stage.scenes.find((s) => s.id === currentSceneId) || stage.scenes[0];

  const handleTogglePause = () => {
    togglePause();
  };

  const ratioClass =
    stage.aspectRatio === '16:9'
      ? 'ratio-16-9'
      : stage.aspectRatio === '1:1'
        ? 'ratio-1-1'
        : stage.aspectRatio === '3:4'
          ? 'ratio-3-4'
          : stage.aspectRatio === '4:3'
            ? 'ratio-4-3'
            : 'ratio-9-16';

  return (
    <div className={`avs-player-wrap${cleanFeed ? ' clean-feed' : ''}`}>
      <div className={`avs-stage-viewport ${ratioClass}${cleanFeed ? ' clean-feed' : ''}`}>
        {currentSceneObj?.anchorImageUrl && (
          <img
            className="avs-anchor-backdrop"
            src={currentSceneObj.anchorImageUrl}
            alt={currentSceneObj.name}
          />
        )}

        <video
          ref={deck0Ref}
          className="avs-video-deck"
          playsInline
          onEnded={() => {
            if (activeDeckRef.current === 0) advanceToNextClip(160);
          }}
          style={{
            opacity: activeDeck === 0 || fadingDeck === 0 ? 1 : 0,
            zIndex: activeDeck === 0 ? 3 : fadingDeck === 0 ? 2 : 1,
            transition:
              activeDeck === 0 && transitionMs > 0
                ? `opacity ${transitionMs}ms ease-in-out`
                : 'none',
          }}
        />

        <video
          ref={deck1Ref}
          className="avs-video-deck"
          playsInline
          onEnded={() => {
            if (activeDeckRef.current === 1) advanceToNextClip(160);
          }}
          style={{
            opacity: activeDeck === 1 || fadingDeck === 1 ? 1 : 0,
            zIndex: activeDeck === 1 ? 3 : fadingDeck === 1 ? 2 : 1,
            transition:
              activeDeck === 1 && transitionMs > 0
                ? `opacity ${transitionMs}ms ease-in-out`
                : 'none',
          }}
        />

        {showSubtitles && activeSubtitle && (
          <div className={`avs-subtitle-bar${cleanFeed ? ' clean-feed' : ''}`}>
            <span className="avs-subtitle-viewer">
              回复 @{activeSubtitle.viewerName}
            </span>
            <p className="avs-subtitle-text">{activeSubtitle.answer}</p>
          </div>
        )}

        {!cleanFeed && readyVideoClips.length === 0 && (
          <div className="avs-empty-overlay">
            <div className="avs-empty-badge">黄金基准帧已就位</div>
            <p>点击右侧「一键合成零跳帧演练包」或生成 AI 片段后，即可实时演练待机、比心与无缝切场景</p>
          </div>
        )}

        {!cleanFeed && (
          <div className="avs-hud-top">
            <div className="avs-hud-pill live">
              <span className="avs-live-dot" />
              <span>{currentSceneObj?.name || '主场景'}</span>
            </div>
            {activeClip && (
              <div className="avs-hud-pill state">
                {activeClip.kind === 'idle_loop'
                  ? '待机闭环'
                  : activeClip.kind === 'scene_transition'
                    ? '无缝转场中'
                    : activeClip.kind === 'talking_script'
                      ? '口播演出'
                      : '指令动作'}
                {' · '}
                {activeClip.commandLabel}
              </div>
            )}
          </div>
        )}

        {!cleanFeed && (
          <div className="avs-hud-bottom">
            <div className="avs-hud-left-meta">
              <button
                type="button"
                className="avs-mini-ctrl"
                onClick={handleTogglePause}
                title={paused ? '继续播放 (Space)' : '暂停 (Space)'}
              >
                {paused ? '▶ 继续' : '⏸ 暂停'}
              </button>
              <span
                className="avs-preload-chip"
                title={`按当前场景及出站转场优先预加载（LRU 上限 ${MAX_BLOB_CACHE_SIZE} 条自动释放旧场景内存）`}
              >
                Pre-Roll {preloadedCount}/{priorityTargetCount || readyVideoClips.length} 轨
              </span>
              {activeClip?.seamReport && (
                <span
                  className={`avs-seam-chip grade-${activeClip.seamReport.grade}`}
                  title={activeClip.seamReport.note}
                >
                  无缝度 {activeClip.seamReport.seamScore}
                </span>
              )}
            </div>
            {queuePreview.length > 0 && (
              <div className="avs-queue-pill">
                即将衔接：{queuePreview.map((q) => q.commandLabel).join(' → ')}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

SeamlessStagePlayer.displayName = 'SeamlessStagePlayer';
