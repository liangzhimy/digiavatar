import React, { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type {
  GnmIdentityPackJobProgress,
  GnmIdentityPackPublic,
  PersonaEntity,
} from '../types.js';
import { IconCheck, IconClose, IconSparkles } from './Icons.js';

interface PersonaGnmPackBadgeProps {
  persona: PersonaEntity;
  compact?: boolean;
  onNotify?: (msg: string) => void;
  onStatusChange?: (pack: GnmIdentityPackPublic | null) => void;
}

export const PersonaGnmPackBadge: React.FC<PersonaGnmPackBadgeProps> = ({
  persona,
  compact = false,
  onNotify,
  onStatusChange,
}) => {
  const [pack, setPack] = useState<GnmIdentityPackPublic | null>(null);
  const [progress, setProgress] = useState<GnmIdentityPackJobProgress | undefined>(undefined);
  const [building, setBuilding] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const hasFaceMaster = Boolean(
    faceVariant?.committedImageUrl || faceVariant?.candidates[0]?.imageUrl || persona.coverImageUrl
  );

  const fetchStatus = async () => {
    try {
      const res = await api.getPersonaGnmIdentityPack(persona.id);
      setPack(res.pack);
      setBuilding(Boolean(res.building || res.pack.status === 'building'));
      setProgress(res.progress);
      onStatusChange?.(res.pack);
    } catch {
      // ignore transient errors
    }
  };

  useEffect(() => {
    setPack(null);
    setProgress(undefined);
    setBuilding(false);
    void fetchStatus();
  }, [persona.id]);

  // 构建进行中时自动轮询状态
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [building, persona.id]);

  const handleBuild = async (forceRebuild = false) => {
    if (!hasFaceMaster) {
      onNotify?.('请先为该角色锁定正面锁脸母版，再构建 3D 骨相多角度底图包');
      return;
    }
    if (submitting || building) return;
    setSubmitting(true);
    try {
      const res = await api.buildPersonaGnmIdentityPack(persona.id, {
        forceRebuild,
        async: true,
      });
      setPack(res.pack);
      setBuilding(Boolean(res.building || res.pack.status === 'building'));
      setProgress(res.progress);
      onStatusChange?.(res.pack);
      onNotify?.('已启动 3D 骨相多角度底图包构建，完成后场景写真将自动离线生效');
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : '构建失败，请确认 GNM 3D 算力已启动（日常拍照不依赖它）'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const status = building ? 'building' : pack?.status || 'none';
  const badgeText =
    status === 'ready'
      ? compact
        ? '3D 骨相已就绪'
        : '3D 多角度已就绪'
      : status === 'building'
        ? progress
          ? `构建 3D 底图 ${progress.completedSteps}/${progress.totalSteps}`
          : '构建 3D 底图中…'
        : compact
          ? '补建 3D 底图包'
          : '3D 骨相底图包 · 未建档';

  return (
    <>
      <button
        type="button"
        className={`gnm-pack-badge ${status}`}
        data-testid="persona-gnm-pack-badge"
        title={
          status === 'ready'
            ? pack?.anglePreference?.summary || '已预制本地离线多角度写实底图，日常写真自动生效'
            : '点击查看或一键构建本地离线 3D 多角度写实底图包'
        }
        onClick={() => setDrawerOpen(true)}
      >
        {status === 'ready' ? (
          <IconCheck size={11} />
        ) : (
          <IconSparkles size={11} />
        )}
        <span>{badgeText}</span>
      </button>

      {drawerOpen && (
        <div
          className="gnm-pack-modal-backdrop"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="gnm-pack-modal"
            data-testid="persona-gnm-pack-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="gnm-pack-modal-head">
              <div>
                <h3 className="gnm-pack-modal-title">
                  {persona.name} · 3D 骨相多角度底图包
                </h3>
                <p className="gnm-pack-modal-sub">
                  一次性生成并离线保存在本地，日常场景写真 0 额外等待、不依赖算力开机。
                </p>
              </div>
              <button
                type="button"
                className="icon-pill-btn"
                style={{ width: 30, height: 30 }}
                onClick={() => setDrawerOpen(false)}
              >
                <IconClose size={13} />
              </button>
            </div>

            {pack?.anglePreference?.summary && (
              <div className="gnm-pack-angle-card">
                <div className="gnm-pack-angle-label">上镜角度偏好档案</div>
                <div className="gnm-pack-angle-summary">{pack.anglePreference.summary}</div>
                {pack.anglePreference.gazeTips.length > 0 && (
                  <div className="gnm-pack-angle-tip">
                    {pack.anglePreference.gazeTips[0]}
                  </div>
                )}
              </div>
            )}

            {building && progress && (
              <div className="gnm-pack-progress-box">
                <span className="ps-live-dot" />
                <span>
                  {progress.stage}（{progress.completedSteps}/{progress.totalSteps}）
                </span>
              </div>
            )}

            {status === 'error' && pack?.error && (
              <div className="gnm-pack-error-box">
                上次构建未完成：{pack.error}
              </div>
            )}

            {pack && pack.multiview.length > 0 ? (
              <div className="gnm-pack-multiview-section">
                <div className="gnm-pack-section-label">
                  本地离线真人写实多角度底图（{pack.multiview.length} 视角 · 含 {pack.priorCount}{' '}
                  种高频特写神态模具）
                </div>
                <div className="gnm-pack-multiview-grid">
                  {pack.multiview.map((mv) => (
                    <div key={mv.angleKey} className="gnm-pack-mv-card">
                      <img src={mv.realisticImageUrl} alt={mv.label} />
                      <div className="gnm-pack-mv-caption">{mv.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="gnm-pack-empty-box">
                尚未为「{persona.name}」构建本地 3D 多角度底图包。
                <br />
                构建一次后，拍侧颜、回眸、微俯与连续抓拍时将自动精准锁骨相，不再脸崩或全正脸套娃。
              </div>
            )}

            <div className="gnm-pack-modal-footer">
              {status === 'ready' ? (
                <button
                  type="button"
                  className="btn-flat"
                  disabled={submitting || building}
                  onClick={() => void handleBuild(true)}
                >
                  <IconSparkles size={13} />
                  {submitting || building ? '正在重新构建…' : '重新构建底图包'}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-flat primary"
                  disabled={submitting || building || !hasFaceMaster}
                  onClick={() => void handleBuild(false)}
                >
                  <IconSparkles size={13} />
                  {submitting || building
                    ? '正在后台构建…'
                    : hasFaceMaster
                      ? '一键构建 3D 多角度底图包'
                      : '请先完成锁脸母版'}
                </button>
              )}
              <button
                type="button"
                className="btn-flat"
                onClick={() => setDrawerOpen(false)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
