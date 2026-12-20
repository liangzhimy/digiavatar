import React, { useEffect, useState } from 'react';
import type {
  BodyBuildType,
  BodyGarmentFit,
  BodyHeightRatio,
  BodyLowerCurve,
  BodyPostureStyle,
  BodyUpperVolume,
  PersonaBodyProfile,
  PersonaGender,
} from '../types.js';
import { IconClose, IconSparkles } from './Icons.js';

const HEIGHT_OPTIONS: Array<{ id: BodyHeightRatio; label: string }> = [
  { id: 'petite', label: '娇小灵动' },
  { id: 'natural', label: '日常自然' },
  { id: 'tall_slender', label: '高挑修长' },
  { id: 'runway_model', label: '超模九头身' },
];

const BUILD_OPTIONS: Array<{ id: BodyBuildType; label: string }> = [
  { id: 'slim_delicate', label: '纤细骨感' },
  { id: 'balanced_soft', label: '匀称柔和' },
  { id: 'curvy_full', label: '曲线丰腴' },
  { id: 'toned_lean', label: '紧致薄肌' },
  { id: 'athletic_strong', label: '健美力量感' },
];

const UPPER_FEMALE_OPTIONS: Array<{ id: BodyUpperVolume; label: string }> = [
  { id: 'light', label: '轻盈纤巧' },
  { id: 'balanced', label: '自然匀称' },
  { id: 'full', label: '丰满立体' },
  { id: 'prominent', label: '饱满突显' },
];

const UPPER_MALE_OPTIONS: Array<{ id: BodyUpperVolume; label: string }> = [
  { id: 'light', label: '清瘦少年肩' },
  { id: 'balanced', label: '匀称挺拔' },
  { id: 'full', label: '宽肩厚胸' },
  { id: 'prominent', label: '宽厚倒三角' },
];

const LOWER_OPTIONS: Array<{ id: BodyLowerCurve; label: string }> = [
  { id: 'slim_straight', label: '纤腰直腿' },
  { id: 'balanced', label: '自然匀称' },
  { id: 'curvy_hip', label: '饱满圆润（梨形/沙漏）' },
  { id: 'athletic_glute', label: '紧致翘臀（健身曲线）' },
];

const POSTURE_OPTIONS: Array<{ id: BodyPostureStyle; label: string }> = [
  { id: 'poised', label: '挺拔利落' },
  { id: 'relaxed', label: '松弛自然' },
  { id: 'graceful', label: '舒展优雅' },
];

const FIT_OPTIONS: Array<{ id: BodyGarmentFit; label: string; hint: string }> = [
  { id: 'as_outfit', label: '按原穿搭（默认）', hint: '遵循常规服装版型' },
  { id: 'tailored_contour', label: '略修身显轮廓', hint: '保留风格但收腰贴合显曲线' },
  { id: 'fitted_base', label: '极简修身基础装', hint: '纯色修身素服锁定身材母版' },
];

export function cleanBodyProfileForSubmit(
  raw?: PersonaBodyProfile | null
): PersonaBodyProfile | undefined {
  if (!raw) return undefined;
  const next: PersonaBodyProfile = {};
  if (raw.heightRatio) next.heightRatio = raw.heightRatio;
  if (raw.build) next.build = raw.build;
  if (raw.upperVolume) next.upperVolume = raw.upperVolume;
  if (raw.lowerCurve) next.lowerCurve = raw.lowerCurve;
  if (raw.posture) next.posture = raw.posture;
  if (raw.garmentFit && raw.garmentFit !== 'as_outfit') {
    next.garmentFit = raw.garmentFit;
  }
  const note = raw.detailsNote?.trim();
  if (note) next.detailsNote = note;
  return Object.keys(next).length > 0 ? next : undefined;
}

export function countBodyProfileFields(bp?: PersonaBodyProfile | null): number {
  const clean = cleanBodyProfileForSubmit(bp);
  if (!clean) return 0;
  return Object.keys(clean).length;
}

