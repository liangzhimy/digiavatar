import React, { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageEntity,
  VideoCreditCosts,
} from '../types.js';
import type {
  SeamlessStagePlayerHandle,
  StagePlaybackLogEntry,
  StageSwitchMode,
} from './SeamlessStagePlayer.js';
import { StageLiveControlPanel } from './StageLiveControlPanel.js';
import {
  StageBatchProductionPanel,
  StageHeaderTools,
  StageVoiceReferenceCard,
} from './StageProductionTools.js';
import { IconClose, IconSettings } from './Icons.js';

export interface StageAdvancedDrawerProps {
  open: boolean;
  stage: AvatarStageEntity;
  currentSceneId: string;
  switchMode: StageSwitchMode;
  queue: AvatarStageClip[];
  shortcutClips: AvatarStageClip[];
  logs: StagePlaybackLogEntry[];
  creditCosts: VideoCreditCosts;
  demoPacking: boolean;
  playerRef: React.RefObject<SeamlessStagePlayerHandle | null>;
  onClose: () => void;
  onTriggerClip: (clip: AvatarStageClip) => void;
  onBuildFullDemoPack: () => Promise<void>;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onStageDeleted: (stageId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onNotify: (msg: string) => void;
}

type DrawerSection = 'live' | 'voice' | 'batch' | 'manage';

export const StageAdvancedDrawer: React.FC<StageAdvancedDrawerProps> = ({
  open,
  stage,
  currentSceneId,
  switchMode,
  queue,
  shortcutClips,
  logs,
  creditCosts,
  demoPacking,
  playerRef,
  onClose,
  onTriggerClip,
  onBuildFullDemoPack,
  onStageUpserted,
  onStageDeleted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onNotify,
}) => {
  const [section, setSection] = useState<DrawerSection>('live');
  const [voiceDraft, setVoiceDraft] = useState(stage.voiceDescriptor || '');

  useEffect(() => {
    setVoiceDraft(stage.voiceDescriptor || '');
  }, [stage.id, stage.voiceDescriptor]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const readyClipsCount = stage.clips.filter((c) => Boolean(c.videoUrl)).length;
  const totalClipsCount = stage.clips.length;

  return (
    <div
      className="avs-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="主播台高级设置"
      onClick={onClose}
      data-testid="advanced-settings-drawer"
    >
      <aside className="avs-drawer-panel" onClick={(e) => e.stopPropagation()}>
        <header className="avs-drawer-head">
          <div className="avs-drawer-title">
            <IconSettings size={16} />
            <div>
              <h3>高级设置 · {stage.name}</h3>
              <span>专业推流、音色克隆、批量生产、演练测试与维护工具</span>
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-tiny"
            onClick={onClose}
            aria-label="关闭高级设置"
            data-testid="close-advanced-drawer-btn"
          >
            <IconClose size={16} />
          </button>
        </header>

        <nav className="avs-drawer-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'live'}
            className={`avs-drawer-tab ${section === 'live' ? 'active' : ''}`}
            onClick={() => setSection('live')}
          >
            📡 OBS / 弹幕 / Webhook
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'voice'}
            className={`avs-drawer-tab ${section === 'voice' ? 'active' : ''}`}
            onClick={() => setSection('voice')}
          >
            🎤 参考音色
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'batch'}
            className={`avs-drawer-tab ${section === 'batch' ? 'active' : ''}`}
            onClick={() => setSection('batch')}
          >
            🚀 批量与演练
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'manage'}
            className={`avs-drawer-tab ${section === 'manage' ? 'active' : ''}`}
            onClick={() => setSection('manage')}
          >
            🧹 清理与管理
          </button>
        </nav>

        <div className="avs-drawer-body">
          {section === 'live' && (
            <StageLiveControlPanel
              stage={stage}
              currentSceneId={currentSceneId}
              switchMode={switchMode}
              queue={queue}
              shortcutClips={shortcutClips}
              logs={logs}
              playerRef={playerRef}
              disableKeyboardShortcuts
              onTriggerClip={onTriggerClip}
              onStageUpserted={onStageUpserted}
              onNotify={onNotify}
            />
          )}

          {section === 'voice' && (
            <>
              <div className="avs-panel-card">
                <div className="avs-form-field">
                  <label>角色固定声线特征描述（跨段音色一致锁）</label>
                  <input
                    value={voiceDraft}
                    onChange={(e) => setVoiceDraft(e.target.value)}
                    onBlur={async () => {
                      if (voiceDraft.trim() !== stage.voiceDescriptor) {
                        const res = await api.updateAvatarStage(stage.id, {
                          voiceDescriptor: voiceDraft.trim(),
                        });
                        onStageUpserted(res.stage, false);
                        onNotify('已保存角色声线特征描述');
                      }
                    }}
                    placeholder="例如：25岁清澈温柔青年女声，吐字清晰，中速自然有亲和力"
                  />
                </div>
              </div>
              <StageVoiceReferenceCard
                stage={stage}
                onStageUpserted={onStageUpserted}
                onNotify={onNotify}
              />
            </>
          )}

          {section === 'batch' && (
            <>
              <StageBatchProductionPanel
                stage={stage}
                creditCosts={creditCosts}
                onStageUpserted={onStageUpserted}
                onAccountUpdated={onAccountUpdated}
                onRefreshAccount={onRefreshAccount}
                onOpenMemberCenter={onOpenMemberCenter}
                onNotify={onNotify}
              />

              <div className="avs-panel-card">
                <div className="avs-card-head">
                  <div>
                    <h3>⚡ 免费合成演练预览包（测试工具）</h3>
                    <span className="avs-card-sub">
                      当前就绪 {readyClipsCount}/{totalClipsCount} 段。无需消耗积分，可在本地秒出低成本演练动作包以验证切轨与跨场景桥接效果。
                    </span>
                  </div>
                  <button
                    type="button"
                    className="avs-tiny-btn primary"
                    disabled={demoPacking}
                    onClick={() => void onBuildFullDemoPack()}
                  >
                    {demoPacking ? '正在合成演练包…' : '⚡ 一键合成免费演练包'}
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'manage' && (
            <StageHeaderTools
              stage={stage}
              onStageUpserted={onStageUpserted}
              onStageDeleted={(deletedId) => {
                onClose();
                onStageDeleted(deletedId);
              }}
              onNotify={onNotify}
            />
          )}
        </div>
      </aside>
    </div>
  );
};
