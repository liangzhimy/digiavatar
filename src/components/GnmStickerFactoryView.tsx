import React, { useCallback, useEffect, useMemo, useState } from 'react';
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

const STYLE_OPTIONS: Array<{ id: GnmStickerStyleId; label: string }> = [
  { id: 'realistic', label: '超写实真人抓拍' },
  { id: 'film-anime', label: '小红书胶片轻漫' },
  { id: 'chibi-3d', label: '3D 潮玩 Q 版' },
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
    subtitle: '已老实、暗中观察、下班狂喜',
    captions: ['微笑面对', '已老实 求放过', '暗中观察', '下班狂喜！'],
  },
  {
    id: 'romance',
    title: '情侣撒娇日常',
    subtitle: '俏皮 Wink、委屈巴巴、哼哄我',
    captions: ['俏皮 Wink~', '委屈巴巴', '哼！哄我', '开心到起飞'],
  },
  {
    id: 'blogger',
    title: '博主高赞神态',
    subtitle: '惊呆家人们、真心强推、避雷',
    captions: ['惊呆了家人们', '真心强推！', '快逃！避雷', '听我一句劝'],
  },
  {
    id: 'festival',
    title: '节日暴富祝福',
    subtitle: '恭喜发财、谢谢老板、锦鲤',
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
  const [loadingInit, setLoadingInit] = useState(true);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);

  const [scriptId, setScriptId] = useState<GnmStickerScriptId>('office');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieName, setSelfieName] = useState('');
  const [styleId, setStyleId] = useState<GnmStickerStyleId>('realistic');
  const [count, setCount] = useState<4 | 8>(4);

  const [generating, setGenerating] = useState(false);
  const [activePack, setActivePack] = useState<GnmStickerPackRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadingInit(true);
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setProductsData(prodOv);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载表情包工厂状态失败');
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredPacks = useMemo(() => {
    const all = productsData?.stickerPacks || [];
    if (!persona || sourceMode === 'selfie') return all;
    const own = all.filter((p) => p.personaId === persona.id);
    return own.length > 0 ? own : all;
  }, [productsData, persona, sourceMode]);

  useEffect(() => {
    setActivePack((prev) => {
      if (prev && (!persona || sourceMode === 'selfie' || prev.personaId === persona.id)) {
        return prev;
      }
      return filteredPacks[0] || null;
    });
  }, [filteredPacks, persona, sourceMode]);

  const scripts = productsData?.catalogs.stickerScripts || FALLBACK_SCRIPTS;
  const isOnline = Boolean(health?.reachable);

  const handleGenerate = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或在「高级配置」中上传自拍');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先在高级配置中上传一张清晰正面自拍');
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
      onNotify(`「${pack.subjectLabel} · ${pack.scriptTitle}」${pack.items.length} 枚表情包已生成！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成表情包失败');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <main className="gnm-lab-shell" data-testid="gnm-stickers-view">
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
              <span>表情包工厂</span>
              <span className="gnm-lab-badge">Beta</span>
            </div>
            <div className="gnm-card-sub">
              挑一套主题，一键出带白边与花字的微信/小红书表情包和炫耀海报
            </div>
          </div>
        </div>

        <div
          className={`gnm-lab-status-pill ${loadingInit ? '' : isOnline ? 'online' : 'offline'}`}
        >
          <span className="gnm-lab-dot" />
          {loadingInit
            ? '检测 3D 算力中…'
            : isOnline
              ? `3D 算力就绪 · ${health?.gpu || 'GPU'}`
              : '3D 算力离线'}
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        <div className="gnm-split-grid">
          {/* 左侧：极简单屏操作（选主题 + 1 个主按钮，高级选项全折叠） */}
          <div className="gnm-card gnm-control-stack">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>选择表情包主题</span>
              </div>
              <div className="gnm-script-grid-2x2">
                {scripts.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className={`gnm-script-card-compact ${scriptId === sc.id ? 'active' : ''}`}
                    onClick={() => setScriptId(sc.id)}
                  >
                    <span className="gnm-script-card-title">{sc.title}</span>
                    <span className="gnm-script-card-sub">{sc.captions.slice(0, 3).join(' · ')}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 唯一醒目主按钮（稳居 800px 首屏内！） */}
            <button
              type="button"
              className="gnm-btn primary gnm-cta-hero"
              disabled={!isOnline || generating}
              onClick={handleGenerate}
            >
              {generating
                ? `正在生成 ${count} 枚表情包与海报…`
                : `✨ 一键生成「${sourceMode === 'selfie' ? selfieName || '自拍' : persona?.name || '角色'}」表情包`}
            </button>

            {/* 高级配置（默认折叠） */}
            <button
              type="button"
              className="gnm-advanced-toggle"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span>高级配置（画风 / 8 枚豪华版 / 上传本人自拍）</span>
              <span>{showAdvanced ? '收起 ▲' : '展开 ▼'}</span>
            </button>

            {showAdvanced && (
              <div className="gnm-advanced-panel">
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>画风</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={styleId}
                    onChange={(e) => setStyleId(e.target.value as GnmStickerStyleId)}
                  >
                    {STYLE_OPTIONS.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>生成张数</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value) === 8 ? 8 : 4)}
                  >
                    <option value={4}>4 枚精选套装 (~45s)</option>
                    <option value={8}>8 枚豪华套装 (~85s)</option>
                  </select>
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>主角来源</span>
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
                      上传真人自拍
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

          {/* 右侧：固定结果舞台 */}
          <div className="gnm-sticky-stage">
            {activePack ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      {activePack.subjectLabel} · {activePack.scriptTitle}
                    </div>
                    <div className="gnm-card-sub">
                      {activePack.styleTitle} · 共 {activePack.items.length} 枚（含白边花字）
                    </div>
                  </div>
                  <a
                    className="gnm-btn primary small"
                    href={activePack.posterUrl}
                    download={`${activePack.subjectLabel}-${activePack.scriptTitle}-海报.png`}
                  >
                    📥 下载炫耀海报
                  </a>
                </div>

                <div className="gnm-four-grid">
                  {activePack.items.map((item) => (
                    <div key={item.id} className="gnm-media-card">
                      <img
                        src={item.stickerUrl}
                        alt={item.caption}
                        style={{ background: '#ffffff' }}
                      />
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>{item.caption}</span>
                        <a
                          href={item.stickerUrl}
                          download={`${activePack.subjectLabel}-${item.caption}.png`}
                        >
                          下载
                        </a>
                      </div>
                    </div>
                  ))}
                </div>

                {filteredPacks.length > 1 && (
                  <div className="gnm-history-strip">
                    {filteredPacks.slice(0, 5).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`gnm-history-pill ${activePack.id === p.id ? 'active' : ''}`}
                        onClick={() => setActivePack(p)}
                      >
                        <img src={p.items[0]?.stickerUrl || p.posterUrl} alt={p.scriptTitle} />
                        <span>{p.scriptTitle}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一个主题，点左侧 <strong>「✨ 一键生成表情包」</strong>，自动产出带白色贴纸描边与网感花字的成品表情包和炫耀海报。
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