export function summarizeBodyProfileChips(
  bp?: PersonaBodyProfile | null,
  gender: PersonaGender = 'female'
): string[] {
  const clean = cleanBodyProfileForSubmit(bp);
  if (!clean) return [];
  const chips: string[] = [];
  if (clean.heightRatio) {
    const hit = HEIGHT_OPTIONS.find((x) => x.id === clean.heightRatio);
    if (hit) chips.push(hit.label);
  }
  if (clean.build) {
    const hit = BUILD_OPTIONS.find((x) => x.id === clean.build);
    if (hit) chips.push(hit.label);
  }
  if (clean.upperVolume) {
    const list = gender === 'male' ? UPPER_MALE_OPTIONS : UPPER_FEMALE_OPTIONS;
    const hit = list.find((x) => x.id === clean.upperVolume);
    if (hit) chips.push(`${gender === 'male' ? '肩胸' : '上围'}${hit.label}`);
  }
  if (clean.lowerCurve) {
    const hit = LOWER_OPTIONS.find((x) => x.id === clean.lowerCurve);
    if (hit) chips.push(hit.label.split('（')[0]!);
  }
  if (clean.posture) {
    const hit = POSTURE_OPTIONS.find((x) => x.id === clean.posture);
    if (hit) chips.push(hit.label);
  }
  if (clean.garmentFit) {
    const hit = FIT_OPTIONS.find((x) => x.id === clean.garmentFit);
    if (hit) chips.push(hit.label);
  }
  if (clean.detailsNote) {
    chips.push(clean.detailsNote.slice(0, 14));
  }
  return chips;
}

interface BodyProfileFieldsProps {
  gender: PersonaGender;
  value: PersonaBodyProfile;
  onChange: (next: PersonaBodyProfile) => void;
}

