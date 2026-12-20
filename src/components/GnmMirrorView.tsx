import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type { PersonaEntity } from '../types.js';
import type {
  GnmMirrorCategory,
  GnmMirrorSessionRecord,
  GnmProductsOverviewResponse,
  GnmWorkerHealth,
} from '../types/gnmLab.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import '../styles/gnmLab.css';

interface GnmMirrorViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
}

const CATEGORY_TABS: Array<{ id: GnmMirrorCategory; label: string; desc: string }> = [
  { id: 'hairstyle', label: '💇‍♀️ 发型与发色', desc: '看清刘海、颅顶与侧脸下颌修饰' },
  { id: 'makeup', label: '💄 3D 立体试妆', desc: '看清不同角度修容、腮红与唇形' },
  { id: 'accessory', label: '👓 眼镜与耳饰', desc: '看清 45° 侧颜鼻托与耳部轮廓' },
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
}) => {
  const [health, setHealth] = useState<GnmWorkerHealth | null>(null);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieName, setSelfieName] = useState('');
  const [category, setCategory] = useState<GnmMirrorCategory>('hairstyle');
  const [presetId, setPresetId] = useState('french-bangs-wave');
  const [customNote, setCustomNote] = useState('');
  const [running, setRunning] = useState(false);
  const [activeSession, setActiveSession] = useState<GnmMirrorSessionRecord | null>(null);
  const [showMolds, setShowMolds] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setProductsData(prodOv);
      setActiveSession((prev) => prev || prodOv.mirrorSessions[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 3D 形象魔镜状态失败');
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const currentPresets = productsData?.catalogs.mirrorPresets[category] || [];
  useEffect(() => {
    if (currentPresets.length > 0 && !currentPresets.some((p) => p.id === presetId)) {
      setPresetId(currentPresets[0]!.id);
    }
  }, [category, currentPresets, presetId]);

  const isOnline = Boolean(health?.reachable);

  const handleRunMirror = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或切换到「上传真人自拍」');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先上传一张清晰的正面自拍');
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
      onNotify(`三视角 3D 试镜完成（${session.timingSec}s），已生成托尼老师沟通卡！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 多角度试镜失败');
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="gnm-lab-shell" data-testid="gnm-mirror-view">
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
              <span>3D 多角度形象魔镜</span>
              <span className="gnm-lab-badge">实验产品 B · BETA</span>
            </div>
            <div className="gnm-card-sub">
              拒绝正脸照骗 · 同步生成「正面 0° + 左 30° + 右 45°」本人真实头骨试镜图与托尼沟通卡
            </div>
          </div>
        </div>

        <div className={`gnm-lab-status-pill ${isOnline ? 'online' : 'offline'}`}>
          <span className="gnm-lab-dot" />
          {isOnline ? `3D 算力就绪 · ${health?.gpu || 'GPU'}` : '3D 算力离线'}
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        <div className="gnm-split-grid">
          {/* 左侧：试镜配置 */}
          <div className="gnm-card gnm-control-stack">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>1. 选择试镜对象</span>
              </div>
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${sourceMode === 'persona' ? 'active' : ''}`}
                  onClick={() => setSourceMode('persona')}
                >
                  当前数字人（{persona?.name || '未选'}）
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${sourceMode === 'selfie' ? 'active' : ''}`}
                  onClick={() => setSourceMode('selfie')}
                >
                  上传本人自拍试镜
                </button>
              </div>
              {sourceMode === 'selfie' && (
                <div className="gnm-control-stack" style={{ marginTop: 6 }}>
                  <input
                    className="gnm-input"
                    value={selfieName}
                    onChange={(e) => setSelfieName(e.target.value)}
                    placeholder="昵称（可选，会印在沟通卡标题上）"
                  />
                  <label className="gnm-btn small">
                    {selfieDataUrl ? '更换正面自拍' : '上传 1 张清晰正面照'}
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
                  {selfieDataUrl && (
                    <img
                      src={selfieDataUrl}
                      alt="自拍预览"
                      className="gnm-mini-thumb"
                      style={{ width: 84, height: 104 }}
                    />
                  )}
                </div>
              )}
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>2. 选择试镜品类</span>
              </div>
              <div className="gnm-chip-row">
                {CATEGORY_TABS.map((ct) => (
                  <button
                    key={ct.id}
                    type="button"
                    className={`gnm-chip ${category === ct.id ? 'active' : ''}`}
                    onClick={() => setCategory(ct.id)}
                  >
                    {ct.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>3. 选择款式方案</span>
              </div>
              <div className="gnm-control-stack" style={{ gap: 8 }}>
                {currentPresets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`gnm-pack-card ${presetId === p.id ? 'active' : ''}`}
                    onClick={() => setPresetId(p.id)}
                  >
                    <div className="gnm-pack-card-title">
                      <span>{p.label}</span>
                      <span className="gnm-tag">{p.tag}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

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

            <button
              type="button"
              className="gnm-btn primary"
              disabled={!isOnline || running}
              onClick={handleRunMirror}
            >
              {running
                ? '正在同步渲染正/左30°/右45°三视角 (~35s)…'
                : '✨ 一键三视角试镜 + 生成托尼沟通卡'}
            </button>
          </div>

          {/* 右侧：3D 骨相美学诊断 + 三视角同步魔镜舞台 */}
          <div className="gnm-control-stack">
            {activeSession ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      {activeSession.subjectLabel} · {activeSession.presetLabel}
                      <span className="gnm-tag">{activeSession.timingSec}s</span>
                    </div>
                    <div className="gnm-card-sub">
                      三张视角严丝合缝锁定同一颗 3D 本人头骨，告别“正脸好看侧脸崩”
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gnm-btn small"
                      onClick={() => setShowMolds((v) => !v)}
                    >
                      {showMolds ? '隐藏 3D 头骨模具' : '查看 3D 头骨基准'}
                    </button>
                    <a
                      className="gnm-btn primary small"
                      href={activeSession.tonyCardUrl}
                      download={`${activeSession.subjectLabel}-3D三视角沟通卡.png`}
                    >
                      📥 下载托尼老师三视角沟通卡
                    </a>
                  </div>
                </div>

                {/* 3D 骨相美学诊断条 */}
                <div className="gnm-action-bar">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      📐 {activeSession.faceMetrics.summary}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 4 }}>
                      3D 骨相推荐方向：{activeSession.faceMetrics.recommendedHairstyles.join(' · ')}
                      {'  ｜  '}避雷：{activeSession.faceMetrics.avoidHairstyles.join('、')}
                    </div>
                  </div>
                  <div className="gnm-chip-row">
                    <span className="gnm-tag">{activeSession.faceMetrics.faceShape}</span>
                    <span className="gnm-tag">{activeSession.faceMetrics.profileLabel}</span>
                  </div>
                </div>

                {/* 正面 0° + 左 30° + 右 45° 三视角并排 */}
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
                    <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      原图与三视角 3D 头骨基准：
                    </span>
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
                        title={v.viewLabel}
                      />
                    ))}
                  </div>
                )}

                {productsData && productsData.mirrorSessions.length > 1 && (
                  <div className="gnm-history-strip">
                    {productsData.mirrorSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`gnm-history-pill ${activeSession.id === s.id ? 'active' : ''}`}
                        onClick={() => setActiveSession(s)}
                      >
                        {s.views[0]?.imageUrl && <img src={s.views[0].imageUrl} alt={s.presetLabel} />}
                        <span>
                          {s.subjectLabel} · {s.presetLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一个角色或上传本人自拍，挑一款发型/妆容/眼镜，一键并排预览正面 0°、左侧颜 30°、右侧颜 45° 三视角真实效果并生成托尼老师沟通卡！
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
