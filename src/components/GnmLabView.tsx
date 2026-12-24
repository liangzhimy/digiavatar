import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type {
  AspectRatio,
  IpPhotoShootEntity,
  PersonaEntity,
  PoseLibraryItemPublic,
} from '../types.js';
import type {
  GnmLabOverviewResponse,
  GnmOfflineEngineStatus,
  GnmPoseAnalysisRecord,
  GnmPoseStealRecord,
  GnmStudioCastingRecord,
  GnmStudioPackRecord,
  GnmVideoTransferRecord,
} from '../types/gnmLab.js';
import type { IpWorkspaceMode } from './IpHomeView.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { PosePickerModal } from './PosePickerModal.js';
import { StickerOfflineAssetsModal } from './StickerOfflineAssetsModal.js';
import '../styles/gnmLab.css';

type MainStudioTab = 'director' | 'pose-steal' | 'casting';
type DirectorPackMode = 'ab-arena' | 'xhs-4shot';
type FrontierToolTab = 'video' | 'pose' | 'config';

interface GnmLabViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onShootUpserted: (shoot: IpPhotoShootEntity) => void;
  onPersonaUpserted: (persona: PersonaEntity, select?: boolean) => void;
  onNavigateWorkspace: (mode: IpWorkspaceMode) => void;
  onNotify: (msg: string) => void;
  offlineEngineSyncTick?: number;
  onOfflineAssetsUpdated?: () => void;
}

const AB_POSE_PRESETS = [
  {
    id: 'right-smile',
    shotTitle: '右侧颜 35° 露齿笑',
    poseSummary: '右转 35° · 露齿甜笑',
    yawDeg: 35,
    pitchDeg: -5,
    rollDeg: 0,
    expressionPreset: 'SMILE_WIDE',
  },
  {
    id: 'left-wink',
    shotTitle: '左侧颜 30° Wink',
    poseSummary: '左转 30° · 俏皮眨眼',
    yawDeg: -30,
    pitchDeg: 10,
    rollDeg: -6,
    expressionPreset: 'WINK_LEFT',
  },
  {
    id: 'lookback-45',
    shotTitle: '45° 街角回眸',
    poseSummary: '右转 45° · 电影回眸',
    yawDeg: 45,
    pitchDeg: -3,
    rollDeg: 4,
    expressionPreset: 'HAPPY',
  },
  {
    id: 'pucker-tilt',
    shotTitle: '歪头嘟嘴特写',
    poseSummary: '左转 18° · 歪头嘟嘴',
    yawDeg: -18,
    pitchDeg: 6,
    rollDeg: 8,
    expressionPreset: 'PUCKER',
  },
];

const SCENE_PRESETS = [
  {
    label: '午后咖啡馆',
    text: '午后阳光咖啡馆靠窗座位，自然暖光胶片写实人像，穿米白色针织开衫，温柔浅景深',
  },
  {
    label: '傍晚街角暖灯',
    text: '傍晚街角暖色路灯氛围感人像，自然松弛抓拍胶片质感，穿淡粉色连衣裙',
  },
  {
    label: '电影级棚拍',
    text: '极简浅灰电影棚拍肖像，柔和轮廓光，高级时装质感，发丝与皮肤微纹理清晰自然',
  },
  {
    label: '海边微风夕阳',
    text: '日落黄金时刻海边漫步特写，温柔暖橘逆光吹动发丝，真实生活抓拍胶片感',
  },
];

const EXPRESSION_LABELS: Array<{ key: string; label: string }> = [
  { key: 'NEUTRAL', label: '中性高冷' },
  { key: 'HAPPY', label: '自然微笑' },
  { key: 'SMILE_WIDE', label: '露齿大笑' },
  { key: 'WINK_LEFT', label: '左眼 Wink' },
  { key: 'PUCKER', label: '俏皮嘟嘴' },
  { key: 'SURPRISE', label: '微惊讶' },
];

const GENDER_OPTIONS = [
  { key: 'FEMALE', label: '女性' },
  { key: 'MALE', label: '男性' },
];