export const BodyProfileFields: React.FC<BodyProfileFieldsProps> = ({
  gender,
  value,
  onChange,
}) => {
  const upperOptions = gender === 'male' ? UPPER_MALE_OPTIONS : UPPER_FEMALE_OPTIONS;

  const toggleField = <K extends keyof PersonaBodyProfile>(
    key: K,
    val: NonNullable<PersonaBodyProfile[K]>
  ) => {
    const current = value[key];
    onChange({
      ...value,
      [key]: current === val ? undefined : val,
    });
  };

  return (
    <div className="body-profile-grid">
      <div className="body-profile-hint">
        全部为可选项，默认留空不添加；只点选你在意的 1～2 项即可，系统会自动同步到正/侧/背三视图并在换装与写真中保持一致。
      </div>

      <div className="field-group">
        <label className="field-label">身高感与头身比</label>
        <div className="option-pills">
          {HEIGHT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`option-pill ${value.heightRatio === opt.id ? 'active' : ''}`}
              onClick={() => toggleField('heightRatio', opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">整体身型</label>
        <div className="option-pills">
          {BUILD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`option-pill ${value.build === opt.id ? 'active' : ''}`}
              onClick={() => toggleField('build', opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">
          {gender === 'male' ? '肩胸体量' : '上围体量'}
        </label>
        <div className="option-pills">
          {upperOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`option-pill ${value.upperVolume === opt.id ? 'active' : ''}`}
              onClick={() => toggleField('upperVolume', opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">腰臀与腿型曲线</label>
        <div className="option-pills">
          {LOWER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`option-pill ${value.lowerCurve === opt.id ? 'active' : ''}`}
              onClick={() => toggleField('lowerCurve', opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">站姿仪态气质</label>
        <div className="option-pills">
          {POSTURE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`option-pill ${value.posture === opt.id ? 'active' : ''}`}
              onClick={() => toggleField('posture', opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">定妆照版型倾向</label>
        <div className="option-pills">
          {FIT_OPTIONS.map((opt) => {
            const active =
              opt.id === 'as_outfit'
                ? !value.garmentFit || value.garmentFit === 'as_outfit'
                : value.garmentFit === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                title={opt.hint}
                className={`option-pill ${active ? 'active' : ''}`}
                onClick={() =>
                  onChange({
                    ...value,
                    garmentFit: opt.id === 'as_outfit' ? undefined : opt.id,
                  })
                }
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">体态细节补充（可选）</label>
        <input
          className="studio-input"
          value={value.detailsNote || ''}
          onChange={(e) => onChange({ ...value, detailsNote: e.target.value })}
          placeholder="例如：高腰长腿比例、锁骨明显、小麦色健康肌肤、右肩小痣…"
        />
      </div>
    </div>
  );
};

interface BodyProfileCollapsibleSectionProps {
  gender: PersonaGender;
  value: PersonaBodyProfile;
  onChange: (next: PersonaBodyProfile) => void;
}

export const BodyProfileCollapsibleSection: React.FC<
  BodyProfileCollapsibleSectionProps
> = ({ gender, value, onChange }) => {
  const [expanded, setExpanded] = useState(false);
  const count = countBodyProfileFields(value);
  const chips = summarizeBodyProfileChips(value, gender);

  return (
    <div className={`body-advanced-box ${expanded ? 'expanded' : ''}`}>
      <div className="body-advanced-header">
        <button
          type="button"
          className="body-advanced-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="body-advanced-chevron">{expanded ? '▾' : '▸'}</span>
          <span className="body-advanced-title">高级：身材比例与体态（可选）</span>
          {count > 0 && (
            <span className="body-advanced-badge">
              已选 {count} 项
              {!expanded && chips.length > 0 ? ` · ${chips.slice(0, 2).join(' / ')}` : ''}
            </span>
          )}
        </button>
        {count > 0 && (
          <button
            type="button"
            className="body-advanced-clear"
            onClick={() => onChange({})}
          >
            清空
          </button>
        )}
      </div>
      {expanded && (
        <div className="body-advanced-body">
          <BodyProfileFields gender={gender} value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
};

interface BodyProfileEditorModalProps {
  open: boolean;
  personaName: string;
  gender: PersonaGender;
  initialValue?: PersonaBodyProfile;
  busy?: boolean;
  onClose: () => void;
  onSave: (next: PersonaBodyProfile | undefined, regenerateTurnaround: boolean) => Promise<void>;
}

export const BodyProfileEditorModal: React.FC<BodyProfileEditorModalProps> = ({
  open,
  personaName,
  gender,
  initialValue,
  busy,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<PersonaBodyProfile>(initialValue || {});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(initialValue ? { ...initialValue } : {});
    }
  }, [open, initialValue]);

  if (!open) return null;

  const count = countBodyProfileFields(draft);

  const handleAction = async (regenerate: boolean) => {
    if (saving || busy) return;
    setSaving(true);
    try {
      await onSave(cleanBodyProfileForSubmit(draft), regenerate);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card body-profile-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title">高级：身材比例与体态 · {personaName}</h3>
            <p className="body-modal-sub">
              修改后自动记住，适用于标准定妆照、换装保护锁及后续写真与视频
            </p>
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose}>
            <IconClose />
          </button>
        </div>

        <div className="modal-body">
          <BodyProfileFields gender={gender} value={draft} onChange={setDraft} />
        </div>

        <div className="modal-footer body-modal-footer">
          <div>
            {count > 0 && (
              <button
                type="button"
                className="btn-flat"
                disabled={saving || busy}
                onClick={() => setDraft({})}
              >
                恢复默认
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn-flat"
              disabled={saving || busy}
              onClick={() => void handleAction(false)}
            >
              仅保存设定
            </button>
            <button
              type="button"
              className="btn-flat primary"
              disabled={saving || busy}
              onClick={() => void handleAction(true)}
            >
              <IconSparkles size={14} />
              {saving ? '保存中…' : '保存并重生成定妆照'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
