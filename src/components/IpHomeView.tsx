import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type { IpPlatformCardPublic, IpStrategy, PersonaEntity } from '../types.js';
import {
  IconAlert,
  IconCheck,
  IconFilm,
  IconImagePlus,
  IconLock,
  IconOutfit,
  IconSparkles,
  IconSunMoon,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { PersonaGnmPackBadge } from './PersonaGnmPackBadge.js';
import { coerceIpStrategy, computeIpCompleteness, IpStrategyFields } from './IpStrategyFields.js';
import { OperationCenterView } from './OperationCenterView.js';

export type IpWorkspaceMode =
  | 'ip-home'
  | 'persona'
  | 'photo-shoot'
  | 'post-studio'
  | 'video'
  | 'avatar-stage'
  | 'asset-hub'
  | 'gnm-lab'
  | 'gnm-stickers'
  | 'gnm-mirror'
  | 'gnm-open-lab';

export interface IpWorkshopEntry {
  mode: IpWorkspaceMode;
  title: string;
  sub: string;
  status: 'ready' | 'soon';
  icon: React.ReactNode;
}

export const IP_WORKSHOP_ENTRIES: IpWorkshopEntry[] = [
  {
    mode: 'persona',
    title: '定妆锚点',
    sub: '锁脸母版 + 造型定妆，所有内容的长相依据',
    status: 'ready',
    icon: <IconLock size={15} />,
  },
  {
    mode: 'photo-shoot',
    title: '场景写真',
    sub: '咖啡馆、街拍、职场、探店…同一张脸的多场景生活照',
    status: 'ready',
    icon: <IconImagePlus size={15} />,
  },
  {
    mode: 'post-studio',
    title: '图文工坊',
    sub: '一个选题 → 人设口吻文案 + 同人配图 + 封面排版',
    status: 'ready',
    icon: <IconSparkles size={15} />,
  },
  {
    mode: 'video',
    title: '视频工作台',
    sub: 'Vlog / 剧情短片，分镜续拍',
    status: 'ready',
    icon: <IconFilm size={15} />,
  },
  {
    mode: 'avatar-stage',
    title: '数字主播台',
    sub: '口播 / 带货 / 知识分享模板视频，并行批量渲染',
    status: 'ready',
    icon: <IconSparkles size={15} />,
  },
  {
    mode: 'asset-hub',
    title: 'IP 素材库',
    sub: '写真、图文、视频统一归档，按平台打包导出',
    status: 'ready',
    icon: <IconOutfit size={15} />,
  },
];

function sameStrategy(a: IpStrategy, b: IpStrategy): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface IpHomeViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  platforms: IpPlatformCardPublic[];
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona: (personaId: string) => void;
  onNavigate: (mode: IpWorkspaceMode) => void;
  onPersonaUpdated: (persona: PersonaEntity) => void;
  onCreateIp: () => void;
  onNotify: (msg: string) => void;
}

