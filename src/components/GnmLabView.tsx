import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type { AspectRatio, PersonaEntity } from '../types.js';
import type {
  GnmLabOverviewResponse,
  GnmPoseAnalysisRecord,
  GnmPriorRenderRecord,
  GnmVideoTransferRecord,
} from '../types/gnmLab.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import '../styles/gnmLab.css';

type GnmLabTab = 'director' | 'blend' | 'video' | 'pose';

interface GnmLabViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
}

const ANGLE_PRESETS = [
  { label: '正面 0°', yaw: 0, pitch: 0, roll: 0 },
  { label: '左侧颜 -30°', yaw: -30, pitch: 0, roll: 0 },
  { label: '右侧颜 +30°', yaw: 30, pitch: 0, roll: 0 },
  { label: '45° 回眸', yaw: 45, pitch: -4, roll: 4 },
  { label: '微仰拍 +15°', yaw: 8, pitch: 15, roll: 0 },
  { label: '微俯拍 -15°', yaw: -8, pitch: -15, roll: 0 },
];

const EXPRESSION_PRESETS = [
  { key: 'NEUTRAL', label: '中性高冷' },
  { key: 'HAPPY', label: '自然微笑' },
  { key: 'SMILE_WIDE', label: '露齿大笑' },
  { key: 'WINK_LEFT', label: '左眼 Wink' },
  { key: 'WINK_RIGHT', label: '右眼 Wink' },
  { key: 'PUCKER', label: '俏皮嘟嘴' },
  { key: 'SURPRISE', label: '微惊讶' },
  { key: 'CORNERS_DOWN', label: '轻委屈' },
  { key: 'TONGUE_CENTER', label: '吐舌卖萌' },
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
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<GnmLabTab>('director');
  const [overview, setOverview] = useState<GnmLabOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [showConfigBox, setShowConfigBox] = useState(false);
  const [workerUrlDraft, setWorkerUrlDraft] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Shared 3D identity fitting state
  const [fittingPersonaId, setFittingPersonaId] = useState<string | null>(null);

  // Tab 1: Director 3D Prior Shoot state
  const [yawDeg, setYawDeg] = useState(30);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [rollDeg, setRollDeg] = useState(0);
  const [eyeYawDeg, setEyeYawDeg] = useState(0);
  const [eyePitchDeg, setEyePitchDeg] = useState(0);
  const [exprPreset, setExprPreset] = useState('HAPPY');
  const [exprIntensity, setExprIntensity] = useState(0.85);
  const [renderingDirector, setRenderingDirector] = useState(false);
  const [activeDirectorRender, setActiveDirectorRender] = useState<GnmPriorRenderRecord | null>(
    null
  );
  const [sceneNote, setSceneNote] = useState(
    '柔和午后咖啡馆窗光，自然真实胶片肖像质感，温柔浅景深'
  );
  const [shootRatio, setShootRatio] = useState<AspectRatio>('3:4');
  const [includeBaseline, setIncludeBaseline] = useState(true);
  const [generatingShoot, setGeneratingShoot] = useState(false);

  // Tab 2: 3D Bone Blend & Random Original Identity state
  const [blendSubMode, setBlendSubMode] = useState<'blend' | 'random'>('blend');
  const [personaBId, setPersonaBId] = useState<string>('');
  const [blendWeight, setBlendWeight] = useState(0.5);
  const [randomGender, setRandomGender] = useState('FEMALE');
  const [randomEthnicity, setRandomEthnicity] = useState('ASIAN');
  const [randomSeed, setRandomSeed] = useState(() => Math.floor(Math.random() * 9000) + 1000);
  const [renderingBlend, setRenderingBlend] = useState(false);
  const [activeBlendRender, setActiveBlendRender] = useState<GnmPriorRenderRecord | null>(null);
  const [blendExtraNote, setBlendExtraNote] = useState('');
  const [generatingBlendImg, setGeneratingBlendImg] = useState(false);

  // Tab 3: Video Performance Transfer & OpenXR state
  const [videoUseTargetPersona, setVideoUseTargetPersona] = useState(true);
  const [sampleVideoId, setSampleVideoId] = useState('video/set_01/clip_01.mp4');
  const [uploadedVideoDataUrl, setUploadedVideoDataUrl] = useState<string | null>(null);
  const [uploadedVideoName, setUploadedVideoName] = useState<string>('');
  const [videoMaxFrames, setVideoMaxFrames] = useState(30);
  const [videoFps, setVideoFps] = useState(12);
  const [trackingVideo, setTrackingVideo] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState<GnmVideoTransferRecord | null>(null);

  // Tab 4: Batch Pose & Expression Checkup state
  const [analyzingPose, setAnalyzingPose] = useState(false);
  const [poseMaxImages, setPoseMaxImages] = useState(6);
  const [customPoseImages, setCustomPoseImages] = useState<
    Array<{ label: string; imageUrl: string }>
  >([]);
  const [activePoseAnalysis, setActivePoseAnalysis] = useState<GnmPoseAnalysisRecord | null>(null);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setErrorMsg(null);
    try {
      const data = await api.getGnmLabOverview();
      setOverview(data);
      setWorkerUrlDraft((prev) => prev || data.health.baseUrl || '');

      // Seed active previews from history if empty
      const latestDirector = data.priorRenders.find((r) => r.mode === 'director') || null;
      const latestBlend =
        data.priorRenders.find((r) => r.mode === 'blend' || r.mode === 'random') || null;
      setActiveDirectorRender((prev) => prev || latestDirector);
      setActiveBlendRender((prev) => prev || latestBlend);
      setActiveTransfer((prev) => prev || data.videoTransfers[0] || null);
      setActivePoseAnalysis((prev) => prev || data.poseAnalyses[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 3D 实验室状态失败');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Pick a sensible default second persona for Tab 2 blending
  useEffect(() => {
    if (!personaBId && personas.length >= 2) {
      const other = personas.find((p) => p.id !== persona?.id);
      if (other) setPersonaBId(other.id);
    }
  }, [persona?.id, personaBId, personas]);

  const activeIdentity = useMemo(() => {
    if (!persona || !overview) return null;
    return overview.identities[persona.id] || null;
  }, [overview, persona]);

  const personaBIdentity = useMemo(() => {
    if (!personaBId || !overview) return null;
    return overview.identities[personaBId] || null;
  }, [overview, personaBId]);

  const isOnline = Boolean(overview?.health.reachable);

  const handleSaveWorkerUrl = async () => {
    if (!workerUrlDraft.trim()) return;
    setSavingUrl(true);
    setErrorMsg(null);
    try {
      const { health } = await api.updateGnmLabConfig(workerUrlDraft.trim());
      setOverview((prev) => (prev ? { ...prev, health } : prev));
      setShowConfigBox(false);
      onNotify(health.reachable ? `已连接 GNM 3D 算力（${health.gpu || 'GPU'}）` : '已保存地址，但暂未连上');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存算力地址失败');
    } finally {
      setSavingUrl(false);
    }
  };

  const handleFitIdentity = async (targetPersonaId: string, quality: 'fast' | 'high') => {
    setFittingPersonaId(targetPersonaId);
    setErrorMsg(null);
    try {
      const { profile } = await api.fitGnmIdentity({ personaId: targetPersonaId, quality });
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              identities: { ...prev.identities, [profile.personaId]: profile },
            }
          : prev
      );
      onNotify(
        `已建档「${profile.personaName}」3D 骨相（${quality === 'high' ? '高精度 JAX' : '快速'} · ${profile.timingSec}s）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 骨相建档失败');
    } finally {
      setFittingPersonaId(null);
    }
  };

  const handleRenderDirectorPrior = async () => {
    if (!persona) return;
    setRenderingDirector(true);
    setErrorMsg(null);
    try {
      const { render } = await api.renderGnmPrior({
        mode: 'director',
        personaId: persona.id,
        yawDeg,
        pitchDeg,
        rollDeg,
        eyeYawDeg,
        eyePitchDeg,
        expressionPreset: exprPreset,
        expressionIntensity: exprIntensity,
        includeObj: true,
      });
      setActiveDirectorRender(render);
      setOverview((prev) =>
        prev ? { ...prev, priorRenders: [render, ...prev.priorRenders].slice(0, 24) } : prev
      );
      onNotify(`3D 控头先验已出图（${render.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '渲染 3D 先验失败');
    } finally {
      setRenderingDirector(false);
    }
  };

  const handleGenerateDirectorShoot = async () => {
    if (!activeDirectorRender) return;
    setGeneratingShoot(true);
    setErrorMsg(null);
    try {
      const { render } = await api.generateFromGnmPrior({
        renderId: activeDirectorRender.id,
        sceneNote,
        aspectRatio: shootRatio,
        includeBaseline,
      });
      setActiveDirectorRender(render);
      onNotify('已完成 3D 先验引导写实对比出图');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 先验引导生图失败');
    } finally {
      setGeneratingShoot(false);
    }
  };

  const handleRenderBlendOrRandom = async (overrideSeed?: number) => {
    setRenderingBlend(true);
    setErrorMsg(null);
    try {
      const effectiveSeed = overrideSeed ?? randomSeed;
      const { render } = await api.renderGnmPrior(
        blendSubMode === 'blend'
          ? {
              mode: 'blend',
              personaId: persona?.id,
              personaIdB: personaBId,
              blendWeight,
              yawDeg: 0,
              pitchDeg: 0,
              expressionPreset: 'NEUTRAL',
              includeObj: true,
            }
          : {
              mode: 'random',
              gender: randomGender,
              ethnicity: randomEthnicity,
              seed: effectiveSeed,
              yawDeg: 0,
              pitchDeg: 0,
              expressionPreset: 'NEUTRAL',
              includeObj: true,
            }
      );
      setActiveBlendRender(render);
      setOverview((prev) =>
        prev ? { ...prev, priorRenders: [render, ...prev.priorRenders].slice(0, 24) } : prev
      );
      onNotify(
        blendSubMode === 'blend'
          ? `3D 骨相融合预览完成（${render.timingSec}s）`
          : `已采样全新原创 3D 骨相（Seed #${effectiveSeed} · ${render.timingSec}s）`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '3D 骨相预览失败');
    } finally {
      setRenderingBlend(false);
    }
  };

  const handleGenerateBlendPortrait = async () => {
    if (!activeBlendRender) return;
    setGeneratingBlendImg(true);
    setErrorMsg(null);
    try {
      const { render } = await api.generateFromGnmPrior({
        renderId: activeBlendRender.id,
        sceneNote: blendExtraNote,
        aspectRatio: '3:4',
        includeBaseline: false,
      });
      setActiveBlendRender(render);
      onNotify('3D 骨相写实 3:4 定妆预览已生成');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成 3D 骨相写实预览失败');
    } finally {
      setGeneratingBlendImg(false);
    }
  };

  const handleUploadVideoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      setErrorMsg('上传视频请控制在 18 MB 以内（建议 3~8 秒短视频）');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setUploadedVideoDataUrl(dataUrl);
      setUploadedVideoName(file.name);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取视频失败');
    }
  };

  const handleTrackVideo = async () => {
    setTrackingVideo(true);
    setErrorMsg(null);
    try {
      const { transfer } = await api.trackGnmVideo({
        targetPersonaId: videoUseTargetPersona && activeIdentity ? persona?.id : undefined,
        sampleVideoId: uploadedVideoDataUrl ? undefined : sampleVideoId,
        videoDataUrl: uploadedVideoDataUrl || undefined,
        sourceLabel: uploadedVideoDataUrl
          ? `本地视频：${uploadedVideoName}`
          : overview?.health.presets?.sampleVideos.find((v) => v.id === sampleVideoId)?.label ||
            sampleVideoId,
        maxFrames: videoMaxFrames,
        fps: videoFps,
      });
      setActiveTransfer(transfer);
      setOverview((prev) =>
        prev ? { ...prev, videoTransfers: [transfer, ...prev.videoTransfers].slice(0, 12) } : prev
      );
      onNotify(`3D 表演迁移完成（${transfer.frameCount} 帧 · ${transfer.timingSec}s）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '视频表演迁移失败');
    } finally {
      setTrackingVideo(false);
    }
  };

  const handleUploadPoseImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 6);
    if (files.length === 0) return;
    try {
      const loaded = await Promise.all(
        files.map(async (f) => ({
          label: f.name.replace(/\.[^.]+$/, ''),
          imageUrl: await fileToDataUrl(f),
        }))
      );
      setCustomPoseImages(loaded);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取图片失败');
    }
  };

  const handleAnalyzePose = async (useCustom: boolean) => {
    setAnalyzingPose(true);
    setErrorMsg(null);
    try {
      const { analysis } = await api.analyzeGnmPose(
        useCustom
          ? { images: customPoseImages, maxImages: customPoseImages.length }
          : { personaId: persona?.id, maxImages: poseMaxImages }
      );
      setActivePoseAnalysis(analysis);
      setOverview((prev) =>
        prev ? { ...prev, poseAnalyses: [analysis, ...prev.poseAnalyses].slice(0, 12) } : prev
      );
      onNotify(`已完成 ${analysis.items.length} 张图的 3D 机位与神态体检（${analysis.timingSec}s）`);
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
    { id: 'video/set_04/clip_01.mp4', label: '官方示例视频 4（动态表演）' },
  ];

  return (
    <section className="gnm-lab-shell" data-testid="gnm-lab-view">
      {/* 顶部栏：角色切换 + Colab 算力状态 */}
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
              <span>3D 骨相实验室</span>
              <span className="gnm-lab-badge">BETA · 隔离实验</span>
            </div>
            <div className="gnm-card-sub">
              基于 Google GNM v4（Apache 2.0）· 数据独立存于 data/gnm-lab，不影响正式人设库
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className={`gnm-lab-status-pill ${isOnline ? 'online' : 'offline'}`}>
            <span className="gnm-lab-dot" />
            {loadingOverview
              ? '检测 3D 算力中…'
              : isOnline
                ? `在线 · ${overview?.health.gpu || 'GPU'} · JAX ${overview?.health.jaxVersion || ''} · ${overview?.health.mitsubaVariant || ''}`
                : '未连接 Colab 3D 算力'}
          </div>
          <button
            type="button"
            className="gnm-btn small"
            onClick={() => setShowConfigBox((v) => !v)}
          >
            配置隧道地址
          </button>
          <button
            type="button"
            className="gnm-btn small"
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
          >
            刷新
          </button>
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {showConfigBox && (
          <div className="gnm-card">
            <div className="gnm-card-header">
              <div>
                <div className="gnm-card-title">GNM 3D 算力服务地址（Colab Tunnel / 本地）</div>
                <div className="gnm-card-sub">
                  在 Colab 运行 scripts/colab-deploy-gnm-worker.py 获取 https://*.trycloudflare.com 地址，保存后写入 current_gnm_tunnel_url.txt
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="gnm-input"
                value={workerUrlDraft}
                onChange={(e) => setWorkerUrlDraft(e.target.value)}
                placeholder="https://xxxx.trycloudflare.com 或 http://127.0.0.1:8190"
              />
              <button
                type="button"
                className="gnm-btn primary"
                onClick={handleSaveWorkerUrl}
                disabled={savingUrl}
              >
                {savingUrl ? '连接测试中…' : '保存并检测'}
              </button>
            </div>
          </div>
        )}

        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        {/* 共享角色 3D 骨相档案条 */}
        <div className="gnm-card">
          <div className="gnm-identity-bar">
            <div className="gnm-identity-preview-strip">
              {activeIdentity ? (
                <>
                  <img
                    className="gnm-mini-thumb"
                    src={activeIdentity.sourceImageUrl}
                    alt="锁脸母版"
                    title="锁脸母版"
                  />
                  <img
                    className="gnm-mini-thumb"
                    src={activeIdentity.landmarksUrl}
                    alt="729关键点"
                    title="729 稠密关键点"
                  />
                  <img
                    className="gnm-mini-thumb"
                    src={activeIdentity.canonicalClayUrl}
                    alt="3D骨相素模"
                    title="规范视角 3D 骨相"
                  />
                  <div>
                    <div className="gnm-card-title">
                      {activeIdentity.personaName} · 已建 3D 骨相档案
                      <span className="gnm-tag">
                        {activeIdentity.quality === 'high' ? '高精度 JAX 拟合' : '极速 GMR'}
                      </span>
                    </div>
                    <div className="gnm-card-sub">
                      {activeIdentity.vertexCount.toLocaleString()} 顶点 · 原图姿态 Yaw{' '}
                      {activeIdentity.poseDeg.yaw}° / Pitch {activeIdentity.poseDeg.pitch}° · 耗时{' '}
                      {activeIdentity.timingSec}s
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <div className="gnm-card-title">
                    {persona ? `${persona.name} · 尚未建立 3D 骨相档案` : '请先在左上角选择一个角色'}
                  </div>
                  <div className="gnm-card-sub">
                    每个角色只需拟合一次 3D 头骨 DNA，即可在下方 4 个实验中零重复建档反复使用
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {activeIdentity && (
                <a
                  className="gnm-btn small"
                  href={activeIdentity.objUrl}
                  download={`${activeIdentity.personaName}-gnm-head.obj`}
                >
                  导出 3D .OBJ
                </a>
              )}
              <button
                type="button"
                className="gnm-btn primary small"
                disabled={!persona || !isOnline || fittingPersonaId !== null}
                onClick={() => persona && handleFitIdentity(persona.id, 'fast')}
              >
                {fittingPersonaId === persona?.id ? '拟合中…' : '极速建档 (~3s)'}
              </button>
              <button
                type="button"
                className="gnm-btn small"
                disabled={!persona || !isOnline || fittingPersonaId !== null}
                onClick={() => persona && handleFitIdentity(persona.id, 'high')}
              >
                {fittingPersonaId === persona?.id ? 'JAX 拟合中…' : '高精度 JAX 拟合 (~25s)'}
              </button>
            </div>
          </div>
        </div>

        {/* 4 个独立子实验 Tab */}
        <div className="gnm-tabs" role="tablist">
          <button
            type="button"
            className={`gnm-tab-btn ${activeTab === 'director' ? 'active' : ''}`}
            onClick={() => setActiveTab('director')}
          >
            <span>实验 1 · 3D 导演控头拍片</span>
            <span className="gnm-tab-sub">精准角度/表情深度图 → 对照生成写实图</span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${activeTab === 'blend' ? 'active' : ''}`}
            onClick={() => setActiveTab('blend')}
          >
            <span>实验 2 · 3D 骨相捏脸与融脸</span>
            <span className="gnm-tab-sub">双角色比例融骨 / 原创防撞脸 3D 选角</span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${activeTab === 'video' ? 'active' : ''}`}
            onClick={() => setActiveTab('video')}
          >
            <span>实验 3 · 真人演技迁移 & OpenXR</span>
            <span className="gnm-tab-sub">视频提 68 维微表情驱动角色 3D 动画</span>
          </button>
          <button
            type="button"
            className={`gnm-tab-btn ${activeTab === 'pose' ? 'active' : ''}`}
            onClick={() => setActiveTab('pose')}
          >
            <span>实验 4 · 3D 机位与神态体检</span>
            <span className="gnm-tab-sub">批量测精准角度 + 729 点 + 自动打标</span>
          </button>
        </div>

        {/* ==================== TAB 1：3D 导演控头拍片 ==================== */}
        {activeTab === 'director' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-title">导演控头参数</div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>快捷机位预设</span>
                </div>
                <div className="gnm-chip-row">
                  {ANGLE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className={`gnm-chip ${yawDeg === p.yaw && pitchDeg === p.pitch ? 'active' : ''}`}
                      onClick={() => {
                        setYawDeg(p.yaw);
                        setPitchDeg(p.pitch);
                        setRollDeg(p.roll);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>左右转头 (Yaw)</span>
                  <span>{yawDeg}°</span>
                </div>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  step={1}
                  value={yawDeg}
                  onChange={(e) => setYawDeg(Number(e.target.value))}
                />
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>仰俯角 (Pitch)</span>
                  <span>{pitchDeg}°</span>
                </div>
                <input
                  type="range"
                  min={-30}
                  max={30}
                  step={1}
                  value={pitchDeg}
                  onChange={(e) => setPitchDeg(Number(e.target.value))}
                />
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>歪头角 (Roll)</span>
                  <span>{rollDeg}°</span>
                </div>
                <input
                  type="range"
                  min={-25}
                  max={25}
                  step={1}
                  value={rollDeg}
                  onChange={(e) => setRollDeg(Number(e.target.value))}
                />
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>眼球视线偏移 (左右 / 上下)</span>
                  <span>
                    {eyeYawDeg}° / {eyePitchDeg}°
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={eyeYawDeg}
                    onChange={(e) => setEyeYawDeg(Number(e.target.value))}
                  />
                  <input
                    type="range"
                    min={-15}
                    max={15}
                    step={1}
                    value={eyePitchDeg}
                    onChange={(e) => setEyePitchDeg(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>微表情预设</span>
                </div>
                <div className="gnm-chip-row">
                  {EXPRESSION_PRESETS.map((ex) => (
                    <button
                      key={ex.key}
                      type="button"
                      className={`gnm-chip ${exprPreset === ex.key ? 'active' : ''}`}
                      onClick={() => setExprPreset(ex.key)}
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>

              {exprPreset !== 'NEUTRAL' && (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>表情强度</span>
                    <span>{Math.round(exprIntensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.4}
                    step={0.05}
                    value={exprIntensity}
                    onChange={(e) => setExprIntensity(Number(e.target.value))}
                  />
                </div>
              )}

              <button
                type="button"
                className="gnm-btn primary"
                disabled={!activeIdentity || !isOnline || renderingDirector}
                onClick={handleRenderDirectorPrior}
              >
                {renderingDirector ? 'Mitsuba GPU 渲染中…' : '1. 渲染 3D 素模 + 深度图 (~0.5s)'}
              </button>

              <hr style={{ border: 'none', borderTop: '1px solid var(--border-hairline)' }} />

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>拍片场景描述（读取磁盘 gnm-lab Overlay 模板）</span>
                </div>
                <textarea
                  className="gnm-textarea"
                  value={sceneNote}
                  onChange={(e) => setSceneNote(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={includeBaseline}
                    onChange={(e) => setIncludeBaseline(e.target.checked)}
                  />
                  同时生无 3D 先验对照组（A/B 对比）
                </label>
                <select
                  className="gnm-select"
                  style={{ width: 90 }}
                  value={shootRatio}
                  onChange={(e) => setShootRatio(e.target.value as AspectRatio)}
                >
                  <option value="3:4">3:4</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                </select>
              </div>

              <button
                type="button"
                className="gnm-btn"
                disabled={!activeDirectorRender || generatingShoot}
                onClick={handleGenerateDirectorShoot}
              >
                {generatingShoot ? '正在调用生图通道对照出片…' : '2. 用 3D 先验生成写实对比图'}
              </button>
            </div>

            <div className="gnm-control-stack">
              <div className="gnm-card">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">3D 几何先验预览（可直接送 ControlNet / FLUX Depth）</div>
                    <div className="gnm-card-sub">
                      {activeDirectorRender
                        ? `${activeDirectorRender.personaName || ''} · Yaw ${activeDirectorRender.yawDeg}° / Pitch ${activeDirectorRender.pitchDeg}° · ${activeDirectorRender.expressionPreset} · 耗时 ${activeDirectorRender.timingSec}s`
                        : '调节左侧角度/表情后点击渲染'}
                    </div>
                  </div>
                  {activeDirectorRender?.objUrl && (
                    <a
                      className="gnm-btn small"
                      href={activeDirectorRender.objUrl}
                      download={`${activeDirectorRender.id}.obj`}
                    >
                      下载该姿态 .OBJ
                    </a>
                  )}
                </div>
                {activeDirectorRender ? (
                  <div className="gnm-triple-preview">
                    <div className="gnm-media-card">
                      <img src={activeDirectorRender.clayUrl} alt="3D 素模" />
                      <div className="gnm-media-caption">
                        <span>3D 素模（光影与轮廓）</span>
                      </div>
                    </div>
                    <div className="gnm-media-card">
                      <img src={activeDirectorRender.depthUrl} alt="Depth 深度图" />
                      <div className="gnm-media-caption">
                        <span>Depth 深度图</span>
                        <a href={activeDirectorRender.depthUrl} download="gnm-depth.png">
                          下载
                        </a>
                      </div>
                    </div>
                    <div className="gnm-media-card">
                      <img src={activeDirectorRender.normalUrl} alt="Normal 法线图" />
                      <div className="gnm-media-caption">
                        <span>Normal 法线图</span>
                        <a href={activeDirectorRender.normalUrl} download="gnm-normal.png">
                          下载
                        </a>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="gnm-empty-box">
                    请先为当前角色点击顶部「极速建档 (~3s)」，再点击左侧「渲染 3D 素模 + 深度图」。
                  </div>
                )}
              </div>

              {activeDirectorRender?.generatedShots && (
                <div className="gnm-card">
                  <div className="gnm-card-header">
                    <div className="gnm-card-title">
                      A/B 写实成片对比（{activeDirectorRender.generatedShots.modelLabel || '主生图通道'}）
                    </div>
                  </div>
                  <div className="gnm-dual-preview">
                    {activeDirectorRender.generatedShots.guidedImageUrl && (
                      <div className="gnm-media-card">
                        <img
                          src={activeDirectorRender.generatedShots.guidedImageUrl}
                          alt="带 3D 先验引导"
                        />
                        <div className="gnm-media-caption">
                          <span>实验组：锁脸母版 + GNM 3D 素模 & 深度图引导</span>
                        </div>
                      </div>
                    )}
                    {activeDirectorRender.generatedShots.baselineImageUrl && (
                      <div className="gnm-media-card">
                        <img
                          src={activeDirectorRender.generatedShots.baselineImageUrl}
                          alt="无 3D 先验对照"
                        />
                        <div className="gnm-media-caption">
                          <span>对照组：仅锁脸母版 + 文字角度提示词</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2：3D 骨相捏脸与可视化融脸 ==================== */}
        {activeTab === 'blend' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-title">3D 骨相构造模式</div>
              <div className="gnm-chip-row">
                <button
                  type="button"
                  className={`gnm-chip ${blendSubMode === 'blend' ? 'active' : ''}`}
                  onClick={() => setBlendSubMode('blend')}
                >
                  双角色 3D 骨相融脸
                </button>
                <button
                  type="button"
                  className={`gnm-chip ${blendSubMode === 'random' ? 'active' : ''}`}
                  onClick={() => setBlendSubMode('random')}
                >
                  原创防撞脸 3D 选角
                </button>
              </div>

              {blendSubMode === 'blend' ? (
                <>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>角色 A（当前选中）</span>
                      <span>{activeIdentity ? '已建 3D 档' : '未建档'}</span>
                    </div>
                    <div className="gnm-input" style={{ background: 'var(--bg-surface-soft)' }}>
                      {persona?.name || '未选择'}
                    </div>
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>角色 B（融骨对象）</span>
                      <span>{personaBIdentity ? '已建 3D 档' : '未建档'}</span>
                    </div>
                    <select
                      className="gnm-select"
                      value={personaBId}
                      onChange={(e) => setPersonaBId(e.target.value)}
                    >
                      {personas.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {overview?.identities[p.id] ? '（已建 3D 档）' : '（未建档）'}
                        </option>
                      ))}
                    </select>
                    {personaBId && !personaBIdentity && (
                      <button
                        type="button"
                        className="gnm-btn small"
                        disabled={!isOnline || fittingPersonaId !== null}
                        onClick={() => handleFitIdentity(personaBId, 'fast')}
                      >
                        {fittingPersonaId === personaBId ? '建档中…' : '为角色 B 极速建 3D 档 (~3s)'}
                      </button>
                    )}
                  </div>

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>骨相融合权重</span>
                      <span>
                        A {Math.round((1 - blendWeight) * 100)}% / B {Math.round(blendWeight * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={blendWeight}
                      onChange={(e) => setBlendWeight(Number(e.target.value))}
                    />
                  </div>

                  <button
                    type="button"
                    className="gnm-btn primary"
                    disabled={!activeIdentity || !personaBIdentity || !isOnline || renderingBlend}
                    onClick={() => handleRenderBlendOrRandom()}
                  >
                    {renderingBlend ? '渲染融合骨相中…' : '1. 预览 3D 融合骨相 (~0.5s)'}
                  </button>
                </>
              ) : (
                <>
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>性别基底</span>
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
                      <span>族群骨相统计组</span>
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

                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>随机种子</span>
                      <span>#{randomSeed}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="gnm-btn primary"
                        style={{ flex: 1 }}
                        disabled={!isOnline || renderingBlend}
                        onClick={() => {
                          const nextSeed = Math.floor(Math.random() * 90000) + 1000;
                          setRandomSeed(nextSeed);
                          void handleRenderBlendOrRandom(nextSeed);
                        }}
                      >
                        {renderingBlend ? '采样骨相中…' : '随机抽一张全新 3D 原创骨相'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <hr style={{ border: 'none', borderTop: '1px solid var(--border-hairline)' }} />

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>补充发型/妆容要求（可选）</span>
                </div>
                <input
                  className="gnm-input"
                  value={blendExtraNote}
                  onChange={(e) => setBlendExtraNote(e.target.value)}
                  placeholder="例如：自然清透黑茶微卷发、干净淡妆"
                />
              </div>

              <button
                type="button"
                className="gnm-btn"
                disabled={!activeBlendRender || generatingBlendImg}
                onClick={handleGenerateBlendPortrait}
              >
                {generatingBlendImg ? '正在生成 3:4 写实定妆预览…' : '2. 生成融合/原创写实 3:4 定妆照'}
              </button>
            </div>

            <div className="gnm-control-stack">
              <div className="gnm-card">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">3D 骨相预览与资产导出</div>
                    <div className="gnm-card-sub">
                      {activeBlendRender
                        ? activeBlendRender.mode === 'blend'
                          ? `${activeBlendRender.personaName} (${Math.round((1 - (activeBlendRender.blendWeight ?? 0.5)) * 100)}%) + ${activeBlendRender.personaNameB} (${Math.round((activeBlendRender.blendWeight ?? 0.5) * 100)}%) · ${activeBlendRender.timingSec}s`
                          : `原创 3D 骨相（${activeBlendRender.randomSpec?.ethnicity} / ${activeBlendRender.randomSpec?.gender} · Seed #${activeBlendRender.randomSpec?.seed}）`
                        : '先在左侧预览双角色融骨或抽取随机原创骨相'}
                    </div>
                  </div>
                  {activeBlendRender?.objUrl && (
                    <a
                      className="gnm-btn small"
                      href={activeBlendRender.objUrl}
                      download={`${activeBlendRender.id}.obj`}
                    >
                      下载 3D .OBJ
                    </a>
                  )}
                </div>

                {activeBlendRender ? (
                  <div className="gnm-triple-preview">
                    <div className="gnm-media-card">
                      <img src={activeBlendRender.clayUrl} alt="3D 融合素模" />
                      <div className="gnm-media-caption">3D 头骨素模</div>
                    </div>
                    <div className="gnm-media-card">
                      <img src={activeBlendRender.depthUrl} alt="3D 融合深度图" />
                      <div className="gnm-media-caption">Depth 深度图</div>
                    </div>
                    <div className="gnm-media-card">
                      {activeBlendRender.generatedShots?.guidedImageUrl ? (
                        <>
                          <img
                            src={activeBlendRender.generatedShots.guidedImageUrl}
                            alt="3D 骨相写实定妆照"
                          />
                          <div className="gnm-media-caption">3D 骨相驱动写实 3:4 定妆照</div>
                        </>
                      ) : (
                        <>
                          <img src={activeBlendRender.normalUrl} alt="法线图" />
                          <div className="gnm-media-caption">Normal 法线图（点左侧第 2 步可出写实照）</div>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="gnm-empty-box">
                    支持对比任意比例的 3D 头骨混合效果，或直接采样现实中不存在的全新 3D 商业模特骨相。
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3：真人表演迁移 & OpenXR 驱动 ==================== */}
        {activeTab === 'video' && (
          <div className="gnm-split-grid">
            <div className="gnm-card gnm-control-stack">
              <div className="gnm-card-title">视频演技迁移配置</div>

              <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={videoUseTargetPersona}
                  onChange={(e) => setVideoUseTargetPersona(e.target.checked)}
                />
                迁移到「{persona?.name || '当前角色'}」的 3D 骨相
                {!activeIdentity && <span className="gnm-tag">需先建档</span>}
              </label>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>方式 A：一键使用官方示例表演视频</span>
                </div>
                <select
                  className="gnm-select"
                  value={sampleVideoId}
                  onChange={(e) => {
                    setSampleVideoId(e.target.value);
                    setUploadedVideoDataUrl(null);
                    setUploadedVideoName('');
                  }}
                >
                  {sampleVideos.map((sv) => (
                    <option key={sv.id} value={sv.id}>
                      {sv.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>方式 B：上传自己的真人表情视频（MP4，≤18MB）</span>
                </div>
                <input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={handleUploadVideoFile} />
                {uploadedVideoName && (
                  <div className="gnm-card-sub">已选本地视频：{uploadedVideoName}</div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>抽帧数量</span>
                    <span>{videoMaxFrames} 帧</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={videoMaxFrames}
                    onChange={(e) => setVideoMaxFrames(Number(e.target.value))}
                  >
                    <option value={18}>18 帧（极速 ~12s）</option>
                    <option value={30}>30 帧（标准 ~22s）</option>
                    <option value={48}>48 帧（长片段 ~35s）</option>
                  </select>
                </div>
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>输出帧率</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={videoFps}
                    onChange={(e) => setVideoFps(Number(e.target.value))}
                  >
                    <option value={12}>12 fps</option>
                    <option value={15}>15 fps</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                className="gnm-btn primary"
                disabled={!isOnline || trackingVideo}
                onClick={handleTrackVideo}
              >
                {trackingVideo ? '正在逐帧提取 68 维表情并渲染 3D 动画…' : '开始真人表演迁移'}
              </button>
            </div>

            <div className="gnm-control-stack">
              <div className="gnm-card">
                <div className="gnm-card-header">
                  <div>
                    <div className="gnm-card-title">
                      表演迁移结果（左：真人原视频 ｜ 右：角色 3D 驱动动画）
                    </div>
                    <div className="gnm-card-sub">
                      {activeTransfer
                        ? `驱动对象：${activeTransfer.targetPersonaName} · ${activeTransfer.frameCount} 帧 @ ${activeTransfer.fps}fps · 头部转角范围 Yaw [${activeTransfer.poseSummary.yawRange[0]}°, ${activeTransfer.poseSummary.yawRange[1]}°] · 耗时 ${activeTransfer.timingSec}s`
                        : '点击左侧按钮体验真人微表情实时迁移到角色 3D 骨相'}
                    </div>
                  </div>
                  {activeTransfer && (
                    <a
                      className="gnm-btn small"
                      href={activeTransfer.openxrJsonUrl}
                      download={`${activeTransfer.id}-openxr-68.json`}
                    >
                      下载 OpenXR 68 维 JSON
                    </a>
                  )}
                </div>

                {activeTransfer ? (
                  <>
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
                    </div>

                    <div style={{ marginTop: 14 }}>
                      <div className="gnm-card-title" style={{ fontSize: 13 }}>
                        Top 8 活跃 OpenXR Blendshape 通道（可直接驱动 Unreal / Unity / Three.js 数字人）
                      </div>
                      <div className="gnm-oxr-bars">
                        {activeTransfer.topChannels.map((ch) => (
                          <div key={ch.index} className="gnm-oxr-row">
                            <span title={`#${ch.index}`}>{ch.label}</span>
                            <div className="gnm-oxr-track">
                              <div
                                className="gnm-oxr-fill"
                                style={{ width: `${Math.min(100, Math.round(ch.peak * 100))}%` }}
                              />
                            </div>
                            <span style={{ textAlign: 'right', color: 'var(--ink-secondary)' }}>
                              {ch.peak.toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="gnm-empty-box">
                    无需上传视频也能直接用内置官方示例视频一键体验，输出可直接用于 XR/WebGL 实时直播驱动的标准 68 维 Blendshape JSON。
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 4：3D 机位与神态体检 ==================== */}
        {activeTab === 'pose' && (
          <div className="gnm-control-stack">
            <div className="gnm-card">
              <div className="gnm-card-header">
                <div>
                  <div className="gnm-card-title">毫秒级 3D 机位角度 & 神态自动打标体检</div>
                  <div className="gnm-card-sub">
                    使用 GLR edge_xxs + GMR 批量检测每张图的精确 3D 转角（Yaw/Pitch/Roll）、729 点贴合度与自动神态标签
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="gnm-select"
                    style={{ width: 110 }}
                    value={poseMaxImages}
                    onChange={(e) => setPoseMaxImages(Number(e.target.value))}
                  >
                    <option value={4}>最多 4 张</option>
                    <option value={6}>最多 6 张</option>
                    <option value={8}>最多 8 张</option>
                  </select>
                  <button
                    type="button"
                    className="gnm-btn primary"
                    disabled={!persona || !isOnline || analyzingPose}
                    onClick={() => handleAnalyzePose(false)}
                  >
                    {analyzingPose ? '正在批量体检…' : `一键体检「${persona?.name || '当前角色'}」图库`}
                  </button>
                  <label className="gnm-btn" style={{ margin: 0 }}>
                    上传自定义图 ({customPoseImages.length})
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={handleUploadPoseImages}
                    />
                  </label>
                  {customPoseImages.length > 0 && (
                    <button
                      type="button"
                      className="gnm-btn"
                      disabled={!isOnline || analyzingPose}
                      onClick={() => handleAnalyzePose(true)}
                    >
                      体检已上传图
                    </button>
                  )}
                </div>
              </div>

              {activePoseAnalysis ? (
                <>
                  <div className="gnm-card-sub" style={{ marginBottom: 12 }}>
                    本次共体检 {activePoseAnalysis.items.length} 张 · 总耗时 {activePoseAnalysis.timingSec}s
                  </div>
                  <div className="gnm-pose-grid">
                    {activePoseAnalysis.items.map((item) => (
                      <div key={item.id} className="gnm-media-card">
                        <img
                          src={item.landmarksUrl || item.sourceImageUrl}
                          alt={item.label}
                          style={{ aspectRatio: '3 / 4' }}
                        />
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{item.label}</div>
                        {item.detected && item.poseDeg ? (
                          <>
                            <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                              Yaw {item.poseDeg.yaw}° · Pitch {item.poseDeg.pitch}° · Roll{' '}
                              {item.poseDeg.roll}°
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                              关键点不确定度 σ = {item.meanSigmaPx} px · {item.timingSec}s
                            </div>
                            <div className="gnm-chip-row">
                              {(item.tags || []).map((tag) => (
                                <span key={tag} className="gnm-tag">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div style={{ fontSize: 12, color: 'var(--crimson)' }}>
                            {item.error || '未检测到清晰人脸'}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="gnm-empty-box">
                  点击右上角「一键体检当前角色图库」，自动拉取该角色的锁脸母版与近期拍片图进行 3D 机位与神态自动质检打标。
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
