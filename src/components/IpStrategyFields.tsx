import React, { useEffect, useState } from 'react';
import type { IpIdentitySource, IpPlatformCardPublic, IpStrategy } from '../types.js';
import { IconCheck } from './Icons.js';

export function emptyIpStrategy(identitySource: IpIdentitySource = 'virtual_ip'): IpStrategy {
  return {
    identitySource,
    bioOneLiner: '',
    niche: '',
    targetAudience: '',
    voiceTone: '',
    catchphrases: [],
    contentPillars: [],
    primaryPlatforms: [],
    forbiddenWords: [],
  };
}

/** 旧人物数据可能没有 ipStrategy 或缺字段，前端读取时统一补齐 */
export function coerceIpStrategy(raw?: Partial<IpStrategy> | null): IpStrategy {
  const base = emptyIpStrategy(raw?.identitySource === 'real_twin' ? 'real_twin' : 'virtual_ip');
  if (!raw) return base;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    ...base,
    bioOneLiner: raw.bioOneLiner || '',
    niche: raw.niche || '',
    targetAudience: raw.targetAudience || '',
    voiceTone: raw.voiceTone || '',
    catchphrases: list(raw.catchphrases),
    contentPillars: list(raw.contentPillars),
    primaryPlatforms: list(raw.primaryPlatforms),
    forbiddenWords: list(raw.forbiddenWords),
    portraitConsentAt: raw.portraitConsentAt,
  };
}

export function computeIpCompleteness(s: IpStrategy): number {
  const checks = [
    Boolean(s.niche),
    Boolean(s.targetAudience),
    Boolean(s.voiceTone),
    Boolean(s.bioOneLiner),
    s.contentPillars.length > 0,
    s.primaryPlatforms.length > 0,
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

const LIST_SPLIT_RE = /[,，、;；\n]/;

/** 逗号/顿号分隔的列表输入：失焦时才拆分，保证可以正常输入分隔符 */
const ListInput: React.FC<{
  value: string[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (next: string[]) => void;
}> = ({ value, placeholder, disabled, onChange }) => {
  const joined = value.join('、');
  const [draft, setDraft] = useState(joined);
  useEffect(() => setDraft(joined), [joined]);
  const commit = () => {
    const next = draft
      .split(LIST_SPLIT_RE)
      .map((s) => s.trim())
      .filter(Boolean);
    onChange(Array.from(new Set(next)));
  };
  return (
    <input
      className="studio-input"
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
};

const FORM_LABEL: Record<string, string> = { photo: '写真', post: '图文', video: '视频' };

export const IpPlatformPicker: React.FC<{
  platforms: IpPlatformCardPublic[];
  value: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}> = ({ platforms, value, disabled, onChange }) => {
  if (platforms.length === 0) {
    return <div className="ip-muted-note">平台目录加载中…</div>;
  }
  return (
    <div className="ip-platform-grid">
      {platforms.map((p) => {
        const idx = value.indexOf(p.id);
        const active = idx >= 0;
        return (
          <button
            key={p.id}
            type="button"
            disabled={disabled}
            className={`ip-platform-card ${active ? 'active' : ''}`}
            onClick={() =>
              onChange(active ? value.filter((v) => v !== p.id) : [...value, p.id])
            }
          >
            <div className="ip-platform-card-top">
              <span className="ip-platform-name">{p.name}</span>
              {active ? (
                <span className="ip-platform-rank" title="主攻优先级">
                  {idx === 0 ? <IconCheck size={10} /> : idx + 1}
                </span>
              ) : (
                <span className="ip-platform-ratio">{p.defaultAspectRatio}</span>
              )}
            </div>
            <span className="ip-platform-tagline">{p.tagline}</span>
            <span className="ip-platform-forms">
              {p.contentForms.map((f) => FORM_LABEL[f] || f).join(' · ')}
              {p.region === 'overseas' ? ' · 海外' : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
};

interface IpStrategyFieldsProps {
  value: IpStrategy;
  platforms: IpPlatformCardPublic[];
  /** compact：建档时只展示核心 4 项，其余在 IP 档案室补全 */
  compact?: boolean;
  disabled?: boolean;
  onChange: (next: IpStrategy) => void;
}

export const IpStrategyFields: React.FC<IpStrategyFieldsProps> = ({
  value,
  platforms,
  compact,
  disabled,
  onChange,
}) => {
  const set = <K extends keyof IpStrategy>(key: K, v: IpStrategy[K]) =>
    onChange({ ...value, [key]: v });

  return (
    <div className="ip-strategy-fields">
      <div className="field-group">
        <label className="field-label">主攻平台（按点选顺序排优先级，可多选）</label>
        <IpPlatformPicker
          platforms={platforms}
          value={value.primaryPlatforms}
          disabled={disabled}
          onChange={(next) => set('primaryPlatforms', next)}
        />
      </div>

      <div className="ip-field-row">
        <div className="field-group">
          <label className="field-label">内容赛道</label>
          <input
            className="studio-input"
            value={value.niche}
            disabled={disabled}
            maxLength={80}
            onChange={(e) => set('niche', e.target.value)}
            placeholder="如：职场成长 / 通勤穿搭 / AI 效率工具"
          />
        </div>
        <div className="field-group">
          <label className="field-label">说话口吻</label>
          <input
            className="studio-input"
            value={value.voiceTone}
            disabled={disabled}
            maxLength={200}
            onChange={(e) => set('voiceTone', e.target.value)}
            placeholder="如：像靠谱前辈，先给结论，偶尔自嘲"
          />
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">目标受众</label>
        <input
          className="studio-input"
          value={value.targetAudience}
          disabled={disabled}
          maxLength={200}
          onChange={(e) => set('targetAudience', e.target.value)}
          placeholder="如：25-35 岁一二线城市职场女性，想升职又怕内卷"
        />
      </div>

      {!compact && (
        <>
          <div className="field-group">
            <label className="field-label">主页签名（一句话介绍）</label>
            <input
              className="studio-input"
              value={value.bioOneLiner}
              disabled={disabled}
              maxLength={80}
              onChange={(e) => set('bioOneLiner', e.target.value)}
              placeholder="如：前大厂产品经理｜带你用 AI 把下班时间抢回来"
            />
          </div>
          <div className="ip-field-row">
            <div className="field-group">
              <label className="field-label">内容支柱（长期栏目，用顿号分隔）</label>
              <ListInput
                value={value.contentPillars}
                disabled={disabled}
                onChange={(next) => set('contentPillars', next)}
                placeholder="工具实测、通勤穿搭、周末复盘"
              />
            </div>
            <div className="field-group">
              <label className="field-label">口头禅</label>
              <ListInput
                value={value.catchphrases}
                disabled={disabled}
                onChange={(next) => set('catchphrases', next)}
                placeholder="先说结论、别慌我们拆开看"
              />
            </div>
          </div>
          <div className="field-group">
            <label className="field-label">禁忌词 / 不碰的话题</label>
            <ListInput
              value={value.forbiddenWords}
              disabled={disabled}
              onChange={(next) => set('forbiddenWords', next)}
              placeholder="最、第一、保证赚钱、医疗功效"
            />
          </div>
        </>
      )}
    </div>
  );
};
