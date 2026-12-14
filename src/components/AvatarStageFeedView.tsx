import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type { AvatarStageEntity } from '../types.js';
import { SeamlessStagePlayer } from './SeamlessStagePlayer.js';

export interface AvatarStageFeedViewProps {
  stageId: string;
  showSubtitles?: boolean;
}

/**
 * OBS 纯净推流源页面（零 HUD、零侧边栏、零顶部栏、纯黑自适应铺满）：
 * 支持通过 `?feed=avatar-stage&stageId=<id>` 或 `#/stage-feed/<id>` 直接作为 OBS Browser Source 打开。
 */
export const AvatarStageFeedView: React.FC<AvatarStageFeedViewProps> = ({
  stageId,
  showSubtitles = true,
}) => {
  const [stage, setStage] = useState<AvatarStageEntity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void api
      .getAvatarStage(stageId)
      .then((res) => {
        if (!cancelled) setStage(res.stage);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载主播台推流源失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [stageId]);

  const handleAutoplayBlocked = useCallback(() => {
    setMuted(true);
    setAutoplayBlocked(true);
  }, []);

  const handleUnlockAudio = useCallback(() => {
    if (!muted && !autoplayBlocked) return;
    setMuted(false);
    setAutoplayBlocked(false);
  }, [muted, autoplayBlocked]);

  return (
    <div
      className="avs-clean-feed-root"
      onClick={handleUnlockAudio}
      role="application"
      aria-label="数字主播台纯净推流源"
    >
      {stage ? (
        <SeamlessStagePlayer
          stage={stage}
          switchMode="beat"
          muted={muted}
          cleanFeed
          showSubtitles={showSubtitles}
          onAutoplayBlocked={handleAutoplayBlocked}
        />
      ) : error ? (
        <div className="avs-clean-feed-status">{error}</div>
      ) : (
        <div className="avs-clean-feed-status">正在连接推流源…</div>
      )}

      {muted && autoplayBlocked && (
        <button
          type="button"
          className="avs-clean-feed-unmute-hint"
          onClick={(e) => {
            e.stopPropagation();
            handleUnlockAudio();
          }}
        >
          🔇 点击任意处解锁声音
        </button>
      )}
    </div>
  );
};
