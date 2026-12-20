import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type { IpPhotoShootEntity, PersonaEntity } from '../types.js';
import type {
  GnmMoldMode,
  GnmProductsOverviewResponse,
  GnmStickerItem,
  GnmStickerJobStatus,
  GnmStickerPackRecord,
  GnmStickerScriptId,
  GnmStickerStyleId,
  GnmWorkerHealth,
  StickerAngleMode,
  StickerCameraAngleId,
  StickerCaptionRewriteThemeId,
  StickerCaptionRewriteThemeMeta,
  StickerCaptionStyle,
  StickerComboGifRhythm,
  StickerCustomSlotDraft,
  StickerCutoutShape,
  StickerGifMotion,
  StickerPosterTheme,
  StickerScriptPlanResponse,
  StickerStyleConfig,
} from '../types/gnmLab.js';
import {
  copyStickerImageToClipboard,
  downloadFavoriteStickersZip,
  downloadStickerPackZip,
  downloadWechatOpenPlatformZip,
} from '../utils/stickerZipBuilder.js';
import type { IpWorkspaceMode } from './IpHomeView.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import {
  StickerExpressionPickerModal,
  type StickerPickerSelectionItem,
  getCameraAngleBadge,
  resolveCameraAngles,
} from './StickerExpressionPickerModal.js';
import {
  StickerMemeStealModal,
  type StickerMemeStealSubmitPayload,
} from './StickerMemeStealModal.js';
import { StickerOfflineAssetsModal } from './StickerOfflineAssetsModal.js';
import {
  CAPTION_STYLE_OPTIONS,
  CUTOUT_SHAPE_OPTIONS,
  DEFAULT_STICKER_STYLE_CONFIG,
  GIF_MOTION_OPTIONS,
  StickerStudioEditor,
  type StickerStudioEditorTab,
  withStickerCacheBust,
} from './StickerStudioEditor.js';
import { WechatStickerPreview } from './WechatStickerPreview.js';
import '../styles/gnmLab.css';

interface GnmStickerFactoryViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
  onShootUpserted?: (shoot: IpPhotoShootEntity) => void;
  onNavigateWorkspace?: (mode: IpWorkspaceMode) => void;
  offlineEngineSyncTick?: number;
  onOfflineAssetsUpdated?: () => void;
}

const STYLE_PILLS: Array<{
  id: GnmStickerStyleId;
  label: string;
  fullLabel: string;
  featured?: boolean;
}> = [
  { id: 'realistic', label: '真人抓拍', fullLabel: '超写实真人抓拍', featured: true },
  { id: 'film-anime', label: '胶片轻漫', fullLabel: '小红书胶片轻漫', featured: true },
  { id: 'chibi-3d', label: '3D 盲盒', fullLabel: '3D 潮玩 Q 版盲盒', featured: true },
  { id: 'plush-felt', label: '毛毡公仔', fullLabel: '羊毛毡手作毛绒公仔风', featured: true },
  { id: 'crayon-doodle', label: '蜡笔涂鸦', fullLabel: '治愈系蜡笔手绘涂鸦' },
  { id: 'retro-pixel', label: '复古像素', fullLabel: '复古像素街机风' },
  { id: 'ink-meme', label: '沙雕简笔', fullLabel: '黑白手绘沙雕简笔画风' },
];

const FEATURED_STYLE_IDS: GnmStickerStyleId[] = [
  'realistic',
  'film-anime',
  'chibi-3d',
  'plush-felt',
];

const FEATURED_SOLO_THEME_IDS: GnmStickerScriptId[] = ['office', 'romance', 'gossip'];

const POSTER_THEME_OPTIONS: Array<{
  id: StickerPosterTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'cream-journal', label: '奶油手账', swatch: '#f6efe4' },
  { id: 'wechat-pop', label: '微信波普', swatch: '#95ec69' },
  { id: 'dark-neon', label: '暗夜潮酷', swatch: '#1e1b26' },
  { id: 'xhs-cover', label: '小红书封面', swatch: '#ff4d6d' },
];

const COMBO_RHYTHM_OPTIONS: Array<{
  id: StickerComboGifRhythm;
  emoji: string;
  label: string;
  hint: string;
}> = [
  { id: 'rapid-ghost', emoji: '⚡', label: '鬼畜快闪', hint: '高速切镜洗脑魔性' },
  { id: 'contrast-flip', emoji: '🎭', label: '反差变脸', hint: '蓄力停顿一秒反转' },
  { id: 'dramatic-combo', emoji: '🔥', label: '戏精连招', hint: '节拍递进高燃连击' },
];

const DEFAULT_REWRITE_THEMES: StickerCaptionRewriteThemeMeta[] = [
  { id: 'cantonese', label: '粤语靓仔梗', badge: '粤', desc: '地道广府口吻，系咪搞错啊靓仔' },
  { id: 'sichuan', label: '川渝安逸梗', badge: '川', desc: '巴适得板、要得、莫挨老子' },
  { id: 'unhinged-00s', label: '00后发疯文学', badge: '疯', desc: '已读乱回、优雅发疯、精神美丽' },
  { id: 'office-snark', label: '职场阴阳怪气', badge: '班', desc: '好的收到、非常感谢、下班再说' },
  { id: 'sweet-coquette', label: '甜妹撒娇精', badge: '甜', desc: '软萌贴贴、哼哼唧唧、求夸夸' },
];

interface ThemeMeta {
  id: GnmStickerScriptId;
  icon: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  captions: string[];
  isDuo?: boolean;
}

const BUILTIN_THEMES: ThemeMeta[] = [
  {
    id: 'office',
    icon: '💼',
    shortLabel: '打工人',
    title: '打工人精神状态',
    subtitle: '已老实、暗中观察、下班狂喜',
    captions: [
      '微笑面对',
      '已老实 求放过',
      '暗中观察',
      '下班狂喜！',
      '收到马上办',
      '老板在看吗',
      '摸鱼中勿扰',
      '精神状态美丽',
    ],
  },
  {
    id: 'romance',
    icon: '💕',
    shortLabel: '情侣撒娇',
    title: '情侣撒娇日常',
    subtitle: '俏皮 Wink、委屈巴巴、哼哄我',
    captions: [
      '俏皮 Wink~',
      '委屈巴巴',
      '哼！哄我',
      '开心到起飞',
      '贴贴抱抱',
      '想你啦~',
      '略略略不听',
      '比心给你',
    ],
  },
  {
    id: 'blogger',
    icon: '🔥',
    shortLabel: '博主神态',
    title: '博主高赞神态',
    subtitle: '惊呆家人们、真心强推、避雷',
    captions: [
      '惊呆了家人们',
      '真心强推！',
      '快逃！避雷',
      '听我一句劝',
      '绝绝子冲',
      '细品一下',
      '别太离谱',
      '笑发财了',
    ],
  },
  {
    id: 'festival',
    icon: '🧧',
    shortLabel: '节日暴富',
    title: '节日暴富祝福',
    subtitle: '恭喜发财、谢谢老板、锦鲤',
    captions: [
      '恭喜发财！',
      '谢谢老板！',
      '暴富锦鲤',
      '比心祝福',
      '好运连连',
      '红包拿来',
      '万事顺遂',
      '今年必发',
    ],
  },
  {
    id: 'gossip',
    icon: '🍉',
    shortLabel: '吃瓜吐槽',
    title: '吃瓜吐槽大会',
    subtitle: '细说快讲、就这、我先吃瓜',
    captions: [
      '快展开说说',
      '瓜子已就位',
      '就这？离谱',
      '我人麻了',
      '懂的都懂',
      '暗中嗑瓜',
      '真敢说啊你',
      '笑不活了',
    ],
  },
  {
    id: 'unhinged',
    icon: '🤪',
    shortLabel: '优雅发疯',
    title: '优雅发疯文学',
    subtitle: '没关系我很好、原地起飞、摆烂',
    captions: [
      '我很平静🙂',
      '原地起飞！',
      '毁灭吧累了',
      '精神已离线',
      '谁懂啊救命',
      '优雅地发疯',
      '已读乱回中',
      '主打一个随缘',
    ],
  },
  {
    id: 'livestream',
    icon: '🎙️',
    shortLabel: '直播宠粉',
    title: '直播带货宠粉',
    subtitle: '家人们上车、三二一链接、感谢榜一',
    captions: [
      '家人们上车！',
      '321 上链接',
      '感谢榜一大哥',
      '必须安排！',
      '太划算了冲',
      '宝宝们久等',
      '点关注不迷路',
      '爱你么么哒',
    ],
  },
];

