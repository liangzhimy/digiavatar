import React from 'react';
import type { PhotoRealismSkillPublic } from '../types.js';

export const REALISM_SKILL_NONE_ID = 'none';

export function resolveDefaultRealismSkillId(skills: PhotoRealismSkillPublic[]): string {
  const def = skills.find((s) => s.isDefault) || skills[0];
  return def?.id || REALISM_SKILL_NONE_ID;
}

interface RealismSkillPickerProps {
  skills: PhotoRealismSkillPublic[];
  value: string;
  onChange: (nextId: string) => void;
  variant?: 'card' | 'inline';
  finishScope?: 'photo-shoot' | 'post';
  disabled?: boolean;
  title?: string;
}

function getEffectiveDegradePreset(
  sk: PhotoRealismSkillPublic,
  finishScope: 'photo-shoot' | 'post'
) {
  if (finishScope === 'photo-shoot' && sk.photoShootDegradePreset !== undefined) {
    return sk.photoShootDegradePreset;
  }
  return sk.degradePreset;
}

export const RealismSkillPicker: React.FC<RealismSkillPickerProps> = ({
  skills,
  value,
  onChange,
  variant = 'card',
  finishScope = 'post',
  disabled = false,
  title = '去 AI 感摄影 Skill',
}) => {
  if (skills.length === 0) return null;

  const isOff = value === REALISM_SKILL_NONE_ID;
  const activeSkill = isOff
    ? null
    : skills.find((s) => s.id === value) || skills.find((s) => s.isDefault) || skills[0] || null;
  const effectiveValue = isOff ? REALISM_SKILL_NONE_ID : activeSkill?.id || REALISM_SKILL_NONE_ID;

  if (variant === 'inline') {
    return (
      <div className="realism-inline-bar" data-testid="realism-skill-inline-picker">
        <span className="realism-inline-label">{title}</span>
        <div className="realism-inline-pills">
          {skills.map((sk) => {
            const active = effectiveValue === sk.id;
            const effPreset = getEffectiveDegradePreset(sk, finishScope);
            return (
              <button
                key={sk.id}
                type="button"
                disabled={disabled}
                className={`ps-mini-pill ${active ? 'active' : ''}`}
                title={`${sk.name} · ${sk.tagline}（来源：${sk.sourceLabel}${sk.packageFormat === 'directory' ? ` · 多页渐进翻阅` : ''}${effPreset && effPreset !== 'off' ? ` · 真实微降质` : ''}）`}
                onClick={() => onChange(sk.id)}
              >
                {sk.shortLabel}
                {sk.isDefault ? ' · 默认' : ''}
              </button>
            );
          })}
          <button
            type="button"
            disabled={disabled}
            className={`ps-mini-pill ${effectiveValue === REALISM_SKILL_NONE_ID ? 'active' : ''}`}
            title="关闭去 AI 感规则，使用原生提示词做效果对比"
            onClick={() => onChange(REALISM_SKILL_NONE_ID)}
          >
            关闭对比
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ps-card realism-picker-card" data-testid="realism-skill-card-picker">
      <div className="ps-card-head">
        <span className="ps-card-title">{title}</span>
        <span className="realism-source-badge" title={activeSkill?.sourceUrl || ''}>
          {activeSkill ? activeSkill.sourceLabel : '已关闭（原生对比）'}
        </span>
      </div>
      <div className="ps-chip-group">
        {skills.map((sk) => {
          const active = effectiveValue === sk.id;
          return (
            <button
              key={sk.id}
              type="button"
              disabled={disabled}
              className={`option-pill ${active ? 'active' : ''}`}
              title={`${sk.name} — ${sk.tagline}`}
              onClick={() => onChange(sk.id)}
            >
              {sk.isDefault ? '★ ' : ''}
              {sk.shortLabel}
            </button>
          );
        })}
        <button
          type="button"
          disabled={disabled}
          className={`option-pill ${effectiveValue === REALISM_SKILL_NONE_ID ? 'active' : ''}`}
          title="关闭去 AI 感规则，使用原生生图提示词做对比测试"
          onClick={() => onChange(REALISM_SKILL_NONE_ID)}
        >
          关闭对比
        </button>
      </div>
      <p className="realism-picker-desc">
        {activeSkill ? (
          <>
            <span>{activeSkill.tagline}</span>
            {activeSkill.recommendedFor.length > 0 && (
              <span className="realism-picker-tags">
                适用：{activeSkill.recommendedFor.slice(0, 4).join(' / ')}
                {activeSkill.packageFormat === 'directory' && (activeSkill.subfileCount || 0) > 0
                  ? ` · 按需翻阅 ${activeSkill.subfileCount} 份参考页`
                  : ''}
                {(() => {
                  const effPreset = getEffectiveDegradePreset(activeSkill, finishScope);
                  return effPreset && effPreset !== 'off' ? ' · 物理成像微降质' : '';
                })()}
              </span>
            )}
          </>
        ) : (
          <span>当前已关闭去 AI 感规则，将直接按基础摄影提示词出图（适合前后效果 A/B 对比）。</span>
        )}
      </p>
    </div>
  );
};
