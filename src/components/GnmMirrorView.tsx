import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type { PersonaEntity } from '../types.js';
import type {
  GnmMirrorCategory,
  GnmMirrorSessionRecord,
  GnmOfflineEngineStatus,
  GnmProductsOverviewResponse,
  GnmWorkerHealth,
} from '../types/gnmLab.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { StickerOfflineAssetsModal } from './StickerOfflineAssetsModal.js';
import '../styles/gnmLab.css';

interface GnmMirrorViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
  offlineEngineSyncTick?: number;
  onOfflineAssetsUpdated?: () => void;
}

const CATEGORY_TABS: Array<{ id: GnmMirrorCategory; label: string }> = [
  { id: 'hairstyle', label: '发型发色' },
  { id: 'makeup', label: '立体试妆' },
  { id: 'accessory', label: '眼镜耳饰' },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export const GnmMirrorView: React.FC<GnmMirrorViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onNotify,
  offlineEngineSyncTick,
  onOfflineAssetsUpdated,
}) => {
  const [health, setHealth] = useState<GnmWorkerHealth | null>(null);
  const [labOfflineEngine, setLabOfflineEngine] = useState<GnmOfflineEngineStatus | undefined>(
    undefined
  );
  const [loadingInit, setLoadingInit] = useState(true);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);
  const [offlineAssetsModalOpen, setOfflineAssetsModalOpen] = useState(false);

  const [category, setCategory] = useState<GnmMirrorCategory>('hairstyle');
  const [presetId, setPresetId] = useState('french-bangs-wave');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieName, setSelfieName] = useState('');
  const [customNote, setCustomNote] = useState('');

  const [running, setRunning] = useState(false);
  const [activeSession, setActiveSession] = useState<GnmMirrorSessionRecord | null>(null);
  const [showMolds, setShowMolds] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadingInit(true);
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setLabOfflineEngine(prodOv.offlineEngine || labOv.offlineEngine);
      setProductsData(prodOv);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 3D 形象魔镜状态失败');
    } finally {
      setLoadingInit(false);
    }
  }, []);

  const refreshEngineOverview = useCallback(async () => {
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setLabOfflineEngine(prodOv.offlineEngine || labOv.offlineEngine);
      setProductsData(prodOv);
    } catch {
      // 静默刷新失败不打断当前试镜状态
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!offlineEngineSyncTick) return;
    void refreshEngineOverview();
  }, [offlineEngineSyncTick, refreshEngineOverview]);

  const filteredSessions = useMemo(() => {
    const all = productsData?.mirrorSessions || [];
    if (!persona || sourceMode === 'selfie') return all;
    const own = all.filter((s) => s.personaId === persona.id);
    return own.length > 0 ? own : all;
  }, [productsData, persona, sourceMode]);

  useEffect(() => {
    setActiveSession((prev) => {
      if (prev && (!persona || sourceMode === 'selfie' || prev.personaId === persona.id)) {
        return prev;
      }
      return filteredSessions[0] || null;
    });
  }, [filteredSessions, persona, sourceMode]);

  const currentPresets = productsData?.catalogs.mirrorPresets[category] || [];
  useEffect(() => {
    if (currentPresets.length > 0 && !currentPresets.some((p) => p.id === presetId)) {
      setPresetId(currentPresets[0]!.id);
    }
  }, [category, currentPresets, presetId]);

  const offlineEngine = productsData?.offlineEngine || labOfflineEngine;
  const isOnline = Boolean(health?.reachable || offlineEngine?.remoteOnline);
  const rigExpressionCount = offlineEngine?.rigExpressionCount ?? 0;
  const engineStatusPill = loadingInit
    ? { className: '', label: '检测 3D 引擎中…' }
    : isOnline
      ? {
          className: 'online',
          label: `3D 实时增强在线 · ${health?.gpu || 'NVIDIA L4'}`,
        }
      : offlineEngine?.rigReady
        ? {
            className: 'offline-ready',
            label: `本地 3D 离线控角就绪 (${rigExpressionCount}/21)`,
          }
        : {
            className: offlineEngine?.ready ? 'offline-ready' : 'direct-ready',
            label: '本地 3D 离线控角就绪',
          };

  const handleRunMirror = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或在「高级配置」中上传自拍');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先在高级配置中上传一张清晰正面自拍');
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    try {
      const { session } = await api.runGnmMirrorSession(
        sourceMode === 'selfie'
          ? {
              selfieDataUrl,
              subjectName: selfieName.trim() || '我的 3D 试镜',
              category,
              presetId,
              customNote,
            }
          : {
              personaId: persona!.id,
              category,
              presetId,
              customNote,
            }
      );
      setActiveSession(session);
      setProductsData((prev) =>
        prev ? { ...prev, mirrorSessions: [session, ...prev.mirrorSessions].slice(0, 12) } : prev
      );
      onNotify(`三视角 3D 试镜完成（${session.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 多角度试镜失败');
    } finally {
      setRunning(false);
    }
  };

  return (
    <main className="gnm-lab-shell" data-testid="gnm-mirror-view">
      <header className="gnm-lab-topbar">
        <div className="gnm-lab-title-group">
          <PersonaSwitcher
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            variant="pill"
            testId="gnm-mirror-persona-switcher"
          />
          <div>
            <div className="gnm-card-title">
              <span>3D 形象魔镜</span>
              <span className="gnm-lab-badge">Beta</span>
            </div>
            <div className="gnm-card-sub">
              同步呈现正面 0°、左侧颜 30°、右侧颜 45° 三视角真实效果与造型沟通卡
            </div>
          </div>
        </div>

        <button
          type="button"
          className={`gnm-lab-status-pill gnm-status-pill-btn ${engineStatusPill.className}`}
          data-testid="mirror-engine-status-pill"
          title="点击管理本地 3D 离线资产与一键拉取 21 表情基"
          onClick={() => setOfflineAssetsModalOpen(true)}
        >
          <span className="gnm-lab-dot" />
          <span>{engineStatusPill.label}</span>
          <span className="gnm-status-pill-cue" aria-hidden="true">
            ⚙ 管理
          </span>
        </button>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        <div className="gnm-split-grid">
          {/* 左侧：3 列等宽品类 + 紧凑款式列表 + 1 个主按钮 */}
          <div className="gnm-card gnm-control-stack">
            <div className="gnm-segmented-3">
              {CATEGORY_TABS.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  className={`gnm-segmented-btn ${category === ct.id ? 'active' : ''}`}
                  onClick={() => setCategory(ct.id)}
                >
                  {ct.label}
                </button>
              ))}
            </div>

            <div className="gnm-control-stack" style={{ gap: 7 }}>
              {currentPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`gnm-compact-preset-row ${presetId === p.id ? 'active' : ''}`}
                  onClick={() => setPresetId(p.id)}
                >
                  <span>{p.label}</span>
                  <span className="gnm-tag">{p.tag}</span>
                </button>
              ))}
            </div>

            {/* 唯一醒目主按钮（支持 100% 本地 3D 离线运行） */}
            <button
              type="button"
              className="gnm-btn primary gnm-cta-hero"
              disabled={running}
              onClick={handleRunMirror}
              data-testid="mirror-generate-btn"
            >
              {running ? '正在同步生成三视角 (~30s)…' : '✨ 一键三视角试镜'}
            </button>

            {/* 高级配置（默认折叠） */}
            <button
              type="button"
              className="gnm-advanced-toggle"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span>高级配置（个性化微调 / 上传本人自拍）</span>
              <span>{showAdvanced ? '收起 ▲' : '展开 ▼'}</span>
            </button>

            {showAdvanced && (
              <div className="gnm-advanced-panel">
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>个性化微调需求（可选）</span>
                  </div>
                  <input
                    className="gnm-input"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="例如：刘海再薄一点、发尾微外翻、换成暖棕色"
                  />
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>试镜对象</span>
                  </div>
                  <div className="gnm-chip-row">
                    <button
                      type="button"
                      className={`gnm-chip ${sourceMode === 'persona' ? 'active' : ''}`}
                      onClick={() => setSourceMode('persona')}
                    >
                      当前数字人
                    </button>
                    <button
                      type="button"
                      className={`gnm-chip ${sourceMode === 'selfie' ? 'active' : ''}`}
                      onClick={() => setSourceMode('selfie')}
                    >
                      上传本人自拍
                    </button>
                  </div>
                  {sourceMode === 'selfie' && (
                    <div className="gnm-control-stack" style={{ marginTop: 6 }}>
                      <input
                        className="gnm-input"
                        value={selfieName}
                        onChange={(e) => setSelfieName(e.target.value)}
                        placeholder="昵称（可选）"
                      />
                      <label className="gnm-btn small">
                        {selfieDataUrl ? '更换正面自拍' : '选择正面自拍照片'}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            setSelfieDataUrl(await fileToDataUrl(f));
                            if (!selfieName) setSelfieName(f.name.replace(/\.[^.]+$/, ''));
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 右侧：固定三视角结果舞台 */}
          <div className="gnm-sticky-stage">
            {activeSession ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      {activeSession.subjectLabel} · {activeSession.presetLabel}
                    </div>
                    <div className="gnm-card-sub">
                      {activeSession.faceMetrics.faceShape} · {activeSession.faceMetrics.profileLabel}{' '}
                      ·{' '}
                      <button
                        type="button"
                        className="gnm-text-link"
                        onClick={() => setShowMolds((v) => !v)}
                      >
                        {showMolds ? '隐藏 3D 头骨' : '查看 3D 头骨'}
                      </button>
                    </div>
                  </div>
                  <a
                    className="gnm-btn primary small"
                    href={activeSession.tonyCardUrl}
                    download={`${activeSession.subjectLabel}-3D三视角沟通卡.png`}
                  >
                    📥 下载托尼老师沟通卡
                  </a>
                </div>

                <div className="gnm-action-bar">
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
                    <strong style={{ color: 'var(--ink-primary)' }}>3D 骨相推荐：</strong>
                    {activeSession.faceMetrics.recommendedHairstyles.join(' · ')}
                    {'　｜　'}
                    <strong style={{ color: 'var(--ink-primary)' }}>避雷：</strong>
                    {activeSession.faceMetrics.avoidHairstyles.join('、')}
                  </div>
                </div>

                <div className="gnm-triple-preview">
                  {activeSession.views.map((v) => (
                    <div key={v.angleKey} className="gnm-media-card">
                      <img src={v.imageUrl} alt={v.viewLabel} />
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>{v.viewLabel}</span>
                        <a
                          href={v.imageUrl}
                          download={`${activeSession.subjectLabel}-${v.angleKey}.png`}
                        >
                          下载
                        </a>
                      </div>
                    </div>
                  ))}
                </div>

                {showMolds && (
                  <div className="gnm-mold-strip">
                    <img
                      className="gnm-mold-thumb"
                      src={activeSession.sourceImageUrl}
                      alt="原图"
                    />
                    {activeSession.views.map((v) => (
                      <img
                        key={v.angleKey}
                        className="gnm-mold-thumb"
                        src={v.clayUrl}
                        alt={v.viewLabel}
                      />
                    ))}
                  </div>
                )}

                {filteredSessions.length > 1 && (
                  <div className="gnm-history-strip">
                    {filteredSessions.slice(0, 5).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`gnm-history-pill ${activeSession.id === s.id ? 'active' : ''}`}
                        onClick={() => setActiveSession(s)}
                      >
                        {s.views[0]?.imageUrl && <img src={s.views[0].imageUrl} alt={s.presetLabel} />}
                        <span>{s.presetLabel}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一款发型、妆容或配饰，点左侧 <strong>「✨ 一键三视角试镜」</strong>，同步看清正面与左右侧颜的真实效果。
              </div>
            )}
          </div>
        </div>
      </div>
      <StickerOfflineAssetsModal
        open={offlineAssetsModalOpen}
        personaId={sourceMode === 'persona' ? persona?.id : undefined}
        personaName={sourceMode === 'selfie' ? selfieName.trim() || '我的 3D 试镜' : persona?.name}
        health={health}
        offlineEngine={offlineEngine}
        onClose={() => setOfflineAssetsModalOpen(false)}
        onAssetsUpdated={async () => {
          await refreshEngineOverview();
          onOfflineAssetsUpdated?.();
        }}
        onNotify={onNotify}
      />
    </main>
  );
};