const ETHNICITY_OPTIONS = [
  { key: 'ASIAN', label: '东亚' },
  { key: 'WHITE', label: '欧美' },
  { key: 'MIDDLE_EASTERN', label: '中东' },
  { key: 'BLACK', label: '非裔' },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

export const GnmLabView: React.FC<GnmLabViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onShootUpserted,
  onPersonaUpserted,
  onNavigateWorkspace,
  onNotify,
  offlineEngineSyncTick,
  onOfflineAssetsUpdated,
}) => {
  const [mainTab, setMainTab] = useState<MainStudioTab>('director');
  const [overview, setOverview] = useState<GnmLabOverviewResponse | null>(null);
  const [prodOfflineEngine, setProdOfflineEngine] = useState<GnmOfflineEngineStatus | undefined>(
    undefined
  );
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineAssetsModalOpen, setOfflineAssetsModalOpen] = useState(false);

  // 高级配置折叠开关（各 Tab 独立、默认全部收起，正常用户只需关注主按钮）
  const [showDirectorAdv, setShowDirectorAdv] = useState(false);
  const [showStealAdv, setShowStealAdv] = useState(false);
  const [showCastingAdv, setShowCastingAdv] = useState(false);
  const [showFrontierDrawer, setShowFrontierDrawer] = useState(false);
  const [frontierTab, setFrontierTab] = useState<FrontierToolTab>('config');
  const [workerUrlDraft, setWorkerUrlDraft] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);

  // Tab 1: 多机位特写棚
  const [packType, setPackType] = useState<DirectorPackMode>('ab-arena');
  const [selectedAbPresetId, setSelectedAbPresetId] = useState(AB_POSE_PRESETS[0]!.id);
  const [customYaw, setCustomYaw] = useState(35);
  const [customPitch, setCustomPitch] = useState(-5);
  const [customRoll, setCustomRoll] = useState(0);
  const [customExpr, setCustomExpr] = useState('SMILE_WIDE');
  const [sceneNote, setSceneNote] = useState(SCENE_PRESETS[0]!.text);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('3:4');
  const [runningPack, setRunningPack] = useState(false);
  const [activePack, setActivePack] = useState<GnmStudioPackRecord | null>(null);
  const [showMoldPreview, setShowMoldPreview] = useState(false);
  const [savingShoot, setSavingShoot] = useState(false);

  // Tab 2: 爆款图偷机位 & 偷表情
  const [stealRefDataUrl, setStealRefDataUrl] = useState('');
  const [stealSelectedPose, setStealSelectedPose] = useState<PoseLibraryItemPublic | null>(null);
  const [stealPosePickerOpen, setStealPosePickerOpen] = useState(false);
  const [stealSceneNote, setStealSceneNote] = useState(SCENE_PRESETS[0]!.text);
  const [stealRatio, setStealRatio] = useState<AspectRatio>('3:4');
  const [stealExprScale, setStealExprScale] = useState(1.0);
  const [runningSteal, setRunningSteal] = useState(false);
  const [poseSteals, setPoseSteals] = useState<GnmPoseStealRecord[]>([]);
  const [activeSteal, setActiveSteal] = useState<GnmPoseStealRecord | null>(null);
  const [showStealMold, setShowStealMold] = useState(false);
  const [savingSteal, setSavingSteal] = useState(false);

  // Tab 3: 3D 捏骨选角室
  const [castingMode, setCastingMode] = useState<'blend' | 'random'>('blend');
  const [personaBId, setPersonaBId] = useState('');
  const [blendWeight, setBlendWeight] = useState(0.5);
  const [randomGender, setRandomGender] = useState('FEMALE');
  const [randomEthnicity, setRandomEthnicity] = useState('ASIAN');
  const [castingExtraNote, setCastingExtraNote] = useState('');
  const [runningCasting, setRunningCasting] = useState(false);
  const [activeCasting, setActiveCasting] = useState<GnmStudioCastingRecord | null>(null);
  const [newPersonaName, setNewPersonaName] = useState('');
  const [applyingCasting, setApplyingCasting] = useState(false);

  // 高级前沿工具（视频迁移 / 机位体检）
  const [sampleVideoId, setSampleVideoId] = useState('video/set_01/clip_01.mp4');
  const [uploadedVideoDataUrl, setUploadedVideoDataUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState('');
  const [trackingVideo, setTrackingVideo] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState<GnmVideoTransferRecord | null>(null);
  const [analyzingPose, setAnalyzingPose] = useState(false);
  const [activePoseAnalysis, setActivePoseAnalysis] = useState<GnmPoseAnalysisRecord | null>(null);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setErrorMsg(null);
    try {
      const [data, prodData] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setOverview(data);
      setProdOfflineEngine(data.offlineEngine || prodData.offlineEngine);
      setPoseSteals(prodData.poseSteals);
      setWorkerUrlDraft((prev) => prev || data.health.baseUrl || '');
      setActiveTransfer((prev) => prev || data.videoTransfers[0] || null);
      setActivePoseAnalysis((prev) => prev || data.poseAnalyses[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 3D 导演棚状态失败');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const refreshEngineOverview = useCallback(async () => {
    try {
      const [data, prodData] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setOverview(data);
      setProdOfflineEngine(data.offlineEngine || prodData.offlineEngine);
      setPoseSteals(prodData.poseSteals);
      setWorkerUrlDraft((prev) => prev || data.health.baseUrl || '');
    } catch {
      // 静默刷新不打断当前拍摄态
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!offlineEngineSyncTick) return;
    void refreshEngineOverview();
  }, [offlineEngineSyncTick, refreshEngineOverview]);

  // 当前角色过滤后的历史记录（切换角色时自动展示该角色自己的作品，绝不串显其他角色）
  const personaPacks = useMemo(() => {
    if (!overview) return [];
    const list = overview.studioPacks.filter((p) => p.packType !== 'emoji-4pack');
    return persona ? list.filter((p) => p.personaId === persona.id) : list;
  }, [overview, persona]);

  const personaSteals = useMemo(() => {
    return persona ? poseSteals.filter((s) => s.personaId === persona.id) : poseSteals;
  }, [poseSteals, persona]);

  useEffect(() => {
    setActivePack((prev) => {
      if (prev && (!persona || prev.personaId === persona.id)) return prev;
      return personaPacks[0] || null;
    });
  }, [persona, personaPacks]);

  useEffect(() => {
    setActiveSteal((prev) => {
      if (prev && (!persona || prev.personaId === persona.id)) return prev;
      return personaSteals[0] || null;
    });
  }, [persona, personaSteals]);

  useEffect(() => {
    setActiveCasting((prev) => prev || overview?.studioCastings[0] || null);
  }, [overview?.studioCastings]);

  // 角色 B 列表自动排除当前角色 A，杜绝“自己融合自己”
  const otherPersonas = useMemo(
    () => personas.filter((p) => p.id !== persona?.id),
    [personas, persona?.id]
  );

  useEffect(() => {
    if (otherPersonas.length > 0 && !otherPersonas.some((p) => p.id === personaBId)) {
      setPersonaBId(otherPersonas[0]!.id);
    }
  }, [otherPersonas, personaBId]);

  const offlineEngine = overview?.offlineEngine || prodOfflineEngine;
  const isOnline = Boolean(overview?.health.reachable || offlineEngine?.remoteOnline);
  const activeIdentityCached = Boolean(
    persona && overview?.identities[persona.id]?.hasIdentityVector
  );
  const hasLocalPersonaObj = Boolean(
    persona &&
      (offlineEngine?.personaObjIds.includes(persona.id) ||
        overview?.identities[persona.id]?.objUrl)
  );
  const canRunDirectorOffline = Boolean(
    offlineEngine?.ready ||
      offlineEngine?.rigReady ||
      hasLocalPersonaObj ||
      (offlineEngine?.personaObjIds.length ?? 0) > 0 ||
      (offlineEngine?.staticMoldCount ?? 0) > 0
  );
  const rigExpressionCount = offlineEngine?.rigExpressionCount ?? 0;
  const engineStatusPill = loadingOverview
    ? { className: '', label: '检测 3D 引擎中…' }
    : isOnline
      ? {
          className: 'online',
          label: `3D 实时增强在线 · ${overview?.health.gpu || 'NVIDIA L4'}`,
        }
      : offlineEngine?.rigReady
        ? {
            className: 'offline-ready',
            label: `本地 3D 引擎就绪 (${rigExpressionCount}/21)`,
          }
        : canRunDirectorOffline
          ? {
              className: 'offline-ready',
              label: '本地 3D 就绪 · 补齐 21 表情基',
            }
          : {
              className: 'offline',
              label: '3D 离线引擎待拉取',
            };

  const handleSelectAbPreset = (presetId: string) => {
    setSelectedAbPresetId(presetId);
    const p = AB_POSE_PRESETS.find((x) => x.id === presetId);
    if (p) {
      setCustomYaw(p.yawDeg);
      setCustomPitch(p.pitchDeg);
      setCustomRoll(p.rollDeg);
      setCustomExpr(p.expressionPreset);
    }
  };

  const handleRunStudioPack = async () => {
    if (!persona) {
      setErrorMsg('请先在左上角选择一个数字人');
      return;
    }
    setRunningPack(true);
    setErrorMsg(null);
    try {
      const preset = AB_POSE_PRESETS.find((p) => p.id === selectedAbPresetId) || AB_POSE_PRESETS[0]!;
      const { pack } = await api.runGnmStudioPack({
        personaId: persona.id,
        packType,
        sceneNote,
        aspectRatio,
        abPose:
          packType === 'ab-arena'
            ? {
                shotTitle: showDirectorAdv
                  ? `自定义 Yaw ${customYaw}° / ${customExpr}`
                  : preset.shotTitle,
                poseSummary: `Yaw ${customYaw}° · Pitch ${customPitch}° · ${customExpr}`,
                yawDeg: customYaw,
                pitchDeg: customPitch,
                rollDeg: customRoll,
                expressionPreset: customExpr,
                expressionIntensity: 1.0,
              }
            : undefined,
      });
      setActivePack(pack);
      setOverview((prev) =>
        prev ? { ...prev, studioPacks: [pack, ...prev.studioPacks].slice(0, 16) } : prev
      );
      onNotify(`「${pack.packTitle}」出片完成（${pack.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '一键开拍失败');
    } finally {
      setRunningPack(false);
    }
  };

  const handleSavePackToPhotoShoot = async (pack: GnmStudioPackRecord) => {
    setSavingShoot(true);
    setErrorMsg(null);
    try {
      const { shoot, pack: updatedPack } = await api.saveGnmPackToPhotoShoot({
        packId: pack.id,
      });
      onShootUpserted(shoot);
      setActivePack(updatedPack);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              studioPacks: prev.studioPacks.map((p) => (p.id === updatedPack.id ? updatedPack : p)),
            }
          : prev
      );
      onNotify(`已存入「${pack.personaName}」的场景写真`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '存入场景写真失败');
    } finally {
      setSavingShoot(false);
    }
  };

  const handleRunPoseSteal = async () => {
    if (!persona) {
      setErrorMsg('请先在左上角选择一个数字人');
      return;
    }
    if (!stealRefDataUrl && !stealSelectedPose) {
      setErrorMsg('请先上传一张爆款人像参考图，或直接从姿势库挑一个姿势');
      return;
    }
    setRunningSteal(true);
    setErrorMsg(null);
    try {
      const { steal } = await api.runGnmPoseSteal({
        personaId: persona.id,
        referenceImageDataUrl: stealSelectedPose ? undefined : stealRefDataUrl,
        referenceImageUrl: stealSelectedPose ? stealSelectedPose.imageUrl : undefined,
        sceneNote: stealSceneNote,
        aspectRatio: stealRatio,
        expressionScale: stealExprScale,
      });
      setActiveSteal(steal);
      setPoseSteals((prev) => [steal, ...prev].slice(0, 16));
      onNotify(
        stealSelectedPose
          ? `已按姿势「${stealSelectedPose.title}」为「${steal.personaName}」出片（${steal.timingSec}s）`
          : `已将爆款神态复刻到「${steal.personaName}」（${steal.timingSec}s）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '爆款图神态复刻失败');
    } finally {
      setRunningSteal(false);
    }
  };

  const handleSaveStealToPhotoShoot = async (steal: GnmPoseStealRecord) => {
    setSavingSteal(true);
    setErrorMsg(null);
    try {
      const { shoot, steal: updated } = await api.saveGnmPoseStealToPhotoShoot(steal.id);
      onShootUpserted(shoot);
      setActiveSteal(updated);
      setPoseSteals((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      onNotify(`已存入「${updated.personaName}」的场景写真`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '存入场景写真失败');
    } finally {
      setSavingSteal(false);
    }
  };

  const handleRunCasting = async () => {
    if (castingMode === 'blend' && (!persona || !personaBId)) {
      setErrorMsg('需要至少两位数字人才能进行双角色 3D 融脸');
      return;
    }
    setRunningCasting(true);
    setErrorMsg(null);
    try {
      const seedToUse = Math.floor(Math.random() * 90000) + 1000;
      const { casting } = await api.runGnmCastingShot(
        castingMode === 'blend'
          ? {
              mode: 'blend',
              personaIdA: persona?.id,
              personaIdB: personaBId,
              blendWeight,
              extraNote: castingExtraNote,
            }
          : {
              mode: 'random',
              gender: randomGender,
              ethnicity: randomEthnicity,
              seed: seedToUse,
              extraNote: castingExtraNote,
            }
      );
      setActiveCasting(casting);
      setOverview((prev) =>
        prev ? { ...prev, studioCastings: [casting, ...prev.studioCastings].slice(0, 16) } : prev
      );
      onNotify(`3:4 写实定妆照已生成（${casting.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成定妆照失败');
    } finally {
      setRunningCasting(false);
    }
  };

  const handleApplyCasting = async (action: 'replace_current' | 'create_new') => {
    if (!activeCasting) return;
    setApplyingCasting(true);
    setErrorMsg(null);
    try {
      const { persona: savedPersona, casting: updatedCasting } = await api.applyGnmCastingToPersona(
        {
          castingId: activeCasting.id,
          action,
          personaId: persona?.id,
          newPersonaName: action === 'create_new' ? newPersonaName.trim() || undefined : undefined,
        }
      );
      onPersonaUpserted(savedPersona, action === 'create_new');
      setActiveCasting(updatedCasting);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              studioCastings: prev.studioCastings.map((c) =>
                c.id === updatedCasting.id ? updatedCasting : c
              ),
            }
          : prev
      );
      onNotify(
        action === 'create_new'
          ? `已创建全新数字人「${savedPersona.name}」并完成 3:4 锁脸！`
          : `已更新「${savedPersona.name}」的 3:4 锁脸母版！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '应用到数字人失败');
    } finally {
      setApplyingCasting(false);
    }
  };

  const handleSaveWorkerUrl = async () => {
    if (!workerUrlDraft.trim()) return;
    setSavingUrl(true);
    setErrorMsg(null);
    try {
      const { health } = await api.updateGnmLabConfig(workerUrlDraft.trim());
      setOverview((prev) => (prev ? { ...prev, health } : prev));
      onNotify(health.reachable ? `已连接 3D 算力（${health.gpu || 'GPU'}）` : '已保存地址，但暂未连上');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存算力地址失败');
    } finally {
      setSavingUrl(false);
    }
  };

  const handleTrackVideo = async () => {
    setTrackingVideo(true);
    setErrorMsg(null);
    try {
      const { transfer } = await api.trackGnmVideo({
        targetPersonaId: activeIdentityCached ? persona?.id : undefined,
        sampleVideoId: uploadedVideoDataUrl ? undefined : sampleVideoId,
        videoDataUrl: uploadedVideoDataUrl || undefined,
        sourceLabel: uploadedVideoDataUrl ? `本地视频：${uploadedVideoName}` : sampleVideoId,
        maxFrames: 24,
        fps: 12,
      });
      setActiveTransfer(transfer);
      onNotify(`3D 表演迁移完成（${transfer.frameCount} 帧 · ${transfer.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '视频表演迁移失败');
    } finally {
      setTrackingVideo(false);
    }
  };

  const handleAnalyzePose = async () => {
    if (!persona) return;
    setAnalyzingPose(true);
    setErrorMsg(null);
    try {
      const { analysis } = await api.analyzeGnmPose({ personaId: persona.id, maxImages: 6 });
      setActivePoseAnalysis(analysis);
      onNotify(`已完成 ${analysis.items.length} 张图的 3D 机位体检`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 机位体检失败');
    } finally {
      setAnalyzingPose(false);
    }
  };

  const sampleVideos = overview?.health.presets?.sampleVideos || [
    { id: 'video/set_01/clip_01.mp4', label: '官方示例视频 1（自然表情说话）' },
    { id: 'video/set_02/clip_01.mp4', label: '官方示例视频 2（转头与微表情）' },
  ];

  return (
    <main className="gnm-lab-shell" data-testid="gnm-lab-view">
      {/* 极简顶部栏 */}
      <header className="gnm-lab-topbar">
        <div className="gnm-lab-title-group">
          <PersonaSwitcher
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            variant="pill"
            testId="gnm-lab-persona-switcher"
          />
          <div>
            <div className="gnm-card-title">
              <span>角色 3D 导演棚</span>
              <span className="gnm-lab-badge">Beta</span>
            </div>
            <div className="gnm-card-sub">
              精准锁定大侧脸角度与微表情 · 一键出片并存回场景写真
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className={`gnm-lab-status-pill gnm-status-pill-btn ${engineStatusPill.className}`}
            data-testid="lab-engine-status-pill"
            title="点击管理本地 3D 离线资产与一键拉取 21 表情基"
            onClick={() => setOfflineAssetsModalOpen(true)}
          >
            <span className="gnm-lab-dot" />
            <span>{engineStatusPill.label}</span>
            <span className="gnm-status-pill-cue" aria-hidden="true">
              ⚙ 管理
            </span>
          </button>
          <button
            type="button"
            className="gnm-text-link"
            onClick={() => setShowFrontierDrawer((v) => !v)}
          >
            {showFrontierDrawer ? '收起实验室工具' : '实验室设置与工具'}
          </button>
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        {/* 可折叠的实验室设置与前沿工具（默认收起） */}
        {showFrontierDrawer && (
          <div className="gnm-card gnm-control-stack">
            <div className="gnm-card-header" style={{ marginBottom: 0 }}>
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'config' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('config')}
                >
                  算力隧道配置
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'video' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('video')}
                >
                  视频演技迁移
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'pose' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('pose')}
                >
                  图库机位体检
                </button>
              </div>
              <button
                type="button"
                className="gnm-text-link"
                onClick={() => void loadOverview()}
              >
                刷新状态
              </button>
            </div>

            {frontierTab === 'config' && (
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="gnm-input"
                  value={workerUrlDraft}
                  onChange={(e) => setWorkerUrlDraft(e.target.value)}
                  placeholder="https://xxxx.trycloudflare.com"
                />
                <button
                  type="button"
                  className="gnm-btn primary small"
                  onClick={handleSaveWorkerUrl}
                  disabled={savingUrl}
                >
                  {savingUrl ? '连接中…' : '保存'}
                </button>
              </div>
            )}

            {frontierTab === 'video' && (
              <div className="gnm-split-grid">
                <div className="gnm-control-stack">
                  <select
                    className="gnm-select"
                    value={sampleVideoId}
                    onChange={(e) => {
                      setSampleVideoId(e.target.value);
                      setUploadedVideoDataUrl(null);
                    }}
                  >
                    {sampleVideos.map((sv) => (
                      <option key={sv.id} value={sv.id}>
                        {sv.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setUploadedVideoDataUrl(await fileToDataUrl(f));
                      setUploadedVideoName(f.name);
                    }}
                  />
                  <button
                    type="button"
                    className="gnm-btn primary"
                    disabled={!isOnline || trackingVideo}
                    onClick={handleTrackVideo}
                  >
                    {trackingVideo ? '正在提取 68 维表情…' : '运行视频演技迁移'}
                  </button>
                  {!isOnline && (
                    <div className="gnm-remote-only-tip">
                      视频演技迁移需临时连接远程 L4 算力，
                      <button
                        type="button"
                        className="gnm-text-link"
                        onClick={() => setOfflineAssetsModalOpen(true)}
                      >
                        去填入隧道地址 →
                      </button>
                    </div>
                  )}
                </div>
                <div>
                  {activeTransfer ? (
                    <div className="gnm-media-card">
                      <video
                        key={activeTransfer.comparisonVideoUrl}
                        src={activeTransfer.comparisonVideoUrl}
                        controls
                        loop
                        autoPlay
                        muted
                        playsInline
                      />
                      <div className="gnm-media-caption">
                        <span>{activeTransfer.targetPersonaName}</span>
                        <a
                          href={activeTransfer.openxrJsonUrl}
                          download={`${activeTransfer.id}-openxr.json`}
                        >
                          下载 OpenXR 数据
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="gnm-empty-box">运行后展示真人视频驱动角色 3D 动画效果。</div>
                  )}
                </div>
              </div>
            )}

            {frontierTab === 'pose' && (
              <div className="gnm-control-stack">
                <div className="gnm-control-stack" style={{ gap: 6 }}>
                  <div>
                    <button
                      type="button"
                      className="gnm-btn primary small"
                      disabled={!persona || !isOnline || analyzingPose}
                      onClick={handleAnalyzePose}
                    >
                      {analyzingPose ? '体检中…' : `体检「${persona?.name || '当前角色'}」图库角度`}
                    </button>
                  </div>
                  {!isOnline && (
                    <div className="gnm-remote-only-tip">
                      图库机位体检需临时连接远程 L4 算力，
                      <button
                        type="button"
                        className="gnm-text-link"
                        onClick={() => setOfflineAssetsModalOpen(true)}
                      >
                        去填入隧道地址 →
                      </button>
                    </div>
                  )}
                </div>
                {activePoseAnalysis && (
                  <div className="gnm-pose-grid">
                    {activePoseAnalysis.items.map((item) => (
                      <div key={item.id} className="gnm-media-card">
                        <img
                          src={item.landmarksUrl || item.sourceImageUrl}
                          alt={item.label}
                          style={{ aspectRatio: '3 / 4' }}
                        />
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{item.label}</div>
                        {item.detected && item.poseDeg && (
                          <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                            {(item.tags || []).slice(0, 3).join(' · ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 三个核心功能页签 */}
        <div className="gnm-tabs" role="tablist">
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'director' ? 'active' : ''}`}
            onClick={() => setMainTab('director')}
          >
            <span>📸 多机位特写棚</span>
            <span className="gnm-tab-sub">A/B 对比擂台 · 小红书 4 连拍</span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'pose-steal' ? 'active' : ''}`}
            onClick={() => setMainTab('pose-steal')}
          >
            <span>🔥 爆款神态复刻</span>
            <span className="gnm-tab-sub">传爆款图 → 0 串脸复刻角度表情</span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'casting' ? 'active' : ''}`}
            onClick={() => setMainTab('casting')}
          >
            <span>🧬 3D 捏骨选角</span>
            <span className="gnm-tab-sub">双角色融脸 · 原创防撞脸新 IP</span>
          </button>
        </div>

        {/* ==================== TAB 1：多机位特写棚（极简单按钮） ==================== */}
        {mainTab === 'director' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-pack-cards two-col">
                <button
                  type="button"
                  className={`gnm-pack-card ${packType === 'ab-arena' ? 'active' : ''}`}
                  onClick={() => setPackType('ab-arena')}
                >
                  <div className="gnm-pack-card-title">🔍 A/B 效果擂台</div>
                  <div className="gnm-pack-card-desc">同屏对比普通 vs 3D 锁定</div>
                </button>
                <button
                  type="button"
                  className={`gnm-pack-card ${packType === 'xhs-4shot' ? 'active' : ''}`}
                  onClick={() => setPackType('xhs-4shot')}
                >
                  <div className="gnm-pack-card-title">📸 电影感 4 连拍</div>
                  <div className="gnm-pack-card-desc">正脸 / 侧颜 / 回眸 / 大笑</div>
                </button>
              </div>

              {packType === 'ab-arena' && (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>选择拍摄姿态</span>
                  </div>
                  <div className="gnm-script-grid-2x2">
                    {AB_POSE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`gnm-script-card-compact ${selectedAbPresetId === p.id ? 'active' : ''}`}
                        onClick={() => handleSelectAbPreset(p.id)}
                      >
                        <span className="gnm-script-card-title">{p.shotTitle}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 唯一醒目主按钮（本地 3D 离线引擎就绪即可 0 GPU 开拍） */}
              <button
                type="button"
                className="gnm-btn primary gnm-cta-hero"
                disabled={!persona || (!isOnline && !canRunDirectorOffline) || runningPack}
                onClick={handleRunStudioPack}
                data-testid="director-run-pack-btn"
              >
                {runningPack
                  ? packType === 'ab-arena'
                    ? '正在生成 A/B 对比图 (~25s)…'
                    : '正在 3D 锁定连拍 4 张 (~45s)…'
                  : `✨ 为「${persona?.name || '角色'}」一键开拍`}
              </button>
              {!isOnline && !canRunDirectorOffline && (
                <div className="gnm-remote-only-tip">
                  需先拉取本地 3D 离线资产或连接远程 L4，
                  <button
                    type="button"
                    className="gnm-text-link"
                    onClick={() => setOfflineAssetsModalOpen(true)}
                  >
                    打开离线 3D 资产中心 →
                  </button>
                </div>
              )}

              {/* 高级配置（默认折叠） */}
              <button
                type="button"
                className="gnm-advanced-toggle"
                onClick={() => setShowDirectorAdv((v) => !v)}
              >
                <span>高级配置（场景穿搭 / 角度微调 / 画幅）</span>
                <span>{showDirectorAdv ? '收起 ▲' : '展开 ▼'}</span>
              </button>

              {showDirectorAdv && (
                <div className="gnm-advanced-panel">
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>场景与穿搭</span>
                    </div>
                    <div className="gnm-chip-row">
                      {SCENE_PRESETS.map((sc) => (
                        <button
                          key={sc.label}
                          type="button"
                          className={`gnm-chip ${sceneNote === sc.text ? 'active' : ''}`}
                          onClick={() => setSceneNote(sc.text)}
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      className="gnm-textarea"
                      value={sceneNote}
                      onChange={(e) => setSceneNote(e.target.value)}
                    />
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>输出画幅</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={aspectRatio}
                      onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                    >
                      <option value="3:4">3:4 竖版</option>
                      <option value="9:16">9:16 满屏</option>
                      <option value="1:1">1:1 方形</option>
                    </select>
                  </div>

                  {packType === 'ab-arena' && (
                    <>
                      <div className="gnm-field">
                        <div className="gnm-field-label">
                          <span>左右转头</span>
                          <span>{customYaw}°</span>
                        </div>
                        <input
                          type="range"
                          min={-55}
                          max={55}
                          value={customYaw}
                          onChange={(e) => setCustomYaw(Number(e.target.value))}
                        />
                      </div>
                      <div className="gnm-field">
                        <div className="gnm-field-label">
                          <span>仰俯角</span>
                          <span>{customPitch}°</span>
                        </div>
                        <input
                          type="range"
                          min={-25}
                          max={25}
                          value={customPitch}
                          onChange={(e) => setCustomPitch(Number(e.target.value))}
                        />
                      </div>
                      <div className="gnm-field">
                        <div className="gnm-field-label">
                          <span>微表情</span>
                        </div>
                        <select
                          className="gnm-select"
                          value={customExpr}
                          onChange={(e) => setCustomExpr(e.target.value)}
                        >
                          {EXPRESSION_LABELS.map((ex) => (
                            <option key={ex.key} value={ex.key}>
                              {ex.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 右侧成片舞台 */}
            <div className="gnm-sticky-stage">
              {activePack ? (
                <div className="gnm-card gnm-control-stack">
                  <div className="gnm-card-header">
                    <div>
                      <div className="gnm-card-title">
                        {activePack.personaName} · {activePack.packTitle}
                      </div>
                      <div className="gnm-card-sub">
                        耗时 {activePack.timingSec}s ·{' '}
                        <button
                          type="button"
                          className="gnm-text-link"
                          onClick={() => setShowMoldPreview((v) => !v)}
                        >
                          {showMoldPreview ? '隐藏底层 3D 模具' : '查看底层 3D 模具'}
                        </button>
                      </div>
                    </div>

                    {activePack.savedShootId ? (
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        onClick={() => onNavigateWorkspace('photo-shoot')}
                      >
                        ✓ 已存入 · 去场景写真 →
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={savingShoot}
                        onClick={() => handleSavePackToPhotoShoot(activePack)}
                      >
                        {savingShoot ? '存入中…' : '✨ 存入场景写真'}
                      </button>
                    )}
                  </div>

                  {activePack.packType === 'ab-arena' && activePack.shots[0] ? (
                    <div className="gnm-ab-stage">
                      <div className="gnm-ab-card">
                        <div className="gnm-media-caption">
                          <span>普通纯文字生图</span>
                        </div>
                        <img
                          src={activePack.shots[0].baselineImageUrl || activePack.sourceImageUrl}
                          alt="普通纯文字生图"
                        />
                      </div>
                      <div className="gnm-ab-card winner">
                        <div className="gnm-media-caption">
                          <span style={{ fontWeight: 600 }}>3D 骨相锁定生图</span>
                          <span className="gnm-winner-pill">精准锁角</span>
                        </div>
                        <img
                          src={activePack.shots[0].guidedImageUrl}
                          alt="3D 骨相锁定生图"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="gnm-four-grid">
                      {activePack.shots.map((s) => (
                        <div key={s.id} className="gnm-media-card">
                          <img src={s.guidedImageUrl} alt={s.shotTitle} />
                          <div className="gnm-media-caption">
                            <span style={{ fontWeight: 600 }}>{s.shotTitle}</span>
                            <a
                              href={s.guidedImageUrl}
                              download={`${activePack.personaName}-${s.shotTitle}.png`}
                            >
                              下载
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {showMoldPreview && (
                    <div className="gnm-mold-strip">
                      <img
                        className="gnm-mold-thumb"
                        src={activePack.sourceImageUrl}
                        alt="原锁脸母版"
                      />
                      {activePack.shots.map((s) => (
                        <img
                          key={s.id}
                          className="gnm-mold-thumb"
                          src={s.clayUrl}
                          alt={s.shotTitle}
                        />
                      ))}
                    </div>
                  )}

                  {personaPacks.length > 1 && (
                    <div className="gnm-history-strip">
                      {personaPacks.slice(0, 5).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className={`gnm-history-pill ${activePack.id === p.id ? 'active' : ''}`}
                          onClick={() => setActivePack(p)}
                        >
                          {p.shots[0]?.guidedImageUrl && (
                            <img src={p.shots[0].guidedImageUrl} alt={p.packTitle} />
                          )}
                          <span>{p.packTitle}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="gnm-empty-box">
                  点击左侧 <strong>「✨ 为「{persona?.name || '角色'}」一键开拍」</strong>，立即查看普通生图与 3D 骨相锁定生图的直观对比，或一键出 4 连拍。
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2：爆款神态复刻（极简单按钮） ==================== */}
        {mainTab === 'pose-steal' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-sub">
                从内置姿势库直选动作（0 GPU 直出），或上传任意爆款人像图提取角度与微表情，100% 保留「{persona?.name || '当前角色'}」本人长相。
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="gnm-btn"
                  style={{ flex: 1, minHeight: 44, whiteSpace: 'nowrap' }}
                  data-testid="gnm-steal-pose-picker-btn"
                  onClick={() => setStealPosePickerOpen(true)}
                >
                  {stealSelectedPose ? '🤸 更换内置姿势' : '🤸 从姿势库直选'}
                </button>
                <label className="gnm-btn" style={{ flex: 1, minHeight: 44, whiteSpace: 'nowrap' }}>
                  {stealRefDataUrl && !stealSelectedPose ? '更换爆款参考图' : '📤 上传爆款图'}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setStealSelectedPose(null);
                      setStealRefDataUrl(await fileToDataUrl(f));
                      setErrorMsg(null);
                    }}
                  />
                </label>
              </div>

              {(stealSelectedPose || stealRefDataUrl) && (
                <div className={`gnm-media-card ${stealSelectedPose ? 'is-pose-preview' : ''}`}>
                  <div className="gnm-media-caption">
                    <span>
                      {stealSelectedPose
                        ? `已选姿势：${stealSelectedPose.title}`
                        : '已上传爆款参考图'}
                    </span>
                    <button
                      type="button"
                      className="gnm-text-link"
                      data-testid="gnm-steal-clear-ref-btn"
                      onClick={() => {
                        setStealSelectedPose(null);
                        setStealRefDataUrl('');
                      }}
                    >
                      清除
                    </button>
                  </div>
                  <img
                    src={stealSelectedPose ? stealSelectedPose.imageUrl : stealRefDataUrl}
                    alt={stealSelectedPose ? stealSelectedPose.title : '爆款参考图预览'}
                    style={{ maxHeight: 220, objectFit: 'contain' }}
                  />
                </div>
              )}

              {/* 唯一醒目主按钮（选姿势库 0 GPU 直出；上传爆款人像图需在线 L4 算力） */}
              <button
                type="button"
                className="gnm-btn primary gnm-cta-hero"
                disabled={
                  !persona ||
                  (!stealSelectedPose && !stealRefDataUrl) ||
                  (!stealSelectedPose && !isOnline) ||
                  runningSteal
                }
                onClick={handleRunPoseSteal}
              >
                {runningSteal
                  ? stealSelectedPose
                    ? '正在按姿势库出片 (~25s)…'
                    : '正在复刻爆款神态 (~25s)…'
                  : stealSelectedPose
                    ? `✨ 按「${stealSelectedPose.title}」为「${persona?.name || '角色'}」出片`
                    : `🔥 一键复刻给「${persona?.name || '角色'}」`}
              </button>
              {!isOnline && !stealSelectedPose && (
                <div className="gnm-remote-only-tip">
                  爆款真人图 3D 反推需连接远程 L4 算力（点击上方「从姿势库直选」可免 L4 直接出片），
                  <button
                    type="button"
                    className="gnm-text-link"
                    onClick={() => setOfflineAssetsModalOpen(true)}
                  >
                    去连接 L4 →
                  </button>
                </div>
              )}

              {/* 高级配置（默认折叠） */}
              <button
                type="button"
                className="gnm-advanced-toggle"
                onClick={() => setShowStealAdv((v) => !v)}
              >
                <span>高级配置（自定义背景 / 复刻强度 / 画幅）</span>
                <span>{showStealAdv ? '收起 ▲' : '展开 ▼'}</span>
              </button>

              {showStealAdv && (
                <div className="gnm-advanced-panel">
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>拍摄场景与穿搭</span>
                    </div>
                    <div className="gnm-chip-row">
                      {SCENE_PRESETS.map((sc) => (
                        <button
                          key={sc.label}
                          type="button"
                          className={`gnm-chip ${stealSceneNote === sc.text ? 'active' : ''}`}
                          onClick={() => setStealSceneNote(sc.text)}
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      className="gnm-textarea"
                      value={stealSceneNote}
                      onChange={(e) => setStealSceneNote(e.target.value)}
                    />
                  </div>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>神态复刻强度</span>
                      <span>{Math.round(stealExprScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.3}
                      step={0.05}
                      value={stealExprScale}
                      onChange={(e) => setStealExprScale(Number(e.target.value))}
                    />
                  </div>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>输出画幅</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={stealRatio}
                      onChange={(e) => setStealRatio(e.target.value as AspectRatio)}
                    >
                      <option value="3:4">3:4</option>
                      <option value="9:16">9:16</option>
                      <option value="1:1">1:1</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="gnm-sticky-stage">
              {activeSteal ? (
                <div className="gnm-card gnm-control-stack">
                  <div className="gnm-card-header">
                    <div>
                      <div className="gnm-card-title">
                        {activeSteal.personaName} · 爆款神态复刻
                      </div>
                      <div className="gnm-card-sub">
                        {activeSteal.stolenTags.slice(0, 3).join(' · ')} ·{' '}
                        <button
                          type="button"
                          className="gnm-text-link"
                          onClick={() => setShowStealMold((v) => !v)}
                        >
                          {showStealMold ? '隐藏 3D 模具' : '查看 3D 模具'}
                        </button>
                      </div>
                    </div>

                    {activeSteal.savedShootId ? (
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        onClick={() => onNavigateWorkspace('photo-shoot')}
                      >
                        ✓ 已存入 · 去场景写真 →
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={savingSteal}
                        onClick={() => handleSaveStealToPhotoShoot(activeSteal)}
                      >
                        {savingSteal ? '存入中…' : '✨ 存入场景写真'}
                      </button>
                    )}
                  </div>

                  <div className="gnm-ab-stage">
                    <div className="gnm-ab-card">
                      <div className="gnm-media-caption">爆款参考图</div>
                      <img src={activeSteal.referenceImageUrl} alt="爆款参考原图" />
                    </div>
                    <div className="gnm-ab-card winner">
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>{activeSteal.personaName} · 复刻大片</span>
                        <a
                          href={activeSteal.resultImageUrl}
                          download={`${activeSteal.personaName}-爆款复刻.png`}
                        >
                          下载
                        </a>
                      </div>
                      <img src={activeSteal.resultImageUrl} alt="复刻成品" />
                    </div>
                  </div>

                  {showStealMold && (
                    <div className="gnm-mold-strip">
                      <img className="gnm-mold-thumb" src={activeSteal.clayUrl} alt="3D 素模" />
                      <img className="gnm-mold-thumb" src={activeSteal.depthUrl} alt="深度图" />
                    </div>
                  )}
                </div>
              ) : (
                <div className="gnm-empty-box">
                  {stealSelectedPose
                    ? `已选内置姿势「${stealSelectedPose.title}」，直接点击左侧按钮即可免连远程 L4 为「${persona?.name || '当前角色'}」按此姿势出片。`
                    : `点击左侧「从姿势库直选」（免 L4 算力），或上传任意小红书/抖音爆款人像图，一键复刻动作与微表情到「${persona?.name || '当前角色'}」脸上。`}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 3：3D 捏骨选角室（极简单按钮） ==================== */}
        {mainTab === 'casting' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-pack-cards two-col">
                <button
                  type="button"
                  className={`gnm-pack-card ${castingMode === 'blend' ? 'active' : ''}`}
                  onClick={() => setCastingMode('blend')}
                >
                  <div className="gnm-pack-card-title">双角色 3D 融脸</div>
                  <div className="gnm-pack-card-desc">合成两位角色的新面孔</div>
                </button>
                <button
                  type="button"
                  className={`gnm-pack-card ${castingMode === 'random' ? 'active' : ''}`}
                  onClick={() => setCastingMode('random')}
                >
                  <div className="gnm-pack-card-title">原创防撞脸新 IP</div>
                  <div className="gnm-pack-card-desc">随机生成全新 3D 骨相</div>
                </button>
              </div>

              {castingMode === 'blend' ? (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>选择融合对象（与「{persona?.name || '当前角色'}」融合）</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={personaBId}
                    onChange={(e) => setPersonaBId(e.target.value)}
                    disabled={otherPersonas.length === 0}
                  >
                    {otherPersonas.length === 0 ? (
                      <option value="">请先创建第二位数字人</option>
                    ) : (
                      otherPersonas.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ) : (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>性别与族群</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <select
                      className="gnm-select"
                      value={randomGender}
                      onChange={(e) => setRandomGender(e.target.value)}
                    >
                      {GENDER_OPTIONS.map((g) => (
                        <option key={g.key} value={g.key}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                    <select
                      className="gnm-select"
                      value={randomEthnicity}
                      onChange={(e) => setRandomEthnicity(e.target.value)}
                    >
                      {ETHNICITY_OPTIONS.map((et) => (
                        <option key={et.key} value={et.key}>
                          {et.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* 唯一醒目主按钮 */}
              <button
                type="button"
                className="gnm-btn primary gnm-cta-hero"
                disabled={
                  !isOnline ||
                  runningCasting ||
                  (castingMode === 'blend' && otherPersonas.length === 0)
                }
                onClick={handleRunCasting}
              >
                {runningCasting
                  ? '正在构骨并生成 3:4 定妆照 (~25s)…'
                  : castingMode === 'blend'
                    ? '✨ 一键生成 3D 融合定妆照'
                    : '🎲 抽一张原创防撞脸新面孔'}
              </button>
              {!isOnline && (
                <div className="gnm-remote-only-tip">
                  3D 捏骨选角需临时连接远程 L4 算力，
                  <button
                    type="button"
                    className="gnm-text-link"
                    onClick={() => setOfflineAssetsModalOpen(true)}
                  >
                    去连接 L4 →
                  </button>
                </div>
              )}

              {/* 高级配置（默认折叠） */}
              <button
                type="button"
                className="gnm-advanced-toggle"
                onClick={() => setShowCastingAdv((v) => !v)}
              >
                <span>高级配置（融合比例 / 发型气质补充）</span>
                <span>{showCastingAdv ? '收起 ▲' : '展开 ▼'}</span>
              </button>

              {showCastingAdv && (
                <div className="gnm-advanced-panel">
                  {castingMode === 'blend' && (
                    <div className="gnm-field">
                      <div className="gnm-field-label">
                        <span>头骨融合比例</span>
                        <span>
                          当前 {Math.round((1 - blendWeight) * 100)}% / 对象{' '}
                          {Math.round(blendWeight * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={0.9}
                        step={0.05}
                        value={blendWeight}
                        onChange={(e) => setBlendWeight(Number(e.target.value))}
                      />
                    </div>
                  )}
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>发型与妆容补充（可选）</span>
                    </div>
                    <input
                      className="gnm-input"
                      value={castingExtraNote}
                      onChange={(e) => setCastingExtraNote(e.target.value)}
                      placeholder="例如：黑茶色锁骨微卷发、清透淡妆"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="gnm-sticky-stage">
              {activeCasting ? (
                <div className="gnm-card gnm-control-stack">
                  <div className="gnm-card-header">
                    <div>
                      <div className="gnm-card-title">
                        {activeCasting.mode === 'blend'
                          ? `${activeCasting.personaNameA} × ${activeCasting.personaNameB} 3D 融合面孔`
                          : `原创防撞脸新面孔 #${activeCasting.randomSpec?.seed}`}
                      </div>
                      <div className="gnm-card-sub">
                        3:4 影棚锁脸标准 ·{' '}
                        {activeCasting.objUrl && (
                          <a
                            className="gnm-text-link"
                            href={activeCasting.objUrl}
                            download={`${activeCasting.id}-head.obj`}
                          >
                            下载 3D 骨相模型
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="gnm-casting-stage">
                    <div className="gnm-media-card">
                      <img src={activeCasting.portraitImageUrl} alt="3:4 真人定妆照" />
                    </div>

                    <div className="gnm-control-stack">
                      {activeCasting.appliedPersonaId ? (
                        <div className="gnm-action-bar">
                          <span className="gnm-success-pill">
                            ✓ 已创建/更新「{activeCasting.appliedPersonaName}」
                          </span>
                          <button
                            type="button"
                            className="gnm-btn primary small"
                            onClick={() => onNavigateWorkspace('persona')}
                          >
                            去定妆锚点 →
                          </button>
                        </div>
                      ) : (
                        <>
                          <input
                            className="gnm-input"
                            value={newPersonaName}
                            onChange={(e) => setNewPersonaName(e.target.value)}
                            placeholder="给新数字人起个名字（留空自动命名）"
                          />
                          <button
                            type="button"
                            className="gnm-btn primary gnm-cta-hero"
                            disabled={applyingCasting}
                            onClick={() => handleApplyCasting('create_new')}
                          >
                            {applyingCasting ? '创建中…' : '✨ 一键创建为新数字人'}
                          </button>
                          {persona && (
                            <button
                              type="button"
                              className="gnm-text-link"
                              style={{ alignSelf: 'flex-start' }}
                              disabled={applyingCasting}
                              onClick={() => handleApplyCasting('replace_current')}
                            >
                              或设为「{persona.name}」的新锁脸母版
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="gnm-empty-box">
                  点击左侧按钮，一键生成 3:4 高清真人锁脸定妆照与专属 3D 骨相档案，满意后可直接创建为全新数字人。
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <PosePickerModal
        open={stealPosePickerOpen}
        scope="gnm-lab"
        title="为 3D 导演棚选择姿势"
        subtitle="选中白底无脸 3D 灰模姿势后，免连接远程 L4 即可保留角色锁脸五官一键出片"
        selectedPoseId={stealSelectedPose?.id}
        onSelect={(pose) => {
          setStealSelectedPose(pose);
          setStealRefDataUrl('');
          setErrorMsg(null);
        }}
        onClear={() => setStealSelectedPose(null)}
        onClose={() => setStealPosePickerOpen(false)}
      />

      <StickerOfflineAssetsModal
        open={offlineAssetsModalOpen}
        personaId={persona?.id}
        personaName={persona?.name}
        health={overview?.health || null}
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
