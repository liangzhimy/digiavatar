import React, { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AvatarStageClip,
  AvatarStageEntity,
  StageCommandPriority,
  StageLivePolicy,
  StageLiveQaItem,
} from '../types.js';
import type {
  SeamlessStagePlayerHandle,
  StagePlaybackLogEntry,
  StageSwitchMode,
} from './SeamlessStagePlayer.js';

export interface StageLiveControlPanelProps {
  stage: AvatarStageEntity;
  currentSceneId: string;
  switchMode: StageSwitchMode;
  queue: AvatarStageClip[];
  shortcutClips: AvatarStageClip[];
  logs: StagePlaybackLogEntry[];
  playerRef: React.RefObject<SeamlessStagePlayerHandle | null>;
  disableKeyboardShortcuts?: boolean;
  onTriggerClip: (clip: AvatarStageClip) => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNotify: (msg: string) => void;
}

function maskTokenDisplay(token?: string): string {
  const s = (token || '').trim();
  if (!s) return '未签发';
  if (s.length <= 12) return '••••••••';
  return `${s.slice(0, 8)}••••••••${s.slice(-4)}`;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export const StageLiveControlPanel: React.FC<StageLiveControlPanelProps> = ({
  stage,
  currentSceneId,
  switchMode,
  queue,
  shortcutClips,
  logs,
  playerRef,
  disableKeyboardShortcuts = false,
  onTriggerClip,
  onStageUpserted,
  onNotify,
}) => {
  // 冷却策略
  const [policy, setPolicy] = useState<StageLivePolicy>({
    cooldownSec: 3,
    allowHighPriorityBypass: true,
  });
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Webhook Token 显示与轮换
  const [showToken, setShowToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);

  // 实时弹幕/动态问答
  const [viewerName, setViewerName] = useState('');
  const [qaQuestion, setQaQuestion] = useState('');
  const [qaSpeak, setQaSpeak] = useState(true);
  const [qaBusy, setQaBusy] = useState(false);
  const [qaItems, setQaItems] = useState<StageLiveQaItem[]>([]);
  const [savingClipQaId, setSavingClipQaId] = useState<string | null>(null);

  // 加载导播策略与问答历史
  useEffect(() => {
    let cancelled = false;
    void api
      .getAvatarStageLivePolicy(stage.id)
      .then((res) => {
        if (!cancelled && res.policy) setPolicy(res.policy);
      })
      .catch(() => {});
    void api
      .listAvatarStageLiveQa(stage.id)
      .then((res) => {
        if (!cancelled && Array.isArray(res.items)) setQaItems(res.items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [stage.id]);

  // 导播快捷键：1~9 触发前 9 个就绪动作/口播，Space 暂停/继续
  useEffect(() => {
    if (disableKeyboardShortcuts) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        const nowPaused = playerRef.current?.togglePause();
        if (typeof nowPaused === 'boolean') {
          onNotify(nowPaused ? '快捷键 [Space]：已暂停主播播流' : '快捷键 [Space]：已继续主播播流');
        }
        return;
      }

      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const target = shortcutClips[idx];
        if (target) {
          e.preventDefault();
          onTriggerClip(target);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disableKeyboardShortcuts, shortcutClips, onTriggerClip, playerRef, onNotify]);

  const buildObsFeedUrl = useCallback(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/?feed=avatar-stage&stageId=${encodeURIComponent(stage.id)}`;
  }, [stage.id]);

  const handleCopyObsUrl = () => {
    const url = buildObsFeedUrl();
    void navigator.clipboard?.writeText(url);
    onNotify('已复制 OBS 纯净浏览器源链接，直接粘贴到 OBS Browser Source 即可开播');
  };

  const handleOpenObsWindow = () => {
    const url = buildObsFeedUrl();
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleRotateToken = async () => {
    if (rotatingToken) return;
    setRotatingToken(true);
    try {
      const res = await api.rotateAvatarStageWebhookToken(stage.id);
      onStageUpserted(res.stage, false);
      setShowToken(true);
      onNotify('已轮换主播台外部指令令牌，旧令牌立即失效');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '轮换令牌失败');
    } finally {
      setRotatingToken(false);
    }
  };

  const handleUpdatePolicy = async (patch: Partial<StageLivePolicy>) => {
    const optimistic = { ...policy, ...patch };
    setPolicy(optimistic);
    setSavingPolicy(true);
    try {
      const res = await api.updateAvatarStageLivePolicy(stage.id, patch);
      setPolicy(res.policy);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新冷却策略失败');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSendRemoteCommand = async (
    commandKey: string,
    priority: StageCommandPriority
  ) => {
    try {
      const res = await api.sendAvatarStageCommand(
        stage.id,
        {
          currentSceneId: playerRef.current?.getCurrentSceneId() || currentSceneId,
          commandKey,
          switchMode,
          priority,
          source: priority === 'high' ? 'vip-gift-bot' : 'remote-http-api',
        },
        { token: stage.webhookToken }
      );
      const tag = res.bypassedCooldown ? '（高优穿透冷却）' : '';
      onNotify(
        `外部指令已触发${tag}：${res.plan.stepLabels.join(' → ') || commandKey}`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        onNotify(`⏳ ${err.message}`);
        return;
      }
      onNotify(err instanceof Error ? err.message : '远程指令触发失败');
    }
  };

  const handleCopyCurlExample = () => {
    const origin = window.location.origin;
    const tokenHeader = stage.webhookToken
      ? ` -H "x-stage-token: ${stage.webhookToken}"`
      : '';
    const cmd = `curl -X POST ${origin}/api/avatar-stages/${stage.id}/command -H "Content-Type: application/json"${tokenHeader} -d '{"commandKey":"heart","switchMode":"beat","priority":"normal","source":"danmu-bot"}'`;
    void navigator.clipboard?.writeText(cmd);
    onNotify('已复制带鉴权令牌的 curl 命令，可直接接入弹幕或中控脚本');
  };

  const handleSubmitLiveQa = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = qaQuestion.trim();
    if (!q || qaBusy) return;
    setQaBusy(true);
    try {
      const res = await api.sendAvatarStageLiveQa(stage.id, {
        question: q,
        viewerName: viewerName.trim() || undefined,
        speak: qaSpeak,
        sceneId: playerRef.current?.getCurrentSceneId() || currentSceneId,
      });
      setQaItems((prev) => [res.qaItem, ...prev.filter((x) => x.id !== res.qaItem.id)].slice(0, 30));
      setQaQuestion('');
      if (res.qaItem.ttsError) {
        onNotify(`已生成回复，但服务端 TTS 失败：${res.qaItem.ttsError}`);
      } else if (res.qaItem.audioUrl) {
        onNotify('已生成答复并推送至实时 TTS 语音插播通道');
      } else {
        onNotify('已生成主播实时文本答复');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '实时弹幕问答失败');
    } finally {
      setQaBusy(false);
    }
  };

  const handleSaveQaAsClip = async (item: StageLiveQaItem) => {
    if (savingClipQaId) return;
    setSavingClipQaId(item.id);
    try {
      const res = await api.saveAvatarStageLiveQaAsClip(stage.id, {
        qaId: item.id,
        question: item.question,
        viewerName: item.viewerName,
        answer: item.answer,
        sceneId: playerRef.current?.getCurrentSceneId() || currentSceneId,
      });
      onStageUpserted(res.stage, false);
      setQaItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, savedClipId: res.clipId } : x))
      );
      onNotify('已转存为动作库「固定口播片段」，可在制作间继续用 AI 渲染成片');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '转存口播片段失败');
    } finally {
      setSavingClipQaId(null);
    }
  };

  const handleReplayTts = (audioUrl: string) => {
    const audio = new Audio(audioUrl);
    void audio.play().catch(() => {
      onNotify('浏览器阻止了音频播放，请先点击页面交互后再试');
    });
  };

  return (
    <>
      {/* 1. OBS 纯净推流源 + 导播快捷键提示 */}
      <div className="avs-panel-card avs-obs-bar-card">
        <div className="avs-card-head">
          <div>
            <h3>📡 OBS 纯净推流源 & 导播快捷键</h3>
            <span className="avs-card-sub">
              零 HUD、纯黑铺满输出，直接贴进 OBS Browser Source 即可开播；键盘按 <code>1~9</code> 速触前 9 个就绪指令，<code>Space</code> 暂停/继续
            </span>
          </div>
          <div className="avs-inline-actions">
            <button
              type="button"
              className="avs-tiny-btn primary"
              onClick={handleCopyObsUrl}
            >
              📋 复制 OBS 浏览器源链接
            </button>
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={handleOpenObsWindow}
            >
              ↗ 新窗口打开纯净推流源
            </button>
          </div>
        </div>
      </div>

      {/* 2. 待播队列可视化管理 */}
      <div className="avs-panel-card">
        <div className="avs-card-head">
          <div>
            <h3>🎚️ 待播队列管理（{queue.length} 段排队中）</h3>
            <span className="avs-card-sub">
              支持一键置顶插队、删除单条或清空待播队列，实时同步双轨 Pre-Roll 调度器
            </span>
          </div>
          <button
            type="button"
            className="avs-tiny-btn"
            disabled={queue.length === 0}
            onClick={() => playerRef.current?.clearQueue()}
          >
            清空队列
          </button>
        </div>

        {queue.length === 0 ? (
          <div className="avs-log-empty">
            当前待播队列为空，主播将在当前场景自然待机闭环
          </div>
        ) : (
          <div className="avs-queue-list">
            {queue.map((clip, idx) => {
              const sceneName =
                stage.scenes.find((s) => s.id === clip.sceneId)?.name || '';
              return (
                <div key={`${clip.id}-${idx}`} className="avs-queue-row">
                  <span className="avs-queue-idx">{idx + 1}</span>
                  <div className="avs-queue-info">
                    <strong>{clip.commandLabel}</strong>
                    <span>
                      {sceneName} · {clip.durationSec}s
                    </span>
                  </div>
                  <div className="avs-inline-actions">
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      disabled={idx === 0}
                      onClick={() => playerRef.current?.prioritizeQueueAt(idx)}
                      title="置顶插队到下一段立刻衔接"
                    >
                      ⬆ 置顶插队
                    </button>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => playerRef.current?.removeQueueAt(idx)}
                      title="从队列移除"
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 实时弹幕 / 动态问答 + 服务端 TTS 语音插播 */}
      <div className="avs-panel-card">
        <div className="avs-card-head">
          <div>
            <h3>💬 实时弹幕问答 & 服务端 TTS 语音插播</h3>
            <span className="avs-card-sub">
              贴合主播人设即时回复观众弹幕，走服务端 OpenAI <code>/v1/audio/speech</code> 实时播报并自动压低底噪，可一键转存动作库口播片段
            </span>
          </div>
        </div>

        <form className="avs-qa-form" onSubmit={(e) => void handleSubmitLiveQa(e)}>
          <div className="avs-qa-input-row">
            <input
              className="avs-qa-viewer-input"
              placeholder="观众昵称（选填）"
              value={viewerName}
              onChange={(e) => setViewerName(e.target.value)}
            />
            <input
              className="avs-qa-question-input"
              placeholder="输入观众弹幕提问，例如：这款防晒夏天涂会不会油？"
              value={qaQuestion}
              onChange={(e) => setQaQuestion(e.target.value)}
            />
          </div>
          <div className="avs-qa-submit-row">
            <label className="avs-check-toggle">
              <input
                type="checkbox"
                checked={qaSpeak}
                onChange={(e) => setQaSpeak(e.target.checked)}
              />
              <span>调用服务端 TTS 实时广播插播（不降级浏览器语音）</span>
            </label>
            <button
              type="submit"
              className="avs-tiny-btn primary"
              disabled={qaBusy || !qaQuestion.trim()}
            >
              {qaBusy ? '回复与合成中…' : qaSpeak ? '🎙️ 回复并语音插播' : '仅生成文字回复'}
            </button>
          </div>
        </form>

        {qaItems.length > 0 && (
          <div className="avs-qa-history">
            {qaItems.slice(0, 6).map((item) => (
              <div key={item.id} className="avs-qa-item">
                <div className="avs-qa-q">
                  <span className="avs-qa-viewer-tag">@{item.viewerName}</span>
                  <span>{item.question}</span>
                </div>
                <div className="avs-qa-a">{item.answer}</div>
                {item.ttsError && (
                  <div className="avs-qa-tts-error">
                    ⚠ 服务端 TTS 未能播报：{item.ttsError}
                  </div>
                )}
                <div className="avs-qa-item-actions">
                  {item.audioUrl && (
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => handleReplayTts(item.audioUrl!)}
                    >
                      🔊 重播语音
                    </button>
                  )}
                  {item.savedClipId ? (
                    <span className="avs-qa-saved-tag">✓ 已转存为固定口播片段</span>
                  ) : (
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      disabled={savingClipQaId === item.id}
                      onClick={() => void handleSaveQaAsClip(item)}
                    >
                      {savingClipQaId === item.id ? '转存中…' : '💾 转存为固定口播片段'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. 外部指令鉴权（Webhook Token）、防刷屏冷却策略与实时日志 */}
      <div className="avs-panel-card">
        <div className="avs-card-head">
          <div>
            <h3>🔌 远程指令 API 鉴权、防刷屏冷却与实时日志</h3>
            <span className="avs-card-sub">
              外部弹幕机器人 / 中控脚本须携带 <code>x-stage-token</code> 令牌调用；冷却期内普通指令自动限流 <code>429</code>，高优先级可插队穿透
            </span>
          </div>
          <div className="avs-inline-actions">
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={() => void handleSendRemoteCommand('heart', 'normal')}
            >
              模拟远程发「比心」
            </button>
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={() => void handleSendRemoteCommand('heart', 'high')}
              title="高优先级（如房管/高额礼物）可穿透普通冷却并置顶插队"
            >
              ⚡ 高优插队测试
            </button>
            <button
              type="button"
              className="avs-tiny-btn primary"
              onClick={handleCopyCurlExample}
            >
              复制 curl
            </button>
          </div>
        </div>

        <div className="avs-security-policy-grid">
          <div className="avs-token-box">
            <span className="avs-mini-label">Webhook 安全令牌 (x-stage-token)</span>
            <div className="avs-token-row">
              <code className="avs-token-code">
                {showToken ? stage.webhookToken || '未签发' : maskTokenDisplay(stage.webhookToken)}
              </code>
              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => setShowToken((v) => !v)}
              >
                {showToken ? '隐藏' : '显示'}
              </button>
              <button
                type="button"
                className="avs-tiny-btn"
                disabled={rotatingToken}
                onClick={() => void handleRotateToken()}
              >
                {rotatingToken ? '轮换中…' : '轮换令牌'}
              </button>
            </div>
          </div>

          <div className="avs-cooldown-box">
            <span className="avs-mini-label">
              防刷屏冷却：{policy.cooldownSec} 秒 {savingPolicy ? '（保存中…）' : ''}
            </span>
            <div className="avs-cooldown-controls">
              <input
                type="range"
                min={0}
                max={30}
                step={1}
                value={policy.cooldownSec}
                onChange={(e) => void handleUpdatePolicy({ cooldownSec: Number(e.target.value) })}
              />
              <label className="avs-check-toggle">
                <input
                  type="checkbox"
                  checked={policy.allowHighPriorityBypass}
                  onChange={(e) =>
                    void handleUpdatePolicy({ allowHighPriorityBypass: e.target.checked })
                  }
                />
                <span>高优穿透冷却</span>
              </label>
            </div>
          </div>
        </div>

        <div className="avs-log-box">
          {logs.length === 0 ? (
            <div className="avs-log-empty">
              待机中…点击上方指令按钮、按键盘 1~9 或通过 HTTP API 触发，即可观察无缝切轨日志
            </div>
          ) : (
            logs.slice(0, 8).map((item) => (
              <div key={item.id} className={`avs-log-row kind-${item.kind}`}>
                <span className="avs-log-time">{item.time}</span>
                <span className="avs-log-text">{item.text}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
};