const DUO_BUILTIN_THEMES: ThemeMeta[] = [
  {
    id: 'duo-couple',
    icon: '💕',
    shortLabel: '情侣贴贴',
    title: '情侣贴贴日常',
    subtitle: '贴贴撒娇、哄哄我、双向奔赴',
    isDuo: true,
    captions: [
      '贴贴抱抱',
      '哼！快哄我',
      '今晚吃啥呀',
      '锁死不放手',
      '略略略互怼',
      '双向奔赴！',
      '谁先认错',
      '合照撒狗粮',
    ],
  },
  {
    id: 'duo-bestie',
    icon: '👯',
    shortLabel: '闺蜜兄弟',
    title: '闺蜜兄弟整活',
    subtitle: '一起吃瓜、疯狂吐槽、绝佳默契',
    isDuo: true,
    captions: [
      '快看这个瓜',
      '懂的都懂',
      '笑不活了！',
      '干饭搭子冲',
      '绝佳默契',
      '姐妹顶峰见',
      '谁也别想跑',
      '友谊万岁',
    ],
  },
  {
    id: 'duo-office',
    icon: '💼',
    shortLabel: '职场搭子',
    title: '职场摸鱼搭子',
    subtitle: '暗号摸鱼、一起喝奶茶、下班冲锋',
    isDuo: true,
    captions: [
      '走！喝奶茶',
      '老板来了快撤',
      '今天稳了',
      '下班冲锋！',
      '工位对暗号',
      '一起摆烂吧',
      '加班难兄难弟',
      '已老实干活',
    ],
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

function getScriptDefaultCaptions(
  scriptId: GnmStickerScriptId,
  scripts: Array<{ id: GnmStickerScriptId; captions: string[] }>,
  count: 4 | 8 | 12
): string[] {
  const fromCatalog = scripts.find((s) => s.id === scriptId)?.captions || [];
  const fromFallback =
    [...BUILTIN_THEMES, ...DUO_BUILTIN_THEMES].find((s) => s.id === scriptId)?.captions || [];
  const merged = [...fromCatalog];
  for (const cap of fromFallback) {
    if (merged.length >= count) break;
    if (!merged.includes(cap)) merged.push(cap);
  }
  while (merged.length < count) {
    merged.push(`表情 ${merged.length + 1}`);
  }
  return merged.slice(0, count);
}

function computeJobProgressPct(job: GnmStickerJobStatus): number {
  const total = Math.max(1, job.totalCount || 4);
  switch (job.phase) {
    case 'identity':
      return 12;
    case 'molds':
      return 14 + Math.round((Math.min(job.completedMolds, total) / total) * 24);
    case 'rendering':
      return 38 + Math.round((Math.min(job.completedItems, total) / total) * 52);
    case 'poster':
      return 94;
    case 'done':
      return 100;
    default:
      return 8;
  }
}

export const GnmStickerFactoryView: React.FC<GnmStickerFactoryViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onNotify,
  onShootUpserted,
  onNavigateWorkspace,
  offlineEngineSyncTick,
  onOfflineAssetsUpdated,
}) => {
  const [health, setHealth] = useState<GnmWorkerHealth | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);

  // 左侧主控区状态
  const [duoMode, setDuoMode] = useState<'solo' | 'duo'>('solo');
  const [partnerSourceMode, setPartnerSourceMode] = useState<'persona' | 'upload'>('persona');
  const [partnerPersonaId, setPartnerPersonaId] = useState<string>('');
  const [partnerImageDataUrl, setPartnerImageDataUrl] = useState<string>('');
  const [partnerLabel, setPartnerLabel] = useState<string>('');
  const [partnerDragOver, setPartnerDragOver] = useState(false);

  const [scriptId, setScriptId] = useState<GnmStickerScriptId>('office');
  const [styleId, setStyleId] = useState<GnmStickerStyleId>('realistic');
  const [angleMode, setAngleMode] = useState<StickerAngleMode>('cinematic-mix');
  const [moldMode, setMoldMode] = useState<GnmMoldMode>('auto-offline');
  const [cutoutShape, setCutoutShape] = useState<StickerCutoutShape>('die-cut');
  const [captionStyle, setCaptionStyle] = useState<StickerCaptionStyle>('meme-pop');
  const [posterTheme, setPosterTheme] = useState<StickerPosterTheme>('cream-journal');
  const [count, setCount] = useState<4 | 8 | 12>(4);

  // 32+ 自选表情拼盘 & 追加表情弹窗状态
  const [mixPickSlots, setMixPickSlots] = useState<StickerPickerSelectionItem[]>([]);
  const [pickerModalMode, setPickerModalMode] = useState<'append' | 'mix-pick' | null>(null);
  const [appendingItems, setAppendingItems] = useState(false);

  // 爆款表情偷神态弹窗状态
  const [memeStealOpen, setMemeStealOpen] = useState(false);
  const [stealingMeme, setStealingMeme] = useState(false);

  // 离线 3D 资产中心弹窗状态
  const [offlineAssetsModalOpen, setOfflineAssetsModalOpen] = useState(false);

  // AI 一句话定制剧本状态
  const [customIdea, setCustomIdea] = useState('');
  const [planningScript, setPlanningScript] = useState(false);
  const [customPlan, setCustomPlan] = useState<StickerScriptPlanResponse | null>(null);
  const [plannedIdea, setPlannedIdea] = useState('');
  const [plannedCount, setPlannedCount] = useState<4 | 8 | 12>(4);

  // 渐进式披露折叠态 & 全局唯一弹层菜单 ID
  const [showMoreThemes, setShowMoreThemes] = useState(false);
  const [showMoreStyles, setShowMoreStyles] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [recentComboCreated, setRecentComboCreated] = useState(false);

  const [showCaptionDrafts, setShowCaptionDrafts] = useState(false);
  const [draftCaptions, setDraftCaptions] = useState<string[]>(() =>
    getScriptDefaultCaptions('office', BUILTIN_THEMES, 4)
  );
  const [captionsDirty, setCaptionsDirty] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieName, setSelfieName] = useState('');
  const [selfieDragOver, setSelfieDragOver] = useState(false);

  // 生成任务与舞台状态
  const [activeJob, setActiveJob] = useState<GnmStickerJobStatus | null>(null);
  const [startingJob, setStartingJob] = useState(false);
  const [activePack, setActivePack] = useState<GnmStickerPackRecord | null>(null);
  const [stageView, setStageView] = useState<'stickers' | 'poster' | 'wechat' | 'favorites'>(
    'stickers'
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editorInitialTab, setEditorInitialTab] = useState<StickerStudioEditorTab>('craft');

  // 各类交互反馈状态
  const [savingItem, setSavingItem] = useState(false);
  const [regeneratingItem, setRegeneratingItem] = useState(false);
  const [generatingItemGif, setGeneratingItemGif] = useState(false);
  const [generatingPackGif, setGeneratingPackGif] = useState(false);
  const [batchGeneratingGif, setBatchGeneratingGif] = useState(false);
  const [activeProDrawer, setActiveProDrawer] = useState<'none' | 'combo' | 'rewrite'>('none');
  const [comboSelectedIds, setComboSelectedIds] = useState<string[]>([]);
  const [comboRhythm, setComboRhythm] = useState<StickerComboGifRhythm>('rapid-ghost');
  const [generatingComboGif, setGeneratingComboGif] = useState(false);
  const [rewritingThemeId, setRewritingThemeId] = useState<StickerCaptionRewriteThemeId | null>(
    null
  );
  const [customRewriteTone, setCustomRewriteTone] = useState('');
  const [reorderingItemId, setReorderingItemId] = useState<string | null>(null);
  const [showPackGifBanner, setShowPackGifBanner] = useState(false);
  const [previewGifItemIds, setPreviewGifItemIds] = useState<Record<string, boolean>>({});
  const [updatingPoster, setUpdatingPoster] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [zippingWechatPro, setZippingWechatPro] = useState(false);
  const [zippingFavorites, setZippingFavorites] = useState(false);
  const [togglingFavKey, setTogglingFavKey] = useState<string | null>(null);
  const [savingToShoot, setSavingToShoot] = useState(false);
  const [upgradingPack, setUpgradingPack] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [posterVersion, setPosterVersion] = useState<string>('');
  const [pendingDeletePackId, setPendingDeletePackId] = useState<string | null>(null);
  const [deletingPackId, setDeletingPackId] = useState<string | null>(null);
  const [pendingDeleteItemId, setPendingDeleteItemId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);
  const deleteConfirmTimerRef = useRef<number | null>(null);
  const itemDeleteConfirmTimerRef = useRef<number | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollInFlightRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      clearPollTimer();
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (deleteConfirmTimerRef.current !== null) window.clearTimeout(deleteConfirmTimerRef.current);
      if (itemDeleteConfirmTimerRef.current !== null) {
        window.clearTimeout(itemDeleteConfirmTimerRef.current);
      }
    };
  }, [clearPollTimer]);

  // 统一管理顶栏 / 卡片浮层菜单：点击外部或按 Esc 自动收起
  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-dropdown-root="true"]')) return;
      setOpenMenuId(null);
      setPendingDeleteItemId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuId(null);
        setPendingDeleteItemId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuId]);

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

  const refreshEngineOverview = useCallback(async () => {
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setProductsData(prodOv);
    } catch {
      // 静默刷新失败不打断当前创作态
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!offlineEngineSyncTick) return;
    void refreshEngineOverview();
  }, [offlineEngineSyncTick, refreshEngineOverview]);

  // 合并后端下发词库与本地 7 套兜底主题 + 3 套双人主题
  const mergedBuiltinThemes = useMemo(() => {
    const catalog = productsData?.catalogs.stickerScripts || [];
    return BUILTIN_THEMES.map((base) => {
      const remote = catalog.find((c) => c.id === base.id);
      if (!remote) return base;
      return {
        ...base,
        title: remote.title || base.title,
        subtitle: remote.subtitle || base.subtitle,
        captions: remote.captions?.length ? remote.captions : base.captions,
      };
    });
  }, [productsData]);

  const mergedDuoThemes = useMemo(() => {
    const catalog = productsData?.catalogs.stickerScripts || [];
    return DUO_BUILTIN_THEMES.map((base) => {
      const remote = catalog.find((c) => c.id === base.id);
      if (!remote) return base;
      return {
        ...base,
        title: remote.title || base.title,
        subtitle: remote.subtitle || base.subtitle,
        captions: remote.captions?.length ? remote.captions : base.captions,
        isDuo: true,
      };
    });
  }, [productsData]);

  const allMergedThemes = useMemo(
    () => [...mergedBuiltinThemes, ...mergedDuoThemes],
    [mergedBuiltinThemes, mergedDuoThemes]
  );

  const rewriteThemes = useMemo<StickerCaptionRewriteThemeMeta[]>(() => {
    const remote = productsData?.catalogs.stickerCaptionRewriteThemes;
    if (Array.isArray(remote) && remote.length > 0) {
      return remote.filter((t) => t.id !== 'custom');
    }
    return DEFAULT_REWRITE_THEMES;
  }, [productsData]);

  // 当主题或张数变化时，同步默认预填文案
  useEffect(() => {
    if (scriptId === 'custom' || scriptId === 'mix-pick') return;
    setDraftCaptions(getScriptDefaultCaptions(scriptId, allMergedThemes, count));
    setCaptionsDirty(false);
  }, [scriptId, count, allMergedThemes]);

  // 双人模式下默认挑选另一位已有数字人作为角色 B
  const partnerCandidates = useMemo(() => {
    const others = personas.filter((p) => p.id !== persona?.id);
    return others.length > 0 ? others : personas;
  }, [personas, persona?.id]);

  useEffect(() => {
    if (duoMode !== 'duo' || partnerSourceMode !== 'persona') return;
    if (partnerCandidates.length === 0) {
      setPartnerSourceMode('upload');
      return;
    }
    const stillValid = partnerCandidates.some((p) => p.id === partnerPersonaId);
    if (!stillValid) {
      const fallback = partnerCandidates[0]!;
      setPartnerPersonaId(fallback.id);
      setPartnerLabel(fallback.name);
    }
  }, [duoMode, partnerSourceMode, partnerCandidates, partnerPersonaId]);

  const selectedPartnerPersona = useMemo(
    () => personas.find((p) => p.id === partnerPersonaId) || null,
    [personas, partnerPersonaId]
  );

  const handleToggleDuoMode = (nextMode: 'solo' | 'duo') => {
    if (nextMode === duoMode || isGenerating) return;
    setDuoMode(nextMode);
    setErrorMsg(null);
    setCustomIdea('');
    setCustomPlan(null);
    setPlannedIdea('');
    if (nextMode === 'duo') {
      setScriptId('duo-couple');
      const otherPersona = personas.find((p) => p.id !== persona?.id);
      if (otherPersona) {
        setPartnerSourceMode('persona');
        setPartnerPersonaId(otherPersona.id);
        setPartnerLabel((prev) => prev.trim() || otherPersona.name);
      } else if (personas.length === 0) {
        setPartnerSourceMode('upload');
      } else if (!partnerPersonaId && personas[0]) {
        setPartnerSourceMode('upload');
      }
    } else {
      setScriptId('office');
    }
  };

  const handleSelectPresetTheme = (nextId: GnmStickerScriptId) => {
    setScriptId(nextId);
    setCustomIdea('');
    setCustomPlan(null);
    setPlannedIdea('');
    setErrorMsg(null);
  };

  const filteredPacks = useMemo(() => {
    const all = productsData?.stickerPacks || [];
    if (!persona || sourceMode === 'selfie') return all;
    const own = all.filter((p) => p.personaId === persona.id);
    return own.length > 0 ? own : all;
  }, [productsData, persona, sourceMode]);

  useEffect(() => {
    setActivePack((prev) => {
      if (
        prev &&
        filteredPacks.some((p) => p.id === prev.id) &&
        (!persona || sourceMode === 'selfie' || prev.personaId === persona.id)
      ) {
        return prev;
      }
      return filteredPacks[0] || null;
    });
  }, [filteredPacks, persona, sourceMode]);

  // 切换套包时重置横幅、动图切换态与合体选图
  const activePackId = activePack?.id;
  useEffect(() => {
    setShowPackGifBanner(false);
    setPreviewGifItemIds({});
    setActiveProDrawer('none');
    setOpenMenuId(null);
    setRecentComboCreated(false);
  }, [activePackId]);

  useEffect(() => {
    if (!activePack) {
      setComboSelectedIds([]);
      return;
    }
    const validIds = new Set(activePack.items.map((it) => it.id));
    if (activePack.comboGifRhythm) {
      setComboRhythm(activePack.comboGifRhythm);
    }
    setComboSelectedIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id)).slice(0, 4);
      if (kept.length >= 2) return kept;
      const fromSaved = (activePack.comboGifItemIds || [])
        .filter((id) => validIds.has(id))
        .slice(0, 4);
      if (fromSaved.length >= 2) return fromSaved;
      return activePack.items.slice(0, Math.min(4, activePack.items.length)).map((it) => it.id);
    });
  }, [activePack?.id, activePack?.items, activePack?.comboGifItemIds, activePack?.comboGifRhythm]);

  const offlineEngine = productsData?.offlineEngine;
  const isOnline = Boolean(health?.reachable || offlineEngine?.remoteOnline);
  const effectiveMoldMode: GnmMoldMode =
    moldMode === 'remote-live' && !isOnline ? 'auto-offline' : moldMode;
  const personaObjCount = offlineEngine?.personaObjIds.length ?? 0;
  const rigExpressionCount = offlineEngine?.rigExpressionCount ?? 0;
  const staticMoldCount = offlineEngine?.staticMoldCount ?? 0;
  const hasLocal3dAssets = personaObjCount > 0 || staticMoldCount > 0;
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
            label: `本地 3D 引擎就绪 (${rigExpressionCount}/21)`,
          }
        : {
            className: hasLocal3dAssets || offlineEngine?.ready ? 'offline-ready' : 'direct-ready',
            label: '本地 3D 就绪 · 补齐 21 表情基',
          };
  const isGenerating = startingJob || activeJob?.status === 'running';

  const loadSelfieFile = useCallback(
    async (file: File, sourceHint: 'select' | 'drop' | 'paste' = 'select') => {
      if (!file.type.startsWith('image/')) {
        setErrorMsg('请上传常见图片格式（JPG / PNG / WebP）的清晰正面自拍');
        return;
      }
      try {
        setErrorMsg(null);
        const dataUrl = await fileToDataUrl(file);
        setSelfieDataUrl(dataUrl);
        if (file.name && !/^image\.(png|jpe?g|webp)$/i.test(file.name)) {
          setSelfieName((prev) => prev || file.name.replace(/\.[^.]+$/, ''));
        }
        if (sourceHint === 'paste') {
          onNotify('已粘贴自拍照片，点击一键生成即可制作专属表情包！');
        } else if (sourceHint === 'drop') {
          onNotify('已拖入自拍照片，点击一键生成即可制作专属表情包！');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '读取自拍图片失败');
      }
    },
    [onNotify]
  );

  const loadPartnerFile = useCallback(
    async (file: File, sourceHint: 'select' | 'drop' | 'paste' = 'select') => {
      if (!file.type.startsWith('image/')) {
        setErrorMsg('请上传常见图片格式（JPG / PNG / WebP）的清晰正面照片作为搭子角色 B');
        return;
      }
      try {
        setErrorMsg(null);
        const dataUrl = await fileToDataUrl(file);
        setPartnerImageDataUrl(dataUrl);
        if (file.name && !/^image\.(png|jpe?g|webp)$/i.test(file.name)) {
          setPartnerLabel((prev) => prev.trim() || file.name.replace(/\.[^.]+$/, ''));
        }
        if (sourceHint === 'paste') {
          onNotify('已粘贴搭子角色 B 照片，点击一键生成即可拍双人合体表情包！');
        } else if (sourceHint === 'drop') {
          onNotify('已拖入搭子角色 B 照片，点击一键生成即可拍双人合体表情包！');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '读取搭子照片失败');
      }
    },
    [onNotify]
  );

  // 双人上传模式下支持直接 Cmd+V / Ctrl+V 粘贴搭子照片
  useEffect(() => {
    if (duoMode !== 'duo' || partnerSourceMode !== 'upload' || isGenerating || memeStealOpen) {
      return;
    }
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      for (let i = 0; i < items.length; i++) {
        const clipItem = items[i];
        if (clipItem && clipItem.type.startsWith('image/')) {
          const file = clipItem.getAsFile();
          if (file) {
            e.preventDefault();
            void loadPartnerFile(file, 'paste');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [duoMode, partnerSourceMode, isGenerating, memeStealOpen, loadPartnerFile]);

  // 自拍模式下支持直接 Cmd+V / Ctrl+V 粘贴截图或照片
  useEffect(() => {
    if (sourceMode !== 'selfie' || !showAdvanced || isGenerating) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      for (let i = 0; i < items.length; i++) {
        const clipItem = items[i];
        if (clipItem && clipItem.type.startsWith('image/')) {
          const file = clipItem.getAsFile();
          if (file) {
            e.preventDefault();
            void loadSelfieFile(file, 'paste');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [sourceMode, showAdvanced, isGenerating, loadSelfieFile]);

  // 聚合所有历史套包中已收藏的精选贴纸
  const favoriteEntries = useMemo(() => {
    const packs = productsData?.stickerPacks || [];
    const list: Array<{
      packId: string;
      packSubject: string;
      packScript: string;
      item: GnmStickerItem;
    }> = [];
    for (const pack of packs) {
      for (const item of pack.items) {
        if (item.favorited) {
          list.push({
            packId: pack.id,
            packSubject: pack.subjectLabel,
            packScript: pack.scriptTitle,
            item,
          });
        }
      }
    }
    return list;
  }, [productsData]);

  const syncUpdatedPack = useCallback((updated: GnmStickerPackRecord) => {
    setActivePack(updated);
    setPosterVersion(String(Date.now()));
    setProductsData((prev) => {
      if (!prev) return prev;
      const exists = prev.stickerPacks.some((p) => p.id === updated.id);
      const nextList = exists
        ? prev.stickerPacks.map((p) => (p.id === updated.id ? updated : p))
        : [updated, ...prev.stickerPacks].slice(0, 12);
      return { ...prev, stickerPacks: nextList };
    });
  }, []);

  const startPollingJob = useCallback(
    (jobId: string) => {
      clearPollTimer();
      pollTimerRef.current = window.setInterval(async () => {
        if (pollInFlightRef.current) return;
        pollInFlightRef.current = true;
        try {
          const { job } = await api.getGnmStickerPackJob(jobId);
          setActiveJob(job);
          if (job.status === 'completed') {
            clearPollTimer();
            if (job.pack) {
              syncUpdatedPack(job.pack);
              setActiveJob(null);
              onNotify(
                `「${job.pack.subjectLabel} · ${job.pack.scriptTitle}」${job.pack.items.length} 枚表情包已生成！`
              );
            } else {
              setActiveJob(null);
            }
          } else if (job.status === 'failed') {
            clearPollTimer();
            setErrorMsg(job.error || '生成表情包失败');
            setActiveJob(null);
          }
        } catch (err) {
          clearPollTimer();
          setErrorMsg(err instanceof Error ? err.message : '轮询生成进度失败');
          setActiveJob(null);
        } finally {
          pollInFlightRef.current = false;
        }
      }, 1200);
    },
    [clearPollTimer, onNotify, syncUpdatedPack]
  );

  const handlePlanCustomScript = async (overrideIdea?: string): Promise<StickerScriptPlanResponse | null> => {
    const ideaText = (overrideIdea ?? customIdea).trim();
    if (!ideaText) {
      setErrorMsg('请先输入一句话脑洞，或点上方灵感词让 AI 策划剧本');
      return null;
    }
    setPlanningScript(true);
    setErrorMsg(null);
    try {
      const { plan } = await api.planGnmStickerScript({
        idea: ideaText,
        count,
        personaId: sourceMode === 'persona' ? persona?.id : undefined,
      });
      setCustomPlan(plan);
      setPlannedIdea(ideaText);
      setPlannedCount(count);
      return plan;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 策划表情剧本失败');
      return null;
    } finally {
      setPlanningScript(false);
    }
  };

  const handleGenerate = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或在「高级设置」中上传自拍');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先在「高级设置」中上传一张清晰正面自拍');
      return;
    }

    if (duoMode === 'duo') {
      if (partnerSourceMode === 'persona' && !partnerPersonaId) {
        setErrorMsg('双人模式请先选择一位搭子数字人，或切到「传照片/粘贴」拖入朋友照片');
        return;
      }
      if (partnerSourceMode === 'upload' && !partnerImageDataUrl) {
        setErrorMsg('双人模式请先上传或 Cmd+V 粘贴搭子角色 B 的清晰照片');
        return;
      }
    }

    const trimmedIdea = customIdea.trim();
    const effectiveScriptId: GnmStickerScriptId = trimmedIdea.length > 0 ? 'custom' : scriptId;

    let resolvedPlan = customPlan;
    if (effectiveScriptId === 'custom') {
      if (!trimmedIdea) {
        setErrorMsg('请先输入想法，或点选下方热门场景后再生成');
        return;
      }
      if (
        !resolvedPlan ||
        resolvedPlan.slots.length === 0 ||
        plannedIdea !== trimmedIdea ||
        plannedCount !== count
      ) {
        resolvedPlan = await handlePlanCustomScript(trimmedIdea);
        if (!resolvedPlan) return;
      }
    }

    if (effectiveScriptId === 'mix-pick' && mixPickSlots.length === 0) {
      setPickerModalMode('mix-pick');
      setErrorMsg('请先在「32+ 自选表情拼盘」挑选 4 / 8 / 12 枚表情');
      return;
    }

    setStartingJob(true);
    setErrorMsg(null);
    setEditingItemId(null);
    setOpenMenuId(null);
    setStageView('stickers');

    // Omit `decal` so backend auto-assigns tailored mood decals (or AI-planned per-slot decals)
    const stylePayload: Partial<StickerStyleConfig> = {
      cutoutShape,
      captionStyle,
      textPosition: DEFAULT_STICKER_STYLE_CONFIG.textPosition,
      textSize: DEFAULT_STICKER_STYLE_CONFIG.textSize,
    };

    const effectiveCount: 4 | 8 | 12 =
      effectiveScriptId === 'mix-pick' &&
      (mixPickSlots.length === 4 || mixPickSlots.length === 8 || mixPickSlots.length === 12)
        ? (mixPickSlots.length as 4 | 8 | 12)
        : count;

    let customSlotsPayload: StickerCustomSlotDraft[] | undefined;
    if (effectiveScriptId === 'mix-pick') {
      customSlotsPayload = mixPickSlots.slice(0, effectiveCount).map((slot, idx) => ({
        caption: slot.caption.trim() || `表情 ${idx + 1}`,
        moodLabel: slot.moodLabel,
        exprDesc: slot.exprDesc,
        expressionPreset: slot.expressionPreset,
        expressionIntensity: slot.expressionIntensity,
        yawDeg: slot.yawDeg,
        pitchDeg: slot.pitchDeg,
        rollDeg: slot.rollDeg,
        eyeYawDeg: slot.eyeYawDeg,
        eyePitchDeg: slot.eyePitchDeg,
        cameraAngle: slot.cameraAngle,
        gestureProp: slot.gestureProp,
        decal: slot.decal,
      }));
    } else if (effectiveScriptId === 'custom' && resolvedPlan) {
      customSlotsPayload = resolvedPlan.slots.slice(0, effectiveCount).map((slot, idx) => ({
        ...slot,
        caption: slot.caption.trim() || `表情 ${idx + 1}`,
      }));
    }

    const customCaptions =
      effectiveScriptId === 'custom' || effectiveScriptId === 'mix-pick'
        ? undefined
        : captionsDirty
          ? draftCaptions.slice(0, effectiveCount).map((c, idx) => c.trim() || `表情 ${idx + 1}`)
          : undefined;

    const resolvedCustomTitle =
      effectiveScriptId === 'custom'
        ? resolvedPlan?.title
        : effectiveScriptId === 'mix-pick'
          ? '自选戏精表情拼盘'
          : undefined;

    const duoPartnerPayload =
      duoMode === 'duo'
        ? partnerSourceMode === 'upload'
          ? {
              partnerImageDataUrl,
              partnerLabel: partnerLabel.trim() || '搭子',
            }
          : {
              partnerPersonaId,
              partnerLabel:
                partnerLabel.trim() || selectedPartnerPersona?.name || '搭子',
            }
        : {};

    try {
      const { job } = await api.startGnmStickerPackJob(
        sourceMode === 'selfie'
          ? {
              selfieDataUrl,
              subjectName: selfieName.trim() || '我的自拍',
              ...duoPartnerPayload,
              scriptId: effectiveScriptId,
              styleId,
              count: effectiveCount,
              angleMode,
              customCaptions,
              customTitle: resolvedCustomTitle,
              customSlots: customSlotsPayload,
              styleConfig: stylePayload,
              posterTheme,
              moldMode: effectiveMoldMode,
            }
          : {
              personaId: persona!.id,
              ...duoPartnerPayload,
              scriptId: effectiveScriptId,
              styleId,
              count: effectiveCount,
              angleMode,
              customCaptions,
              customTitle: resolvedCustomTitle,
              customSlots: customSlotsPayload,
              styleConfig: stylePayload,
              posterTheme,
              moldMode: effectiveMoldMode,
            }
      );

      setActiveJob(job);
      if (job.status === 'completed' && job.pack) {
        syncUpdatedPack(job.pack);
        setActiveJob(null);
        onNotify(
          `「${job.pack.subjectLabel} · ${job.pack.scriptTitle}」${job.pack.items.length} 枚表情包已生成！`
        );
      } else if (job.status === 'failed') {
        setErrorMsg(job.error || '生成表情包失败');
        setActiveJob(null);
      } else {
        startPollingJob(job.jobId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '启动表情包生成任务失败');
    } finally {
      setStartingJob(false);
    }
  };

  const handleCopyImage = async (imageUrl: string, key: string, label: string) => {
    try {
      setErrorMsg(null);
      await copyStickerImageToClipboard(imageUrl);
      setCopiedId(key);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
      onNotify(`已复制「${label}」到剪贴板，可直接粘贴到微信聊天！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '复制图片失败');
    }
  };

  const handleDownloadZip = async () => {
    if (!activePack || zipping) return;
    setZipping(true);
    setErrorMsg(null);
    try {
      await downloadStickerPackZip(activePack);
      onNotify(`已打包下载「${activePack.subjectLabel} · ${activePack.scriptTitle}」完整套装 (.zip)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '打包 ZIP 失败');
    } finally {
      setZipping(false);
    }
  };

  const handleDownloadWechatOpenPlatformZip = async () => {
    if (!activePack || zippingWechatPro) return;
    setZippingWechatPro(true);
    setErrorMsg(null);
    try {
      await downloadWechatOpenPlatformZip(activePack);
      onNotify(
        `🏆 已导出「${activePack.subjectLabel} · ${activePack.scriptTitle}」微信表情开放平台完整投稿包（含 240×240 主图、50×50 图标、750×400 横幅与自检清单）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成微信表情开放平台投稿包失败');
    } finally {
      setZippingWechatPro(false);
    }
  };

  const handleStealMemeSubmit = async (payload: StickerMemeStealSubmitPayload) => {
    if (stealingMeme) return;
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或在「高级配置」中上传自拍后再偷表情神态');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先在「高级配置」中上传一张清晰正面自拍后再偷表情神态');
      return;
    }

    setStealingMeme(true);
    setErrorMsg(null);
    try {
      const stylePayload: Partial<StickerStyleConfig> = {
        cutoutShape,
        captionStyle,
        textPosition: DEFAULT_STICKER_STYLE_CONFIG.textPosition,
        textSize: DEFAULT_STICKER_STYLE_CONFIG.textSize,
      };
      const res = await api.stealMemeToSticker({
        personaId: sourceMode === 'persona' ? persona!.id : undefined,
        selfieDataUrl: sourceMode === 'selfie' ? selfieDataUrl : undefined,
        subjectName: sourceMode === 'selfie' ? selfieName.trim() || '我的自拍' : undefined,
        packId: payload.targetPackId,
        referenceImageDataUrl: payload.referenceImageDataUrl,
        caption: payload.caption,
        styleId,
        cameraAngle: payload.cameraAngle,
        gestureProp: payload.gestureProp,
        styleConfig: stylePayload,
        moldMode: effectiveMoldMode,
      });

      syncUpdatedPack(res.pack);
      setMemeStealOpen(false);
      setStageView('stickers');
      const tagsHint = res.stolenTags?.length
        ? `（偷取特征：${res.stolenTags.slice(0, 3).join(' · ')}）`
        : '';
      onNotify(
        payload.targetPackId
          ? `📸 偷神态成功！「${res.item.caption}」已追加到当前套包（现共 ${res.pack.items.length} 枚）${tagsHint}`
          : `📸 偷神态成功！已生成专属贴纸「${res.item.caption}」${tagsHint}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '爆款表情偷神态生成失败');
    } finally {
      setStealingMeme(false);
    }
  };

  const handleToggleFavorite = async (
    packId: string,
    itemId: string,
    nextFavorited?: boolean
  ) => {
    const favKey = `${packId}:${itemId}`;
    if (togglingFavKey === favKey) return;
    setTogglingFavKey(favKey);
    setErrorMsg(null);
    try {
      const { pack, item } = await api.toggleGnmStickerItemFavorite(
        packId,
        itemId,
        nextFavorited
      );
      setProductsData((prev) =>
        prev
          ? {
              ...prev,
              stickerPacks: prev.stickerPacks.map((p) => (p.id === pack.id ? pack : p)),
            }
          : prev
      );
      setActivePack((prev) => (prev && prev.id === pack.id ? pack : prev));
      onNotify(
        item.favorited
          ? `已收藏「${item.caption}」到精选收藏库！`
          : `已将「${item.caption}」移出精选收藏库`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '更新收藏状态失败');
    } finally {
      setTogglingFavKey(null);
    }
  };

  const handleDownloadFavoritesZip = async () => {
    if (favoriteEntries.length === 0 || zippingFavorites) return;
    setZippingFavorites(true);
    setErrorMsg(null);
    try {
      await downloadFavoriteStickersZip(
        favoriteEntries.map((entry) => ({
          item: entry.item,
          packSubject: entry.packSubject,
          packScript: entry.packScript,
        }))
      );
      onNotify(
        `已打包下载 ${favoriteEntries.length} 枚精选表情合集（我的精选表情包合集.zip）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '打包精选合集 ZIP 失败');
    } finally {
      setZippingFavorites(false);
    }
  };

  const handleSavePackToPhotoShoot = async () => {
    if (!activePack || savingToShoot) return;
    setSavingToShoot(true);
    setErrorMsg(null);
    try {
      const { shoot, pack } = await api.saveGnmStickerPackToPhotoShoot(
        activePack.id,
        activePack.personaId || persona?.id
      );
      onShootUpserted?.(shoot);
      syncUpdatedPack(pack);
      onNotify(
        `已将「${pack.subjectLabel} · ${pack.scriptTitle}」存入 IP 素材库，可直接去图文工坊配爆款文案！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '存入 IP 素材库失败');
    } finally {
      setSavingToShoot(false);
    }
  };

  const handleUpgradeLegacyPack = async () => {
    if (!activePack || upgradingPack) return;
    const firstItem = activePack.items[0];
    if (!firstItem) return;
    setUpgradingPack(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.updateGnmStickerItem(activePack.id, firstItem.id, {
        styleConfig: {
          cutoutShape: 'die-cut',
          captionStyle: 'meme-pop',
          textPosition: 'bottom',
          textSize: 'normal',
        },
        applyStyleToAll: true,
      });
      syncUpdatedPack(pack);
      onNotify('已 0 算力无损升级整套贴纸为真透明白边 + 爆款描边花字，炫耀海报已同步刷新！');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一键升级旧版贴纸失败');
    } finally {
      setUpgradingPack(false);
    }
  };

  const handleSaveStudioItem = async (payload: {
    caption: string;
    styleConfig: StickerStyleConfig;
    applyStyleToAll: boolean;
  }) => {
    if (!activePack || !editingItemId) return;
    setSavingItem(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.updateGnmStickerItem(activePack.id, editingItemId, payload);
      syncUpdatedPack(pack);
      onNotify(
        payload.applyStyleToAll
          ? '已将当前花字与贴纸风格统一应用至整套表情包！'
          : '贴纸文案与风格已秒级保存！'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存贴纸精修失败');
    } finally {
      setSavingItem(false);
    }
  };

  const handleRegenerateStudioItem = async (payload: {
    presetId?: string;
    caption: string;
    expressionPreset: string;
    moodLabel: string;
    exprDesc: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    eyeYawDeg?: number;
    eyePitchDeg?: number;
    cameraAngle?: StickerCameraAngleId;
    gestureProp?: string;
    styleConfig: StickerStyleConfig;
  }) => {
    if (!activePack || !editingItemId) return;
    setRegeneratingItem(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.regenerateGnmStickerItem(activePack.id, editingItemId, {
        ...payload,
        moldMode: effectiveMoldMode,
      });
      syncUpdatedPack(pack);
      onNotify(`单枚表情「${payload.moodLabel}」重拍完成，炫耀海报已同步刷新！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '单枚表情重拍失败');
    } finally {
      setRegeneratingItem(false);
    }
  };

  const handlePickerConfirm = async (
    items: StickerPickerSelectionItem[],
    chosenCount?: 4 | 8 | 12
  ) => {
    if (pickerModalMode === 'mix-pick') {
      setMixPickSlots(items);
      setScriptId('mix-pick');
      setCustomIdea('');
      setCustomPlan(null);
      setPlannedIdea('');
      if (chosenCount) setCount(chosenCount);
      setPickerModalMode(null);
      setErrorMsg(null);
      onNotify(`已选好 ${items.length} 枚自选表情拼盘，点击左侧「一键生成」即可开拍！`);
      return;
    }

    if (pickerModalMode === 'append' && activePack) {
      setAppendingItems(true);
      setErrorMsg(null);
      try {
        const { pack, addedItems } = await api.appendGnmStickerItems(activePack.id, {
          slots: items.map((slot) => ({
            presetId: slot.presetId,
            caption: slot.caption,
            moodLabel: slot.moodLabel,
            exprDesc: slot.exprDesc,
            expressionPreset: slot.expressionPreset,
            expressionIntensity: slot.expressionIntensity,
            yawDeg: slot.yawDeg,
            pitchDeg: slot.pitchDeg,
            rollDeg: slot.rollDeg,
            eyeYawDeg: slot.eyeYawDeg,
            eyePitchDeg: slot.eyePitchDeg,
            cameraAngle: slot.cameraAngle,
            gestureProp: slot.gestureProp,
            decal: slot.decal,
          })),
          moldMode: effectiveMoldMode,
        });
        syncUpdatedPack(pack);
        setPickerModalMode(null);
        setStageView('stickers');
        onNotify(
          `已向当前套包追加 ${addedItems.length} 枚新表情（现共 ${pack.items.length} 枚），炫耀海报已自动刷新！`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '追加新表情失败');
      } finally {
        setAppendingItems(false);
      }
    }
  };

  const handleDeleteStudioItem = async (itemId: string) => {
    if (!activePack || activePack.items.length <= 1 || deletingItemId) return;
    setDeletingItemId(itemId);
    setPendingDeleteItemId(null);
    setErrorMsg(null);
    try {
      const { pack } = await api.deleteGnmStickerItem(activePack.id, itemId);
      syncUpdatedPack(pack);
      if (editingItemId === itemId) {
        setEditingItemId(null);
      }
      onNotify(`已删除该枚表情，套包剩余 ${pack.items.length} 枚并已更新海报`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除单枚贴纸失败');
    } finally {
      setDeletingItemId(null);
    }
  };

  const handleCardDeleteItemClick = (e: React.MouseEvent, itemId: string) => {
    e.stopPropagation();
    if (!activePack || activePack.items.length <= 1 || deletingItemId) return;
    if (pendingDeleteItemId !== itemId) {
      setPendingDeleteItemId(itemId);
      if (itemDeleteConfirmTimerRef.current !== null) {
        window.clearTimeout(itemDeleteConfirmTimerRef.current);
      }
      itemDeleteConfirmTimerRef.current = window.setTimeout(() => {
        setPendingDeleteItemId((cur) => (cur === itemId ? null : cur));
      }, 3500);
      return;
    }
    setOpenMenuId(null);
    void handleDeleteStudioItem(itemId);
  };

  const handleGenerateStudioItemGif = async (itemId: string, motion: StickerGifMotion) => {
    if (!activePack || generatingItemGif) return;
    setGeneratingItemGif(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.generateGnmStickerItemGif(activePack.id, itemId, { motion });
      syncUpdatedPack(pack);
      setPreviewGifItemIds((prev) => ({ ...prev, [itemId]: true }));
      const motionLabel =
        GIF_MOTION_OPTIONS.find((m) => m.id === motion)?.label || motion;
      onNotify(`动态 GIF（${motionLabel}）已秒级合成！支持微信试发与 ZIP 自动打包。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '合成单枚动态 GIF 失败');
    } finally {
      setGeneratingItemGif(false);
    }
  };

  const handlePackGifAction = async (forceRegenerate = false) => {
    if (!activePack || generatingPackGif) return;
    if (!forceRegenerate && activePack.packGifUrl) {
      setShowPackGifBanner((v) => !v);
      return;
    }
    setGeneratingPackGif(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.generateGnmStickerPackGif(activePack.id);
      syncUpdatedPack(pack);
      setShowPackGifBanner(true);
      onNotify(`整套 ${pack.items.length} 枚「变脸合集 GIF」已合成完成！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '合成变脸合集 GIF 失败');
    } finally {
      setGeneratingPackGif(false);
    }
  };

  const handleBatchGenerateGifs = async () => {
    if (!activePack || batchGeneratingGif) return;
    const allHaveGif =
      activePack.items.length > 0 && activePack.items.every((it) => Boolean(it.gifUrl));
    setBatchGeneratingGif(true);
    setErrorMsg(null);
    try {
      const res = await api.batchGenerateGnmStickerGifs(activePack.id, {
        motion: 'auto',
        overwriteExisting: allHaveGif,
      });
      syncUpdatedPack(res.pack);
      const nextPreviewMap: Record<string, boolean> = {};
      for (const it of res.pack.items) {
        if (it.gifUrl) nextPreviewMap[it.id] = true;
      }
      setPreviewGifItemIds(nextPreviewMap);
      onNotify(
        `⚡ 0 算力智能匹配节奏，已合成 ${res.generatedCount} 枚微信动图（${res.timingSec}s）！可直接去「微信试发」或一键打包 ZIP。`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '批量合成全套微信动图失败');
    } finally {
      setBatchGeneratingGif(false);
    }
  };

  const handleToggleComboItem = (itemId: string) => {
    setComboSelectedIds((prev) => {
      if (prev.includes(itemId)) {
        return prev.filter((id) => id !== itemId);
      }
      if (prev.length >= 4) {
        onNotify('鬼畜变脸合体最多挑选 4 枚表情，请先取消 1 枚再选');
        return prev;
      }
      return [...prev, itemId];
    });
  };

  const handleGenerateComboGif = async () => {
    if (!activePack || generatingComboGif) return;
    if (comboSelectedIds.length < 2 || comboSelectedIds.length > 4) {
      setErrorMsg('请先挑选 2～4 枚表情再合成鬼畜变脸合体 GIF');
      return;
    }
    setGeneratingComboGif(true);
    setErrorMsg(null);
    try {
      const res = await api.generateGnmStickerComboGif(activePack.id, {
        itemIds: comboSelectedIds,
        rhythm: comboRhythm,
      });
      syncUpdatedPack(res.pack);
      setRecentComboCreated(true);
      const sizeKb = Math.max(1, Math.round(res.sizeBytes / 1024));
      onNotify(
        `🎬 变脸鬼畜合体 GIF 已生成（${res.itemIds.length} 枚连变 · ${sizeKb}KB · ${res.timingSec}s），已自动加入「💬 微信试发」托盘首位！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '合成鬼畜变脸合体 GIF 失败');
    } finally {
      setGeneratingComboGif(false);
    }
  };

  const handleRewritePackCaptions = async (themeId: StickerCaptionRewriteThemeId) => {
    if (!activePack || rewritingThemeId) return;
    if (themeId === 'custom' && !customRewriteTone.trim()) {
      setErrorMsg('请先输入自定义换梗口吻（例如：东北老铁 / 古风文言文 / 霸道总裁）');
      return;
    }
    setRewritingThemeId(themeId);
    setErrorMsg(null);
    try {
      const res = await api.rewriteGnmStickerPackCaptions(activePack.id, {
        themeId,
        customTone: themeId === 'custom' ? customRewriteTone.trim() : undefined,
      });
      syncUpdatedPack(res.pack);
      onNotify(
        `🗣️ 已按「${res.themeLabel}」0 算力改写全套 ${res.pack.items.length} 枚配文并刷新海报（${res.timingSec}s）！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '0 算力一键全套换梗失败');
    } finally {
      setRewritingThemeId(null);
    }
  };

  const handleReorderItem = async (
    e: React.MouseEvent,
    index: number,
    direction: -1 | 1
  ) => {
    e.stopPropagation();
    if (!activePack || reorderingItemId) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= activePack.items.length) return;
    const movedItem = activePack.items[index];
    if (!movedItem) return;

    const nextIds = activePack.items.map((it) => it.id);
    const temp = nextIds[index]!;
    nextIds[index] = nextIds[targetIdx]!;
    nextIds[targetIdx] = temp;

    setReorderingItemId(movedItem.id);
    setErrorMsg(null);
    try {
      const { pack } = await api.reorderGnmStickerItems(activePack.id, nextIds);
      syncUpdatedPack(pack);
      onNotify('已调整贴纸排序，炫耀海报已同步刷新！');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '调整贴纸顺序失败');
    } finally {
      setReorderingItemId(null);
    }
  };

  const handleSwitchPosterTheme = async (theme: StickerPosterTheme) => {
    if (!activePack || updatingPoster) return;
    setUpdatingPoster(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.updateGnmStickerPoster(activePack.id, { posterTheme: theme });
      syncUpdatedPack(pack);
      const label = POSTER_THEME_OPTIONS.find((t) => t.id === theme)?.label || theme;
      onNotify(`炫耀海报已切换为「${label}」皮肤！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '切换海报皮肤失败');
    } finally {
      setUpdatingPoster(false);
    }
  };

  const handleDeletePackClick = async (e: React.MouseEvent, packId: string) => {
    e.stopPropagation();
    if (deletingPackId) return;

    if (pendingDeletePackId !== packId) {
      setPendingDeletePackId(packId);
      if (deleteConfirmTimerRef.current !== null) {
        window.clearTimeout(deleteConfirmTimerRef.current);
      }
      deleteConfirmTimerRef.current = window.setTimeout(() => {
        setPendingDeletePackId((cur) => (cur === packId ? null : cur));
      }, 3500);
      return;
    }

    setDeletingPackId(packId);
    setPendingDeletePackId(null);
    setErrorMsg(null);
    try {
      await api.deleteGnmStickerPack(packId);
      setProductsData((prev) =>
        prev
          ? {
              ...prev,
              stickerPacks: prev.stickerPacks.filter((p) => p.id !== packId),
            }
          : prev
      );
      if (activePack?.id === packId) {
        setEditingItemId(null);
        const remaining = filteredPacks.filter((p) => p.id !== packId);
        setActivePack(remaining[0] || null);
      }
      onNotify('已删除该历史表情包套装');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除表情包套装失败');
    } finally {
      setDeletingPackId(null);
    }
  };

  const openEditorForItem = (itemId: string, tab: StickerStudioEditorTab) => {
    if (editingItemId === itemId && editorInitialTab === tab) {
      setEditingItemId(null);
      return;
    }
    setEditorInitialTab(tab);
    setEditingItemId(itemId);
  };

  const subjectDisplayName =
    sourceMode === 'selfie' ? selfieName.trim() || '自拍' : persona?.name || '角色';
  const partnerDisplayName =
    partnerLabel.trim() ||
    (partnerSourceMode === 'persona' ? selectedPartnerPersona?.name : '') ||
    '搭子';

  const editingItemIndex = useMemo(() => {
    if (!activePack || !editingItemId) return -1;
    return activePack.items.findIndex((item) => item.id === editingItemId);
  }, [activePack, editingItemId]);

  const editingItem =
    editingItemIndex >= 0 && activePack ? activePack.items[editingItemIndex] || null : null;

  const activePosterTheme: StickerPosterTheme = activePack?.posterTheme || 'cream-journal';
  const activePosterSrc = activePack
    ? withStickerCacheBust(activePack.posterUrl, posterVersion)
    : '';
  const activePackGifSrc = activePack?.packGifUrl
    ? withStickerCacheBust(activePack.packGifUrl, posterVersion)
    : '';
  const activeComboGifSrc = activePack?.comboGifUrl
    ? withStickerCacheBust(activePack.comboGifUrl, posterVersion)
    : '';
  const activePackGifCount = useMemo(
    () => (activePack ? activePack.items.filter((it) => Boolean(it.gifUrl)).length : 0),
    [activePack]
  );

  const editedDraftCount = useMemo(() => {
    if (scriptId === 'custom' || scriptId === 'mix-pick') return 0;
    const defaults = getScriptDefaultCaptions(scriptId, allMergedThemes, count);
    return draftCaptions.reduce(
      (acc, val, idx) => (val.trim() !== (defaults[idx] || '').trim() ? acc + 1 : acc),
      0
    );
  }, [draftCaptions, scriptId, allMergedThemes, count]);

  const liveJobDraftCaptions = useMemo(() => {
    if (customIdea.trim().length > 0 && customPlan) {
      return customPlan.slots.map((s) => s.caption);
    }
    if (scriptId === 'mix-pick' && mixPickSlots.length > 0) {
      return mixPickSlots.map((s) => s.caption);
    }
    if (scriptId === 'custom' && customPlan) {
      return customPlan.slots.map((s) => s.caption);
    }
    return draftCaptions;
  }, [customIdea, scriptId, mixPickSlots, customPlan, draftCaptions]);

  const catalogCameraAngles = useMemo(
    () => resolveCameraAngles(productsData?.catalogs.stickerCameraAngles),
    [productsData]
  );

  const hasTypedIdea = customIdea.trim().length > 0;
  const featuredSoloThemes = useMemo(
    () =>
      FEATURED_SOLO_THEME_IDS.map((id) => mergedBuiltinThemes.find((t) => t.id === id)).filter(
        (t): t is ThemeMeta => Boolean(t)
      ),
    [mergedBuiltinThemes]
  );
  const extraSoloThemes = useMemo(
    () => mergedBuiltinThemes.filter((t) => !FEATURED_SOLO_THEME_IDS.includes(t.id)),
    [mergedBuiltinThemes]
  );
  const isSecondarySoloThemeActive =
    duoMode === 'solo' &&
    !hasTypedIdea &&
    (extraSoloThemes.some((t) => t.id === scriptId) || scriptId === 'mix-pick');
  const themesExpanded = showMoreThemes || isSecondarySoloThemeActive;

  const featuredStylePills = useMemo(
    () => STYLE_PILLS.filter((s) => FEATURED_STYLE_IDS.includes(s.id)),
    []
  );
  const extraStylePills = useMemo(
    () => STYLE_PILLS.filter((s) => !FEATURED_STYLE_IDS.includes(s.id)),
    []
  );
  const stylesExpanded = showMoreStyles || !FEATURED_STYLE_IDS.includes(styleId);

  const currentCutoutShortLabel =
    CUTOUT_SHAPE_OPTIONS.find((s) => s.id === cutoutShape)?.shortLabel || '轮廓白边';
  const heroDisplayCount =
    !hasTypedIdea && scriptId === 'mix-pick' && mixPickSlots.length > 0
      ? mixPickSlots.length
      : count;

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
            </div>
            <div className="gnm-card-sub">一句话或一键出图，透明白边直接发微信</div>
          </div>
        </div>

        <button
          type="button"
          className={`gnm-lab-status-pill gnm-status-pill-btn ${engineStatusPill.className}`}
          data-testid="sticker-engine-status-pill"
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
          {/* 左侧：极简 1-Click 创作区（一句话想法 / 热门场景 + 4 款主推画风 + 唯一主按钮 + 默认折叠高级设置） */}
          <div className="gnm-card gnm-control-stack gnm-sticker-left-card">
            {/* 双人模式开启时，在顶部紧凑展示搭子角色 B 选择器（单人模式 0 干扰） */}
            {duoMode === 'duo' && (
              <div className="gnm-duo-partner-card" data-testid="sticker-duo-partner-picker">
                <div className="gnm-duo-partner-header">
                  <div className="gnm-duo-partner-title">
                    <span>👥 搭子 / CP 角色 B</span>
                    <span className="gnm-duo-role-a-hint">主角色：{subjectDisplayName}</span>
                  </div>
                  <div className="gnm-duo-source-pills" role="group" aria-label="角色B来源">
                    <button
                      type="button"
                      className={`gnm-duo-source-btn ${partnerSourceMode === 'persona' ? 'active' : ''}`}
                      disabled={isGenerating || partnerCandidates.length === 0}
                      onClick={() => setPartnerSourceMode('persona')}
                      data-testid="sticker-partner-source-persona"
                    >
                      选数字人
                    </button>
                    <button
                      type="button"
                      className={`gnm-duo-source-btn ${partnerSourceMode === 'upload' ? 'active' : ''}`}
                      disabled={isGenerating}
                      onClick={() => setPartnerSourceMode('upload')}
                      data-testid="sticker-partner-source-upload"
                    >
                      传照片/粘贴
                    </button>
                  </div>
                </div>

                {partnerSourceMode === 'persona' ? (
                  <div className="gnm-duo-partner-row">
                    {selectedPartnerPersona?.coverImageUrl ? (
                      <img
                        src={selectedPartnerPersona.coverImageUrl}
                        alt={selectedPartnerPersona.name}
                        className="gnm-duo-partner-avatar"
                      />
                    ) : (
                      <div className="gnm-duo-partner-avatar placeholder">B</div>
                    )}
                    <div className="gnm-duo-partner-fields">
                      <select
                        className="gnm-select gnm-duo-select"
                        value={partnerPersonaId}
                        disabled={isGenerating || partnerCandidates.length === 0}
                        aria-label="选择搭子数字人"
                        data-testid="sticker-partner-persona-select"
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setPartnerPersonaId(nextId);
                          const picked = personas.find((p) => p.id === nextId);
                          if (picked) setPartnerLabel(picked.name);
                        }}
                      >
                        {partnerCandidates.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {p.id === persona?.id ? '（当前角色）' : ''}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        className="gnm-input gnm-duo-nickname-input"
                        maxLength={12}
                        value={partnerLabel}
                        disabled={isGenerating}
                        onChange={(e) => setPartnerLabel(e.target.value)}
                        placeholder="搭子昵称（如：对象 / 闺蜜 / 搭子）"
                        data-testid="sticker-partner-label-input"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="gnm-duo-upload-stack">
                    {partnerImageDataUrl ? (
                      <div
                        className={`gnm-duo-partner-row ${partnerDragOver ? 'drag-over' : ''}`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (!isGenerating) setPartnerDragOver(true);
                        }}
                        onDragLeave={(e) => {
                          e.preventDefault();
                          setPartnerDragOver(false);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          setPartnerDragOver(false);
                          if (isGenerating) return;
                          const f = e.dataTransfer.files?.[0];
                          if (f) void loadPartnerFile(f, 'drop');
                        }}
                      >
                        <img
                          src={partnerImageDataUrl}
                          alt="搭子照片预览"
                          className="gnm-duo-partner-avatar"
                        />
                        <div className="gnm-duo-partner-fields">
                          <input
                            type="text"
                            className="gnm-input gnm-duo-nickname-input"
                            maxLength={12}
                            value={partnerLabel}
                            disabled={isGenerating}
                            onChange={(e) => setPartnerLabel(e.target.value)}
                            placeholder="搭子昵称（如：闺蜜小美 / 对象）"
                            data-testid="sticker-partner-label-input"
                          />
                          <div className="gnm-duo-upload-btns">
                            <label className="gnm-btn small">
                              更换照片
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                disabled={isGenerating}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void loadPartnerFile(f, 'select');
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              className="gnm-btn small"
                              disabled={isGenerating}
                              onClick={() => setPartnerImageDataUrl('')}
                            >
                              清除
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <label
                          className={`gnm-duo-dropzone ${partnerDragOver ? 'drag-over' : ''}`}
                          data-testid="sticker-partner-dropzone"
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (!isGenerating) setPartnerDragOver(true);
                          }}
                          onDragLeave={(e) => {
                            e.preventDefault();
                            setPartnerDragOver(false);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setPartnerDragOver(false);
                            if (isGenerating) return;
                            const f = e.dataTransfer.files?.[0];
                            if (f) void loadPartnerFile(f, 'drop');
                          }}
                        >
                          <span className="gnm-duo-dropzone-title">
                            {partnerDragOver
                              ? '松手载入搭子照片'
                              : '📷 上传朋友 / CP 清晰正面照'}
                          </span>
                          <span className="gnm-duo-dropzone-hint">
                            支持拖入或直接按 <code>Cmd+V</code> 粘贴
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            disabled={isGenerating}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void loadPartnerFile(f, 'select');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <input
                          type="text"
                          className="gnm-input gnm-duo-nickname-input"
                          maxLength={12}
                          value={partnerLabel}
                          disabled={isGenerating}
                          onChange={(e) => setPartnerLabel(e.target.value)}
                          placeholder="搭子昵称（如：对象 / 闺蜜 / 职场搭子）"
                          data-testid="sticker-partner-label-input"
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 1. 统一的一句话想法输入 + 热门场景速选 */}
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>{duoMode === 'duo' ? '想做什么双人表情包？' : '想做什么表情包？'}</span>
                {hasTypedIdea && (
                  <span className="gnm-smart-idea-tag">✨ AI 将按想法自动编排</span>
                )}
              </div>

              <div className="gnm-smart-idea-wrap">
                <input
                  type="text"
                  className="gnm-input gnm-smart-idea-input"
                  value={customIdea}
                  disabled={isGenerating || planningScript}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCustomIdea(nextVal);
                    if (nextVal.trim() !== plannedIdea) {
                      setCustomPlan(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isGenerating && !planningScript) {
                      e.preventDefault();
                      void handleGenerate();
                    }
                  }}
                  placeholder={
                    duoMode === 'duo'
                      ? '输入双人想法如“熬夜吃瓜”，或点下方场景'
                      : '输入想法如“周一不想上班”，或直接点下方场景'
                  }
                  data-testid="sticker-smart-idea-input"
                />
                {customIdea.length > 0 && !isGenerating && !planningScript && (
                  <button
                    type="button"
                    className="gnm-smart-idea-clear"
                    aria-label="清空想法"
                    title="清空想法，切回预设场景"
                    onClick={() => {
                      setCustomIdea('');
                      setCustomPlan(null);
                      setPlannedIdea('');
                    }}
                  >
                    ×
                  </button>
                )}
              </div>

              {duoMode === 'duo' ? (
                <div
                  className="gnm-scene-grid-3"
                  role="radiogroup"
                  aria-label="双人表情包场景"
                >
                  {mergedDuoThemes.map((sc) => {
                    const isActive = !hasTypedIdea && scriptId === sc.id;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        className={`gnm-scene-chip ${isActive ? 'active' : ''}`}
                        onClick={() => handleSelectPresetTheme(sc.id)}
                        disabled={isGenerating}
                        data-testid={`sticker-theme-${sc.id}`}
                        title={`${sc.title}：${sc.captions.slice(0, 4).join(' / ')}`}
                      >
                        <span>{sc.icon}</span>
                        <span className="gnm-scene-chip-label">{sc.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  <div
                    className="gnm-scene-grid-4"
                    role="radiogroup"
                    aria-label="热门表情包场景"
                  >
                    {featuredSoloThemes.map((sc) => {
                      const isActive = !hasTypedIdea && scriptId === sc.id;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          role="radio"
                          aria-checked={isActive}
                          className={`gnm-scene-chip ${isActive ? 'active' : ''}`}
                          onClick={() => handleSelectPresetTheme(sc.id)}
                          disabled={isGenerating}
                          data-testid={`sticker-theme-${sc.id}`}
                          title={`${sc.title}：${sc.captions.slice(0, 4).join(' / ')}`}
                        >
                          <span>{sc.icon}</span>
                          <span className="gnm-scene-chip-label">{sc.shortLabel}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={`gnm-scene-chip gnm-scene-more-chip ${themesExpanded ? 'open' : ''}`}
                      onClick={() => setShowMoreThemes((v) => !v)}
                      disabled={isGenerating}
                      aria-expanded={themesExpanded}
                      data-testid="sticker-more-themes-btn"
                    >
                      <span className="gnm-scene-chip-label">
                        {themesExpanded ? '收起主题 ▴' : '更多主题 ▾'}
                      </span>
                    </button>
                  </div>

                  {themesExpanded && (
                    <div className="gnm-more-themes-drawer" data-testid="sticker-more-themes-drawer">
                      <div className="gnm-scene-grid-4" role="radiogroup" aria-label="更多内置主题">
                        {extraSoloThemes.map((sc) => {
                          const isActive = !hasTypedIdea && scriptId === sc.id;
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              role="radio"
                              aria-checked={isActive}
                              className={`gnm-scene-chip ${isActive ? 'active' : ''}`}
                              onClick={() => handleSelectPresetTheme(sc.id)}
                              disabled={isGenerating}
                              data-testid={`sticker-theme-${sc.id}`}
                              title={`${sc.title}：${sc.captions.slice(0, 4).join(' / ')}`}
                            >
                              <span>{sc.icon}</span>
                              <span className="gnm-scene-chip-label">{sc.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        className={`gnm-mix-pick-pill ${
                          !hasTypedIdea && scriptId === 'mix-pick' ? 'active' : ''
                        }`}
                        disabled={isGenerating}
                        onClick={() => setPickerModalMode('mix-pick')}
                        data-testid="sticker-mix-pick-trigger"
                      >
                        <span>🎭 32+ 自选表情拼盘</span>
                        <span className="gnm-mix-pick-pill-arrow">
                          {!hasTypedIdea && scriptId === 'mix-pick' && mixPickSlots.length > 0
                            ? `已选 ${mixPickSlots.length} 枚 →`
                            : '自由挑选 →'}
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* 自选表情拼盘摘要条 */}
              {!hasTypedIdea && scriptId === 'mix-pick' && mixPickSlots.length > 0 && (
                <div className="gnm-mix-pick-summary" data-testid="sticker-mix-pick-summary">
                  <div className="gnm-mix-pick-summary-top">
                    <span>
                      🎭 已选 <strong>{mixPickSlots.length}</strong> 枚拼盘
                    </span>
                    <span className="gnm-mix-pick-summary-actions">
                      <button
                        type="button"
                        className="gnm-text-link"
                        disabled={isGenerating}
                        onClick={() => setPickerModalMode('mix-pick')}
                      >
                        重选
                      </button>
                      <button
                        type="button"
                        className="gnm-text-link"
                        disabled={isGenerating}
                        onClick={() => {
                          setMixPickSlots([]);
                          setScriptId('office');
                        }}
                      >
                        清空
                      </button>
                    </span>
                  </div>
                  <div className="gnm-mix-pick-tags">
                    {mixPickSlots.slice(0, 6).map((slot, idx) => (
                      <span key={`${slot.presetId}-${idx}`} className="gnm-tag">
                        {slot.caption}
                      </span>
                    ))}
                    {mixPickSlots.length > 6 && (
                      <span className="gnm-tag">+{mixPickSlots.length - 6}</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 2. 极简画风选择器（单行 4 主推 + 标签右侧轻量展开其余 3 款） */}
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>画风</span>
                <button
                  type="button"
                  className="gnm-text-link gnm-style-more-link"
                  onClick={() => setShowMoreStyles((v) => !v)}
                  disabled={isGenerating}
                  aria-expanded={stylesExpanded}
                  data-testid="sticker-more-styles-btn"
                  title="展开更多特色画风"
                >
                  {stylesExpanded ? '收起 ▴' : '更多画风 ▾'}
                </button>
              </div>
              <div className="gnm-style-minimal-row" role="radiogroup" aria-label="画风风格">
                {featuredStylePills.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    role="radio"
                    aria-checked={styleId === st.id}
                    className={`gnm-style-chip-btn ${styleId === st.id ? 'active' : ''}`}
                    onClick={() => setStyleId(st.id)}
                    disabled={isGenerating}
                    data-testid={`sticker-style-${st.id}`}
                    title={st.fullLabel}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              {stylesExpanded && (
                <div className="gnm-style-extra-row" role="radiogroup" aria-label="更多画风">
                  {extraStylePills.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      role="radio"
                      aria-checked={styleId === st.id}
                      className={`gnm-style-chip-btn ${styleId === st.id ? 'active' : ''}`}
                      onClick={() => setStyleId(st.id)}
                      disabled={isGenerating}
                      data-testid={`sticker-style-${st.id}`}
                      title={st.fullLabel}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 3. 左侧唯一醒目主按钮（稳居 800px 首屏黄金位置） */}
            <button
              type="button"
              className="gnm-btn primary gnm-cta-hero"
              disabled={isGenerating || planningScript}
              onClick={handleGenerate}
              data-testid="sticker-generate-cta"
            >
              {isGenerating
                ? activeJob?.phaseLabel || `正在生成 ${heroDisplayCount} 枚表情包…`
                : planningScript
                  ? 'AI 构思剧本中…'
                  : hasTypedIdea
                    ? '✨ 按想法一键生成'
                    : duoMode === 'duo'
                      ? '✨ 一键生成双人表情包'
                      : scriptId === 'mix-pick' && mixPickSlots.length > 0
                        ? `✨ 一键生成「${subjectDisplayName}」拼盘`
                        : `✨ 一键生成「${subjectDisplayName}」表情包`}
            </button>

            {/* 4. 轻量次级控制区：双人合体开关 + 统一折叠高级设置 */}
            <div className="gnm-left-quiet-footer">
              <div className="gnm-duo-toggle-row">
                <div className="gnm-duo-toggle-meta">
                  <span className="gnm-duo-toggle-label">👥 双人 CP / 闺蜜合体</span>
                  {duoMode === 'duo' && (
                    <span className="gnm-duo-toggle-sub">与 {partnerDisplayName} 合拍</span>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={duoMode === 'duo'}
                  aria-label="切换双人合体模式"
                  className={`gnm-switch-pill ${duoMode === 'duo' ? 'on' : ''}`}
                  disabled={isGenerating}
                  onClick={() => handleToggleDuoMode(duoMode === 'duo' ? 'solo' : 'duo')}
                  data-testid="sticker-duo-mode-toggle"
                >
                  <span className="gnm-switch-thumb" />
                </button>
              </div>

              <button
                type="button"
                className="gnm-advanced-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                data-testid="sticker-advanced-toggle"
              >
                <span>⚙️ 高级设置</span>
                <span className="gnm-advanced-toggle-meta">
                  {count} 枚 · {currentCutoutShortLabel} {showAdvanced ? '▴' : '▾'}
                </span>
              </button>

              {showAdvanced && (
                <div className="gnm-advanced-panel" data-testid="sticker-advanced-panel">
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>生成数量</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={count}
                      disabled={isGenerating}
                      data-testid="sticker-count-select"
                      onChange={(e) => setCount(Number(e.target.value) as 4 | 8 | 12)}
                    >
                      <option value={4}>4 枚精选套装（推荐）</option>
                      <option value={8}>8 枚豪华套装</option>
                      <option value={12}>12 枚全套斗图</option>
                    </select>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>镜头视角</span>
                    </div>
                    <div
                      className="gnm-segmented-2 gnm-segmented-compact"
                      role="radiogroup"
                      aria-label="镜头视角模式"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={angleMode === 'cinematic-mix'}
                        className={`gnm-segmented-btn ${angleMode === 'cinematic-mix' ? 'active' : ''}`}
                        onClick={() => setAngleMode('cinematic-mix')}
                        disabled={isGenerating}
                        data-testid="sticker-angle-mode-mix"
                      >
                        ✦ 多视角戏精
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={angleMode === 'classic-headshot'}
                        className={`gnm-segmented-btn ${angleMode === 'classic-headshot' ? 'active' : ''}`}
                        onClick={() => setAngleMode('classic-headshot')}
                        disabled={isGenerating}
                        data-testid="sticker-angle-mode-classic"
                      >
                        🙂 经典大头
                      </button>
                    </div>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>3D 控角模式</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={effectiveMoldMode}
                      disabled={isGenerating}
                      data-testid="sticker-mold-mode-select"
                      onChange={(e) => setMoldMode(e.target.value as GnmMoldMode)}
                    >
                      <option value="auto-offline">智能离线优先（推荐）</option>
                      <option value="offline-3d-rig">方案二 · 本地 3D 引擎</option>
                      <option value="static-library">方案一 · 静态模具库</option>
                      <option value="direct-no-mold">纯图直出（无灰模）</option>
                      <option value="remote-live" disabled={!isOnline}>
                        远程 L4 实时算力{!isOnline ? '（当前未连接）' : ''}
                      </option>
                    </select>
                    <div className="gnm-mold-mode-hint-row">
                      <div
                        className="gnm-mold-mode-hint"
                        data-testid="sticker-offline-engine-hint"
                      >
                        本地 3D 骨相 {personaObjCount} 个 · 离线表情基 {rigExpressionCount}/21 · 静态模具{' '}
                        {staticMoldCount} 组
                      </div>
                      <button
                        type="button"
                        className="gnm-text-link gnm-offline-manage-link"
                        onClick={() => setOfflineAssetsModalOpen(true)}
                        data-testid="sticker-open-offline-modal-btn"
                      >
                        管理 / 一键拉取资产 →
                      </button>
                    </div>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>贴纸底形</span>
                    </div>
                    <div className="gnm-segmented-3 gnm-segmented-compact">
                      {CUTOUT_SHAPE_OPTIONS.map((shape) => (
                        <button
                          key={shape.id}
                          type="button"
                          className={`gnm-segmented-btn ${cutoutShape === shape.id ? 'active' : ''}`}
                          onClick={() => setCutoutShape(shape.id)}
                          disabled={isGenerating}
                        >
                          {shape.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>默认花字风格</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={captionStyle}
                      disabled={isGenerating}
                      onChange={(e) => setCaptionStyle(e.target.value as StickerCaptionStyle)}
                    >
                      {CAPTION_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}（{opt.hint}）
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>默认海报皮肤</span>
                    </div>
                    <div className="gnm-chip-row">
                      {POSTER_THEME_OPTIONS.map((th) => (
                        <button
                          key={th.id}
                          type="button"
                          className={`gnm-chip ${posterTheme === th.id ? 'active' : ''}`}
                          onClick={() => setPosterTheme(th.id)}
                          disabled={isGenerating}
                        >
                          {th.label}
                        </button>
                      ))}
                    </div>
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
                        disabled={isGenerating}
                      >
                        当前数字人
                      </button>
                      <button
                        type="button"
                        className={`gnm-chip ${sourceMode === 'selfie' ? 'active' : ''}`}
                        onClick={() => setSourceMode('selfie')}
                        disabled={isGenerating}
                      >
                        临时上传自拍
                      </button>
                    </div>
                    {sourceMode === 'selfie' && (
                      <div className="gnm-control-stack" style={{ marginTop: 6 }}>
                        <input
                          className="gnm-input"
                          value={selfieName}
                          onChange={(e) => setSelfieName(e.target.value)}
                          placeholder="昵称（可选）"
                          disabled={isGenerating}
                        />
                        {selfieDataUrl ? (
                          <div
                            className={`gnm-selfie-preview-row ${selfieDragOver ? 'drag-over' : ''}`}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (!isGenerating) setSelfieDragOver(true);
                            }}
                            onDragLeave={(e) => {
                              e.preventDefault();
                              setSelfieDragOver(false);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              setSelfieDragOver(false);
                              if (isGenerating) return;
                              const f = e.dataTransfer.files?.[0];
                              if (f) void loadSelfieFile(f, 'drop');
                            }}
                          >
                            <img
                              src={selfieDataUrl}
                              alt="自拍预览"
                              className="gnm-selfie-thumb"
                            />
                            <div className="gnm-selfie-meta">
                              <span>已载入自拍（支持拖入或 Cmd+V 替换）</span>
                              <div className="gnm-chip-row">
                                <label className="gnm-btn small">
                                  更换
                                  <input
                                    type="file"
                                    accept="image/*"
                                    style={{ display: 'none' }}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) void loadSelfieFile(f, 'select');
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                                <button
                                  type="button"
                                  className="gnm-btn small"
                                  onClick={() => setSelfieDataUrl('')}
                                >
                                  清除
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <label
                            className={`gnm-selfie-dropzone ${selfieDragOver ? 'drag-over' : ''}`}
                            data-testid="sticker-selfie-dropzone"
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (!isGenerating) setSelfieDragOver(true);
                            }}
                            onDragLeave={(e) => {
                              e.preventDefault();
                              setSelfieDragOver(false);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              setSelfieDragOver(false);
                              if (isGenerating) return;
                              const f = e.dataTransfer.files?.[0];
                              if (f) void loadSelfieFile(f, 'drop');
                            }}
                          >
                            <span className="gnm-selfie-dropzone-title">
                              {selfieDragOver ? '松手即可载入这张自拍' : '📷 拖入 / 点击选择正面自拍'}
                            </span>
                            <span className="gnm-selfie-dropzone-hint">
                              支持直接按 <code>Cmd+V</code> / <code>Ctrl+V</code> 粘贴截图或照片
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              disabled={isGenerating}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void loadSelfieFile(f, 'select');
                                e.target.value = '';
                              }}
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>

                  {!hasTypedIdea && scriptId !== 'custom' && scriptId !== 'mix-pick' && (
                    <div className="gnm-advanced-subfold">
                      <button
                        type="button"
                        className="gnm-advanced-subfold-btn"
                        onClick={() => setShowCaptionDrafts((v) => !v)}
                      >
                        <span>
                          自定义本套文案微调
                          {editedDraftCount > 0 && (
                            <span className="gnm-inline-count-tag">已改 {editedDraftCount}</span>
                          )}
                        </span>
                        <span>{showCaptionDrafts ? '收起 ▴' : '展开 ▾'}</span>
                      </button>

                      {showCaptionDrafts && (
                        <div className="gnm-advanced-subfold-body">
                          <div className="gnm-field-label">
                            <span>生成前逐句微调（≤14 字）</span>
                            <button
                              type="button"
                              className="gnm-text-link"
                              onClick={() => {
                                setDraftCaptions(
                                  getScriptDefaultCaptions(scriptId, allMergedThemes, count)
                                );
                                setCaptionsDirty(false);
                              }}
                            >
                              恢复默认
                            </button>
                          </div>
                          <div className="gnm-caption-draft-grid">
                            {draftCaptions.slice(0, count).map((cap, idx) => (
                              <div key={idx} className="gnm-caption-draft-item">
                                <span className="gnm-caption-draft-idx">#{idx + 1}</span>
                                <input
                                  type="text"
                                  className="gnm-input gnm-caption-draft-input"
                                  maxLength={14}
                                  value={cap}
                                  disabled={isGenerating}
                                  onChange={(e) => {
                                    const next = [...draftCaptions];
                                    next[idx] = e.target.value;
                                    setDraftCaptions(next);
                                    setCaptionsDirty(true);
                                  }}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {duoMode === 'solo' && (
                    <button
                      type="button"
                      className="gnm-mix-pick-pill"
                      disabled={isGenerating}
                      onClick={() => setPickerModalMode('mix-pick')}
                    >
                      <span>🎭 32+ 自选表情拼盘</span>
                      <span className="gnm-mix-pick-pill-arrow">自由挑选 →</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 右侧：渐进式直播生成 / 成品精修、炫耀海报与微信试发舞台 */}
          <div className="gnm-sticky-stage">
            {activeJob && activeJob.status === 'running' ? (
              <div className="gnm-card gnm-control-stack" data-testid="sticker-live-progress">
                <div className="gnm-progress-panel">
                  <div className="gnm-progress-top">
                    <div>
                      <div className="gnm-card-title">
                        <span>正在实时出图 · {subjectDisplayName}</span>
                        <span className="gnm-lab-badge">
                          {activeJob.completedItems}/{activeJob.totalCount} 枚
                        </span>
                      </div>
                      <div className="gnm-card-sub">{activeJob.phaseLabel}</div>
                    </div>
                    <strong className="gnm-progress-pct">
                      {computeJobProgressPct(activeJob)}%
                    </strong>
                  </div>
                  <div className="gnm-progress-bar-track">
                    <div
                      className="gnm-progress-bar-fill"
                      style={{ width: `${computeJobProgressPct(activeJob)}%` }}
                    />
                  </div>
                </div>

                <div className="gnm-four-grid">
                  {Array.from({ length: activeJob.totalCount }).map((_, idx) => {
                    const readyItem = activeJob.items[idx];
                    const moldUrl = activeJob.moldUrls[idx];
                    const draftCap = liveJobDraftCaptions[idx] || `贴纸 #${idx + 1}`;

                    if (readyItem) {
                      return (
                        <div key={readyItem.id || idx} className="gnm-sticker-card live-ready">
                          <div className="gnm-sticker-checkerboard">
                            <img src={readyItem.stickerUrl} alt={readyItem.caption} />
                          </div>
                          <div className="gnm-sticker-card-footer">
                            <span className="gnm-sticker-caption-text">{readyItem.caption}</span>
                            <span className="gnm-winner-pill">已出图</span>
                          </div>
                        </div>
                      );
                    }

                    if (moldUrl) {
                      return (
                        <div key={`mold-${idx}`} className="gnm-sticker-card live-mold">
                          <div className="gnm-sticker-mold-stage">
                            <img src={moldUrl} alt={`3D 骨相 #${idx + 1}`} />
                            <span className="gnm-slot-pill">3D 骨相就绪 · 渲染中…</span>
                          </div>
                          <div className="gnm-sticker-card-footer">
                            <span className="gnm-sticker-caption-text">{draftCap}</span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={`skeleton-${idx}`} className="gnm-sticker-card">
                        <div className="gnm-slot-shimmer">
                          <span className="gnm-slot-shimmer-num">#{idx + 1}</span>
                        </div>
                        <div className="gnm-sticker-card-footer">
                          <span className="gnm-sticker-caption-text muted">{draftCap}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : activePack ? (
              <div className="gnm-card gnm-control-stack">
                {/* 右侧舞台极简顶栏：左标题 + 右侧最多 3 个操作按钮（✨ 玩法 ▾ / 📦 一键打包 / ⋯） */}
                <div className="gnm-stage-header-v7">
                  <div className="gnm-stage-header-top">
                    <div className="gnm-stage-title-block">
                      <div className="gnm-card-title">
                        <span>
                          {activePack.subjectLabel} · {activePack.scriptTitle}
                        </span>
                        {activePack.isDuo && (
                          <span className="gnm-duo-badge" data-testid="sticker-stage-duo-badge">
                            👥 双人合体
                          </span>
                        )}
                      </div>
                      <div className="gnm-card-sub">
                        {activePack.styleTitle}
                        {activePack.isDuo && activePack.partnerLabel && (
                          <> · 搭子 {activePack.partnerLabel}</>
                        )}{' '}
                        · {activePack.items.length} 枚
                      </div>
                    </div>

                    <div className="gnm-stage-actions-3">
                      {/* 按钮 1：✨ 玩法 ▾（收纳换梗 / 批量动图 / 鬼畜合体 / 追加 / 偷神态） */}
                      <div className="gnm-dropdown-wrap" data-dropdown-root="true">
                        <button
                          type="button"
                          className={`gnm-btn small gnm-stage-menu-btn ${
                            openMenuId === 'stage-play' || activeProDrawer !== 'none' ? 'open' : ''
                          }`}
                          aria-haspopup="menu"
                          aria-expanded={openMenuId === 'stage-play'}
                          onClick={() =>
                            setOpenMenuId((cur) => (cur === 'stage-play' ? null : 'stage-play'))
                          }
                          data-testid="sticker-play-menu-btn"
                        >
                          {batchGeneratingGif ? (
                            <>
                              <span className="gnm-mini-spinner" aria-hidden="true" />
                              动图合成中
                            </>
                          ) : (
                            '✨ 玩法 ▾'
                          )}
                        </button>

                        {openMenuId === 'stage-play' && (
                          <div
                            className="gnm-dropdown-menu"
                            role="menu"
                            data-testid="sticker-play-menu"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className={`gnm-dropdown-item ${
                                activeProDrawer === 'rewrite' ? 'active' : ''
                              }`}
                              disabled={activePack.items.length === 0}
                              onClick={() => {
                                setStageView('stickers');
                                setActiveProDrawer((cur) =>
                                  cur === 'rewrite' ? 'none' : 'rewrite'
                                );
                                setOpenMenuId(null);
                              }}
                              data-testid="sticker-rewrite-captions-toggle"
                            >
                              <span>🗣️ 一键全套换梗</span>
                              <span className="gnm-dropdown-hint">0 算力</span>
                            </button>

                            <button
                              type="button"
                              role="menuitem"
                              className="gnm-dropdown-item"
                              disabled={batchGeneratingGif || activePack.items.length === 0}
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleBatchGenerateGifs();
                              }}
                              data-testid="sticker-batch-gif-btn"
                            >
                              <span>
                                {batchGeneratingGif
                                  ? '⚡ 正在合成动图…'
                                  : '⚡ 全套一键转微信动图'}
                              </span>
                              {activePackGifCount > 0 && !batchGeneratingGif && (
                                <span className="gnm-dropdown-hint">
                                  {activePackGifCount}/{activePack.items.length}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              role="menuitem"
                              className={`gnm-dropdown-item ${
                                activeProDrawer === 'combo' ? 'active' : ''
                              }`}
                              disabled={activePack.items.length < 2}
                              onClick={() => {
                                setStageView('stickers');
                                setActiveProDrawer((cur) => (cur === 'combo' ? 'none' : 'combo'));
                                setOpenMenuId(null);
                              }}
                              data-testid="sticker-combo-gif-toggle"
                            >
                              <span>🎬 多张合成鬼畜变脸 GIF</span>
                              {activePack.comboGifUrl && (
                                <span className="gnm-dropdown-hint">已有</span>
                              )}
                            </button>

                            <div className="gnm-dropdown-divider" />

                            <button
                              type="button"
                              role="menuitem"
                              className="gnm-dropdown-item"
                              disabled={
                                activePack.items.length >= 16 ||
                                appendingItems ||
                                isGenerating
                              }
                              onClick={() => {
                                setOpenMenuId(null);
                                setPickerModalMode('append');
                              }}
                              data-testid="sticker-append-btn"
                            >
                              <span>
                                {appendingItems
                                  ? '➕ 追加生成中…'
                                  : `➕ 追加新表情 (${activePack.items.length}/16)`}
                              </span>
                            </button>

                            <button
                              type="button"
                              role="menuitem"
                              className="gnm-dropdown-item"
                              disabled={stealingMeme || isGenerating}
                              onClick={() => {
                                setOpenMenuId(null);
                                setMemeStealOpen(true);
                              }}
                              data-testid="sticker-meme-steal-btn"
                            >
                              <span>
                                {stealingMeme ? '📸 偷神态中…' : '📸 偷爆款表情神态变贴纸'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* 按钮 2：📦 一键打包（舞台唯一主按钮） */}
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={zipping}
                        onClick={handleDownloadZip}
                        data-testid="sticker-zip-download"
                      >
                        {zipping ? '打包中…' : '📦 一键打包'}
                      </button>

                      {/* 按钮 3：⋯（收纳微信投稿包 / 下载海报 / 整套循环动图 / 存入素材库） */}
                      <div className="gnm-dropdown-wrap" data-dropdown-root="true">
                        <button
                          type="button"
                          className={`gnm-btn small gnm-icon-menu-btn ${
                            openMenuId === 'stage-export' ? 'open' : ''
                          }`}
                          aria-label="更多导出与操作"
                          aria-haspopup="menu"
                          aria-expanded={openMenuId === 'stage-export'}
                          onClick={() =>
                            setOpenMenuId((cur) =>
                              cur === 'stage-export' ? null : 'stage-export'
                            )
                          }
                          data-testid="sticker-export-menu-btn"
                        >
                          ⋯
                        </button>

                        {openMenuId === 'stage-export' && (
                          <div
                            className="gnm-dropdown-menu"
                            role="menu"
                            data-testid="sticker-export-menu"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="gnm-dropdown-item"
                              disabled={zippingWechatPro}
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleDownloadWechatOpenPlatformZip();
                              }}
                              data-testid="sticker-wechat-pro-zip-btn"
                            >
                              <span>
                                {zippingWechatPro
                                  ? '🏆 生成微信投稿包…'
                                  : '🏆 导出微信开放平台投稿包'}
                              </span>
                            </button>

                            <a
                              role="menuitem"
                              className="gnm-dropdown-item"
                              href={activePosterSrc}
                              download={`${activePack.subjectLabel}-${activePack.scriptTitle}-海报.png`}
                              onClick={() => setOpenMenuId(null)}
                            >
                              <span>🖼️ 下载炫耀长图海报</span>
                            </a>

                            <button
                              type="button"
                              role="menuitem"
                              className="gnm-dropdown-item"
                              disabled={generatingPackGif}
                              onClick={() => {
                                setOpenMenuId(null);
                                setStageView('stickers');
                                void handlePackGifAction(false);
                              }}
                              data-testid="sticker-pack-gif-btn"
                            >
                              <span>
                                {generatingPackGif
                                  ? '🎞️ 合成整套动图中…'
                                  : activePack.packGifUrl && showPackGifBanner
                                    ? '🎞️ 收起整套循环动图'
                                    : '🎞️ 查看/合成整套循环动图'}
                              </span>
                            </button>

                            <div className="gnm-dropdown-divider" />

                            {activePack.savedShootId ? (
                              <>
                                <div
                                  className="gnm-dropdown-status-row"
                                  data-testid="sticker-saved-shoot-pill"
                                >
                                  ✓ 已存入 IP 素材库
                                </div>
                                {onNavigateWorkspace && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="gnm-dropdown-item"
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        onNavigateWorkspace('post-studio');
                                      }}
                                    >
                                      <span>去图文工坊配爆款文案 →</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="gnm-dropdown-item"
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        onNavigateWorkspace('asset-hub');
                                      }}
                                    >
                                      <span>去 IP 素材库查看 →</span>
                                    </button>
                                  </>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                className="gnm-dropdown-item"
                                disabled={savingToShoot}
                                onClick={() => {
                                  setOpenMenuId(null);
                                  void handleSavePackToPhotoShoot();
                                }}
                                data-testid="sticker-save-to-photoshoot-btn"
                              >
                                <span>{savingToShoot ? '📁 入库中…' : '📁 存入 IP 素材库'}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 第二行：轻盈的下划线视图切换栏 */}
                  <div className="gnm-underline-tabs-bar">
                    <div className="gnm-underline-tabs" role="tablist" aria-label="舞台视图切换">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'stickers'}
                        className={`gnm-underline-tab ${stageView === 'stickers' ? 'active' : ''}`}
                        onClick={() => setStageView('stickers')}
                      >
                        贴纸 ({activePack.items.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'poster'}
                        className={`gnm-underline-tab ${stageView === 'poster' ? 'active' : ''}`}
                        onClick={() => setStageView('poster')}
                      >
                        海报
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'wechat'}
                        className={`gnm-underline-tab ${stageView === 'wechat' ? 'active' : ''}`}
                        onClick={() => setStageView('wechat')}
                        data-testid="sticker-stage-tab-wechat"
                      >
                        微信试发
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'favorites'}
                        className={`gnm-underline-tab ${stageView === 'favorites' ? 'active' : ''}`}
                        onClick={() => setStageView('favorites')}
                        data-testid="sticker-stage-tab-favorites"
                      >
                        收藏 ({favoriteEntries.length})
                      </button>
                    </div>

                    {(batchGeneratingGif || (recentComboCreated && activeComboGifSrc)) && (
                      <div className="gnm-stage-status-chip">
                        {batchGeneratingGif ? (
                          <>
                            <span className="gnm-mini-spinner" aria-hidden="true" />
                            <span>正在批量合成微信动图…</span>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="gnm-text-link"
                            onClick={() => {
                              setStageView('stickers');
                              setActiveProDrawer('combo');
                            }}
                          >
                            🎬 变脸合体 GIF 已就绪 · 查看
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* 内联整套变脸合集 GIF 预览横幅（仅在贴纸套包页签展示，避免挤压微信试发与海报空间） */}
                {stageView === 'stickers' && showPackGifBanner && activePackGifSrc && (
                  <div className="gnm-pack-gif-banner" data-testid="sticker-pack-gif-banner">
                    <div className="gnm-pack-gif-preview-frame">
                      <img
                        src={activePackGifSrc}
                        alt={`${activePack.subjectLabel} 变脸合集 GIF`}
                      />
                    </div>
                    <div className="gnm-pack-gif-info">
                      <div className="gnm-card-title">
                        <span>整套变脸合集 GIF</span>
                        <span className="gnm-lab-badge">240×240 微信规格</span>
                      </div>
                      <div className="gnm-card-sub">
                        {activePack.items.length} 枚表情连续变脸循环动图，一键打包 ZIP 时会自动收录为
                        <code> 02_全套变脸动图.gif</code>。
                      </div>
                      <div className="gnm-pack-gif-actions">
                        <a
                          className="gnm-btn primary small"
                          href={activePackGifSrc}
                          download={`${activePack.subjectLabel}-${activePack.scriptTitle}-变脸合集.gif`}
                        >
                          📥 下载变脸 GIF
                        </a>
                        <button
                          type="button"
                          className="gnm-btn small"
                          disabled={generatingPackGif}
                          onClick={() => void handlePackGifAction(true)}
                        >
                          {generatingPackGif ? '合成中…' : '🔄 重新合成'}
                        </button>
                        <button
                          type="button"
                          className="gnm-btn small"
                          onClick={() => setShowPackGifBanner(false)}
                        >
                          收起
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {stageView === 'stickers' ? (
                  <>
                    {/* 内联抽屉 1：鬼畜变脸合体 GIF 生成器（从「✨ 玩法 ▾」按需展开） */}
                    {activeProDrawer === 'combo' && (
                      <div className="gnm-pro-drawer" data-testid="sticker-combo-gif-drawer">
                        <div className="gnm-pro-drawer-header">
                          <div className="gnm-pro-drawer-title-group">
                            <strong>🎬 鬼畜变脸合体 GIF</strong>
                            <span className="gnm-pro-drawer-sub">
                              任选 2～4 枚表情连变（240×240 微信动态规格 · 0 算力秒出）
                            </span>
                          </div>
                          <button
                            type="button"
                            className="gnm-btn small"
                            onClick={() => setActiveProDrawer('none')}
                          >
                            收起
                          </button>
                        </div>

                        <div className="gnm-combo-builder-body">
                          <div className="gnm-combo-builder-left">
                            <div className="gnm-field-label">
                              <span>1. 挑选变脸顺序（已选 {comboSelectedIds.length}/4 枚）</span>
                              <button
                                type="button"
                                className="gnm-text-link"
                                disabled={generatingComboGif}
                                onClick={() =>
                                  setComboSelectedIds(
                                    activePack.items
                                      .slice(0, Math.min(4, activePack.items.length))
                                      .map((it) => it.id)
                                  )
                                }
                              >
                                选前 {Math.min(4, activePack.items.length)} 枚
                              </button>
                            </div>

                            <div className="gnm-combo-tile-grid">
                              {activePack.items.map((item) => {
                                const orderIdx = comboSelectedIds.indexOf(item.id);
                                const isPicked = orderIdx >= 0;
                                const thumbUrl = withStickerCacheBust(
                                  item.stickerUrl,
                                  item.updatedAt || posterVersion
                                );
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className={`gnm-combo-tile ${isPicked ? 'selected' : ''}`}
                                    disabled={generatingComboGif}
                                    onClick={() => handleToggleComboItem(item.id)}
                                    data-testid={`combo-select-${item.id}`}
                                    title={`点击${isPicked ? '取消' : '选中'}「${item.caption}」`}
                                  >
                                    <img src={thumbUrl} alt={item.caption} />
                                    {isPicked && (
                                      <span className="gnm-combo-order-badge">{orderIdx + 1}</span>
                                    )}
                                    <span className="gnm-combo-tile-cap">{item.caption}</span>
                                  </button>
                                );
                              })}
                            </div>

                            <div className="gnm-combo-rhythm-row">
                              <span className="gnm-combo-rhythm-label">2. 变脸节奏：</span>
                              <div className="gnm-combo-rhythm-pills" role="radiogroup">
                                {COMBO_RHYTHM_OPTIONS.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={comboRhythm === opt.id}
                                    className={`gnm-chip gnm-combo-rhythm-pill ${
                                      comboRhythm === opt.id ? 'active' : ''
                                    }`}
                                    disabled={generatingComboGif}
                                    onClick={() => setComboRhythm(opt.id)}
                                    data-testid={`combo-rhythm-${opt.id}`}
                                    title={opt.hint}
                                  >
                                    {opt.emoji} {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="gnm-combo-submit-row">
                              <button
                                type="button"
                                className="gnm-btn primary small"
                                disabled={
                                  generatingComboGif ||
                                  comboSelectedIds.length < 2 ||
                                  comboSelectedIds.length > 4
                                }
                                onClick={() => void handleGenerateComboGif()}
                                data-testid="sticker-combo-gif-submit"
                              >
                                {generatingComboGif ? (
                                  <>
                                    <span className="gnm-mini-spinner" aria-hidden="true" />
                                    正在合成变脸合体 GIF…
                                  </>
                                ) : activeComboGifSrc ? (
                                  `🔄 重新合成变脸合体 (${comboSelectedIds.length} 枚)`
                                ) : (
                                  `🎬 生成变脸合体 GIF (${comboSelectedIds.length} 枚)`
                                )}
                              </button>
                            </div>
                          </div>

                          {activeComboGifSrc && (
                            <div
                              className="gnm-combo-preview-card"
                              data-testid="sticker-combo-gif-preview"
                            >
                              <div className="gnm-pack-gif-preview-frame gnm-combo-preview-frame">
                                <img src={activeComboGifSrc} alt="鬼畜变脸合体动图" />
                                <span className="gnm-combo-live-pill">🎬 变脸合体</span>
                              </div>
                              <div className="gnm-combo-preview-actions">
                                <a
                                  className="gnm-btn primary small"
                                  href={activeComboGifSrc}
                                  download={`${activePack.subjectLabel}-变脸鬼畜合体动图.gif`}
                                  data-testid="sticker-combo-gif-download"
                                >
                                  📥 下载合体 GIF
                                </a>
                                <button
                                  type="button"
                                  className="gnm-btn small"
                                  onClick={() => setStageView('wechat')}
                                >
                                  💬 去微信试发
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 内联抽屉 2：0 算力一键全套换梗 */}
                    {activeProDrawer === 'rewrite' && (
                      <div className="gnm-pro-drawer" data-testid="sticker-rewrite-captions-drawer">
                        <div className="gnm-pro-drawer-header">
                          <div className="gnm-pro-drawer-title-group">
                            <strong>🗣️ 0 算力一键全套换梗</strong>
                            <span className="gnm-pro-drawer-sub">
                              点一下主题，~1.5 秒改写整套 {activePack.items.length} 枚配文并自动刷新贴纸与海报
                            </span>
                          </div>
                          <button
                            type="button"
                            className="gnm-btn small"
                            disabled={Boolean(rewritingThemeId)}
                            onClick={() => setActiveProDrawer('none')}
                          >
                            收起
                          </button>
                        </div>

                        <div className="gnm-rewrite-theme-row">
                          {rewriteThemes.map((th) => {
                            const isLoadingThis = rewritingThemeId === th.id;
                            return (
                              <button
                                key={th.id}
                                type="button"
                                className={`gnm-rewrite-pill ${isLoadingThis ? 'loading' : ''}`}
                                disabled={Boolean(rewritingThemeId)}
                                onClick={() => void handleRewritePackCaptions(th.id)}
                                data-testid={`rewrite-theme-${th.id}`}
                                title={th.desc}
                              >
                                <span className="gnm-rewrite-pill-badge">{th.badge}</span>
                                <span className="gnm-rewrite-pill-label">
                                  {isLoadingThis ? '改写中…' : th.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="gnm-rewrite-custom-row">
                          <input
                            type="text"
                            className="gnm-input gnm-rewrite-custom-input"
                            maxLength={28}
                            value={customRewriteTone}
                            disabled={Boolean(rewritingThemeId)}
                            onChange={(e) => setCustomRewriteTone(e.target.value)}
                            onKeyDown={(e) => {
                              if (
                                e.key === 'Enter' &&
                                customRewriteTone.trim() &&
                                !rewritingThemeId
                              ) {
                                e.preventDefault();
                                void handleRewritePackCaptions('custom');
                              }
                            }}
                            placeholder="自定义口吻（如：东北老铁 / 古风甄嬛体 / 霸道总裁 / 职场嘴替）…"
                            data-testid="rewrite-custom-tone-input"
                          />
                          <button
                            type="button"
                            className="gnm-btn primary small"
                            disabled={Boolean(rewritingThemeId) || !customRewriteTone.trim()}
                            onClick={() => void handleRewritePackCaptions('custom')}
                            data-testid="rewrite-custom-tone-submit"
                          >
                            {rewritingThemeId === 'custom' ? '改写中…' : '✨ 按此口吻换全套'}
                          </button>
                        </div>
                      </div>
                    )}

                    {!activePack.defaultStyleConfig && (
                      <div className="gnm-upgrade-banner" data-testid="sticker-legacy-upgrade-banner">
                        <span className="gnm-upgrade-banner-text">
                          ✨ 检测到旧版方框贴纸 · 0 算力一键升级为真透明白边 + 爆款描边花字
                        </span>
                        <button
                          type="button"
                          className="gnm-btn primary small gnm-upgrade-banner-btn"
                          disabled={upgradingPack || !activePack.items[0]}
                          onClick={() => void handleUpgradeLegacyPack()}
                          data-testid="sticker-legacy-upgrade-btn"
                        >
                          {upgradingPack ? '升级中…' : '✨ 立即升级整套'}
                        </button>
                      </div>
                    )}

                    {editingItem && (
                      <StickerStudioEditor
                        item={editingItem}
                        itemIndex={editingItemIndex}
                        subjectLabel={activePack.subjectLabel}
                        personaId={activePack.personaId || persona?.id}
                        initialTab={editorInitialTab}
                        defaultStyleConfig={activePack.defaultStyleConfig}
                        expressions={productsData?.catalogs.stickerExpressions}
                        cameraAngles={productsData?.catalogs.stickerCameraAngles}
                        isOnline={isOnline}
                        saving={savingItem}
                        regenerating={regeneratingItem}
                        generatingGif={generatingItemGif}
                        canDelete={activePack.items.length > 1}
                        deleting={deletingItemId === editingItem.id}
                        onClose={() => setEditingItemId(null)}
                        onSaveItem={handleSaveStudioItem}
                        onRegenerateItem={handleRegenerateStudioItem}
                        onGenerateItemGif={handleGenerateStudioItemGif}
                        onDeleteItem={handleDeleteStudioItem}
                      />
                    )}

                    <div className="gnm-four-grid">
                      {activePack.items.map((item, itemIdx) => {
                        const isSelected = editingItemId === item.id;
                        const version = item.updatedAt || posterVersion;
                        const staticImgSrc = withStickerCacheBust(item.stickerUrl, version);
                        const gifImgSrc = item.gifUrl
                          ? withStickerCacheBust(item.gifUrl, version)
                          : '';
                        const showingGif = Boolean(gifImgSrc && previewGifItemIds[item.id]);
                        const displaySrc = showingGif ? gifImgSrc : staticImgSrc;
                        const isCopied = copiedId === item.id;
                        const isFavorited = Boolean(item.favorited);
                        const isTogglingFav = togglingFavKey === `${activePack.id}:${item.id}`;
                        const isFirst = itemIdx === 0;
                        const isLast = itemIdx === activePack.items.length - 1;
                        const cardMenuKey = `card-${item.id}`;
                        const isCardMenuOpen = openMenuId === cardMenuKey;
                        const angleTooltip =
                          item.cameraAngleLabel || item.cameraAngle
                            ? ` · ${getCameraAngleBadge(
                                item.cameraAngle,
                                catalogCameraAngles,
                                item.cameraAngleLabel
                              )}`
                            : '';

                        return (
                          <div
                            key={item.id}
                            className={`gnm-sticker-card ${isSelected ? 'selected' : ''} ${
                              isCardMenuOpen ? 'menu-open' : ''
                            }`}
                          >
                            <div className="gnm-sticker-thumb-wrap">
                              <button
                                type="button"
                                className="gnm-sticker-checkerboard gnm-sticker-thumb-btn"
                                onClick={() => openEditorForItem(item.id, 'craft')}
                                title={`点击改字精修${angleTooltip}`}
                              >
                                <img src={displaySrc} alt={item.caption} />
                              </button>

                              {isFavorited && (
                                <button
                                  type="button"
                                  className="gnm-fav-star-btn active gnm-fav-star-quiet"
                                  disabled={isTogglingFav}
                                  aria-pressed={true}
                                  aria-label="取消收藏"
                                  title="已收藏 · 点击移出精选库"
                                  data-testid={`sticker-fav-btn-${item.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleToggleFavorite(activePack.id, item.id, false);
                                  }}
                                >
                                  ★
                                </button>
                              )}

                              {gifImgSrc && (
                                <button
                                  type="button"
                                  className={`gnm-sticker-gif-badge ${showingGif ? 'playing' : ''}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPreviewGifItemIds((prev) => ({
                                      ...prev,
                                      [item.id]: !prev[item.id],
                                    }));
                                  }}
                                  title={
                                    showingGif
                                      ? '正在预览动态 GIF，点击切回静态白边 PNG'
                                      : '已合成动态 GIF，点击立即预览动效'
                                  }
                                >
                                  {showingGif ? 'GIF ▶' : 'GIF'}
                                </button>
                              )}
                            </div>

                            <div className="gnm-sticker-card-footer">
                              <div className="gnm-sticker-caption-row">
                                <span className="gnm-sticker-caption-text" title={item.caption}>
                                  {item.caption}
                                </span>
                                <span className="gnm-sticker-mood-tag">{item.moodLabel}</span>
                              </div>

                              <div className="gnm-sticker-actions">
                                <button
                                  type="button"
                                  className={`gnm-mini-action-btn ${isCopied ? 'copied' : ''}`}
                                  onClick={() =>
                                    void handleCopyImage(staticImgSrc, item.id, item.caption)
                                  }
                                  title="复制透明 PNG 到剪贴板（可直接粘贴到微信）"
                                >
                                  {isCopied ? '已复制!' : '📋 复制'}
                                </button>
                                <button
                                  type="button"
                                  className={`gnm-mini-action-btn ${
                                    isSelected && editorInitialTab !== 'gif' ? 'active' : ''
                                  }`}
                                  onClick={() => openEditorForItem(item.id, 'craft')}
                                >
                                  ✏️ 改字精修
                                </button>

                                <div
                                  className="gnm-dropdown-wrap gnm-card-more-wrap"
                                  data-dropdown-root="true"
                                >
                                  <button
                                    type="button"
                                    className={`gnm-mini-action-btn icon-only ${
                                      isCardMenuOpen ? 'active' : ''
                                    }`}
                                    aria-label="更多单张操作"
                                    aria-haspopup="menu"
                                    aria-expanded={isCardMenuOpen}
                                    data-testid={`sticker-card-more-${item.id}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPendingDeleteItemId(null);
                                      setOpenMenuId((cur) =>
                                        cur === cardMenuKey ? null : cardMenuKey
                                      );
                                    }}
                                  >
                                    ⋯
                                  </button>

                                  {isCardMenuOpen && (
                                    <div
                                      className="gnm-dropdown-menu gnm-card-dropdown-menu"
                                      role="menu"
                                    >
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="gnm-dropdown-item"
                                        disabled={isTogglingFav}
                                        data-testid={`sticker-card-fav-${item.id}`}
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          void handleToggleFavorite(activePack.id, item.id);
                                        }}
                                      >
                                        <span>
                                          {isFavorited ? '★ 取消收藏' : '⭐ 收藏到精选库'}
                                        </span>
                                      </button>

                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="gnm-dropdown-item"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          openEditorForItem(item.id, 'gif');
                                        }}
                                      >
                                        <span>
                                          {item.gifUrl ? '🎞️ 调整动态 GIF' : '🎞️ 制作动态 GIF'}
                                        </span>
                                      </button>

                                      <a
                                        role="menuitem"
                                        className="gnm-dropdown-item"
                                        href={displaySrc}
                                        download={`${activePack.subjectLabel}-${item.caption}.${
                                          showingGif ? 'gif' : 'png'
                                        }`}
                                        onClick={() => setOpenMenuId(null)}
                                      >
                                        <span>
                                          {showingGif ? '💾 下载单张 GIF' : '💾 下载单张 PNG'}
                                        </span>
                                      </a>

                                      {activePack.items.length > 1 && (
                                        <>
                                          <div className="gnm-dropdown-divider" />
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className="gnm-dropdown-item"
                                            disabled={isFirst || Boolean(reorderingItemId)}
                                            data-testid={`sticker-move-left-${item.id}`}
                                            onClick={(e) => {
                                              setOpenMenuId(null);
                                              void handleReorderItem(e, itemIdx, -1);
                                            }}
                                          >
                                            <span>← 向前移一位</span>
                                          </button>
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className="gnm-dropdown-item"
                                            disabled={isLast || Boolean(reorderingItemId)}
                                            data-testid={`sticker-move-right-${item.id}`}
                                            onClick={(e) => {
                                              setOpenMenuId(null);
                                              void handleReorderItem(e, itemIdx, 1);
                                            }}
                                          >
                                            <span>→ 向后移一位</span>
                                          </button>
                                          <div className="gnm-dropdown-divider" />
                                          <button
                                            type="button"
                                            role="menuitem"
                                            className={`gnm-dropdown-item danger ${
                                              pendingDeleteItemId === item.id ? 'confirming' : ''
                                            }`}
                                            disabled={deletingItemId === item.id}
                                            data-testid={`sticker-delete-item-${item.id}`}
                                            onClick={(e) => handleCardDeleteItemClick(e, item.id)}
                                          >
                                            <span>
                                              {deletingItemId === item.id
                                                ? '🗑️ 删除中…'
                                                : pendingDeleteItemId === item.id
                                                  ? '⚠️ 再次点击确认删除'
                                                  : '🗑️ 删除这枚'}
                                            </span>
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : stageView === 'poster' ? (
                  <div className="gnm-poster-stage" data-testid="sticker-poster-stage">
                    <div className="gnm-poster-theme-bar">
                      <span className="gnm-poster-theme-label">海报皮肤：</span>
                      <div className="gnm-chip-row">
                        {POSTER_THEME_OPTIONS.map((th) => (
                          <button
                            key={th.id}
                            type="button"
                            className={`gnm-chip gnm-poster-theme-chip ${
                              activePosterTheme === th.id ? 'active' : ''
                            }`}
                            disabled={updatingPoster}
                            onClick={() => void handleSwitchPosterTheme(th.id)}
                          >
                            <span
                              className="gnm-theme-swatch"
                              style={{ background: th.swatch }}
                            />
                            {th.label}
                          </button>
                        ))}
                      </div>
                      {updatingPoster && <span className="gnm-card-sub">切换皮肤中…</span>}
                    </div>

                    <div className="gnm-poster-preview-wrap">
                      <img
                        src={activePosterSrc}
                        alt={`${activePack.subjectLabel} 炫耀海报`}
                        className="gnm-poster-preview-img"
                      />
                    </div>

                    <div className="gnm-poster-actions-row">
                      <a
                        className="gnm-btn primary"
                        href={activePosterSrc}
                        download={`${activePack.subjectLabel}-${activePack.scriptTitle}-炫耀海报.png`}
                      >
                        📥 下载当前炫耀海报
                      </a>
                      <button
                        type="button"
                        className="gnm-btn"
                        onClick={() =>
                          void handleCopyImage(
                            activePosterSrc,
                            `poster-${activePack.id}`,
                            '炫耀海报'
                          )
                        }
                      >
                        {copiedId === `poster-${activePack.id}`
                          ? '✅ 海报已复制!'
                          : '📋 复制海报到剪贴板'}
                      </button>
                    </div>
                  </div>
                ) : stageView === 'wechat' ? (
                  <WechatStickerPreview
                    pack={activePack}
                    cacheVersion={posterVersion}
                    copiedId={copiedId}
                    onCopyImage={handleCopyImage}
                  />
                ) : (
                  <div className="gnm-favorites-stage" data-testid="sticker-favorites-stage">
                    <div className="gnm-favorites-header">
                      <div>
                        <div className="gnm-card-title">
                          <span>⭐ 跨套包精选收藏库</span>
                          <span className="gnm-lab-badge">{favoriteEntries.length} 枚</span>
                        </div>
                        <div className="gnm-card-sub">
                          汇总你在各个表情包套装中点亮星标的满意贴纸，支持一键导出专属精选合集
                        </div>
                      </div>
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={favoriteEntries.length === 0 || zippingFavorites}
                        onClick={() => void handleDownloadFavoritesZip()}
                        data-testid="sticker-favorites-zip-btn"
                      >
                        {zippingFavorites ? '打包中…' : '📦 打包精选合集 (.zip)'}
                      </button>
                    </div>

                    {favoriteEntries.length === 0 ? (
                      <div className="gnm-favorites-empty" data-testid="sticker-favorites-empty">
                        <div className="gnm-favorites-empty-icon">☆</div>
                        <div className="gnm-favorites-empty-title">还没有收藏满意的贴纸</div>
                        <div className="gnm-favorites-empty-desc">
                          在贴纸卡片右下角 <strong>⋯</strong> 菜单中点击 <strong>⭐ 收藏到精选库</strong>
                          ，即可把跨套包的精品表情统一收进这里并一键打包微信合集。
                        </div>
                        <button
                          type="button"
                          className="gnm-btn small"
                          onClick={() => setStageView('stickers')}
                        >
                          去当前套包挑选收藏
                        </button>
                      </div>
                    ) : (
                      <div className="gnm-four-grid">
                        {favoriteEntries.map((entry) => {
                          const { item, packId, packSubject, packScript } = entry;
                          const version = item.updatedAt || posterVersion;
                          const staticImgSrc = withStickerCacheBust(item.stickerUrl, version);
                          const gifImgSrc = item.gifUrl
                            ? withStickerCacheBust(item.gifUrl, version)
                            : '';
                          const favPreviewKey = `fav-${packId}-${item.id}`;
                          const showingGif = Boolean(gifImgSrc && previewGifItemIds[favPreviewKey]);
                          const displaySrc = showingGif ? gifImgSrc : staticImgSrc;
                          const isCopied = copiedId === favPreviewKey;
                          const isTogglingFav = togglingFavKey === `${packId}:${item.id}`;

                          return (
                            <div
                              key={`${packId}-${item.id}`}
                              className="gnm-sticker-card"
                              data-testid={`sticker-fav-card-${item.id}`}
                            >
                              <div className="gnm-sticker-thumb-wrap">
                                <div className="gnm-sticker-checkerboard">
                                  <img src={displaySrc} alt={item.caption} />
                                </div>

                                <button
                                  type="button"
                                  className="gnm-fav-star-btn active"
                                  disabled={isTogglingFav}
                                  aria-pressed={true}
                                  aria-label="取消收藏"
                                  title="点击取消收藏"
                                  onClick={() => void handleToggleFavorite(packId, item.id, false)}
                                >
                                  ★
                                </button>

                                {gifImgSrc && (
                                  <button
                                    type="button"
                                    className={`gnm-sticker-gif-badge ${showingGif ? 'playing' : ''}`}
                                    onClick={() =>
                                      setPreviewGifItemIds((prev) => ({
                                        ...prev,
                                        [favPreviewKey]: !prev[favPreviewKey],
                                      }))
                                    }
                                    title={
                                      showingGif
                                        ? '正在预览动态 GIF，点击切回静态白边 PNG'
                                        : '已合成动态 GIF，点击立即预览动效'
                                    }
                                  >
                                    {showingGif ? 'GIF ▶' : 'GIF'}
                                  </button>
                                )}
                              </div>

                              <div className="gnm-sticker-card-footer">
                                <div className="gnm-sticker-caption-row">
                                  <span className="gnm-sticker-caption-text" title={item.caption}>
                                    {item.caption}
                                  </span>
                                  <span className="gnm-sticker-mood-tag">{item.moodLabel}</span>
                                </div>

                                <div
                                  className="gnm-fav-source-tag"
                                  title={`${packSubject} · ${packScript}`}
                                >
                                  {packSubject} · {packScript}
                                </div>

                                <div className="gnm-sticker-actions">
                                  <button
                                    type="button"
                                    className={`gnm-mini-action-btn ${isCopied ? 'copied' : ''}`}
                                    onClick={() =>
                                      void handleCopyImage(
                                        staticImgSrc,
                                        favPreviewKey,
                                        item.caption
                                      )
                                    }
                                    title="复制透明 PNG 到剪贴板（可直接粘贴到微信）"
                                  >
                                    {isCopied ? '已复制!' : '📋 复制'}
                                  </button>
                                  <a
                                    className="gnm-mini-action-btn"
                                    href={displaySrc}
                                    download={`${packSubject}-${item.caption}.${
                                      showingGif ? 'gif' : 'png'
                                    }`}
                                    title={showingGif ? '下载动态 GIF' : '下载高清 PNG'}
                                  >
                                    ↓ 下载
                                  </a>
                                  <button
                                    type="button"
                                    className="gnm-mini-action-btn gnm-unfav-btn"
                                    disabled={isTogglingFav}
                                    onClick={() =>
                                      void handleToggleFavorite(packId, item.id, false)
                                    }
                                    title="从精选收藏库移出"
                                  >
                                    ★ 取消收藏
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {filteredPacks.length > 0 && (
                  <div className="gnm-history-strip" aria-label="历史表情包套装">
                    {filteredPacks.slice(0, 8).map((p) => {
                      const isPendingDelete = pendingDeletePackId === p.id;
                      const isDeleting = deletingPackId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`gnm-history-pill gnm-history-pill-wrap ${
                            activePack.id === p.id ? 'active' : ''
                          }`}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setActivePack(p);
                            setEditingItemId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setActivePack(p);
                              setEditingItemId(null);
                            }
                          }}
                        >
                          <img
                            src={p.items[0]?.stickerUrl || p.posterUrl}
                            alt={p.scriptTitle}
                          />
                          {p.isDuo && (
                            <span className="gnm-duo-badge mini" title="双人 CP/搭子合体表情包">
                              👥 双人
                            </span>
                          )}
                          <span className="gnm-history-pill-meta">
                            <span>{p.scriptTitle}</span>
                            <span className="gnm-history-pill-sub">
                              {p.styleTitle} · {p.items.length}枚
                            </span>
                          </span>
                          <button
                            type="button"
                            className={`gnm-history-delete-btn ${
                              isPendingDelete ? 'confirming' : ''
                            }`}
                            disabled={isDeleting}
                            title={isPendingDelete ? '再次点击确认删除' : '删除这套表情包'}
                            onClick={(e) => void handleDeletePackClick(e, p.id)}
                          >
                            {isDeleting ? '…' : isPendingDelete ? '删?' : '×'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                <div>
                  在左侧输入一句想法，或直接点选热门场景，点击{' '}
                  <strong>「✨ 一键生成表情包」</strong>
                  即可快速出图，透明白边直接发微信。
                </div>
                <div className="gnm-empty-stage-actions">
                  <button
                    type="button"
                    className="gnm-btn small gnm-meme-steal-trigger-btn"
                    disabled={stealingMeme || isGenerating}
                    onClick={() => setMemeStealOpen(true)}
                    data-testid="sticker-empty-meme-steal-btn"
                    title="丢入任意爆款表情包，0 串脸偷取神态秒变你的贴纸"
                  >
                    📸 偷爆款表情神态变贴纸
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <StickerExpressionPickerModal
        open={pickerModalMode !== null}
        mode={pickerModalMode || 'mix-pick'}
        expressions={productsData?.catalogs.stickerExpressions}
        cameraAngles={productsData?.catalogs.stickerCameraAngles}
        currentPackCount={activePack?.items.length || 0}
        initialSlots={pickerModalMode === 'mix-pick' ? mixPickSlots : undefined}
        targetCount={count}
        submitting={appendingItems}
        isOnline={isOnline}
        onClose={() => {
          if (!appendingItems) setPickerModalMode(null);
        }}
        onConfirm={handlePickerConfirm}
      />
      <StickerMemeStealModal
        open={memeStealOpen}
        subjectDisplayName={subjectDisplayName}
        activePack={activePack}
        isOnline={isOnline}
        submitting={stealingMeme}
        onClose={() => {
          if (!stealingMeme) setMemeStealOpen(false);
        }}
        onSubmit={handleStealMemeSubmit}
      />
      <StickerOfflineAssetsModal
        open={offlineAssetsModalOpen}
        personaId={sourceMode === 'persona' ? persona?.id : undefined}
        personaName={subjectDisplayName}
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
