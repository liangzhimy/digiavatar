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

function nowTimeText(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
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

/**
 * 广播级双轨 Pre-Roll 零卡顿无缝播放器：
 * 1) 提前 0.9s 后台加载下一段视频到内存 Blob 并停在首帧解码完成；
 * 2) 提前 0.24s 后台轨道即启动真正解码播放（Pre-Roll），确保后台帧已在运动中；
 * 3) 前台剩余 0.14s 时（前台也仍在流畅运动、绝不撞到结尾停顿），毫秒级触发 110ms GPU 硬件动量交叉切换，彻底消灭“结尾停住卡一下”；
 * 4) 开声时叠加极轻连续室内环境空气声（WebAudio Room Tone），消除切换时的声音真空断档。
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
  const [transitionMs, setTransitionMs] = useState<number>(110);
  const [currentSceneId, setCurrentSceneId] = useState<string>(stage.defaultSceneId);
  const currentSceneIdRef = useRef<string>(stage.defaultSceneId);
  const [activeClip, setActiveClip] = useState<AvatarStageClip | null>(null);
  const activeClipRef = useRef<AvatarStageClip | null>(null);
  const [queuePreview, setQueuePreview] = useState<AvatarStageClip[]>([]);
  const [preloadedCount, setPreloadedCount] = useState<number>(0);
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
  const blobUrlMapRef = useRef<Map<string, string>>(new Map());
  const standbyStateRef = useRef<{
    deck: 0 | 1;
    clip: AvatarStageClip;
    prerollStarted: boolean;
  } | null>(null);
  const isHandingOffRef = useRef<boolean>(false);
  const idleCursorRef = useRef<number>(0);

  // 连续极轻室内氛围底噪（Room Tone），避免切段时出现彻底静音断档感
  const roomToneRef = useRef<{ ctx: AudioContext; gain: GainNode } | null>(null);

  useEffect(() => {
    if (muted || paused) {
      if (roomToneRef.current) {
        roomToneRef.current.gain.gain.setTargetAtTime(0, roomToneRef.current.ctx.currentTime, 0.08);
      }
      return;
    }
    try {
      if (!roomToneRef.current && typeof AudioContext !== 'undefined') {
        const ctx = new AudioContext();
        const bufferSize = ctx.sampleRate * 3;
        const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        // 温暖低频粉红室内空气底噪
        let b0 = 0, b1 = 0, b2 = 0;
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
        roomToneRef.current = { ctx, gain };
      }
      if (roomToneRef.current) {
        if (roomToneRef.current.ctx.state === 'suspended') {
          void roomToneRef.current.ctx.resume().catch(() => {});
        }
        roomToneRef.current.gain.gain.setTargetAtTime(
          ttsSpeakingRef.current ? 0.008 : 0.035,
          roomToneRef.current.ctx.currentTime,
          0.15
        );
      }
    } catch {
      // ignore autoplay audio context restriction
    }
  }, [muted, paused]);

  useEffect(() => {
    return () => {
      if (roomToneRef.current) {
        void roomToneRef.current.ctx.close().catch(() => {});
        roomToneRef.current = null;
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

  // 全量预加载至浏览器内存 Blob URL（彻底消灭网络/磁盘解码抖动）
  useEffect(() => {
    let cancelled = false;
    const urls = Array.from(
      new Set(stage.clips.map((c) => c.videoUrl).filter((u): u is string => Boolean(u)))
    );

    const loadAll = async () => {
      let done = 0;
      for (const url of urls) {
        if (blobUrlMapRef.current.has(url)) {
          done += 1;
          continue;
        }
        try {
          const resp = await fetch(url);
          if (!resp.ok || cancelled) continue;
          const blob = await resp.blob();
          if (cancelled) continue;
          const objUrl = URL.createObjectURL(blob);
          blobUrlMapRef.current.set(url, objUrl);
          done += 1;
          setPreloadedCount(done);
        } catch {
          // 降级直连播放
        }
      }
      if (!cancelled) setPreloadedCount(done);
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [stage.clips]);

  useEffect(() => {
    return () => {
      for (const objUrl of blobUrlMapRef.current.values()) {
        URL.revokeObjectURL(objUrl);
      }
      blobUrlMapRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const activeEl = activeDeckRef.current === 0 ? deck0Ref.current : deck1Ref.current;
    const standbyEl = activeDeckRef.current === 0 ? deck1Ref.current : deck0Ref.current;
    if (activeEl) {
      activeEl.muted = muted;
      activeEl.volume = ttsSpeakingRef.current ? 0.15 : 1;
      if (!muted && activeEl.paused && !pausedRef.current) {
        void activeEl.play().catch(() => {});
      }
    }
    if (standbyEl) standbyEl.muted = true; // 后台预起播轨道切换前始终静音防串音
    if (ttsAudioRef.current) {
      ttsAudioRef.current.muted = muted;
      if (!muted && ttsAudioRef.current.paused && ttsSpeakingRef.current) {
        void ttsAudioRef.current.play().catch(() => {});
      }
    }
  }, [muted]);

  const applyAudioDucking = useCallback((ducked: boolean) => {
    ttsSpeakingRef.current = ducked;
    const activeEl = activeDeckRef.current === 0 ? deck0Ref.current : deck1Ref.current;
    if (activeEl) {
      activeEl.volume = ducked ? 0.15 : 1;
    }
    if (roomToneRef.current && !mutedRef.current && !pausedRef.current) {
      roomToneRef.current.gain.gain.setTargetAtTime(
        ducked ? 0.008 : 0.035,
        roomToneRef.current.ctx.currentTime,
        0.12
      );
    }
  }, []);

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

  const getDeckEl = useCallback((deck: 0 | 1) => {
    return deck === 0 ? deck0Ref.current : deck1Ref.current;
  }, []);

  const resolvePlayableUrl = useCallback((rawUrl: string) => {
    return blobUrlMapRef.current.get(rawUrl) || rawUrl;
  }, []);

  const pickNextIdleForScene = useCallback((sceneId: string): AvatarStageClip | null => {
    const st = stageRef.current;
    const sceneIdles = st.clips.filter(
      (c) => c.kind === 'idle_loop' && c.sceneId === sceneId && c.videoUrl
    );
    if (sceneIdles.length > 0) {
      const chosen = sceneIdles[idleCursorRef.current % sceneIdles.length]!;
      idleCursorRef.current += 1;
      return chosen;
    }
    const anyInScene = st.clips.find((c) => c.sceneId === sceneId && c.videoUrl);
    if (anyInScene) return anyInScene;
    return st.clips.find((c) => c.kind === 'idle_loop' && c.videoUrl) || st.clips.find((c) => c.videoUrl) || null;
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

  // Pre-Roll：提前在后台静音启动解码播放，确保切换瞬间后台已经处于流畅动态帧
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

  const commitClipPlayback = useCallback(
    async (clip: AvatarStageClip, blendDurationMs = 110) => {
      if (!clip.videoUrl) return;
      isHandingOffRef.current = true;
      try {
        const nextDeck = loadIntoStandbyDeck(clip);
        const nextEl = getDeckEl(nextDeck);
        const prevDeck = activeDeckRef.current;
        const prevEl = getDeckEl(prevDeck);
        if (!nextEl) return;

        const alreadyRolling =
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

        // 解锁新轨道音量并立即做 GPU 硬件加速动量交叉切轨（此时两轨都在自然运动中，0ms 卡顿）
        nextEl.muted = mutedRef.current;
        nextEl.volume = ttsSpeakingRef.current ? 0.15 : 1;
        if (!mutedRef.current && nextEl.paused) {
          await nextEl.play().catch(async () => {
            nextEl.muted = true;
            onAutoplayBlockedRef.current?.();
            await nextEl.play().catch(() => {});
          });
        }
        setTransitionMs(blendDurationMs);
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

        // 交叉融合完全结束后再静音并暂停旧轨道，绝不出现单帧停滞或闪烁
        if (prevEl && prevEl !== nextEl) {
          prevEl.muted = true;
          window.setTimeout(() => {
            if (activeDeckRef.current !== prevDeck) {
              prevEl.pause();
            }
          }, Math.max(120, blendDurationMs + 50));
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
    [emitLog, getDeckEl, loadIntoStandbyDeck, onActiveClipChanged, onSceneChanged]
  );

  const advanceToNextClip = useCallback(
    (blendMs = 110) => {
      if (isHandingOffRef.current || paused) return;
      let nextClip: AvatarStageClip | null = null;
      if (queueRef.current.length > 0) {
        nextClip = queueRef.current.shift() || null;
        syncQueueState();
      } else {
        nextClip = pickNextIdleForScene(currentSceneIdRef.current);
      }
      if (nextClip) {
        void commitClipPlayback(nextClip, blendMs);
      }
    },
    [commitClipPlayback, paused, pickNextIdleForScene, syncQueueState]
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
      stage.clips.some((c) => c.id === activeClipRef.current?.id && c.videoUrl);

    if (!currentStillExists && readyVideoClips.length > 0) {
      const initial = pickNextIdleForScene(validScene);
      if (initial) {
        void commitClipPlayback(initial, 0);
      }
    }
  }, [stage.id, stage.defaultSceneId, stage.scenes, readyVideoClips.length, pickNextIdleForScene, commitClipPlayback]);

  // 广播级三阶段帧级调度：
  // 1) remaining <= 0.90s：后台装载下一轨至首帧；
  // 2) remaining <= 0.24s：后台轨道无声 Pre-Roll 提前起播进入真实动态帧；
  // 3) remaining <= 0.14s：两轨均在动态中执行 110ms 零卡顿动量切换（绝不等到撞尾停顿）！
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
          queueRef.current[0] || pickNextIdleForScene(currentSceneIdRef.current);

        if (peek) {
          if (remaining <= 0.9 && remaining > 0.24) {
            loadIntoStandbyDeck(peek);
          } else if (remaining <= 0.24 && remaining > 0.14) {
            prerollStandbyDeck(peek);
          } else if (remaining <= 0.14) {
            advanceToNextClip(110);
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [advanceToNextClip, getDeckEl, loadIntoStandbyDeck, paused, pickNextIdleForScene, prerollStandbyDeck]);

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
          const targetIdle = pickNextIdleForScene(params.targetSceneId);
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
      loadIntoStandbyDeck(queueRef.current[0]!);

      const cur = activeClipRef.current;
      if (
        (mode === 'instant' && (!cur || cur.kind === 'idle_loop')) ||
        !cur
      ) {
        prerollStandbyDeck(queueRef.current[0]!);
        window.setTimeout(() => {
          advanceToNextClip(missingBridge ? 180 : 140);
        }, 60);
      } else if (missingBridge && mode === 'beat') {
        emitLog('提示：两场景间暂未生成桥接转场，将在本段结束后使用平滑微叠化切换', 'system');
      }

      return {
        queuedLabels: toEnqueue.map((c) => c.commandLabel),
        missingBridge,
      };
    },
    [advanceToNextClip, emitLog, loadIntoStandbyDeck, pickNextIdleForScene, prerollStandbyDeck, syncQueueState]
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
      advanceToNextClip(120);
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
          muted={muted || activeDeck !== 0}
          onEnded={() => {
            if (activeDeckRef.current === 0) advanceToNextClip(90);
          }}
          style={{
            opacity: activeDeck === 0 ? 1 : 0,
            zIndex: activeDeck === 0 ? 3 : 2,
            transition: `opacity ${transitionMs}ms ease-in-out`,
          }}
        />

        <video
          ref={deck1Ref}
          className="avs-video-deck"
          playsInline
          muted={muted || activeDeck !== 1}
          onEnded={() => {
            if (activeDeckRef.current === 1) advanceToNextClip(90);
          }}
          style={{
            opacity: activeDeck === 1 ? 1 : 0,
            zIndex: activeDeck === 1 ? 3 : 2,
            transition: `opacity ${transitionMs}ms ease-in-out`,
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
              <span className="avs-preload-chip">
                Pre-Roll {preloadedCount}/{readyVideoClips.length} 轨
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
