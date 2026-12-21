import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type { AspectRatio, PersonaEntity } from '../types.js';
import type {
  LivePortraitHealth,
  OpenLabAiPoseResult,
  OpenLabControlNetPackResult,
  OpenLabRigMeta,
  OpenLabShaderMode,
  OpenLabShootResult,
} from '../types/gnmLab.js';
import {
  buildVisemeTimelineFromText,
  extractHeadPoseFromMatrix4,
  mapAudioSpectrumToGnmWeights,
  mapArkit52ToGnmWeights,
  sampleVisemeTimeline,
  smoothPose,
  smoothWeights,
  type HeadPoseDeg,
} from '../utils/gnmOpenLabDrivers.js';
import {
  buildZipArchive,
  sanitizeArchiveFilename,
  triggerBlobDownload,
  type ZipEntryInput,
} from '../utils/zipPackBuilder.js';
import { GnmThreeViewport, type GnmThreeViewportHandle } from './GnmThreeViewport.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import '../styles/gnmOpenLab.css';

type OpenLabTab = 'interactive' | 'webcam' | 'liveportrait' | 'talking' | 'export';

interface GnmOpenLabViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onOpenOffline3dModal?: () => void;
  onNotify: (msg: string) => void;
  offlineEngineSyncTick?: number;
}

const DEFAULT_FACE_LANDMARKER_TASK_URL = '/api/labs/gnm/open-lab/face-landmarker.task';
const MEDIAPIPE_WASM_BASE_URL = '/api/labs/gnm/open-lab/mediapipe-wasm';

const QUICK_EXPRESSIONS: Array<{
  id: string;
  label: string;
  weights: Record<string, number>;
}> = [
  { id: 'neutral', label: '自然平静', weights: {} },
  { id: 'happy', label: '甜美微笑', weights: { HAPPY: 0.9, SMILE_WIDE: 0.35 } },
  { id: 'wink', label: '俏皮眨眼', weights: { WINK_LEFT: 0.95, HAPPY: 0.55 } },
  { id: 'pucker', label: '可爱嘟嘴', weights: { PUCKER: 0.95, SQUINT: 0.25 } },
  { id: 'tongue', label: '吐舌卖萌', weights: { TONGUE_CENTER: 0.9, HAPPY: 0.45 } },
  { id: 'surprise', label: '惊喜张嘴', weights: { SURPRISE: 0.9, STRETCH_FACE: 0.35 } },
  { id: 'cool', label: '酷拽挑唇', weights: { SNARL: 0.72, SQUINT: 0.45 } },
];

const SHADER_OPTIONS: Array<{ id: OpenLabShaderMode; label: string }> = [
  { id: 'pbr-skin', label: 'PBR 肤质' },
  { id: 'clay', label: '标准灰模' },
  { id: 'normal', label: '法线图' },
  { id: 'depth', label: '深度图' },
  { id: 'wireframe', label: '拓扑线框' },
];

const EXPORT_SIZE_PRESETS: Array<{ id: string; label: string; width: number; height: number }> = [
  { id: '512x640', label: '512 × 640（推荐）', width: 512, height: 640 },
  { id: '768x960', label: '768 × 960（高清）', width: 768, height: 960 },
  { id: '512x512', label: '512 × 512（方形）', width: 512, height: 512 },
];