export const IpHomeView: React.FC<IpHomeViewProps> = ({
  persona,
  personas,
  platforms,
  theme,
  onToggleTheme,
  onSelectPersona,
  onNavigate,
  onPersonaUpdated,
  onCreateIp,
  onNotify,
}) => {
  const saved = useMemo(() => coerceIpStrategy(persona?.profile.ipStrategy), [persona]);
  const savedKey = useMemo(() => JSON.stringify(saved), [saved]);
  const lastSyncRef = useRef<{ personaId: string; savedKey: string }>({
    personaId: persona?.id || '',
    savedKey,
  });
  const [draft, setDraft] = useState<IpStrategy>(saved);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [hint, setHint] = useState('');
  const [fromAi, setFromAi] = useState(false);
  const [homeSection, setHomeSection] = useState<'operations' | 'profile'>(() => {
    try {
      return localStorage.getItem('musea-ip-home-section') === 'profile' ? 'profile' : 'operations';
    } catch {
      return 'operations';
    }
  });

  const switchHomeSection = (next: 'operations' | 'profile') => {
    setHomeSection(next);
    try {
      localStorage.setItem('musea-ip-home-section', next);
    } catch {
      // ignore
    }
  };

  // 仅在切换 IP 或服务端已保存的定位内容真实变化时才重置草稿，避免后台轮询覆盖未保存编辑 / AI 建议
  useEffect(() => {
    const pid = persona?.id || '';
    if (
      lastSyncRef.current.personaId !== pid ||
      lastSyncRef.current.savedKey !== savedKey
    ) {
      lastSyncRef.current = { personaId: pid, savedKey };
      setDraft(saved);
      setFromAi(false);
    }
  }, [persona?.id, savedKey, saved]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">打造你的第一个个人 IP</h2>
          <p className="champagne-sub">
            真人数字分身或虚拟主理人，一张脸，产出全平台的写真、图文与短视频。
          </p>
          <button type="button" className="btn-flat primary" onClick={onCreateIp}>
            <IconSparkles size={14} /> 新建个人 IP
          </button>
        </div>
      </main>
    );
  }

  const dirty = !sameStrategy(draft, saved);
  const completeness = computeIpCompleteness(draft);
  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const faceUrl = faceVariant?.committedImageUrl || persona.coverImageUrl;
  const platformById = new Map(platforms.map((p) => [p.id, p]));
  const savedPlatforms = saved.primaryPlatforms
    .map((id) => platformById.get(id))
    .filter((p): p is IpPlatformCardPublic => Boolean(p));
  const isTwin = saved.identitySource === 'real_twin';

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.updatePersona(persona.id, { profile: { ipStrategy: draft } });
      onPersonaUpdated(res.persona);
      setFromAi(false);
      onNotify('IP 定位已保存');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSuggest = async () => {
    setSuggesting(true);
    try {
      const res = await api.suggestIpStrategy(persona.id, {
        platformIds: draft.primaryPlatforms,
        hint: hint.trim() || undefined,
        draftStrategy: draft,
      });
      setDraft(coerceIpStrategy({ ...res.strategy, identitySource: saved.identitySource, portraitConsentAt: saved.portraitConsentAt }));
      setFromAi(true);
      onNotify('已生成定位建议，确认无误后点「保存定位」');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成定位建议失败');
    } finally {
      setSuggesting(false);
    }
  };

  return (
    <main className="studio-stage ip-home">
      <header className="stage-topbar">
        <div className="stage-heading">
          <h1 className="stage-serif-title">IP 档案室</h1>
          <PersonaSwitcher
            variant="pill"
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            onCreatePersona={onCreateIp}
            testId="ip-home-persona-switcher"
          />
          <span className={`ip-identity-badge ${isTwin ? 'twin' : 'virtual'}`}>
            {isTwin ? '真人数字分身' : '虚拟主理人 IP'}
          </span>
          <span className="ip-completeness-pill" title="IP 定位完整度">
            定位完整度 {completeness}%
          </span>
          <div className="op-home-mode-switch" role="tablist" aria-label="首页视角">
            <button
              type="button"
              role="tab"
              aria-selected={homeSection === 'operations'}
              className={homeSection === 'operations' ? 'active' : ''}
              onClick={() => switchHomeSection('operations')}
            >
              <IconSparkles size={13} /> 自主运营
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={homeSection === 'profile'}
              className={homeSection === 'profile' ? 'active' : ''}
              onClick={() => switchHomeSection('profile')}
            >
              IP 档案与工坊
            </button>
          </div>
        </div>
        <div className="topbar-tools">
          <div className="white-pill-group">
            <button
              type="button"
              className="icon-pill-btn"
              title={theme === 'atelier-light' ? '暗色' : '亮色'}
              onClick={onToggleTheme}
            >
              <IconSunMoon />
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      <div className="ip-home-scroll">
        {homeSection === 'operations' ? (
          <OperationCenterView
            persona={persona}
            onNotify={onNotify}
            onNavigateWorkshop={(m) => onNavigate(m)}
          />
        ) : (
          <>
        <section className="ip-hero-card">
          <button
            type="button"
            className={`ip-hero-face ${faceUrl ? '' : 'empty'}`}
            title="进入定妆锚点"
            onClick={() => onNavigate('persona')}
          >
            {faceUrl ? (
              <img src={faceUrl} alt={persona.name} />
            ) : (
              <span>
                <IconLock size={16} />
                <br />
                先去锁脸
              </span>
            )}
          </button>
          <div className="ip-hero-meta">
        <div className="ip-hero-bio">{saved.bioOneLiner || saved.niche || persona.tagline || '还没有主页签名'}</div>
            <div className="ip-chip-row">
              {saved.niche && <span className="ip-chip strong">{saved.niche}</span>}
              {saved.contentPillars.map((p) => (
                <span key={p} className="ip-chip">
                  {p}
                </span>
              ))}
            </div>
            <div className="ip-chip-row">
              {savedPlatforms.length > 0 ? (
                savedPlatforms.map((p, idx) => (
                  <span key={p.id} className="ip-chip platform">
                    {idx === 0 && <IconCheck size={10} />} {p.shortLabel} · {p.defaultAspectRatio}
                  </span>
                ))
              ) : (
                <span className="ip-muted-note">还未选择主攻平台，在下方「运营定位」中设置</span>
              )}
              <PersonaGnmPackBadge persona={persona} onNotify={onNotify} />
            </div>
            {!faceVariant?.committedImageUrl && (
              <div className="ip-warning-line">
                <IconAlert size={12} /> 尚未锁定锁脸母版，写真与视频的长相一致性依赖它
              </div>
            )}
          </div>
        </section>

        <section>
          <div className="ip-section-title">内容工坊</div>
          <div className="ip-workshop-grid">
            {IP_WORKSHOP_ENTRIES.map((entry) => (
              <button
                key={entry.mode}
                type="button"
                className={`ip-workshop-tile ${entry.status}`}
                onClick={() => onNavigate(entry.mode)}
              >
                <span className="ip-workshop-icon">{entry.icon}</span>
                <span className="ip-workshop-text">
                  <span className="ip-workshop-title">
                    {entry.title}
                    {entry.status === 'soon' && <span className="ip-soon-tag">即将上线</span>}
                  </span>
                  <span className="ip-workshop-sub">{entry.sub}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="ip-strategy-card">
          <div className="ip-strategy-head">
            <div>
              <div className="ip-section-title">运营定位</div>
              <div className="ip-muted-note">
                所有写真、图文与视频都会按这里的赛道、口吻与平台规则生成
              </div>
            </div>
            <div className="ip-strategy-actions">
              <input
                className="studio-input ip-hint-input"
                value={hint}
                maxLength={200}
                disabled={suggesting}
                onChange={(e) => setHint(e.target.value)}
                placeholder="补充想法（可选）"
              />
              <button
                type="button"
                className="btn-flat"
                disabled={suggesting || saving}
                onClick={() => void handleSuggest()}
              >
                <IconSparkles size={13} /> {suggesting ? 'AI 策划中…' : 'AI 补全定位'}
              </button>
              <button
                type="button"
                className="btn-flat primary"
                disabled={!dirty || saving || suggesting}
                onClick={() => void handleSave()}
              >
                {saving ? '保存中…' : '保存定位'}
              </button>
            </div>
          </div>
          {fromAi && dirty && (
            <div className="ip-warning-line">
              <IconAlert size={12} /> 以下为 AI 建议，尚未保存，可直接修改后再保存
            </div>
          )}
          <IpStrategyFields
            value={draft}
            platforms={platforms}
            disabled={saving || suggesting}
            onChange={setDraft}
          />
        </section>
          </>
        )}
      </div>
    </main>
  );
};

const PLACEHOLDER_COPY: Partial<Record<IpWorkspaceMode, { title: string; points: string[] }>> = {
  'photo-shoot': {
    title: '场景写真工坊',
    points: [
      '选场景模板（咖啡馆办公 / 街拍 OOTD / 居家 / 差旅 / 探店）+ 选平台自动定画幅',
      '自动挂载锁脸母版，可加同框商品图，一次并发 1~4 张',
      '先出图后挂 QA 黄牌，可一键重修或送去做动态视频',
    ],
  },
  'post-studio': {
    title: '爆款图文工坊',
    points: [
      '输入选题 → 按 IP 口吻生成标题、正文、标签与多页配图规划',
      '同人场景底图 + 封面叠字模板，改字实时预览、零额外生图成本',
      '一键把图文转成配套口播短视频',
    ],
  },
  'asset-hub': {
    title: 'IP 素材库',
    points: [
      '按 IP 汇总定妆、写真、图文与视频',
      '按平台 / 素材类型 / 收藏筛选',
      '一键导出发布包（文案 + 编号高清图 / 视频）',
    ],
  },
};

export const IpWorkshopPlaceholder: React.FC<{
  mode: IpWorkspaceMode;
  personaName?: string;
  onBack: () => void;
}> = ({ mode, personaName, onBack }) => {
  const copy = PLACEHOLDER_COPY[mode];
  return (
    <main className="studio-stage ip-home">
      <div className="ip-empty-state">
        <span className="ip-soon-tag large">即将上线</span>
        <h2 className="champagne-serif-title">{copy?.title || '新工坊'}</h2>
        <p className="champagne-sub">
          {personaName ? `将围绕「${personaName}」的锁脸与运营定位生成内容。` : '将围绕当前 IP 生成内容。'}
        </p>
        <ul className="ip-placeholder-points">
          {(copy?.points || []).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <button type="button" className="btn-flat" onClick={onBack}>
          返回 IP 档案室
        </button>
      </div>
    </main>
  );
};
