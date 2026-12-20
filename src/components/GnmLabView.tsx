import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type { AspectRatio, IpPhotoShootEntity, PersonaEntity } from '../types.js';
import type {
  GnmLabOverviewResponse,
  GnmPoseAnalysisRecord,
  GnmPoseStealRecord,
  GnmStudioCastingRecord,
  GnmStudioPackRecord,
  GnmStudioPackType,
  GnmVideoTransferRecord,
} from '../types/gnmLab.js';
import type { IpWorkspaceMode } from './IpHomeView.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import '../styles/gnmLab.css';

type MainStudioTab = 'director' | 'pose-steal' | 'casting';
type FrontierToolTab = 'video' | 'pose' | 'config';

interface GnmLabViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onShootUpserted: (shoot: IpPhotoShootEntity) => void;
  onPersonaUpserted: (persona: PersonaEntity, select?: boolean) => void;
  onNavigateWorkspace: (mode: IpWorkspaceMode) => void;
  onNotify: (msg: string) => void;
}

const AB_POSE_PRESETS = [
  {
    id: 'right-smile',
    shotTitle: '右侧颜 35° + 露齿大笑',
    poseSummary: '右转 35° · 露齿甜笑',
    yawDeg: 35,
    pitchDeg: -5,
    rollDeg: 0,
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 1.0,
  },
  {
    id: 'left-wink',
    shotTitle: '左侧颜 -30° + 俏皮 Wink',
    poseSummary: '左转 30° · 俏皮眨眼',
    yawDeg: -30,
    pitchDeg: 10,
    rollDeg: -6,
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 1.0,
  },
  {
    id: 'lookback-45',
    shotTitle: '45° 街角回眸浅笑',
    poseSummary: '右转 45° · 电影回眸',
    yawDeg: 45,
    pitchDeg: -3,
    rollDeg: 4,
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.9,
  },
  {
    id: 'pucker-tilt',
    shotTitle: '歪头嘟嘴卖萌特写',
    poseSummary: '左转 18° · 歪头嘟嘴',
    yawDeg: -18,
    pitchDeg: 6,
    rollDeg: 8,
    expressionPreset: 'PUCKER',
    expressionIntensity: 1.0,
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
}) => {
  const [mainTab, setMainTab] = useState<MainStudioTab>('director');
  const [overview, setOverview] = useState<GnmLabOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Collapsible Frontier Lab drawer (Video Transfer / Pose Checkup / Config)
  const [showFrontierDrawer, setShowFrontierDrawer] = useState(false);
  const [frontierTab, setFrontierTab] = useState<FrontierToolTab>('video');
  const [workerUrlDraft, setWorkerUrlDraft] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);

  // ===== Product 1: 多机位 & 情绪特写棚 =====
  const [packType, setPackType] = useState<GnmStudioPackType>('ab-arena');
  const [selectedAbPresetId, setSelectedAbPresetId] = useState(AB_POSE_PRESETS[0]!.id);
  const [showFineTunePose, setShowFineTunePose] = useState(false);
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

  // ===== Product C: 爆款图偷机位 & 偷表情 =====
  const [stealRefDataUrl, setStealRefDataUrl] = useState('');
  const [stealSceneNote, setStealSceneNote] = useState(SCENE_PRESETS[0]!.text);
  const [stealRatio, setStealRatio] = useState<AspectRatio>('3:4');
  const [stealExprScale, setStealExprScale] = useState(1.0);
  const [runningSteal, setRunningSteal] = useState(false);
  const [poseSteals, setPoseSteals] = useState<GnmPoseStealRecord[]>([]);
  const [activeSteal, setActiveSteal] = useState<GnmPoseStealRecord | null>(null);
  const [showStealMold, setShowStealMold] = useState(false);
  const [savingSteal, setSavingSteal] = useState(false);

  // ===== Product 2: 3D 捏骨选角室 =====
  const [castingMode, setCastingMode] = useState<'blend' | 'random'>('blend');
  const [personaBId, setPersonaBId] = useState('');
  const [blendWeight, setBlendWeight] = useState(0.5);
  const [randomGender, setRandomGender] = useState('FEMALE');
  const [randomEthnicity, setRandomEthnicity] = useState('ASIAN');
  const [randomSeed, setRandomSeed] = useState(() => Math.floor(Math.random() * 90000) + 1000);
  const [castingExtraNote, setCastingExtraNote] = useState('');
  const [runningCasting, setRunningCasting] = useState(false);
  const [activeCasting, setActiveCasting] = useState<GnmStudioCastingRecord | null>(null);
  const [newPersonaName, setNewPersonaName] = useState('');
  const [applyingCasting, setApplyingCasting] = useState(false);

  // ===== Frontier Tool: Video Transfer & Pose Checkup =====
  const [videoUseTargetPersona, setVideoUseTargetPersona] = useState(true);
  const [sampleVideoId, setSampleVideoId] = useState('video/set_01/clip_01.mp4');
  const [uploadedVideoDataUrl, setUploadedVideoDataUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState('');
  const [videoMaxFrames, setVideoMaxFrames] = useState(24);
  const [trackingVideo, setTrackingVideo] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState<GnmVideoTransferRecord | null>(null);

  const [analyzingPose, setAnalyzingPose] = useState(false);
  const [poseMaxImages, setPoseMaxImages] = useState(6);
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
      setPoseSteals(prodData.poseSteals);
      setWorkerUrlDraft((prev) => prev || data.health.baseUrl || '');
      setActivePack((prev) => prev || data.studioPacks[0] || null);
      setActiveSteal((prev) => prev || prodData.poseSteals[0] || null);
      setActiveCasting((prev) => prev || data.studioCastings[0] || null);
      setActiveTransfer((prev) => prev || data.videoTransfers[0] || null);
      setActivePoseAnalysis((prev) => prev || data.poseAnalyses[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 3D 导演棚状态失败');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!personaBId && personas.length >= 2) {
      const other = personas.find((p) => p.id !== persona?.id);
      if (other) setPersonaBId(other.id);
    }
  }, [persona?.id, personaBId, personas]);

  const isOnline = Boolean(overview?.health.reachable);

  const activeIdentityCached = useMemo(() => {
    if (!persona || !overview) return false;
    return Boolean(overview.identities[persona.id]?.hasIdentityVector);
  }, [overview, persona]);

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
                shotTitle: showFineTunePose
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
      onNotify(`「${pack.packTitle}」出片完成（${pack.shots.length} 镜 · ${pack.timingSec}s）`);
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
      onNotify(`已存入「${pack.personaName}」的场景写真，可直接去图文工坊发帖`);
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
    if (!stealRefDataUrl) {
      setErrorMsg('请先上传一张爆款人像参考图');
      return;
    }
    setRunningSteal(true);
    setErrorMsg(null);
    try {
      const { steal } = await api.runGnmPoseSteal({
        personaId: persona.id,
        referenceImageDataUrl: stealRefDataUrl,
        sceneNote: stealSceneNote,
        aspectRatio: stealRatio,
        expressionScale: stealExprScale,
      });
      setActiveSteal(steal);
      setPoseSteals((prev) => [steal, ...prev].slice(0, 16));
      onNotify(`已将爆款神态复刻到「${steal.personaName}」（0 串脸 · ${steal.timingSec}s）`);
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

  const handleRunCasting = async (overrideSeed?: number) => {
    if (castingMode === 'blend' && (!persona || !personaBId)) {
      setErrorMsg('请选择两位数字人进行 3D 骨相融合');
      return;
    }
    setRunningCasting(true);
    setErrorMsg(null);
    try {
      const seedToUse = overrideSeed ?? randomSeed;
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
      setErrorMsg(err instanceof Error ? err.message : '生成 3D 选角定妆照失败');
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
        targetPersonaId: videoUseTargetPersona && activeIdentityCached ? persona?.id : undefined,
        sampleVideoId: uploadedVideoDataUrl ? undefined : sampleVideoId,
        videoDataUrl: uploadedVideoDataUrl || undefined,
        sourceLabel: uploadedVideoDataUrl ? `本地视频：${uploadedVideoName}` : sampleVideoId,
        maxFrames: videoMaxFrames,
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
      const { analysis } = await api.analyzeGnmPose({
        personaId: persona.id,
        maxImages: poseMaxImages,
      });
      setActivePoseAnalysis(analysis);
      onNotify(`已完成 ${analysis.items.length} 张图的 3D 机位与神态体检`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 机位体检失败');
    } finally {
      setAnalyzingPose(false);
    }
  };

  const sampleVideos = overview?.health.presets?.sampleVideos || [
    { id: 'video/set_01/clip_01.mp4', label: '官方示例视频 1（自然表情说话）' },
    { id: 'video/set_02/clip_01.mp4', label: '官方示例视频 2（转头与微表情）' },
    { id: 'video/set_03/clip_01.mp4', label: '官方示例视频 3（丰富情绪变化）' },
  ];

  return (
    <section className="gnm-lab-shell" data-testid="gnm-lab-view">
      {/* 极简顶部栏：角色切换 + 一眼看清的算力状态 + 前沿工具抽屉 */}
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
              <span className="gnm-lab-badge">BETA</span>
            </div>
            <div className="gnm-card-sub">
              用 3D 骨相替身控死大侧脸角度与微表情 · 成片一键存入「场景写真」或「锁脸母版」
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            className={`gnm-lab-status-pill ${isOnline ? 'online' : 'offline'}`}
            title={overview?.health.baseUrl || ''}
          >
            <span className="gnm-lab-dot" />
            {loadingOverview
              ? '检测 3D 算力…'
              : isOnline
                ? `3D 算力就绪 · ${overview?.health.gpu || 'GPU'}`
                : '3D 算力离线'}
          </div>
          <button
            type="button"
            className={`gnm-btn small ${showFrontierDrawer ? 'primary' : ''}`}
            onClick={() => setShowFrontierDrawer((v) => !v)}
          >
            {showFrontierDrawer ? '收起前沿工具' : '更多前沿实验 / 配置'}
          </button>
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        {/* 可折叠的前沿实验工具抽屉（不干扰创作者主舞台） */}
        {showFrontierDrawer && (
          <div className="gnm-card">
            <div className="gnm-card-header">
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'video' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('video')}
                >
                  真人表演迁移（OpenXR 68 维）
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'pose' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('pose')}
                >
                  图库 3D 机位批量体检
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${frontierTab === 'config' ? 'active' : ''}`}
                  onClick={() => setFrontierTab('config')}
                >
                  Colab 算力隧道配置
                </button>
              </div>
              <button
                type="button"
                className="gnm-btn small"
                onClick={() => void loadOverview()}
                disabled={loadingOverview}
              >
                刷新状态
              </button>
            </div>

            {frontierTab === 'config' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  className="gnm-input"
                  value={workerUrlDraft}
                  onChange={(e) => setWorkerUrlDraft(e.target.value)}
                  placeholder="https://xxxx.trycloudflare.com"
                />
                <button
                  type="button"
                  className="gnm-btn primary"
                  onClick={handleSaveWorkerUrl}
                  disabled={savingUrl}
                >
                  {savingUrl ? '检测中…' : '保存并检测'}
                </button>
              </div>
            )}

            {frontierTab === 'video' && (
              <div className="gnm-split-grid">
                <div className="gnm-control-stack">
                  <div className="gnm-card-sub">
                    从真人视频逐帧提取 68 维 OpenXR 微表情并驱动角色 3D 骨相（适合未来 3D 实时直播或深度控视频管线）
                  </div>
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
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={videoUseTargetPersona}
                        onChange={(e) => setVideoUseTargetPersona(e.target.checked)}
                      />
                      驱动「{persona?.name || '当前角色'}」3D 骨相
                    </label>
                    <select
                      className="gnm-select"
                      style={{ width: 110 }}
                      value={videoMaxFrames}
                      onChange={(e) => setVideoMaxFrames(Number(e.target.value))}
                    >
                      <option value={18}>18 帧</option>
                      <option value={24}>24 帧</option>
                      <option value={36}>36 帧</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="gnm-btn primary"
                    disabled={!isOnline || trackingVideo}
                    onClick={handleTrackVideo}
                  >
                    {trackingVideo ? '提取 68 维表情与渲染中…' : '运行视频演技迁移'}
                  </button>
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
                        <span>
                          {activeTransfer.targetPersonaName} · {activeTransfer.frameCount} 帧
                        </span>
                        <a
                          href={activeTransfer.openxrJsonUrl}
                          download={`${activeTransfer.id}-openxr.json`}
                        >
                          下载 OpenXR 68 维 JSON
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="gnm-empty-box">运行后展示真人原视频 vs 3D 驱动对比动画。</div>
                  )}
                </div>
              </div>
            )}

            {frontierTab === 'pose' && (
              <div className="gnm-control-stack">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="gnm-select"
                    style={{ width: 110 }}
                    value={poseMaxImages}
                    onChange={(e) => setPoseMaxImages(Number(e.target.value))}
                  >
                    <option value={4}>最多 4 张</option>
                    <option value={6}>最多 6 张</option>
                  </select>
                  <button
                    type="button"
                    className="gnm-btn primary small"
                    disabled={!persona || !isOnline || analyzingPose}
                    onClick={handleAnalyzePose}
                  >
                    {analyzingPose ? '体检中…' : `一键体检「${persona?.name || '当前角色'}」图库角度`}
                  </button>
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
                          <div className="gnm-chip-row">
                            <span className="gnm-tag">
                              Yaw {item.poseDeg.yaw}° / Pitch {item.poseDeg.pitch}°
                            </span>
                            {(item.tags || []).slice(0, 2).map((t) => (
                              <span key={t} className="gnm-tag">
                                {t}
                              </span>
                            ))}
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

        {/* 三大核心创作者产品入口 */}
        <div className="gnm-tabs" role="tablist">
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'director' ? 'active' : ''}`}
            onClick={() => setMainTab('director')}
          >
            <span>📸 多机位 & 情绪特写棚</span>
            <span className="gnm-tab-sub">
              A/B 擂台 · 小红书 4 连拍 · 表情包 4 格
            </span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'pose-steal' ? 'active' : ''}`}
            onClick={() => setMainTab('pose-steal')}
          >
            <span>🔥 爆款图偷机位 & 偷表情</span>
            <span className="gnm-tab-sub">
              传任意小红书爆款图 → 剥离原脸 0 侵权复刻神态
            </span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${mainTab === 'casting' ? 'active' : ''}`}
            onClick={() => setMainTab('casting')}
          >
            <span>🧬 3D 捏骨选角室</span>
            <span className="gnm-tab-sub">
              双角色融脸 · 原创防撞脸新 IP（一键建数字人）
            </span>
          </button>
        </div>

        {/* ==================== 产品 1：多机位 & 情绪特写棚 ==================== */}
        {mainTab === 'director' && (
          <div className="gnm-control-stack">
            <div className="gnm-card gnm-control-stack">
              {/* Step 1: 选内容套餐 */}
              <div className="gnm-pack-cards">
                <button
                  type="button"
                  className={`gnm-pack-card ${packType === 'ab-arena' ? 'active' : ''}`}
                  onClick={() => setPackType('ab-arena')}
                >
                  <div className="gnm-pack-card-title">
                    <span>🔍 同屏 A/B 效果擂台</span>
                    <span className="gnm-tag">最直观</span>
                  </div>
                  <div className="gnm-pack-card-desc">
                    同一句提示词，同时出「普通纯文字」vs「3D 骨相锁定」2 张真人照，一眼看穿差距。
                  </div>
                </button>

                <button
                  type="button"
                  className={`gnm-pack-card ${packType === 'xhs-4shot' ? 'active' : ''}`}
                  onClick={() => setPackType('xhs-4shot')}
                >
                  <div className="gnm-pack-card-title">
                    <span>📸 小红书电影感 4 连拍</span>
                    <span className="gnm-tag">4 张成组</span>
                  </div>
                  <div className="gnm-pack-card-desc">
                    一次连拍正脸、右侧颜 32°、42° 街角回眸、微仰露齿大笑，全组锁脸不漂移。
                  </div>
                </button>

                <button
                  type="button"
                  className={`gnm-pack-card ${packType === 'emoji-4pack' ? 'active' : ''}`}
                  onClick={() => setPackType('emoji-4pack')}
                >
                  <div className="gnm-pack-card-title">
                    <span>😍 IP 粉丝表情包 4 格</span>
                    <span className="gnm-tag">高网感</span>
                  </div>
                  <div className="gnm-pack-card-desc">
                    一键生成 Wink 眨眼、露齿大笑、嘟嘴卖萌、惊喜挑眉 4 格生动特写。
                  </div>
                </button>
              </div>

              {/* 若选 A/B 擂台，选挑战姿势 */}
              {packType === 'ab-arena' && (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>选择高难度挑战机位 / 表情</span>
                    <button
                      type="button"
                      className="gnm-chip"
                      onClick={() => setShowFineTunePose((v) => !v)}
                    >
                      {showFineTunePose ? '收起精确微调' : '精确微调角度'}
                    </button>
                  </div>
                  <div className="gnm-chip-row">
                    {AB_POSE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`gnm-chip ${selectedAbPresetId === p.id && !showFineTunePose ? 'active' : ''}`}
                        onClick={() => {
                          setShowFineTunePose(false);
                          handleSelectAbPreset(p.id);
                        }}
                      >
                        {p.shotTitle}
                      </button>
                    ))}
                  </div>
                  {showFineTunePose && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: 10,
                        marginTop: 6,
                      }}
                    >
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
                          <span>表情</span>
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
                    </div>
                  )}
                </div>
              )}

              {/* 场景氛围 + 一键开拍 */}
              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>拍摄场景与穿搭氛围</span>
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
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="gnm-input"
                    style={{ flex: 1, minWidth: 240 }}
                    value={sceneNote}
                    onChange={(e) => setSceneNote(e.target.value)}
                    placeholder="描述你想拍的场景、光线和穿搭…"
                  />
                  <select
                    className="gnm-select"
                    style={{ width: 92 }}
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                  >
                    <option value="3:4">3:4 竖版</option>
                    <option value="9:16">9:16 满屏</option>
                    <option value="1:1">1:1 方形</option>
                  </select>
                  <button
                    type="button"
                    className="gnm-btn primary"
                    style={{ minWidth: 180 }}
                    disabled={!persona || !isOnline || runningPack}
                    onClick={handleRunStudioPack}
                  >
                    {runningPack
                      ? packType === 'ab-arena'
                        ? '正在同屏双出图 (~25s)…'
                        : '正在 3D 锁定连拍 4 张 (~45s)…'
                      : `✨ 为「${persona?.name || '角色'}」一键开拍`}
                  </button>
                </div>
                <div className="gnm-card-sub">
                  {activeIdentityCached
                    ? `「${persona?.name}」3D 骨相已缓存，点击直接出片（0 建档等待）`
                    : `首次拍摄将自动在后台静默提取「${persona?.name || '角色'}」3D 骨相（约 +3 秒），之后永久复用`}
                </div>
              </div>
            </div>

            {/* ===== 成片主舞台（只展示真人成片，3D 模具默认隐藏可展开） ===== */}
            {activePack ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      {activePack.personaName} · {activePack.packTitle}
                      <span className="gnm-tag">{activePack.timingSec}s</span>
                    </div>
                    <div className="gnm-card-sub">{activePack.sceneNote}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gnm-btn small"
                      onClick={() => setShowMoldPreview((v) => !v)}
                    >
                      {showMoldPreview ? '隐藏底层 3D 模具' : '查看底层 3D 引导模具'}
                    </button>

                    {activePack.savedShootId ? (
                      <>
                        <span className="gnm-success-pill">✓ 已存入场景写真</span>
                        <button
                          type="button"
                          className="gnm-btn primary small"
                          onClick={() => onNavigateWorkspace('photo-shoot')}
                        >
                          去「场景写真」查看 →
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={savingShoot}
                        onClick={() => handleSavePackToPhotoShoot(activePack)}
                      >
                        {savingShoot
                          ? '正在写入场景写真…'
                          : `✨ 一键存入「${activePack.personaName}」的场景写真`}
                      </button>
                    )}
                  </div>
                </div>

                {/* A/B 擂台专属对比视图 */}
                {activePack.packType === 'ab-arena' && activePack.shots[0] ? (
                  <div className="gnm-ab-stage">
                    <div className="gnm-ab-card">
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>对照组 · 普通纯文字生图</span>
                        <span className="gnm-tag">无 3D 引导</span>
                      </div>
                      <img
                        src={activePack.shots[0].baselineImageUrl || activePack.sourceImageUrl}
                        alt="普通纯文字生图"
                      />
                    </div>

                    <div className="gnm-ab-card winner">
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>实验组 · GNM 3D 骨相锁定生图</span>
                        <span className="gnm-winner-pill">
                          {activePack.shots[0].poseSummary}
                        </span>
                      </div>
                      <img
                        src={activePack.shots[0].guidedImageUrl}
                        alt="GNM 3D 骨相锁定生图"
                      />
                    </div>
                  </div>
                ) : (
                  /* 4 连拍 / 表情包 4 格成品画廊 */
                  <div className="gnm-four-grid">
                    {activePack.shots.map((s) => (
                      <div key={s.id} className="gnm-media-card">
                        <img src={s.guidedImageUrl} alt={s.shotTitle} />
                        <div className="gnm-media-caption">
                          <span style={{ fontWeight: 600 }}>{s.shotTitle}</span>
                          <a href={s.guidedImageUrl} download={`${activePack.personaName}-${s.shotTitle}.png`}>
                            下载
                          </a>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{s.poseSummary}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 可选展开：看看背后 GNM 3D 模具是如何按住角度的 */}
                {showMoldPreview && (
                  <div className="gnm-mold-strip">
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginRight: 6 }}>
                      幕后 3D 引导参考（锁脸母版 + 3D 模具）：
                    </div>
                    <img
                      className="gnm-mold-thumb"
                      src={activePack.sourceImageUrl}
                      alt="原锁脸母版"
                      title="原锁脸母版"
                    />
                    {activePack.shots.map((s) => (
                      <React.Fragment key={s.id}>
                        <img
                          className="gnm-mold-thumb"
                          src={s.clayUrl}
                          alt={`${s.shotTitle} 3D素模`}
                          title={`${s.shotTitle} · 3D 素模`}
                        />
                        <img
                          className="gnm-mold-thumb"
                          src={s.depthUrl}
                          alt={`${s.shotTitle} 深度图`}
                          title={`${s.shotTitle} · Depth 深度图`}
                        />
                      </React.Fragment>
                    ))}
                  </div>
                )}

                {/* 历史拍摄快速切换条 */}
                {overview && overview.studioPacks.length > 1 && (
                  <div className="gnm-history-strip">
                    {overview.studioPacks.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`gnm-history-pill ${activePack.id === p.id ? 'active' : ''}`}
                        onClick={() => setActivePack(p)}
                      >
                        {p.shots[0]?.guidedImageUrl && (
                          <img src={p.shots[0].guidedImageUrl} alt={p.packTitle} />
                        )}
                        <span>
                          {p.personaName} · {p.packTitle}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一个上方套餐，直接点 <strong>「✨ 一键开拍」</strong>，立刻看到普通纯文字生图与 GNM 3D 骨相锁定生图的直观差距，或一键产出 4 连拍并存回你的场景写真！
              </div>
            )}
          </div>
        )}

        {/* ==================== 产品 C：爆款图偷机位 & 偷表情 ==================== */}
        {mainTab === 'pose-steal' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-title">1. 上传任意爆款参考图</div>
              <div className="gnm-card-sub">
                GNM 只抽走参考图的「3D 头部转角 + 眼神 + 微表情」，彻底丢弃原博主五官，100% 保留「{persona?.name || '当前角色'}」的脸（0 串脸、0 肖像侵权）。
              </div>

              <label className="gnm-btn">
                {stealRefDataUrl ? '更换爆款参考图' : '📤 上传小红书 / 抖音爆款人像图'}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setStealRefDataUrl(await fileToDataUrl(f));
                    setErrorMsg(null);
                  }}
                />
              </label>

              {stealRefDataUrl && (
                <div className="gnm-media-card">
                  <img
                    src={stealRefDataUrl}
                    alt="爆款参考图预览"
                    style={{ maxHeight: 260, objectFit: 'contain' }}
                  />
                  <div className="gnm-media-caption">已上传爆款参考图（仅提取 3D 姿态与神态）</div>
                </div>
              )}

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>2. 拍摄场景与穿搭（自定义成片背景）</span>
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

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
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
                    <span>画幅</span>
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

              <button
                type="button"
                className="gnm-btn primary"
                disabled={!persona || !stealRefDataUrl || !isOnline || runningSteal}
                onClick={handleRunPoseSteal}
              >
                {runningSteal
                  ? '正在剥离原脸并复刻 3D 神态 (~25s)…'
                  : `🔥 一键复刻给「${persona?.name || '角色'}」`}
              </button>
            </div>

            <div className="gnm-card gnm-control-stack">
              {activeSteal ? (
                <>
                  <div className="gnm-card-header">
                    <div>
                      <div className="gnm-card-title">
                        爆款神态复刻成品 · {activeSteal.personaName}
                        <span className="gnm-tag">{activeSteal.timingSec}s</span>
                      </div>
                      <div className="gnm-chip-row" style={{ marginTop: 4 }}>
                        <span className="gnm-tag">
                          偷取姿态：Yaw {activeSteal.stolenPoseDeg.yaw}° / Pitch{' '}
                          {activeSteal.stolenPoseDeg.pitch}°
                        </span>
                        {activeSteal.stolenTags.map((t) => (
                          <span key={t} className="gnm-tag">
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="gnm-btn small"
                        onClick={() => setShowStealMold((v) => !v)}
                      >
                        {showStealMold ? '隐藏 3D 迁移模具' : '查看 3D 迁移模具'}
                      </button>
                      {activeSteal.savedShootId ? (
                        <button
                          type="button"
                          className="gnm-btn primary small"
                          onClick={() => onNavigateWorkspace('photo-shoot')}
                        >
                          已存入 · 去场景写真 →
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="gnm-btn primary small"
                          disabled={savingSteal}
                          onClick={() => handleSaveStealToPhotoShoot(activeSteal)}
                        >
                          {savingSteal ? '保存中…' : '✨ 存入场景写真'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="gnm-ab-stage">
                    <div className="gnm-ab-card">
                      <div className="gnm-media-caption">
                        <span>爆款参考原图（仅取机位与微表情）</span>
                      </div>
                      <img src={activeSteal.referenceImageUrl} alt="爆款参考原图" />
                    </div>
                    <div className="gnm-ab-card winner">
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>
                          {activeSteal.personaName} · 0 串脸同款神态大片
                        </span>
                        <a
                          href={activeSteal.resultImageUrl}
                          download={`${activeSteal.personaName}-爆款神态复刻.png`}
                        >
                          下载
                        </a>
                      </div>
                      <img src={activeSteal.resultImageUrl} alt="复刻成品" />
                    </div>
                  </div>

                  {showStealMold && (
                    <div className="gnm-mold-strip">
                      <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        已剥离原脸并套到「{activeSteal.personaName}」3D 头骨的模具：
                      </span>
                      <img className="gnm-mold-thumb" src={activeSteal.clayUrl} alt="3D 迁移素模" />
                      <img className="gnm-mold-thumb" src={activeSteal.depthUrl} alt="3D 深度图" />
                    </div>
                  )}

                  {poseSteals.length > 1 && (
                    <div className="gnm-history-strip">
                      {poseSteals.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`gnm-history-pill ${activeSteal.id === s.id ? 'active' : ''}`}
                          onClick={() => setActiveSteal(s)}
                        >
                          <img src={s.resultImageUrl} alt={s.personaName} />
                          <span>
                            {s.personaName} · Yaw {s.stolenPoseDeg.yaw}°
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="gnm-empty-box">
                  上传任意一张你刷到的小红书/抖音爆款人像图，点击左侧「🔥 一键复刻」，30 秒把爆款的角度与神态完整搬到你的数字人脸上，绝不串脸！
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== 产品 2：3D 捏骨选角室 ==================== */}
        {mainTab === 'casting' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-title">选择造脸方式</div>
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${castingMode === 'blend' ? 'active' : ''}`}
                  onClick={() => setCastingMode('blend')}
                >
                  双角色 3D 精准融脸
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${castingMode === 'random' ? 'active' : ''}`}
                  onClick={() => setCastingMode('random')}
                >
                  原创防撞脸 3D 新面孔
                </button>
              </div>

              {castingMode === 'blend' ? (
                <>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>角色 A（当前数字人）</span>
                    </div>
                    <div className="gnm-input" style={{ background: 'var(--bg-surface-soft)' }}>
                      {persona?.name || '请先在左上角选角色'}
                    </div>
                  </div>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>角色 B（融合对象）</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={personaBId}
                      onChange={(e) => setPersonaBId(e.target.value)}
                    >
                      {personas.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>3D 头骨融合比例</span>
                      <span>
                        A {Math.round((1 - blendWeight) * 100)}% / B {Math.round(blendWeight * 100)}%
                      </span>
                    </div>
                    <div className="gnm-chip-row">
                      {[
                        { label: '偏 A (7:3)', w: 0.3 },
                        { label: '均衡 (5:5)', w: 0.5 },
                        { label: '偏 B (3:7)', w: 0.7 },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          className={`gnm-chip ${Math.abs(blendWeight - opt.w) < 0.01 ? 'active' : ''}`}
                          onClick={() => setBlendWeight(opt.w)}
                        >
                          {opt.label}
                        </button>
                      ))}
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
                </>
              ) : (
                <>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>性别</span>
                    </div>
                    <div className="gnm-chip-row">
                      {GENDER_OPTIONS.map((g) => (
                        <button
                          key={g.key}
                          type="button"
                          className={`gnm-chip ${randomGender === g.key ? 'active' : ''}`}
                          onClick={() => setRandomGender(g.key)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>骨相统计族群</span>
                    </div>
                    <div className="gnm-chip-row">
                      {ETHNICITY_OPTIONS.map((et) => (
                        <button
                          key={et.key}
                          type="button"
                          className={`gnm-chip ${randomEthnicity === et.key ? 'active' : ''}`}
                          onClick={() => setRandomEthnicity(et.key)}
                        >
                          {et.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="gnm-card-sub">
                    每次点击都会从 3D 参数空间采样一张现实中不存在的全新原创头骨，天然规避撞脸侵权风险。
                  </div>
                </>
              )}

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>发型与气质补充（可选）</span>
                </div>
                <input
                  className="gnm-input"
                  value={castingExtraNote}
                  onChange={(e) => setCastingExtraNote(e.target.value)}
                  placeholder="例如：黑茶色锁骨微卷发、清透日常伪素颜妆"
                />
              </div>

              <button
                type="button"
                className="gnm-btn primary"
                disabled={!isOnline || runningCasting}
                onClick={() => {
                  if (castingMode === 'random') {
                    const nextSeed = Math.floor(Math.random() * 90000) + 1000;
                    setRandomSeed(nextSeed);
                    void handleRunCasting(nextSeed);
                  } else {
                    void handleRunCasting();
                  }
                }}
              >
                {runningCasting
                  ? '正在构骨并渲染 3:4 真人定妆照 (~25s)…'
                  : castingMode === 'blend'
                    ? '✨ 一键生成 3D 融合真人定妆照'
                    : '🎲 抽一张原创防撞脸 3:4 真人定妆照'}
              </button>
            </div>

            {/* 选角室主舞台：直接看 3:4 真人定妆照 + 一键落入数字人库 */}
            <div className="gnm-card gnm-control-stack">
              {activeCasting ? (
                <>
                  <div className="gnm-card-header">
                    <div>
                      <div className="gnm-card-title">
                        {activeCasting.mode === 'blend'
                          ? `${activeCasting.personaNameA} (${Math.round((1 - (activeCasting.blendWeight ?? 0.5)) * 100)}%) × ${activeCasting.personaNameB} (${Math.round((activeCasting.blendWeight ?? 0.5) * 100)}%)`
                          : `3D 原创防撞脸新面孔（#${activeCasting.randomSpec?.seed}）`}
                      </div>
                      <div className="gnm-card-sub">耗时 {activeCasting.timingSec}s · 3:4 影棚定妆标准</div>
                    </div>
                    {activeCasting.objUrl && (
                      <a
                        className="gnm-btn small"
                        href={activeCasting.objUrl}
                        download={`${activeCasting.id}-head.obj`}
                      >
                        下载 3D 骨相 .OBJ
                      </a>
                    )}
                  </div>

                  <div className="gnm-casting-stage">
                    <div className="gnm-media-card">
                      <img src={activeCasting.portraitImageUrl} alt="3:4 真人定妆照" />
                      <div className="gnm-media-caption">
                        <span style={{ fontWeight: 600 }}>3:4 真人锁脸定妆成品</span>
                        <a href={activeCasting.portraitImageUrl} download={`${activeCasting.id}.png`}>
                          下载原图
                        </a>
                      </div>
                    </div>

                    <div className="gnm-control-stack">
                      <div className="gnm-card" style={{ padding: 12 }}>
                        <div className="gnm-card-title" style={{ fontSize: 13 }}>
                          3D 骨相版权/结构证明卡
                        </div>
                        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                          <img
                            className="gnm-mold-thumb"
                            src={activeCasting.clayUrl}
                            alt="3D 骨相素模"
                          />
                          <img
                            className="gnm-mold-thumb"
                            src={activeCasting.depthUrl}
                            alt="3D 深度图"
                          />
                        </div>
                      </div>

                      {activeCasting.appliedPersonaId ? (
                        <div className="gnm-action-bar">
                          <span className="gnm-success-pill">
                            ✓ 已应用到数字人「{activeCasting.appliedPersonaName}」
                          </span>
                          <button
                            type="button"
                            className="gnm-btn primary small"
                            onClick={() => onNavigateWorkspace('persona')}
                          >
                            去「定妆锚点」继续完善 →
                          </button>
                        </div>
                      ) : (
                        <div className="gnm-control-stack">
                          <div className="gnm-field">
                            <div className="gnm-field-label">
                              <span>新建数字人名称（可选）</span>
                            </div>
                            <input
                              className="gnm-input"
                              value={newPersonaName}
                              onChange={(e) => setNewPersonaName(e.target.value)}
                              placeholder="留空则自动命名，如：林浅"
                            />
                          </div>
                          <button
                            type="button"
                            className="gnm-btn primary"
                            disabled={applyingCasting}
                            onClick={() => handleApplyCasting('create_new')}
                          >
                            {applyingCasting ? '写入中…' : '✨ 一键创建为全新数字人（自动锁脸）'}
                          </button>
                          {persona && (
                            <button
                              type="button"
                              className="gnm-btn"
                              disabled={applyingCasting}
                              onClick={() => handleApplyCasting('replace_current')}
                            >
                              设为「{persona.name}」的新 3:4 锁脸母版
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="gnm-empty-box">
                  点击左侧按钮，直接产出 3:4 高清真人锁脸定妆照 + 配套 3D 骨相 `.OBJ`，满意后可一键创建为全新数字人并开始拍片！
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
