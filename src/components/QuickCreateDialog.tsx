import React, { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n/index.js';
import type {
  IpIdentitySource,
  IpPlatformCardPublic,
  IpStrategy,
  PersonaBodyProfile,
  PersonaGender,
  PersonaProfile,
  PersonaVisualStyle,
  VisualStylePresetPublic,
} from '../types.js';
import { IconCheck, IconClose, IconSparkles, IconUpload } from './Icons.js';
import {
  BodyProfileCollapsibleSection,
  cleanBodyProfileForSubmit,
  summarizeBodyProfileChips,
} from './BodyProfileFields.js';
import { emptyIpStrategy, IpStrategyFields } from './IpStrategyFields.js';
import {
  resolveActiveStylePreset,
  VisualStyleInlinePicker,
} from './VisualStylePicker.js';

export interface GuidedCreatePayload {
  name?: string;
  tagline?: string;
  roleBadge?: string;
  brief: string;
  initialImageUrl?: string;
  visualStyle?: PersonaVisualStyle;
  profilePatch?: Partial<PersonaProfile>;
  usedGuided: boolean;
  ipStrategy: IpStrategy;
  /** 真人数字分身：用户已勾选肖像授权确认 */
  portraitConsent?: boolean;
}

interface QuickCreateDialogProps {
  open: boolean;
  visualStyles: VisualStylePresetPublic[];
  platforms: IpPlatformCardPublic[];
  onClose: () => void;
  onCreate: (payload: GuidedCreatePayload) => Promise<void>;
}

interface PersonaTemplate {
  id: string;
  title: string;
  subtitle: string;
  accentBg: string;
  roleBadge: string;
  gender: PersonaGender;
  age: string;
  style: string;
  faceShape: string;
  eyes: string;
  lookType: string;
  hair: string;
  outfit: string;
}

const PERSONA_TEMPLATES: PersonaTemplate[] = [
  {
    id: 'tpl-cold-architect',
    title: '清冷都市女主',
    subtitle: '鹅蛋脸 · 瑞凤眼 · 低盘发',
    accentBg: 'linear-gradient(135deg, #fdfaf2 0%, #f5e6c4 100%)',
    roleBadge: '核心女主',
    gender: 'female',
    age: '青年 22-27岁',
    style: '清冷智性',
    faceShape: '古典鹅蛋脸',
    eyes: '狭长瑞凤眼',
    lookType: '淡颜清透',
    hair: '松弛低盘发',
    outfit: '极简职场通勤',
  },
  {
    id: 'tpl-ceo-male',
    title: '冷峻商战男主',
    subtitle: '雕塑脸 · 深邃凤眼 · 背头',
    accentBg: 'linear-gradient(135deg, #f1f0ec 0%, #dcd8cf 100%)',
    roleBadge: '核心男主',
    gender: 'male',
    age: '轻熟 28-35岁',
    style: '冷峻精英',
    faceShape: '冷峻雕塑脸',
    eyes: '狭长瑞凤眼',
    lookType: '浓颜立体',
    hair: '利落露额背头',
    outfit: '高定西装正装',
  },
  {
    id: 'tpl-glam-heiress',
    title: '明艳浓颜千金',
    subtitle: '猫系瓜子脸 · 桃花眼 · 大波浪',
    accentBg: 'linear-gradient(135deg, #fdf3ec 0%, #f5d8c8 100%)',
    roleBadge: '明艳女主',
    gender: 'female',
    age: '青年 22-27岁',
    style: '明艳贵气',
    faceShape: '精致瓜子脸',
    eyes: '含情桃花眼',
    lookType: '浓颜立体',
    hair: '法式大波浪',
    outfit: '高定礼服晚宴',
  },
  {
    id: 'tpl-scholar-youth',
    title: '温润书卷少年',
    subtitle: '长圆脸 · 狗狗眼 · 微分碎盖',
    accentBg: 'linear-gradient(135deg, #f3f6f1 0%, #dde6d8 100%)',
    roleBadge: '少年男主',
    gender: 'male',
    age: '少年 18-21岁',
    style: '阳光少年感',
    faceShape: '书卷长圆脸',
    eyes: '温和狗狗眼',
    lookType: '淡颜清透',
    hair: '韩式微分碎盖',
    outfit: '松弛日常学院',
  },
  {
    id: 'tpl-neo-chinese',
    title: '新中式东方佳人',
    subtitle: '古典鹅蛋 · 杏仁鹿眼 · 玉簪发',
    accentBg: 'linear-gradient(135deg, #f7f4ee 0%, #e7dfd0 100%)',
    roleBadge: '东方美学',
    gender: 'female',
    age: '青年 22-27岁',
    style: '新中式东方',
    faceShape: '古典鹅蛋脸',
    eyes: '澄澈杏仁鹿眼',
    lookType: '东方留白',
    hair: '新中式玉簪盘发',
    outfit: '新中式雅致',
  },
  {
    id: 'tpl-cool-queen',
    title: '冷飒锋芒御姐',
    subtitle: '方圆高级脸 · 狐狸眼 · 黑长直',
    accentBg: 'linear-gradient(135deg, #f4f1f5 0%, #e1dae4 100%)',
    roleBadge: '气场御姐',
    gender: 'female',
    age: '轻熟 28-35岁',
    style: '冷飒复仇风',
    faceShape: '方圆高级脸',
    eyes: '清冷狐狸眼',
    lookType: '精致影视妆',
    hair: '层次黑长直',
    outfit: '暗黑先锋风衣',
  },
];

const GENDER_OPTIONS: Array<{ id: PersonaGender; label: string }> = [
  { id: 'female', label: '女性' },
  { id: 'male', label: '男性' },
  { id: 'nonbinary', label: '中性' },
];

const AGE_OPTIONS = ['少年 18-21岁', '青年 22-27岁', '轻熟 28-35岁', '熟龄 36-50岁', '长辈 50岁+'];

const STYLE_OPTIONS = [
  '清冷智性',
  '明艳贵气',
  '纯欲灵动',
  '冷峻精英',
  '阳光少年感',
  '新中式东方',
  '复古电影感',
  '冷飒复仇风',
];

const FACE_SHAPE_OPTIONS = [
  '古典鹅蛋脸',
  '精致瓜子脸',
  '冷峻雕塑脸',
  '书卷长圆脸',
  '方圆高级脸',
  '幼态短圆脸',
];

const EYES_OPTIONS = [
  '含情桃花眼',
  '狭长瑞凤眼',
  '清冷狐狸眼',
  '澄澈杏仁鹿眼',
  '温和狗狗眼',
  '深邃立体眼',
];

const LOOK_TYPE_OPTIONS = [
  '淡颜清透',
  '浓颜立体',
  '东方留白',
  '混血深邃',
  '自然伪素颜',
  '精致影视妆',
];

const HAIR_OPTIONS = [
  '松弛低盘发',
  '层次黑长直',
  '法式大波浪',
  '新中式玉簪盘发',
  '高马尾',
  '利落露额背头',
  '韩式微分碎盖',
  '少年狼尾短发',
];

const OUTFIT_OPTIONS = [
  '极简职场通勤',
  '高定礼服晚宴',
  '松弛日常学院',
  '高定西装正装',
  '新中式雅致',
  '暗黑先锋风衣',
];

export const QuickCreateDialog: React.FC<QuickCreateDialogProps> = ({
  open,
  visualStyles,
  platforms,
  onClose,
  onCreate,
}) => {
  const { t } = useI18n();
  const [identitySource, setIdentitySource] = useState<IpIdentitySource>('virtual_ip');
  const [ipStrategy, setIpStrategy] = useState<IpStrategy>(() => emptyIpStrategy());
  const [portraitConsent, setPortraitConsent] = useState(false);
  const [twinIdentity, setTwinIdentity] = useState('');
  const [entryMode, setEntryMode] = useState<'guided' | 'free'>('guided');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [visualStyle, setVisualStyle] = useState<PersonaVisualStyle>({
    category: 'realistic',
    presetId: 'realistic-film',
  });
  const [name, setName] = useState('');
  const [gender, setGender] = useState<PersonaGender>('female');
  const [age, setAge] = useState('');
  const [style, setStyle] = useState('');
  const [faceShape, setFaceShape] = useState('');
  const [eyes, setEyes] = useState('');
  const [lookType, setLookType] = useState('');
  const [hair, setHair] = useState('');
  const [outfit, setOutfit] = useState('');
  const [bodyProfile, setBodyProfile] = useState<PersonaBodyProfile>({});
  const [customNote, setCustomNote] = useState('');
  const [freeBrief, setFreeBrief] = useState('');
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);

  const activeStylePreset = useMemo(
    () => resolveActiveStylePreset(visualStyles, visualStyle),
    [visualStyles, visualStyle]
  );

  const selectedChips = useMemo(() => {
    return [
      activeStylePreset && activeStylePreset.category !== 'realistic'
        ? activeStylePreset.shortLabel
        : '',
      gender === 'male' ? '男' : gender === 'nonbinary' ? '中性' : '女',
      age,
      style,
      faceShape,
      eyes,
      lookType,
      hair,
      outfit,
      ...summarizeBodyProfileChips(bodyProfile, gender).slice(0, 2),
    ].filter(Boolean);
  }, [activeStylePreset, gender, age, style, faceShape, eyes, lookType, hair, outfit, bodyProfile]);

  useEffect(() => {
    if (!open) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            const reader = new FileReader();
            reader.onload = () => setImageUrl(String(reader.result || ''));
            reader.readAsDataURL(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [open]);

  if (!open) return null;

  const resetAll = () => {
    setSelectedTemplateId('');
    setVisualStyle({ category: 'realistic', presetId: 'realistic-film' });
    setName('');
    setGender('female');
    setAge('');
    setStyle('');
    setFaceShape('');
    setEyes('');
    setLookType('');
    setHair('');
    setOutfit('');
    setBodyProfile({});
    setCustomNote('');
    setFreeBrief('');
    setImageUrl(undefined);
    setStep(1);
    setIdentitySource('virtual_ip');
    setIpStrategy(emptyIpStrategy());
    setPortraitConsent(false);
    setTwinIdentity('');
  };

  const applyTemplate = (tpl: PersonaTemplate) => {
    if (selectedTemplateId === tpl.id) {
      setSelectedTemplateId('');
      setAge('');
      setStyle('');
      setFaceShape('');
      setEyes('');
      setLookType('');
      setHair('');
      setOutfit('');
      return;
    }
    setSelectedTemplateId(tpl.id);
    setGender(tpl.gender);
    setAge(tpl.age);
    setStyle(tpl.style);
    setFaceShape(tpl.faceShape);
    setEyes(tpl.eyes);
    setLookType(tpl.lookType);
    setHair(tpl.hair);
    setOutfit(tpl.outfit);
  };

  const toggleVal = (current: string, val: string, setter: (v: string) => void) => {
    setter(current === val ? '' : val);
  };

  const readImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => setImageUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readImageFile(file);
  };

  const canSubmit =
    identitySource === 'real_twin'
      ? Boolean(name.trim() && imageUrl && portraitConsent)
      : entryMode === 'free'
      ? Boolean(freeBrief.trim() || imageUrl)
      : Boolean(
          name.trim() ||
            age ||
            style ||
            faceShape ||
            eyes ||
            lookType ||
            hair ||
            outfit ||
            customNote.trim() ||
            imageUrl
        );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || creating) return;
    setCreating(true);
    try {
      const effectiveStyle: PersonaVisualStyle = activeStylePreset
        ? { category: activeStylePreset.category, presetId: activeStylePreset.id }
        : visualStyle;
      const strategyForSubmit: IpStrategy = { ...ipStrategy, identitySource };

      if (identitySource === 'real_twin') {
        const realisticStyle: PersonaVisualStyle = { category: 'realistic', presetId: 'realistic-film' };
        const identityText = twinIdentity.trim();
        await onCreate({
          name: name.trim(),
          roleBadge: '真人分身',
          tagline: ipStrategy.niche.trim() || identityText || '真人数字分身',
          // 真人分身不走 AI 人设扩写，避免虚构履历与五官描述
          brief: '',
          initialImageUrl: imageUrl,
          visualStyle: realisticStyle,
          usedGuided: false,
          ipStrategy: strategyForSubmit,
          portraitConsent,
          profilePatch: {
            gender,
            visualStyle: realisticStyle,
            archetype: ipStrategy.niche.trim() || '真人个人 IP',
            ageAndIdentity: identityText || '真人主理人',
            facialAndBodyAnchor: '以本人上传的锁脸母版照片为唯一长相依据',
            tags: ['真人分身', ipStrategy.niche.trim()].filter(Boolean),
          },
        });
        resetAll();
        onClose();
        return;
      }

      if (entryMode === 'free') {
        const cleanBody = cleanBodyProfileForSubmit(bodyProfile);
        await onCreate({
          brief: freeBrief.trim() || '自定义参考人设',
          initialImageUrl: imageUrl,
          visualStyle: effectiveStyle,
          usedGuided: false,
          ipStrategy: strategyForSubmit,
          profilePatch: cleanBody ? { bodyProfile: cleanBody } : undefined,
        });
      } else {
        const activeTpl = PERSONA_TEMPLATES.find((t) => t.id === selectedTemplateId);
        const cleanBody = cleanBodyProfileForSubmit(bodyProfile);
        const genderLabel =
          gender === 'male' ? '男性' : gender === 'nonbinary' ? '中性气质' : '女性';
        const facialParts = [faceShape, eyes, lookType].filter(Boolean).join('、');
        const briefParts = [
          name.trim() ? `姓名：${name.trim()}` : '',
          activeStylePreset && activeStylePreset.category !== 'realistic'
            ? `画面风格：${activeStylePreset.name}`
            : '',
          `${genderLabel}${age ? `，${age}` : ''}`,
          style ? `整体风格气质：${style}` : '',
          facialParts ? `长相与五官：${facialParts}` : '',
          hair ? `发型：${hair}` : '',
          outfit ? `穿搭方向：${outfit}` : '',
          customNote.trim() ? `补充特征：${customNote.trim()}` : '',
        ].filter(Boolean);

        await onCreate({
          name: name.trim() || undefined,
          roleBadge: activeTpl?.roleBadge || (style ? style.slice(0, 4) : '原创人物'),
          tagline: [
            activeStylePreset && activeStylePreset.category !== 'realistic'
              ? activeStylePreset.shortLabel
              : '',
            style,
            faceShape,
            eyes,
          ]
            .filter(Boolean)
            .join(' · ') || customNote.trim(),
          brief: briefParts.join('；'),
          initialImageUrl: imageUrl,
          visualStyle: effectiveStyle,
          usedGuided: true,
          ipStrategy: strategyForSubmit,
          profilePatch: {
            gender,
            visualStyle: effectiveStyle,
            archetype: style || activeTpl?.title || '高辨识度原创人设',
            ageAndIdentity: age || '青年 24岁',
            temperamentAndAppeal: [style, lookType].filter(Boolean).join('、'),
            facialAndBodyAnchor: [faceShape, eyes, lookType, customNote.trim()]
              .filter(Boolean)
              .join('，'),
            ...(cleanBody ? { bodyProfile: cleanBody } : {}),
            hairstyleSummary: hair ? [hair] : [],
            outfitSummary: outfit ? [outfit] : [],
            tags: [
              activeStylePreset && activeStylePreset.category !== 'realistic'
                ? activeStylePreset.shortLabel
                : '',
              style,
              faceShape,
              eyes,
              lookType,
            ]
              .filter(Boolean)
              .slice(0, 5),
          },
        });
      }
      resetAll();
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card wizard-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <h3 className="modal-title">新建个人 IP</h3>
            {identitySource === 'virtual_ip' && (
            <div className="wizard-mode-switch">
              <button
                type="button"
                className={`wizard-mode-btn ${entryMode === 'guided' ? 'active' : ''}`}
                onClick={() => setEntryMode('guided')}
              >
                {t('wizard.modeGuided')}
              </button>
              <button
                type="button"
                className={`wizard-mode-btn ${entryMode === 'free' ? 'active' : ''}`}
                onClick={() => setEntryMode('free')}
              >
                {t('wizard.modeFree')}
              </button>
            </div>
            )}
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose}>
            <IconClose />
          </button>
        </div>

        <div className="ip-identity-switch" role="radiogroup" aria-label="IP 类型">
          {(
            [
              {
                id: 'real_twin' as const,
                title: '真人数字分身',
                sub: '上传本人照片，替你拍写真、做图文、录口播',
              },
              {
                id: 'virtual_ip' as const,
                title: '虚拟主理人 IP',
                sub: '从一句话或标签打造全新的数字人 IP',
              },
            ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={identitySource === opt.id}
              className={`ip-identity-card ${identitySource === opt.id ? 'active' : ''}`}
              onClick={() => {
                setIdentitySource(opt.id);
                setIpStrategy((s) => ({ ...s, identitySource: opt.id }));
              }}
            >
              <span className="ip-identity-title">
                {opt.title}
                {identitySource === opt.id && (
                  <span className="lime-check-box">
                    <IconCheck size={10} />
                  </span>
                )}
              </span>
              <span className="ip-identity-sub">{opt.sub}</span>
            </button>
          ))}
        </div>

        {identitySource === 'real_twin' ? (
          <>
            <div className="modal-body wizard-body">
              <div className="ip-twin-upload-row">
                <label className={`ip-twin-photo ${imageUrl ? 'has-photo' : ''}`}>
                  {imageUrl ? (
                    <img src={imageUrl} alt="本人正脸照" />
                  ) : (
                    <span className="ip-twin-photo-empty">
                      <IconUpload size={18} />
                      <span>上传或 ⌘V 粘贴</span>
                      <span className="ip-muted-note">清晰正脸 · 无遮挡 · 自然光</span>
                    </span>
                  )}
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFile} />
                </label>
                <div className="ip-twin-basic">
                  <div className="field-group">
                    <label className="field-label">IP 名称 / 账号昵称</label>
                    <input
                      className="studio-input"
                      value={name}
                      maxLength={40}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="如：阿岚的效率笔记"
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">性别</label>
                    <div className="option-pills">
                      {GENDER_OPTIONS.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          className={`option-pill ${gender === g.id ? 'active' : ''}`}
                          onClick={() => setGender(g.id)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label">真实身份 / 职业（可选）</label>
                    <input
                      className="studio-input"
                      value={twinIdentity}
                      maxLength={80}
                      onChange={(e) => setTwinIdentity(e.target.value)}
                      placeholder="如：8 年互联网产品经理，现自由职业"
                    />
                  </div>
                </div>
              </div>

              <IpStrategyFields
                compact
                value={ipStrategy}
                platforms={platforms}
                onChange={setIpStrategy}
              />

              <label className="ip-consent-row">
                <input
                  type="checkbox"
                  checked={portraitConsent}
                  onChange={(e) => setPortraitConsent(e.target.checked)}
                />
                <span>
                  我确认上传的是<strong>本人肖像</strong>或已获得肖像权人的明确授权，并同意在发布 AI
                  生成内容时按各平台规范标注「AI 生成 / 数字人」。
                </span>
              </label>
            </div>

            <div className="modal-footer wizard-footer">
              <div className="selection-summary">
                {!imageUrl
                  ? '请先上传一张本人清晰正脸照，将作为锁脸母版'
                  : !name.trim()
                    ? '请填写 IP 名称'
                    : !portraitConsent
                      ? '请勾选肖像授权确认'
                      : '就绪：创建后可在 IP 档案室补全定位'}
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button type="button" className="btn-flat" onClick={onClose}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn-flat primary" disabled={!canSubmit || creating}>
                  <IconSparkles size={14} />
                  {creating ? t('common.creating') : '创建数字分身'}
                </button>
              </div>
            </div>
          </>
        ) : entryMode === 'guided' ? (
          <>
            {/* 轻量 3 步导航 */}
            <div className="wizard-steps">
              {(
                [
                  [1, t('wizard.step1')],
                  [2, t('wizard.step2')],
                  [3, t('wizard.step3')],
                  [4, '运营定位'],
                ] as const
              ).map(([idx, label]) => (
                <button
                  key={idx}
                  type="button"
                  className={`wizard-step-tab ${step === idx ? 'active' : ''}`}
                  onClick={() => setStep(idx)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="modal-body wizard-body">
              {step === 1 && (
                <>
                  {visualStyles.length > 0 && (
                    <div className="field-group">
                      <label className="field-label">{t('vstyle.label')}</label>
                      <VisualStyleInlinePicker
                        styles={visualStyles}
                        value={visualStyle}
                        onChange={setVisualStyle}
                      />
                    </div>
                  )}

                  <div className="field-group">
                    <div className="wizard-row-head">
                      <span className="field-label">{t('wizard.optionalTemplates')}</span>
                      {selectedTemplateId && (
                        <button
                          type="button"
                          className="wizard-link-btn"
                          onClick={() => {
                            const hit = PERSONA_TEMPLATES.find((tplItem) => tplItem.id === selectedTemplateId);
                            if (hit) applyTemplate(hit);
                          }}
                        >
                          {t('wizard.clearTemplate')}
                        </button>
                      )}
                    </div>
                    <div className="template-grid">
                      {PERSONA_TEMPLATES.map((tpl) => {
                        const active = selectedTemplateId === tpl.id;
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            className={`template-card ${active ? 'active' : ''}`}
                            style={{ background: tpl.accentBg }}
                            onClick={() => applyTemplate(tpl)}
                          >
                            <div className="template-card-top">
                              <span className="template-title">{tpl.title}</span>
                              {active && (
                                <span className="lime-check-box">
                                  <IconCheck size={10} />
                                </span>
                              )}
                            </div>
                            <span className="template-sub">{tpl.subtitle}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'end' }}>
                    <div className="field-group">
                      <label className="field-label">人物称呼（可选，留空自动起名）</label>
                      <input
                        className="studio-input"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="如：沈砚辞 / 苏晚晴"
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label">性别</label>
                      <div className="option-pills">
                        {GENDER_OPTIONS.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            className={`option-pill ${gender === g.id ? 'active' : ''}`}
                            onClick={() => setGender(g.id)}
                          >
                            {g.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">年龄感</label>
                    <div className="option-pills">
                      {AGE_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${age === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(age, opt, setAge)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">整体风格与气质</label>
                    <div className="option-pills">
                      {STYLE_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${style === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(style, opt, setStyle)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div className="field-group">
                    <label className="field-label">脸型骨相</label>
                    <div className="option-pills">
                      {FACE_SHAPE_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${faceShape === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(faceShape, opt, setFaceShape)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">眼型与眼神</label>
                    <div className="option-pills">
                      {EYES_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${eyes === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(eyes, opt, setEyes)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">长相与妆感</label>
                    <div className="option-pills">
                      {LOOK_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${lookType === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(lookType, opt, setLookType)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">默认发型</label>
                    <div className="option-pills">
                      {HAIR_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${hair === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(hair, opt, setHair)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div className="field-group">
                    <label className="field-label">穿搭基调（可选）</label>
                    <div className="option-pills">
                      {OUTFIT_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`option-pill ${outfit === opt ? 'active' : ''}`}
                          onClick={() => toggleVal(outfit, opt, setOutfit)}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">自由补充（可选 · 任意细节或自定义设定）</label>
                    <textarea
                      className="studio-textarea"
                      rows={3}
                      value={customNote}
                      onChange={(e) => setCustomNote(e.target.value)}
                      placeholder="例如：右眼角有一颗泪痣、戴细框金丝眼镜、偏冷白皮…"
                    />
                  </div>

                  <BodyProfileCollapsibleSection
                    gender={gender}
                    value={bodyProfile}
                    onChange={setBodyProfile}
                  />

                  <div className="field-group">
                    <label className="field-label">初始参考脸（可选）</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <label className="btn-flat" style={{ cursor: 'pointer', height: 34, fontSize: 12.5 }}>
                        <IconUpload size={13} /> 上传或 ⌘V 粘贴参考图
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleFile}
                        />
                      </label>
                      {imageUrl && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <img
                            src={imageUrl}
                            alt="ref"
                            style={{ width: 36, height: 46, borderRadius: 8, objectFit: 'cover' }}
                          />
                          <button
                            type="button"
                            className="icon-pill-btn"
                            style={{ width: 26, height: 26 }}
                            onClick={() => setImageUrl(undefined)}
                          >
                            <IconClose size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}

              {step === 4 && (
                <IpStrategyFields
                  compact
                  value={ipStrategy}
                  platforms={platforms}
                  onChange={setIpStrategy}
                />
              )}
            </div>

            {/* 已选摘要与导航底栏 */}
            <div className="modal-footer wizard-footer">
              <div className="selection-summary">
                {selectedChips.length > 0 ? selectedChips.join(' · ') : '点选标签或直接自由补充'}
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                {step > 1 && (
                  <button
                    type="button"
                    className="btn-flat"
                    onClick={() => setStep((s) => (s === 4 ? 3 : s === 3 ? 2 : 1))}
                  >
                    上一步
                  </button>
                )}
                {step < 4 && (
                  <button
                    type="button"
                    className="btn-flat"
                    onClick={() => setStep((s) => (s === 1 ? 2 : s === 2 ? 3 : 4))}
                  >
                    下一步
                  </button>
                )}
                <button
                  type="submit"
                  className="btn-flat primary"
                  disabled={!canSubmit || creating}
                >
                  <IconSparkles size={14} />
                  {creating ? t('common.creating') : t('common.create')}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="modal-body">
              {visualStyles.length > 0 && (
                <div className="field-group">
                  <label className="field-label">{t('vstyle.label')}</label>
                  <VisualStyleInlinePicker
                    styles={visualStyles}
                    value={visualStyle}
                    onChange={setVisualStyle}
                  />
                </div>
              )}

              <div className="field-group">
                <label className="field-label">{t('wizard.freeLabel')}</label>
                <textarea
                  className="studio-textarea"
                  rows={4}
                  autoFocus
                  value={freeBrief}
                  onChange={(e) => setFreeBrief(e.target.value)}
                  placeholder={t('wizard.freePlaceholder')}
                />
              </div>

              <BodyProfileCollapsibleSection
                gender={gender}
                value={bodyProfile}
                onChange={setBodyProfile}
              />

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <label className="btn-flat" style={{ cursor: 'pointer', height: 34, fontSize: 12.5 }}>
                  <IconUpload size={13} /> {t('wizard.uploadInit')}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleFile}
                  />
                </label>
                {imageUrl && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <img
                      src={imageUrl}
                      alt="ref"
                      style={{ width: 36, height: 46, borderRadius: 8, objectFit: 'cover' }}
                    />
                    <button
                      type="button"
                      className="icon-pill-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => setImageUrl(undefined)}
                    >
                      <IconClose size={12} />
                    </button>
                  </div>
                )}
              </div>

              <div className="field-group">
                <label className="field-label">运营定位（可选 · 创建后可在 IP 档案室用 AI 补全）</label>
                <IpStrategyFields
                  compact
                  value={ipStrategy}
                  platforms={platforms}
                  onChange={setIpStrategy}
                />
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn-flat" onClick={onClose}>
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="btn-flat primary"
                disabled={!canSubmit || creating}
              >
                <IconSparkles size={14} />
                {creating ? t('common.creating') : t('common.create')}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
};
