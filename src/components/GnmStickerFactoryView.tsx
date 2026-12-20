import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type { PersonaEntity } from '../types.js';
import type {
  GnmProductsOverviewResponse,
  GnmStickerPackRecord,
  GnmStickerScriptId,
  GnmStickerStyleId,
  GnmWorkerHealth,
} from '../types/gnmLab.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import '../styles/gnmLab.css';

interface GnmStickerFactoryViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
}

const STYLE_OPTIONS: Array<{ id: GnmStickerStyleId; label: string; desc: string }> = [
  { id: 'realistic', label: '超写实真人抓拍', desc: '100% 真人质感，辨识度最高' },
  { id: 'film-anime', label: '小红书胶片轻漫', desc: '韩日清新插画风，网感拉满' },
  { id: 'chibi-3d', label: '3D 潮玩盲盒 Q 版', desc: '泡泡玛特软胶盲盒质感' },
];

const FALLBACK_SCRIPTS: Array<{
  id: GnmStickerScriptId;
  title: string;
  subtitle: string;
  captions: string[];
}> = [
  {
    id: 'office',
    title: '打工人精神状态',
    subtitle: '职场群聊高频自救 · 已老实、暗中观察、下班狂喜',
    captions: ['微笑面对', '已老实 求放过', '暗中观察', '下班狂喜！'],
  },
  {
    id: 'romance',
    title: '情侣 / 暧昧撒娇包',
    subtitle: '高情商甜宠互动 · Wink、委屈巴巴、鼓嘴生闷气',
    captions: ['俏皮 Wink~', '委屈巴巴', '哼！哄我', '开心到起飞'],
  },
  {
    id: 'blogger',
    title: '小红书博主高赞神态',
    subtitle: '封面情绪贴纸 · 惊呆了家人们、真心安利、避雷皱眉',
    captions: ['惊呆了家人们', '真心强推！', '快逃！避雷', '听我一句劝'],
  },
  {
    id: 'festival',
    title: '节日 / 暴富祝福包',
    subtitle: '朋友圈拜年必备 · 暴富大笑、谢谢老板、锦鲤附体',
    captions: ['恭喜发财！', '谢谢老板！', '暴富锦鲤', '比心祝福'],
  },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export const GnmStickerFactoryView: React.FC<GnmStickerFactoryViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onNotify,
}) => {
  const [health, setHealth] = useState<GnmWorkerHealth | null>(null);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState<string>('');
  const [selfieName, setSelfieName] = useState<string>('');
  const [scriptId, setScriptId] = useState<GnmStickerScriptId>('office');
  const [styleId, setStyleId] = useState<GnmStickerStyleId>('realistic');
  const [count, setCount] = useState<4 | 8>(4);
  const [generating, setGenerating] = useState(false);
  const [activePack, setActivePack] = useState<GnmStickerPackRecord | null>(null);
  const [showPoster, setShowPoster] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setProductsData(prodOv);
      setActivePack((prev) => prev || prodOv.stickerPacks[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载表情包工厂状态失败');
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const scripts = productsData?.catalogs.stickerScripts || FALLBACK_SCRIPTS;
  const isOnline = Boolean(health?.reachable);

  const handleGenerate = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或切换到「上传自拍」模式');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先上传一张清晰的正面自拍');
      return;
    }
    setGenerating(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.runGnmStickerPack(
        sourceMode === 'selfie'
          ? {
              selfieDataUrl,
              subjectName: selfieName.trim() || '我的自拍',
              scriptId,
              styleId,
              count,
            }
          : {
              personaId: persona!.id,
              scriptId,
              styleId,
              count,
            }
      );
      setActivePack(pack);
      setProductsData((prev) =>
        prev ? { ...prev, stickerPacks: [pack, ...prev.stickerPacks].slice(0, 12) } : prev
      );
      onNotify(`「${pack.subjectLabel} · ${pack.scriptTitle}」${pack.items.length} 枚表情包已出炉！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成表情包失败');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section className="gnm-lab-shell" data-testid="gnm-stickers-view">
      <header className="gnm-lab-topbar">
        <div className="gnm-lab-title-group">
          <PersonaSwitcher
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            variant="pill"
            testId="gnm-stickers-persona-switcher"
          />
          <div>
            <div className="gnm-card-title">
              <span>爆款表情包工厂</span>
              <span className="gnm-lab-badge">实验产品 A · BETA</span>
            </div>
            <div className="gnm-card-sub">
              3D 精准驱动夸张微表情 · 自动加贴纸白边与网感花字 · 一键生成炫耀海报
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
          {/* 左侧：极简 3 步选单 */}
          <div className="gnm-card gnm-control-stack">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>1. 选择主角来源</span>
              </div>
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${sourceMode === 'persona' ? 'active' : ''}`}
                  onClick={() => setSourceMode('persona')}
                >
                  用当前数字人（{persona?.name || '未选'}）
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${sourceMode === 'selfie' ? 'active' : ''}`}
                  onClick={() => setSourceMode('selfie')}
                >
                  上传任意真人自拍
                </button>
              </div>
              {sourceMode === 'selfie' && (
                <div className="gnm-control-stack" style={{ marginTop: 6 }}>
                  <input
                    className="gnm-input"
                    value={selfieName}
                    onChange={(e) => setSelfieName(e.target.value)}
                    placeholder="给这套表情包起个主角昵称（如：打工人阿哲）"
                  />
                  <label className="gnm-btn small">
                    {selfieDataUrl ? '更换正面自拍' : '上传 1 张清晰正面自拍'}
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
                <span>2. 选择网感剧本包</span>
              </div>
              <div className="gnm-control-stack" style={{ gap: 8 }}>
                {scripts.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className={`gnm-pack-card ${scriptId === sc.id ? 'active' : ''}`}
                    onClick={() => setScriptId(sc.id)}
                  >
                    <div className="gnm-pack-card-title">{sc.title}</div>
                    <div className="gnm-pack-card-desc">{sc.subtitle}</div>
                    <div className="gnm-chip-row" style={{ marginTop: 4 }}>
                      {sc.captions.slice(0, 4).map((c) => (
                        <span key={c} className="gnm-tag">
                          {c}
                        </span>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>3. 选择画风与张数</span>
              </div>
              <div className="gnm-chip-row">
                {STYLE_OPTIONS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className={`gnm-chip ${styleId === st.id ? 'active' : ''}`}
                    onClick={() => setStyleId(st.id)}
                    title={st.desc}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="gnm-chip-row" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className={`gnm-chip ${count === 4 ? 'active' : ''}`}
                  onClick={() => setCount(4)}
                >
                  4 枚快速套装 (~45s)
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${count === 8 ? 'active' : ''}`}
                  onClick={() => setCount(8)}
                >
                  8 枚豪华套装 (~85s)
                </button>
              </div>
            </div>

            <button
              type="button"
              className="gnm-btn primary"
              disabled={!isOnline || generating}
              onClick={handleGenerate}
            >
              {generating
                ? `正在 3D 驱动并排版 ${count} 枚贴纸…`
                : `✨ 一键生成 ${count} 枚表情包 + 炫耀海报`}
            </button>
          </div>

          {/* 右侧：成品表情包舞台 */}
          <div className="gnm-control-stack">
            {activePack ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      {activePack.subjectLabel} · {activePack.scriptTitle}
                      <span className="gnm-tag">{activePack.styleTitle}</span>
                      <span className="gnm-tag">{activePack.timingSec}s</span>
                    </div>
                    <div className="gnm-card-sub">
                      每枚均已自动加白色贴纸描边与网感花字，可直接发微信/小红书
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gnm-btn small"
                      onClick={() => setShowPoster((v) => !v)}
                    >
                      {showPoster ? '切到单枚贴纸视图' : '查看炫耀拼图海报'}
                    </button>
                    <a
                      className="gnm-btn primary small"
                      href={activePack.posterUrl}
                      download={`${activePack.subjectLabel}-${activePack.scriptTitle}-海报.png`}
                    >
                      📥 下载炫耀海报
                    </a>
                  </div>
                </div>

                {showPoster ? (
                  <div className="gnm-media-card" style={{ alignItems: 'center' }}>
                    <img
                      src={activePack.posterUrl}
                      alt="表情包炫耀海报"
                      style={{ maxWidth: 680, background: '#faf7f2' }}
                    />
                  </div>
                ) : (
                  <div className="gnm-four-grid">
                    {activePack.items.map((item) => (
                      <div key={item.id} className="gnm-media-card">
                        <img
                          src={item.stickerUrl}
                          alt={item.caption}
                          style={{ background: 'transparent' }}
                        />
                        <div className="gnm-media-caption">
                          <span style={{ fontWeight: 600 }}>{item.caption}</span>
                          <a
                            href={item.stickerUrl}
                            download={`${activePack.subjectLabel}-${item.caption}.png`}
                          >
                            下载 PNG
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 单枚快速下载条（海报模式下也能单独保存任意一枚） */}
                {showPoster && (
                  <div className="gnm-four-grid">
                    {activePack.items.map((item) => (
                      <div key={item.id} className="gnm-media-card">
                        <img
                          src={item.stickerUrl}
                          alt={item.caption}
                          style={{ background: '#ffffff' }}
                        />
                        <div className="gnm-media-caption">
                          <span>{item.caption}</span>
                          <a
                            href={item.stickerUrl}
                            download={`${activePack.subjectLabel}-${item.caption}.png`}
                          >
                            存单枚
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {productsData && productsData.stickerPacks.length > 1 && (
                  <div className="gnm-history-strip">
                    {productsData.stickerPacks.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`gnm-history-pill ${activePack.id === p.id ? 'active' : ''}`}
                        onClick={() => setActivePack(p)}
                      >
                        <img src={p.items[0]?.stickerUrl || p.posterUrl} alt={p.scriptTitle} />
                        <span>
                          {p.subjectLabel} · {p.scriptTitle}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一个角色（或上传 1 张正面自拍），挑一套网感剧本包，一键生成带白边与花字的成品微信/小红书表情包和炫耀海报！
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