export const GnmOpenLabView: React.FC<GnmOpenLabViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onOpenOffline3dModal,
  onNotify,
  offlineEngineSyncTick,
}) => {
  const viewportRef = useRef<GnmThreeViewportHandle | null>(null);

  const [activeTab, setActiveTab] = useState<OpenLabTab>('interactive');
  const [meta, setMeta] = useState<OpenLabRigMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);

  // Interactive 3D state
  const [shaderMode, setShaderMode] = useState<OpenLabShaderMode>('pbr-skin');
  const [quickExprId, setQuickExprId] = useState<string>('neutral');
  const [manualWeights, setManualWeights] = useState<Record<string, number>>({});
  const [aiPoseDeg, setAiPoseDeg] = useState<HeadPoseDeg | null>(null);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiDirecting, setAiDirecting] = useState(false);
  const [aiLastResult, setAiLastResult] = useState<OpenLabAiPoseResult | null>(null);
  const [cameraPose, setCameraPose] = useState<HeadPoseDeg>({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
  const [loadedTargetNames, setLoadedTargetNames] = useState<string[]>([]);

  // Shared "高级设置" collapsed by default (strictly follows product-design.md)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [sceneNote, setSceneNote] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('3:4');

  // Realistic shoot result (shared by Interactive & Webcam capture)
  const [shooting, setShooting] = useState(false);
  const [shootResult, setShootResult] = useState<OpenLabShootResult | null>(null);

  // Webcam Puppet state (MediaPipe FaceLandmarker)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<{
    detectForVideo: (
      video: HTMLVideoElement,
      timestampMs: number
    ) => {
      faceBlendshapes?: Array<{ categories: Array<{ categoryName: string; score: number }> }>;
      facialTransformationMatrixes?: Array<{ data: ArrayLike<number> }>;
    };
    close?: () => void;
  } | null>(null);
  const webcamRafRef = useRef<number>(0);
  const webcamWeightsRef = useRef<Record<string, number>>({});
  const webcamPoseRef = useRef<HeadPoseDeg>({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });

  const [webcamRunning, setWebcamRunning] = useState(false);
  const [webcamLoading, setWebcamLoading] = useState(false);
  const [webcamFrozen, setWebcamFrozen] = useState(false);
  const [webcamTrackState, setWebcamTrackState] = useState<'starting' | 'no-face' | 'tracking'>(
    'starting'
  );
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [webcamSensitivity, setWebcamSensitivity] = useState(1.1);
  const [webcamSmoothing, setWebcamSmoothing] = useState(0.38);
  const [webcamMirror, setWebcamMirror] = useState(true);
  const [customTaskUrl, setCustomTaskUrl] = useState<string>('');
  const [webcamWeights, setWebcamWeights] = useState<Record<string, number>>({});
  const [webcamPose, setWebcamPose] = useState<HeadPoseDeg | null>(null);

  const webcamSensitivityRef = useRef(webcamSensitivity);
  webcamSensitivityRef.current = webcamSensitivity;
  const webcamSmoothingRef = useRef(webcamSmoothing);
  webcamSmoothingRef.current = webcamSmoothing;
  const webcamMirrorRef = useRef(webcamMirror);
  webcamMirrorRef.current = webcamMirror;
  const webcamFrozenRef = useRef(webcamFrozen);
  webcamFrozenRef.current = webcamFrozen;

  // Talking Avatar state (TTS viseme timeline + Mic / Audio file analyser)
  const [talkText, setTalkText] = useState('');
  const [talkPlaying, setTalkPlaying] = useState(false);
  const [talkSource, setTalkSource] = useState<'none' | 'tts' | 'mic' | 'audio-file'>('none');
  const [talkRate, setTalkRate] = useState(1.0);
  const [talkIntensity, setTalkIntensity] = useState(1.0);
  const [talkVoices, setTalkVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [talkWeights, setTalkWeights] = useState<Record<string, number>>({});
  const [talkPose, setTalkPose] = useState<HeadPoseDeg | null>(null);
  const [talkLevel, setTalkLevel] = useState(0);

  const talkRafRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);

  // ControlNet 4-pack & GLB Export state
  const [exportSizeId, setExportSizeId] = useState<string>('512x640');
  const [exportingPack, setExportingPack] = useState(false);
  const [controlNetPack, setControlNetPack] = useState<OpenLabControlNetPackResult | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);

  // Real-time LivePortrait GPU Avatar state
  const [lpHealth, setLpHealth] = useState<LivePortraitHealth | null>(null);
  const [lpHealthLoading, setLpHealthLoading] = useState(false);
  const [lpUrlInput, setLpUrlInput] = useState('');
  const [lpSavingUrl, setLpSavingUrl] = useState(false);
  const [lpRunning, setLpRunning] = useState(false);
  const [lpConnecting, setLpConnecting] = useState(false);
  const [lpError, setLpError] = useState<string | null>(null);
  const [lpFrameUrl, setLpFrameUrl] = useState<string | null>(null);
  const [lpStats, setLpStats] = useState<{ fps: number; inferMs: number }>({ fps: 0, inferMs: 0 });
  const [lpDrivingMult, setLpDrivingMult] = useState(1.0);
  const [lpFollowHead, setLpFollowHead] = useState(true);
  const [lpPasteBack, setLpPasteBack] = useState(true);
  const [lpMaxEdge, setLpMaxEdge] = useState(640);
  const [lpSnapshotUrl, setLpSnapshotUrl] = useState<string | null>(null);

  const lpVideoRef = useRef<HTMLVideoElement | null>(null);
  const lpStreamRef = useRef<MediaStream | null>(null);
  const lpWsRef = useRef<WebSocket | null>(null);
  const lpRafRef = useRef<number>(0);
  const lpCaptureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lpLastBlobUrlRef = useRef<string | null>(null);
  const lpWsUrlRef = useRef<string>('');

  // Pre-fill greeting line whenever persona changes (if user hasn't typed custom text)
  useEffect(() => {
    const name = persona?.name || '小助手';
    setTalkText((prev) =>
      prev.trim() && !prev.startsWith('嗨，我是')
        ? prev
        : `嗨，我是${name}，很高兴在这里见到你！今天想一起拍点什么风格的照片呢？`
    );
  }, [persona?.id, persona?.name]);

  // Fetch rig metadata whenever persona or offline rig changes
  const refreshMeta = useCallback(async () => {
    setMetaLoading(true);
    try {
      const next = await api.getGnmOpenLabMeta(persona?.id);
      setMeta(next);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载开源 3D 实验室状态失败');
    } finally {
      setMetaLoading(false);
    }
  }, [persona?.id, onNotify]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta, offlineEngineSyncTick]);

  // Probe LivePortrait Colab GPU worker health
  const refreshLpHealth = useCallback(async () => {
    setLpHealthLoading(true);
    try {
      const { health } = await api.getLivePortraitHealth();
      setLpHealth(health);
      if (health.baseUrl) {
        setLpUrlInput((prev) => prev || health.baseUrl);
      }
    } catch {
      // ignore initial probe error
    } finally {
      setLpHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'liveportrait') {
      void refreshLpHealth();
    }
  }, [activeTab, refreshLpHealth]);

  // Load browser speech synthesis voices for Advanced Settings
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const syncVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setTalkVoices(list);
      if (!selectedVoiceUri && list.length > 0) {
        const zh = list.find((v) => /zh|cmn/i.test(v.lang)) || list[0];
        if (zh) setSelectedVoiceUri(zh.voiceURI);
      }
    };
    syncVoices();
    window.speechSynthesis.onvoiceschanged = syncVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, [selectedVoiceUri]);

  // Stop Webcam Puppet cleanly
  const stopWebcam = useCallback(() => {
    if (webcamRafRef.current) {
      window.cancelAnimationFrame(webcamRafRef.current);
      webcamRafRef.current = 0;
    }
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setWebcamRunning(false);
    setWebcamFrozen(false);
    setWebcamTrackState('starting');
    setWebcamPose(null);
    setWebcamWeights({});
  }, []);

  // Stop Talking Avatar cleanly
  const stopTalking = useCallback(() => {
    if (talkRafRef.current) {
      window.cancelAnimationFrame(talkRafRef.current);
      talkRafRef.current = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setTalkPlaying(false);
    setTalkSource('none');
    setTalkPose(null);
    setTalkWeights({});
    setTalkLevel(0);
  }, []);

  // Stop LivePortrait real-time GPU streaming cleanly
  const stopLivePortrait = useCallback(() => {
    if (lpRafRef.current) {
      window.cancelAnimationFrame(lpRafRef.current);
      lpRafRef.current = 0;
    }
    if (lpWsRef.current) {
      try {
        lpWsRef.current.close();
      } catch {
        // ignore
      }
      lpWsRef.current = null;
    }
    if (lpStreamRef.current) {
      lpStreamRef.current.getTracks().forEach((t) => t.stop());
      lpStreamRef.current = null;
    }
    if (lpVideoRef.current) {
      lpVideoRef.current.srcObject = null;
    }
    setLpRunning(false);
    setLpConnecting(false);
    setLpStats({ fps: 0, inferMs: 0 });
  }, []);

  // Cleanup all live drivers on unmount
  useEffect(() => {
    return () => {
      stopWebcam();
      stopTalking();
      stopLivePortrait();
      if (lpLastBlobUrlRef.current) {
        URL.revokeObjectURL(lpLastBlobUrlRef.current);
        lpLastBlobUrlRef.current = null;
      }
      if (landmarkerRef.current?.close) {
        try {
          landmarkerRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [stopWebcam, stopTalking, stopLivePortrait]);

  // Switch tabs safely (stop camera/audio if leaving their tab, keep advanced collapsed)
  const handleSelectTab = (next: OpenLabTab) => {
    if (next !== 'webcam' && webcamRunning) {
      stopWebcam();
    }
    if (next !== 'talking' && talkPlaying) {
      stopTalking();
    }
    if (next !== 'liveportrait' && lpRunning) {
      stopLivePortrait();
    }
    setActiveTab(next);
    setAdvancedOpen(false);
  };

  // Compute active weights & pose fed into the shared 60fps Three.js viewport
  const activeExpressionWeights = useMemo(() => {
    if (activeTab === 'webcam' && (webcamRunning || webcamFrozen)) {
      return webcamWeights;
    }
    if (activeTab === 'talking' && talkPlaying) {
      return talkWeights;
    }
    return manualWeights;
  }, [activeTab, webcamRunning, webcamFrozen, webcamWeights, talkPlaying, talkWeights, manualWeights]);

  const activeDrivenPose = useMemo<HeadPoseDeg | null>(() => {
    if (activeTab === 'webcam' && (webcamRunning || webcamFrozen)) {
      return webcamPose;
    }
    if (activeTab === 'talking' && talkPlaying) {
      return talkPose;
    }
    if (activeTab === 'interactive' && aiPoseDeg) {
      return aiPoseDeg;
    }
    return null;
  }, [activeTab, webcamRunning, webcamFrozen, webcamPose, talkPlaying, talkPose, aiPoseDeg]);

  // Apply quick expression preset
  const handleQuickExpression = (presetId: string) => {
    const found = QUICK_EXPRESSIONS.find((p) => p.id === presetId);
    setQuickExprId(presetId);
    setManualWeights(found ? { ...found.weights } : {});
    setAiPoseDeg(null);
    setAiLastResult(null);
  };

  // One-sentence AI Facial Director: natural language -> 3D pose + multi-expression blend
  const handleAiDirectPose = async (overrideText?: string) => {
    const text = (overrideText ?? aiInstruction).trim();
    if (!text) {
      onNotify('请输入一句神态或动作描述，例如“微微歪头向左看，带一点不屑的冷笑”');
      return;
    }
    if (overrideText) setAiInstruction(overrideText);
    setAiDirecting(true);
    try {
      const { directed } = await api.directGnmOpenLabPoseWithAi({
        instruction: text,
        personaId: persona?.id,
      });
      setQuickExprId('ai');
      setManualWeights(directed.expressionWeights);
      setAiPoseDeg({
        yawDeg: directed.yawDeg,
        pitchDeg: directed.pitchDeg,
        rollDeg: directed.rollDeg,
      });
      setAiLastResult(directed);
      if (directed.sceneSuggestion && !sceneNote.trim()) {
        setSceneNote(directed.sceneSuggestion);
      }
      onNotify(`AI 已摆好表情：${directed.summaryZh}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI 解析表情失败');
    } finally {
      setAiDirecting(false);
    }
  };

  // Start MediaPipe FaceLandmarker Webcam Puppet
  const handleStartWebcam = async () => {
    if (webcamRunning) {
      stopWebcam();
      return;
    }
    setWebcamError(null);
    setWebcamLoading(true);
    setWebcamFrozen(false);

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器不支持摄像头访问（请确认使用 localhost 或 HTTPS）');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      webcamStreamRef.current = stream;

      if (!landmarkerRef.current) {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE_URL);
        const modelPath = customTaskUrl.trim() || DEFAULT_FACE_LANDMARKER_TASK_URL;
        const createLandmarker = (delegate: 'CPU' | 'GPU') =>
          vision.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate,
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          });
        // Prefer WASM SIMD CPU delegate to avoid WebGL2 context conflicts with the Three.js canvas
        try {
          landmarkerRef.current = await createLandmarker('CPU');
        } catch {
          landmarkerRef.current = await createLandmarker('GPU');
        }
      }

      webcamWeightsRef.current = {};
      webcamPoseRef.current = { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
      setWebcamTrackState('starting');
      setWebcamRunning(true);
      setWebcamLoading(false);
    } catch (err) {
      stopWebcam();
      setWebcamLoading(false);
      const rawMsg = err instanceof Error ? err.message : '无法开启摄像头表情追踪';
      const friendly = /fetch|network|failed|load/i.test(rawMsg)
        ? '摄像头表情模型下载失败（可能受网络限制），可在「高级设置」上传本地 face_landmarker.task 文件，或切换其他 3 个完全离线模式。'
        : rawMsg;
      setWebcamError(friendly);
      onNotify(friendly);
    }
  };

  // Bind webcam stream & run MediaPipe FaceLandmarker loop reliably AFTER <video> commits to DOM
  useEffect(() => {
    if (!webcamRunning || activeTab !== 'webcam') return;
    const video = videoRef.current;
    const stream = webcamStreamRef.current;
    if (!video || !stream) return;

    let cancelled = false;
    let lastTimestampMs = 0;
    let lastInferMs = 0;
    let consecutiveErrors = 0;
    let lastTrackState: 'starting' | 'no-face' | 'tracking' = 'starting';

    video.srcObject = stream;
    void video.play().catch((err) => {
      if (!cancelled) {
        const msg = err instanceof Error ? err.message : '无法播放摄像头画面';
        setWebcamError(msg);
      }
    });

    const loop = () => {
      if (cancelled) return;
      webcamRafRef.current = window.requestAnimationFrame(loop);

      const v = videoRef.current;
      const lm = landmarkerRef.current;
      if (!v || !lm || webcamFrozenRef.current) return;
      if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0 || v.paused) return;

      const nowMs = Math.floor(performance.now());
      // Run MediaPipe inference at ~33fps (immune to MediaStream currentTime quirks & 120Hz overload)
      if (nowMs - lastInferMs < 30) return;
      lastInferMs = nowMs;

      const ts = nowMs > lastTimestampMs ? nowMs : lastTimestampMs + 1;
      lastTimestampMs = ts;

      try {
        const res = lm.detectForVideo(v, ts);
        consecutiveErrors = 0;

        const cats = res.faceBlendshapes?.[0]?.categories;
        const mat = res.facialTransformationMatrixes?.[0]?.data;
        const hasFace = Boolean((cats && cats.length > 0) || (mat && mat.length >= 16));

        const nextState: 'no-face' | 'tracking' = hasFace ? 'tracking' : 'no-face';
        if (nextState !== lastTrackState) {
          lastTrackState = nextState;
          setWebcamTrackState(nextState);
        }

        if (cats && cats.length > 0) {
          const mapped = mapArkit52ToGnmWeights(cats, webcamSensitivityRef.current);
          webcamWeightsRef.current = smoothWeights(
            webcamWeightsRef.current,
            mapped,
            webcamSmoothingRef.current
          );
        }

        if (mat && mat.length >= 16) {
          const rawPose = extractHeadPoseFromMatrix4(mat, webcamMirrorRef.current);
          webcamPoseRef.current = smoothPose(
            webcamPoseRef.current,
            rawPose,
            webcamSmoothingRef.current
          );
        }

        if (hasFace) {
          setWebcamWeights({ ...webcamWeightsRef.current });
          setWebcamPose({ ...webcamPoseRef.current });
        }
      } catch (err) {
        consecutiveErrors += 1;
        if (consecutiveErrors === 10) {
          const msg = err instanceof Error ? err.message : '人脸追踪推理失败';
          setWebcamError(`追踪异常：${msg}`);
        }
      }
    };

    webcamRafRef.current = window.requestAnimationFrame(loop);

    return () => {
      cancelled = true;
      if (webcamRafRef.current) {
        window.cancelAnimationFrame(webcamRafRef.current);
        webcamRafRef.current = 0;
      }
    };
  }, [webcamRunning, activeTab]);

  // Start / Stop LivePortrait Real-Time Photorealistic Avatar
  const handleSaveLpUrl = async () => {
    setLpSavingUrl(true);
    setLpError(null);
    try {
      const { health } = await api.saveLivePortraitConfig(lpUrlInput.trim());
      setLpHealth(health);
      if (health.reachable) {
        onNotify(`已连接 LivePortrait GPU 服务（${health.gpu || 'GPU'}）`);
      } else {
        onNotify(health.error || '地址已保存，但服务暂未就绪');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存 LivePortrait 地址失败';
      setLpError(msg);
      onNotify(msg);
    } finally {
      setLpSavingUrl(false);
    }
  };

  const handleToggleLivePortrait = async () => {
    if (lpRunning || lpConnecting) {
      stopLivePortrait();
      return;
    }
    if (!persona) {
      onNotify('请先选择一位人设角色');
      return;
    }
    setLpError(null);
    setLpConnecting(true);

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器不支持摄像头访问');
      }
      // 1. Pre-extract persona face appearance features on Colab GPU
      const { prepared } = await api.prepareLivePortraitPersona(persona.id);
      lpWsUrlRef.current = prepared.wsUrl;

      // 2. Open local webcam
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      lpStreamRef.current = stream;
      setLpRunning(true);
      setLpConnecting(false);
      onNotify(`已预加载「${prepared.personaName}」真人外观（${prepared.timingMs}ms），开始实时驱动`);
    } catch (err) {
      stopLivePortrait();
      const msg = err instanceof Error ? err.message : '启动实时真人分身失败';
      setLpError(msg);
      onNotify(msg);
    }
  };

  // Live WebSocket frame pump (runs cleanly AFTER <video ref={lpVideoRef}> commits to DOM)
  useEffect(() => {
    if (!lpRunning || activeTab !== 'liveportrait') return;
    const video = lpVideoRef.current;
    const stream = lpStreamRef.current;
    const wsUrl = lpWsUrlRef.current;
    if (!video || !stream || !wsUrl) return;

    let cancelled = false;
    let inFlight = false;
    let lastSendMs = 0;
    let framesInWindow = 0;
    let windowStartMs = performance.now();
    let latestInferMs = 0;

    if (!lpCaptureCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      lpCaptureCanvasRef.current = c;
    }
    const captureCanvas = lpCaptureCanvasRef.current;
    const captureCtx = captureCanvas.getContext('2d');

    video.srcObject = stream;
    void video.play().catch(() => {});

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    lpWsRef.current = ws;

    ws.onopen = () => {
      if (cancelled) return;
      ws.send(
        JSON.stringify({
          type: 'config',
          drivingMultiplier: lpDrivingMult,
          followHeadPose: lpFollowHead,
          pasteBack: lpPasteBack,
          maxEdge: lpMaxEdge,
          jpegQuality: 84,
        })
      );
    };

    ws.onmessage = (evt) => {
      if (cancelled) return;
      if (typeof evt.data === 'string') {
        try {
          const msg = JSON.parse(evt.data) as { type?: string; message?: string };
          if (msg.type === 'error' && msg.message) {
            setLpError(msg.message);
            inFlight = false;
          }
        } catch {
          // ignore
        }
        return;
      }
      if (evt.data instanceof ArrayBuffer && evt.data.byteLength > 4) {
        inFlight = false;
        const view = new DataView(evt.data);
        latestInferMs = view.getUint32(0, true);
        const jpegBlob = new Blob([evt.data.slice(4)], { type: 'image/jpeg' });
        const nextUrl = URL.createObjectURL(jpegBlob);
        if (lpLastBlobUrlRef.current) {
          URL.revokeObjectURL(lpLastBlobUrlRef.current);
        }
        lpLastBlobUrlRef.current = nextUrl;
        setLpFrameUrl(nextUrl);

        framesInWindow += 1;
        const now = performance.now();
        if (now - windowStartMs >= 800) {
          const fps = Math.round((framesInWindow * 1000) / Math.max(1, now - windowStartMs));
          setLpStats({ fps, inferMs: latestInferMs });
          framesInWindow = 0;
          windowStartMs = now;
        }
      }
    };

    ws.onerror = () => {
      if (!cancelled) {
        setLpError('与 Colab LivePortrait 实时连接中断，请检查服务是否在线');
      }
    };

    ws.onclose = () => {
      if (!cancelled) {
        inFlight = false;
      }
    };

    const pump = () => {
      if (cancelled) return;
      lpRafRef.current = window.requestAnimationFrame(pump);

      if (ws.readyState !== WebSocket.OPEN || !captureCtx) return;
      const now = performance.now();
      // Backpressure: wait for previous GPU frame (with 2.5s watchdog)
      if (inFlight && now - lastSendMs < 2500) return;
      if (now - lastSendMs < 35) return;
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0 || video.paused) {
        return;
      }

      // Center-square crop from webcam onto 256x256 canvas
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const side = Math.min(vw, vh);
      const sx = (vw - side) * 0.5;
      const sy = (vh - side) * 0.5;
      captureCtx.drawImage(video, sx, sy, side, side, 0, 0, 256, 256);

      inFlight = true;
      lastSendMs = now;
      captureCanvas.toBlob(
        (blob) => {
          if (!blob || cancelled || ws.readyState !== WebSocket.OPEN) {
            inFlight = false;
            return;
          }
          void blob.arrayBuffer().then((buf) => {
            if (!cancelled && ws.readyState === WebSocket.OPEN) {
              ws.send(buf);
            } else {
              inFlight = false;
            }
          });
        },
        'image/jpeg',
        0.72
      );
    };

    lpRafRef.current = window.requestAnimationFrame(pump);

    return () => {
      cancelled = true;
      if (lpRafRef.current) {
        window.cancelAnimationFrame(lpRafRef.current);
        lpRafRef.current = 0;
      }
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }, [lpRunning, activeTab]);

  // Push live config changes over open WebSocket without reconnecting
  useEffect(() => {
    const ws = lpWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'config',
        drivingMultiplier: lpDrivingMult,
        followHeadPose: lpFollowHead,
        pasteBack: lpPasteBack,
        maxEdge: lpMaxEdge,
      })
    );
  }, [lpDrivingMult, lpFollowHead, lpPasteBack, lpMaxEdge]);

  const handleCalibrateLp = () => {
    const ws = lpWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'calibrate' }));
      onNotify('已重新校准自然表情零位');
    }
  };

  const handleSnapshotLp = () => {
    if (!lpFrameUrl) return;
    fetch(lpFrameUrl)
      .then((r) => r.blob())
      .then((blob) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setLpSnapshotUrl(reader.result);
            onNotify('已定格保存当前实时真人帧');
          }
        };
        reader.readAsDataURL(blob);
      })
      .catch(() => {});
  };

  // Start Text-to-Speech Lip-Sync Talking Avatar
  const handleStartTtsTalk = () => {
    if (talkPlaying && talkSource === 'tts') {
      stopTalking();
      return;
    }
    stopTalking();
    const content = talkText.trim();
    if (!content) {
      onNotify('请先输入一句想让 TA 说的台词');
      return;
    }

    const { keyframes, totalSec } = buildVisemeTimelineFromText(content, talkRate, talkIntensity);
    const startMs = performance.now();
    setTalkPlaying(true);
    setTalkSource('tts');

    let speechEnded = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(content);
        utter.rate = talkRate;
        utter.lang = /[\u4e00-\u9fff]/.test(content) ? 'zh-CN' : 'en-US';
        const voice = talkVoices.find((v) => v.voiceURI === selectedVoiceUri);
        if (voice) utter.voice = voice;
        utter.onend = () => {
          speechEnded = true;
        };
        utter.onerror = () => {
          // Keep visual animation running smoothly even if browser TTS audio is unavailable
        };
        window.speechSynthesis.speak(utter);
      } catch {
        // Visual timeline continues independently
      }
    }

    const tick = () => {
      const elapsedSec = (performance.now() - startMs) / 1000;
      if (speechEnded || elapsedSec >= totalSec + 0.35) {
        stopTalking();
        return;
      }
      const { weights, poseDelta } = sampleVisemeTimeline(keyframes, elapsedSec);
      setTalkWeights(weights);
      setTalkPose(poseDelta);
      setTalkLevel(Math.min(1, (weights.SURPRISE ?? 0) + (weights.SMILE_WIDE ?? 0) * 0.5));
      talkRafRef.current = window.requestAnimationFrame(tick);
    };
    talkRafRef.current = window.requestAnimationFrame(tick);
  };

  // Start Live Microphone Audio-to-Lip-Sync
  const handleToggleMicTalk = async () => {
    if (talkPlaying && talkSource === 'mic') {
      stopTalking();
      return;
    }
    stopTalking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const startMs = performance.now();
      setTalkPlaying(true);
      setTalkSource('mic');

      const tick = () => {
        analyser.getByteFrequencyData(bins);
        const elapsed = (performance.now() - startMs) / 1000;
        const { weights, poseDelta, rms } = mapAudioSpectrumToGnmWeights(
          bins,
          talkIntensity,
          elapsed
        );
        setTalkWeights(weights);
        setTalkPose(poseDelta);
        setTalkLevel(Math.min(1, rms * 2.4));
        talkRafRef.current = window.requestAnimationFrame(tick);
      };
      talkRafRef.current = window.requestAnimationFrame(tick);
    } catch (err) {
      stopTalking();
      onNotify(err instanceof Error ? err.message : '无法开启麦克风实时跟口型');
    }
  };

  // Start Audio File Lip-Sync
  const handleAudioFileUpload = async (file: File) => {
    stopTalking();
    try {
      const objectUrl = URL.createObjectURL(file);
      audioObjectUrlRef.current = objectUrl;
      const audio = new Audio(objectUrl);
      audioElRef.current = audio;

      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.62;
      source.connect(analyser);
      analyser.connect(ctx.destination);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const startMs = performance.now();
      setTalkPlaying(true);
      setTalkSource('audio-file');

      audio.onended = () => stopTalking();
      await audio.play();

      const tick = () => {
        analyser.getByteFrequencyData(bins);
        const elapsed = (performance.now() - startMs) / 1000;
        const { weights, poseDelta, rms } = mapAudioSpectrumToGnmWeights(
          bins,
          talkIntensity,
          elapsed
        );
        setTalkWeights(weights);
        setTalkPose(poseDelta);
        setTalkLevel(Math.min(1, rms * 2.4));
        talkRafRef.current = window.requestAnimationFrame(tick);
      };
      talkRafRef.current = window.requestAnimationFrame(tick);
    } catch (err) {
      stopTalking();
      onNotify(err instanceof Error ? err.message : '播放音频驱动口型失败');
    }
  };

  // Shoot realistic portrait from current 3D pose + expression weights
  const handleShootCurrentPose = async () => {
    if (!persona) {
      onNotify('请先在左侧选择一位人设角色');
      return;
    }
    const pose = viewportRef.current?.getPoseDeg() || cameraPose;
    setShooting(true);
    try {
      const { result } = await api.shootGnmOpenLabPose({
        personaId: persona.id,
        yawDeg: pose.yawDeg,
        pitchDeg: pose.pitchDeg,
        rollDeg: pose.rollDeg,
        expressionWeights: activeExpressionWeights,
        sceneNote: sceneNote.trim() || undefined,
        aspectRatio,
      });
      setShootResult(result);
      onNotify(`已按当前 3D 视角生成写实照（${(result.timingMs / 1000).toFixed(1)}s）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成写实照失败');
    } finally {
      setShooting(false);
    }
  };

  // Export ControlNet 4-pack (Clay + Depth + Normal + Mask + Pose JSON)
  const handleExportControlNetPack = async () => {
    const pose = viewportRef.current?.getPoseDeg() || cameraPose;
    const sizePreset =
      EXPORT_SIZE_PRESETS.find((s) => s.id === exportSizeId) || EXPORT_SIZE_PRESETS[0]!;
    setExportingPack(true);
    try {
      const { pack } = await api.exportGnmOpenLabControlNetPack({
        personaId: persona?.id,
        yawDeg: pose.yawDeg,
        pitchDeg: pose.pitchDeg,
        rollDeg: pose.rollDeg,
        expressionWeights: activeExpressionWeights,
        width: sizePreset.width,
        height: sizePreset.height,
      });
      setControlNetPack(pack);
      onNotify(`ControlNet 四件套已生成（${pack.timingMs}ms）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成 ControlNet 控制图四件套失败');
    } finally {
      setExportingPack(false);
    }
  };

  // Bundle ControlNet 4-pack + pose.json into a single ZIP download
  const handleDownloadControlNetZip = async () => {
    if (!controlNetPack) return;
    setDownloadingZip(true);
    try {
      const urls: Array<{ name: string; url: string }> = [
        { name: '01-clay.png', url: controlNetPack.clayUrl },
        { name: '02-depth.png', url: controlNetPack.depthUrl },
        { name: '03-normal.png', url: controlNetPack.normalUrl },
        { name: '04-mask.png', url: controlNetPack.maskUrl },
        { name: '05-pose.json', url: controlNetPack.poseJsonUrl },
      ];
      const entries: ZipEntryInput[] = [];
      for (const item of urls) {
        const resp = await fetch(item.url, { credentials: 'same-origin' });
        if (!resp.ok) throw new Error(`拉取 ${item.name} 失败`);
        const bytes = new Uint8Array(await resp.arrayBuffer());
        entries.push({ name: item.name, data: bytes });
      }
      const zipBytes = buildZipArchive(entries);
      const zipBlob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
      const base = sanitizeArchiveFilename(persona?.name || 'gnm-head');
      triggerBlobDownload(zipBlob, `${base}-controlnet-4pack.zip`);
      onNotify('ControlNet 四件套 ZIP 已开始下载');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包下载四件套失败');
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadGlb = () => {
    const url = api.getGnmOpenLabGlbUrl(persona?.id, true);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeArchiveFilename(persona?.name || 'gnm-head')}-gnm-rig.glb`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify('标准 .glb（含 20 组表情 Morph Targets）已开始下载');
  };

  const effectivePose = useMemo(() => {
    if (activeDrivenPose) {
      return {
        yawDeg: Math.round((cameraPose.yawDeg + activeDrivenPose.yawDeg) * 10) / 10,
        pitchDeg: Math.round((cameraPose.pitchDeg + activeDrivenPose.pitchDeg) * 10) / 10,
        rollDeg: activeDrivenPose.rollDeg,
      };
    }
    return cameraPose;
  }, [cameraPose, activeDrivenPose]);

  const expressionCatalog = meta?.expressions || [];

  return (
    <div className="open-lab-shell" data-testid="gnm-open-lab-view">
      {/* 顶部极简栏 */}
      <header className="open-lab-topbar">
        <div className="open-lab-title-group">
          <span className="open-lab-badge">OPEN 3D LAB</span>
          <h2 className="open-lab-title">开源 3D 实验室</h2>
          <PersonaSwitcher
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            variant="pill"
            testId="open-lab-persona-switcher"
          />
          {meta && (
            <span
              className={`open-lab-status-pill ${meta.ready ? 'ready' : 'pending'}`}
              data-testid="open-lab-rig-status"
            >
              <span className="open-lab-dot" />
              {meta.meshSource === 'persona-obj'
                ? `人设专属 3D 骨相 · ${loadedTargetNames.length || meta.expressions.length} 表情`
                : meta.meshSource === 'offline-neutral'
                  ? `通用 3D 骨架 · ${loadedTargetNames.length || meta.expressions.length} 表情`
                  : '离线 3D 骨架未初始化'}
            </span>
          )}
        </div>

        {/* 4 个单页单目标模式切换 */}
        <nav className="open-lab-tabs" role="tablist" aria-label="开源 3D 实验模式">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'interactive'}
            className={`open-lab-tab ${activeTab === 'interactive' ? 'active' : ''}`}
            onClick={() => handleSelectTab('interactive')}
            data-testid="open-lab-tab-interactive"
          >
            3D 互动预览
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'webcam'}
            className={`open-lab-tab ${activeTab === 'webcam' ? 'active' : ''}`}
            onClick={() => handleSelectTab('webcam')}
            data-testid="open-lab-tab-webcam"
          >
            摄像头驱偶
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'liveportrait'}
            className={`open-lab-tab ${activeTab === 'liveportrait' ? 'active' : ''}`}
            onClick={() => handleSelectTab('liveportrait')}
            data-testid="open-lab-tab-liveportrait"
          >
            实时真人分身<span className="open-lab-tab-badge">GPU</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'talking'}
            className={`open-lab-tab ${activeTab === 'talking' ? 'active' : ''}`}
            onClick={() => handleSelectTab('talking')}
            data-testid="open-lab-tab-talking"
          >
            开口说话
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'export'}
            className={`open-lab-tab ${activeTab === 'export' ? 'active' : ''}`}
            onClick={() => handleSelectTab('export')}
            data-testid="open-lab-tab-export"
          >
            资产与控制图导出
          </button>
        </nav>
      </header>

      {/* 主体双栏：左 60fps 实时 3D 视口（或实时真人分身画布）+ 右单目标操作与结果区 */}
      <div className="open-lab-body">
        {activeTab !== 'liveportrait' && !metaLoading && meta && !meta.ready ? (
          <div className="open-lab-empty-card">
            <h3>本地离线 3D 骨架尚未准备就绪</h3>
            <p>
              先完成一次本地 3D 骨架初始化（约 10 秒），即可永久零 GPU 离线畅玩实时 3D 旋转、摄像头驱偶、开口说话与 GLB/ControlNet 导出。
            </p>
            {onOpenOffline3dModal && (
              <button
                type="button"
                className="open-lab-primary-btn"
                onClick={onOpenOffline3dModal}
              >
                去初始化 3D 离线引擎
              </button>
            )}
          </div>
        ) : (
          <>
            {/* 左侧：共享 60fps Three.js 实时 3D 画布 / 实时真人分身画布 */}
            <section className="open-lab-stage-pane">
              <div className="open-lab-stage-card">
                {activeTab === 'liveportrait' ? (
                  <>
                    <div className="open-lab-lp-stage" data-testid="open-lab-lp-stage">
                      {lpRunning && lpFrameUrl ? (
                        <img
                          className="open-lab-lp-frame"
                          src={lpFrameUrl}
                          alt="实时真人分身画面"
                        />
                      ) : meta?.portraitUrl || persona?.coverImageUrl ? (
                        <>
                          <img
                            className="open-lab-lp-frame"
                            src={meta?.portraitUrl || persona?.coverImageUrl}
                            alt={persona?.name || '人设锁脸照'}
                          />
                          <span className="open-lab-lp-standby-pill">
                            {lpConnecting
                              ? '正在把人设外观载入 A100/GPU 显存…'
                              : lpRunning
                                ? '已接通，等待首帧真人画面回传…'
                                : '待机中 · 点击右侧「开启实时真人分身」立刻驱动'}
                          </span>
                        </>
                      ) : (
                        <span className="open-lab-lp-standby-pill">
                          请先选择已完成锁脸定妆的人设角色
                        </span>
                      )}
                    </div>

                    {/* 顶部实时帧率与 GPU 状态 HUD */}
                    <div className="open-lab-stage-hud">
                      <span className="open-lab-hud-chip">
                        {lpRunning
                          ? `${lpStats.fps} FPS · GPU ${lpStats.inferMs}ms`
                          : lpHealth?.reachable
                            ? `在线 · ${lpHealth.gpu || 'GPU Ready'}`
                            : '未连接 GPU Worker'}
                      </span>
                    </div>

                    {/* 右上角本人摄像头镜像小窗 */}
                    {lpRunning && (
                      <div className="open-lab-webcam-pip">
                        <video
                          ref={lpVideoRef}
                          autoPlay
                          playsInline
                          muted
                          className="is-mirrored"
                        />
                        <span className="open-lab-pip-tag">实时驱动中</span>
                      </div>
                    )}

                    <div className="open-lab-stage-hint">
                      LivePortrait PyTorch FP16 实时神经渲染 · 完整保留人设真实发丝、肤质、服饰与背景光影
                    </div>
                  </>
                ) : (
                  <>
                    <GnmThreeViewport
                      ref={viewportRef}
                      glbUrl={meta?.ready ? meta.glbUrl : null}
                      shaderMode={shaderMode}
                      expressionWeights={activeExpressionWeights}
                      drivenPoseDeg={activeDrivenPose}
                      enableIdleAlive={!webcamRunning && !webcamFrozen && !talkPlaying}
                      onCameraPoseChange={setCameraPose}
                      onLoaded={({ targetNames }) => setLoadedTargetNames(targetNames)}
                      onError={onNotify}
                    />

                    {/* 顶部轻量视角读数 + 复位 */}
                    <div className="open-lab-stage-hud">
                      <span className="open-lab-hud-chip">
                        左右 {effectivePose.yawDeg > 0 ? `+${effectivePose.yawDeg}` : effectivePose.yawDeg}° · 俯仰{' '}
                        {effectivePose.pitchDeg > 0 ? `+${effectivePose.pitchDeg}` : effectivePose.pitchDeg}°
                      </span>
                      <button
                        type="button"
                        className="open-lab-hud-reset"
                        onClick={() => {
                          viewportRef.current?.resetCamera();
                          setAiPoseDeg(null);
                        }}
                        title="重置视角到正面"
                      >
                        回正面
                      </button>
                    </div>

                    {/* 摄像头模式右上角镜像小窗 */}
                    {activeTab === 'webcam' && webcamRunning && (
                      <div className="open-lab-webcam-pip">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className={webcamMirror ? 'is-mirrored' : ''}
                        />
                        <span className="open-lab-pip-tag">
                          {webcamFrozen
                            ? '已定格'
                            : webcamTrackState === 'tracking'
                              ? '已锁定人脸'
                              : webcamTrackState === 'no-face'
                                ? '未检测到人脸'
                                : '等待画面…'}
                        </span>
                      </div>
                    )}

                    {/* 说话模式底部极简声波进度条 */}
                    {activeTab === 'talking' && talkPlaying && (
                      <div className="open-lab-talk-meter" aria-hidden="true">
                        <span className="open-lab-talk-dot" />
                        <span>
                          {talkSource === 'tts'
                            ? '正在朗读并同步唇舌动画…'
                            : talkSource === 'mic'
                              ? '正在收听麦克风实时跟口型…'
                              : '正在按音频节奏同步口型…'}
                        </span>
                        <div className="open-lab-talk-bar">
                          <div
                            className="open-lab-talk-fill"
                            style={{ width: `${Math.round(Math.min(1, talkLevel) * 100)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="open-lab-stage-hint">
                      鼠标左键拖拽旋转 · 滚轮缩放 · 实时 60fps 本地 WebGL 渲染（零算力消耗）
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* 右侧：当前模式的极简主操作区 + 默认折叠的高级设置 */}
            <section className="open-lab-control-pane">
              {/* 模式 1：3D 互动预览 */}
              {activeTab === 'interactive' && (
                <div className="open-lab-panel">
                  <div className="open-lab-panel-head">
                    <h3>一句话 AI 控全脸，或手动拖角度一键出图</h3>
                    <p>
                      直接用自然语言描述神态和朝向，AI 自动组合多维表情与转头角度，满意后一键出同神态写实照。
                    </p>
                  </div>

                  {/* 一句话 AI 控表情输入框 */}
                  <div className="open-lab-ai-bar">
                    <input
                      type="text"
                      className="open-lab-input"
                      value={aiInstruction}
                      onChange={(e) => setAiInstruction(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !aiDirecting) {
                          void handleAiDirectPose();
                        }
                      }}
                      placeholder="试试输入：微微向右歪头，左眼微眯带一点冷笑…"
                      data-testid="open-lab-ai-pose-input"
                    />
                    <button
                      type="button"
                      className="open-lab-secondary-btn open-lab-ai-go-btn"
                      disabled={aiDirecting}
                      onClick={() => void handleAiDirectPose()}
                      data-testid="open-lab-ai-pose-btn"
                    >
                      {aiDirecting ? '解析中…' : 'AI 摆表情'}
                    </button>
                  </div>

                  {aiLastResult && (
                    <div className="open-lab-ai-pill" data-testid="open-lab-ai-pose-summary">
                      <span>
                        AI 导演：<strong>{aiLastResult.summaryZh}</strong>（左右 {aiLastResult.yawDeg}° · 俯仰{' '}
                        {aiLastResult.pitchDeg}° · 歪头 {aiLastResult.rollDeg}°）
                      </span>
                      <button
                        type="button"
                        className="open-lab-link-btn"
                        onClick={() => handleQuickExpression('neutral')}
                      >
                        复位
                      </button>
                    </div>
                  )}

                  {/* 快捷表情胶囊 */}
                  <div className="open-lab-chip-row" aria-label="快捷表情">
                    {QUICK_EXPRESSIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`open-lab-chip ${quickExprId === item.id ? 'active' : ''}`}
                        onClick={() => handleQuickExpression(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="open-lab-primary-actions">
                    <button
                      type="button"
                      className="open-lab-primary-btn"
                      disabled={shooting || !persona}
                      onClick={() => void handleShootCurrentPose()}
                      data-testid="open-lab-shoot-btn"
                    >
                      {shooting ? '正在按当前 3D 视角出图…' : '按当前视角生成写实照'}
                    </button>
                  </div>

                  {/* 默认折叠的高级设置 */}
                  <div className="open-lab-advanced">
                    <button
                      type="button"
                      className="open-lab-advanced-toggle"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                    >
                      <span>高级设置（材质 / 20 维表情滑块 / 场景微调）</span>
                      <span>{advancedOpen ? '收起' : '展开'}</span>
                    </button>
                    {advancedOpen && (
                      <div className="open-lab-advanced-body">
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">实时材质球</label>
                          <div className="open-lab-chip-row compact">
                            {SHADER_OPTIONS.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                className={`open-lab-chip small ${shaderMode === opt.id ? 'active' : ''}`}
                                onClick={() => setShaderMode(opt.id)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">画面场景补充（可选）</label>
                          <input
                            type="text"
                            className="open-lab-input"
                            value={sceneNote}
                            onChange={(e) => setSceneNote(e.target.value)}
                            placeholder="例如：午后咖啡馆窗边自然光、日系胶片质感"
                          />
                        </div>

                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">出图比例</label>
                          <div className="open-lab-chip-row compact">
                            {(['3:4', '1:1', '9:16', '4:3'] as AspectRatio[]).map((r) => (
                              <button
                                key={r}
                                type="button"
                                className={`open-lab-chip small ${aspectRatio === r ? 'active' : ''}`}
                                onClick={() => setAspectRatio(r)}
                              >
                                {r}
                              </button>
                            ))}
                          </div>
                        </div>

                        {expressionCatalog.length > 0 && (
                          <div className="open-lab-adv-block">
                            <div className="open-lab-adv-label-row">
                              <label className="open-lab-adv-label">20 维表情微调</label>
                              <button
                                type="button"
                                className="open-lab-link-btn"
                                onClick={() => handleQuickExpression('neutral')}
                              >
                                全部清零
                              </button>
                            </div>
                            <div className="open-lab-sliders-grid">
                              {expressionCatalog.map((exp) => {
                                const val = manualWeights[exp.key] ?? 0;
                                return (
                                  <label key={exp.key} className="open-lab-slider-item">
                                    <span className="open-lab-slider-head">
                                      <span>{exp.label}</span>
                                      <span>{Math.round(val * 100)}%</span>
                                    </span>
                                    <input
                                      type="range"
                                      min={0}
                                      max={1.2}
                                      step={0.05}
                                      value={val}
                                      onChange={(e) => {
                                        const v = Number(e.target.value);
                                        setQuickExprId('custom');
                                        setManualWeights((prev) => {
                                          const next = { ...prev };
                                          if (v < 0.01) delete next[exp.key];
                                          else next[exp.key] = v;
                                          return next;
                                        });
                                      }}
                                    />
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 模式 2：摄像头驱偶 */}
              {activeTab === 'webcam' && (
                <div className="open-lab-panel">
                  <div className="open-lab-panel-head">
                    <h3>真人对着镜头演表情，3D 人头实时同步</h3>
                    <p>基于 MediaPipe ARKit-52 浏览器端零 GPU 捕捉，随时定格最自然的一帧出图。</p>
                  </div>

                  <div className="open-lab-primary-actions">
                    <button
                      type="button"
                      className="open-lab-primary-btn"
                      disabled={webcamLoading}
                      onClick={() => void handleStartWebcam()}
                      data-testid="open-lab-webcam-toggle-btn"
                    >
                      {webcamLoading
                        ? '正在初始化摄像头与人脸追踪…'
                        : webcamRunning
                          ? '关闭摄像头'
                          : '开启摄像头同步表情'}
                    </button>

                    {webcamRunning && (
                      <button
                        type="button"
                        className="open-lab-secondary-btn"
                        onClick={() => setWebcamFrozen((v) => !v)}
                      >
                        {webcamFrozen ? '恢复实时同步' : '定格当前表情'}
                      </button>
                    )}

                    {(webcamRunning || webcamFrozen) && persona && (
                      <button
                        type="button"
                        className="open-lab-secondary-btn"
                        disabled={shooting}
                        onClick={() => void handleShootCurrentPose()}
                      >
                        {shooting ? '生成中…' : '按当前表情出图'}
                      </button>
                    )}
                  </div>

                  {webcamError && <div className="open-lab-inline-alert">{webcamError}</div>}

                  {/* 默认折叠的高级设置 */}
                  <div className="open-lab-advanced">
                    <button
                      type="button"
                      className="open-lab-advanced-toggle"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                    >
                      <span>高级设置（灵敏度 / 平滑度 / 离线模型）</span>
                      <span>{advancedOpen ? '收起' : '展开'}</span>
                    </button>
                    {advancedOpen && (
                      <div className="open-lab-advanced-body">
                        <label className="open-lab-slider-item">
                          <span className="open-lab-slider-head">
                            <span>表情灵敏度</span>
                            <span>{webcamSensitivity.toFixed(2)}×</span>
                          </span>
                          <input
                            type="range"
                            min={0.5}
                            max={1.6}
                            step={0.05}
                            value={webcamSensitivity}
                            onChange={(e) => setWebcamSensitivity(Number(e.target.value))}
                          />
                        </label>
                        <label className="open-lab-slider-item">
                          <span className="open-lab-slider-head">
                            <span>防抖平滑度</span>
                            <span>{Math.round(webcamSmoothing * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0.15}
                            max={0.75}
                            step={0.05}
                            value={webcamSmoothing}
                            onChange={(e) => setWebcamSmoothing(Number(e.target.value))}
                          />
                        </label>
                        <label className="open-lab-checkbox-row">
                          <input
                            type="checkbox"
                            checked={webcamMirror}
                            onChange={(e) => setWebcamMirror(e.target.checked)}
                          />
                          <span>左右镜像（像照镜子一样自然）</span>
                        </label>
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">
                            自定义本地 face_landmarker.task（弱网备用）
                          </label>
                          <input
                            type="file"
                            accept=".task"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              setCustomTaskUrl(URL.createObjectURL(f));
                              landmarkerRef.current = null;
                              onNotify('已加载本地 MediaPipe 模型文件，重新点击开启摄像头生效');
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 模式 2.5：实时真人分身（LivePortrait Colab GPU WebSocket） */}
              {activeTab === 'liveportrait' && (
                <div className="open-lab-panel">
                  <div className="open-lab-panel-head">
                    <h3>跟真人视频一样，实时驱动人设高清照</h3>
                    <p>
                      把你的摄像头表情和转头实时推给 Colab GPU（LivePortrait FP16），完整保留人设真实头发、肤质、服装与环境光影。
                    </p>
                  </div>

                  <div className={`open-lab-lp-status-box ${lpHealth?.reachable ? 'online' : ''}`}>
                    <span>
                      {lpHealthLoading
                        ? '正在检测 Colab GPU 实时服务…'
                        : lpHealth?.reachable
                          ? `GPU 在线：${lpHealth.gpu || 'CUDA GPU'}`
                          : '尚未连上 Colab LivePortrait 服务'}
                    </span>
                    <button
                      type="button"
                      className="open-lab-link-btn"
                      onClick={() => void refreshLpHealth()}
                    >
                      刷新状态
                    </button>
                  </div>

                  {!lpHealth?.reachable && (
                    <div className="open-lab-lp-config-row">
                      <input
                        type="text"
                        className="open-lab-input"
                        value={lpUrlInput}
                        onChange={(e) => setLpUrlInput(e.target.value)}
                        placeholder="粘贴 Colab 输出的 https://xxxx.trycloudflare.com"
                      />
                      <button
                        type="button"
                        className="open-lab-secondary-btn"
                        disabled={lpSavingUrl || !lpUrlInput.trim()}
                        onClick={() => void handleSaveLpUrl()}
                      >
                        {lpSavingUrl ? '连接中…' : '连接'}
                      </button>
                    </div>
                  )}

                  <div className="open-lab-primary-actions">
                    <button
                      type="button"
                      className="open-lab-primary-btn"
                      disabled={lpConnecting || !persona || !lpHealth?.reachable}
                      onClick={() => void handleToggleLivePortrait()}
                      data-testid="open-lab-lp-toggle-btn"
                    >
                      {lpConnecting
                        ? '正在载入人设到 GPU 显存…'
                        : lpRunning
                          ? '停止实时分身'
                          : '开启实时真人分身'}
                    </button>

                    {lpRunning && (
                      <>
                        <button
                          type="button"
                          className="open-lab-secondary-btn"
                          onClick={handleCalibrateLp}
                        >
                          校准表情零位
                        </button>
                        <button
                          type="button"
                          className="open-lab-secondary-btn"
                          disabled={!lpFrameUrl}
                          onClick={handleSnapshotLp}
                        >
                          定格抓拍
                        </button>
                      </>
                    )}
                  </div>

                  {lpError && <div className="open-lab-inline-alert">{lpError}</div>}

                  {/* 默认折叠的高级设置 */}
                  <div className="open-lab-advanced">
                    <button
                      type="button"
                      className="open-lab-advanced-toggle"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                    >
                      <span>高级设置（表情力度 / 画质 / 转头跟随 / GPU 地址）</span>
                      <span>{advancedOpen ? '收起' : '展开'}</span>
                    </button>
                    {advancedOpen && (
                      <div className="open-lab-advanced-body">
                        <label className="open-lab-slider-item">
                          <span className="open-lab-slider-head">
                            <span>表情驱动强度</span>
                            <span>{lpDrivingMult.toFixed(2)}×</span>
                          </span>
                          <input
                            type="range"
                            min={0.5}
                            max={1.5}
                            step={0.05}
                            value={lpDrivingMult}
                            onChange={(e) => setLpDrivingMult(Number(e.target.value))}
                          />
                        </label>
                        <label className="open-lab-checkbox-row">
                          <input
                            type="checkbox"
                            checked={lpFollowHead}
                            onChange={(e) => setLpFollowHead(e.target.checked)}
                          />
                          <span>跟随头部左右转动与点头</span>
                        </label>
                        <label className="open-lab-checkbox-row">
                          <input
                            type="checkbox"
                            checked={lpPasteBack}
                            onChange={(e) => setLpPasteBack(e.target.checked)}
                          />
                          <span>无缝融合回原图头发与背景</span>
                        </label>
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">实时画面清晰度</label>
                          <div className="open-lab-chip-row compact">
                            {[
                              { v: 512, label: '512px 流畅' },
                              { v: 640, label: '640px 均衡' },
                              { v: 800, label: '800px 超清' },
                            ].map((opt) => (
                              <button
                                key={opt.v}
                                type="button"
                                className={`open-lab-chip small ${lpMaxEdge === opt.v ? 'active' : ''}`}
                                onClick={() => setLpMaxEdge(opt.v)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">Colab Worker 服务地址</label>
                          <div className="open-lab-lp-config-row">
                            <input
                              type="text"
                              className="open-lab-input"
                              value={lpUrlInput}
                              onChange={(e) => setLpUrlInput(e.target.value)}
                              placeholder="https://xxxx.trycloudflare.com"
                            />
                            <button
                              type="button"
                              className="open-lab-secondary-btn"
                              disabled={lpSavingUrl}
                              onClick={() => void handleSaveLpUrl()}
                            >
                              保存
                            </button>
                          </div>
                          <pre className="open-lab-lp-code">
                            colab run -s liveportrait scripts/colab-deploy-liveportrait-worker.py
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>

                  {lpSnapshotUrl && (
                    <div className="open-lab-result-card">
                      <div className="open-lab-result-head">
                        <span>实时真人抓拍</span>
                        <a
                          className="open-lab-link-btn"
                          href={lpSnapshotUrl}
                          download={`${sanitizeArchiveFilename(persona?.name || 'avatar')}-live.jpg`}
                        >
                          下载抓拍照
                        </a>
                      </div>
                      <img
                        className="open-lab-shoot-main"
                        src={lpSnapshotUrl}
                        alt="LivePortrait 实时抓拍照"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 模式 3：开口说话 */}
              {activeTab === 'talking' && (
                <div className="open-lab-panel">
                  <div className="open-lab-panel-head">
                    <h3>输入台词或接麦克风，实时驱动唇舌与眨眼</h3>
                    <p>基于音素协同发音与音频频谱分析，本地零费用即时试演数字人口播效果。</p>
                  </div>

                  <textarea
                    className="open-lab-textarea"
                    rows={3}
                    value={talkText}
                    onChange={(e) => setTalkText(e.target.value)}
                    placeholder="输入一句台词，点下方按钮让 TA 开口说…"
                    data-testid="open-lab-talk-input"
                  />

                  <div className="open-lab-primary-actions">
                    <button
                      type="button"
                      className="open-lab-primary-btn"
                      onClick={handleStartTtsTalk}
                      data-testid="open-lab-talk-play-btn"
                    >
                      {talkPlaying && talkSource === 'tts' ? '停止朗读' : '让 TA 开口说'}
                    </button>
                    <button
                      type="button"
                      className="open-lab-secondary-btn"
                      onClick={() => void handleToggleMicTalk()}
                    >
                      {talkPlaying && talkSource === 'mic' ? '停止麦克风' : '麦克风实时跟口型'}
                    </button>
                  </div>

                  {/* 默认折叠的高级设置 */}
                  <div className="open-lab-advanced">
                    <button
                      type="button"
                      className="open-lab-advanced-toggle"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                    >
                      <span>高级设置（音色 / 语速 / 口型幅度 / 上传音频）</span>
                      <span>{advancedOpen ? '收起' : '展开'}</span>
                    </button>
                    {advancedOpen && (
                      <div className="open-lab-advanced-body">
                        {talkVoices.length > 0 && (
                          <div className="open-lab-adv-block">
                            <label className="open-lab-adv-label">浏览器朗读音色</label>
                            <select
                              className="open-lab-select"
                              value={selectedVoiceUri}
                              onChange={(e) => setSelectedVoiceUri(e.target.value)}
                            >
                              {talkVoices.map((v) => (
                                <option key={v.voiceURI} value={v.voiceURI}>
                                  {v.name} ({v.lang})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <label className="open-lab-slider-item">
                          <span className="open-lab-slider-head">
                            <span>朗读语速</span>
                            <span>{talkRate.toFixed(1)}×</span>
                          </span>
                          <input
                            type="range"
                            min={0.6}
                            max={1.5}
                            step={0.1}
                            value={talkRate}
                            onChange={(e) => setTalkRate(Number(e.target.value))}
                          />
                        </label>
                        <label className="open-lab-slider-item">
                          <span className="open-lab-slider-head">
                            <span>口型开合幅度</span>
                            <span>{Math.round(talkIntensity * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0.5}
                            max={1.4}
                            step={0.05}
                            value={talkIntensity}
                            onChange={(e) => setTalkIntensity(Number(e.target.value))}
                          />
                        </label>
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">上传本地音频（MP3 / WAV）驱动口型</label>
                          <input
                            type="file"
                            accept="audio/*"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleAudioFileUpload(f);
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 模式 4：资产与控制图导出 */}
              {activeTab === 'export' && (
                <div className="open-lab-panel">
                  <div className="open-lab-panel-head">
                    <h3>导出标准 3D 资产与 ComfyUI / ControlNet 四件套</h3>
                    <p>
                      一键导出带 20 组表情 Morph Targets 的标准 <code>.glb</code>（兼容 Blender / Unity / Unreal），或按当前视角导出灰模 + 深度 + 法线 + 蒙版四件套。
                    </p>
                  </div>

                  <div className="open-lab-primary-actions">
                    <button
                      type="button"
                      className="open-lab-primary-btn"
                      onClick={handleDownloadGlb}
                      disabled={!meta?.ready}
                      data-testid="open-lab-export-glb-btn"
                    >
                      下载标准 .glb 表情模型
                    </button>
                    <button
                      type="button"
                      className="open-lab-secondary-btn"
                      onClick={() => void handleExportControlNetPack()}
                      disabled={exportingPack || !meta?.ready}
                      data-testid="open-lab-export-controlnet-btn"
                    >
                      {exportingPack ? '正在渲染四件套…' : '生成 ControlNet 四件套'}
                    </button>
                  </div>

                  {/* 默认折叠的高级设置 */}
                  <div className="open-lab-advanced">
                    <button
                      type="button"
                      className="open-lab-advanced-toggle"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                    >
                      <span>高级设置（控制图输出分辨率 / 实时材质预览）</span>
                      <span>{advancedOpen ? '收起' : '展开'}</span>
                    </button>
                    {advancedOpen && (
                      <div className="open-lab-advanced-body">
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">四件套输出尺寸</label>
                          <div className="open-lab-chip-row compact">
                            {EXPORT_SIZE_PRESETS.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                className={`open-lab-chip small ${exportSizeId === p.id ? 'active' : ''}`}
                                onClick={() => setExportSizeId(p.id)}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="open-lab-adv-block">
                          <label className="open-lab-adv-label">实时预览材质切换</label>
                          <div className="open-lab-chip-row compact">
                            {SHADER_OPTIONS.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                className={`open-lab-chip small ${shaderMode === opt.id ? 'active' : ''}`}
                                onClick={() => setShaderMode(opt.id)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ControlNet 四件套结果预览 */}
                  {controlNetPack && (
                    <div className="open-lab-result-card" data-testid="open-lab-controlnet-result">
                      <div className="open-lab-result-head">
                        <span>
                          四件套已就绪（{controlNetPack.width}×{controlNetPack.height} ·{' '}
                          {controlNetPack.timingMs}ms）
                        </span>
                        <button
                          type="button"
                          className="open-lab-link-btn"
                          disabled={downloadingZip}
                          onClick={() => void handleDownloadControlNetZip()}
                        >
                          {downloadingZip ? '打包中…' : '打包下载 ZIP'}
                        </button>
                      </div>
                      <div className="open-lab-4pack-grid">
                        <figure>
                          <img src={controlNetPack.clayUrl} alt="Clay 灰模" />
                          <figcaption>Clay 灰模</figcaption>
                        </figure>
                        <figure>
                          <img src={controlNetPack.depthUrl} alt="Depth 深度" />
                          <figcaption>Depth 深度</figcaption>
                        </figure>
                        <figure>
                          <img src={controlNetPack.normalUrl} alt="Normal 法线" />
                          <figcaption>Normal 法线</figcaption>
                        </figure>
                        <figure>
                          <img src={controlNetPack.maskUrl} alt="Mask 蒙版" />
                          <figcaption>Mask 蒙版</figcaption>
                        </figure>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 写实出图结果展示卡（互动预览 & 摄像头驱偶共用） */}
              {shootResult && (activeTab === 'interactive' || activeTab === 'webcam') && (
                <div className="open-lab-result-card" data-testid="open-lab-shoot-result">
                  <div className="open-lab-result-head">
                    <span>
                      {shootResult.personaName} · {shootResult.expressionSummary}
                    </span>
                    <a
                      className="open-lab-link-btn"
                      href={shootResult.imageUrl}
                      download={`${sanitizeArchiveFilename(shootResult.personaName)}-openlab.png`}
                    >
                      下载原图
                    </a>
                  </div>
                  <div className="open-lab-shoot-compare">
                    <img
                      className="open-lab-shoot-main"
                      src={shootResult.imageUrl}
                      alt="按 3D 视角生成的写实照"
                    />
                    <div className="open-lab-shoot-priors">
                      <img src={shootResult.clayUrl} alt="灰模参考" title="灰模先验" />
                      <img src={shootResult.depthUrl} alt="深度参考" title="深度先验" />
                      <img src={shootResult.normalUrl} alt="法线参考" title="法线先验" />
                    </div>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
};
