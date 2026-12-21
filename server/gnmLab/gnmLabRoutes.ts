import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { GNM_LAB_DIR } from '../paths.js';
import {
  findPersonaLocalObjPath,
  inspectOfflineEngineStatus,
  normalizeGnmMoldMode,
} from './gnmOfflineMoldHub.js';
import {
  cancelOfflineBakeJob,
  getOfflineBakeStatus,
  startOfflineMoldsBakeJob,
  startOfflineRigBakeJob,
} from './gnmOfflineBakeService.js';
import {
  loadOfflineExpressionRig,
  parseObjFile,
  renderOfflineGnmPrior,
} from './gnmOfflineRenderer.js';
import {
  getLastKnownGnmRemoteOnline,
  probeGnmWorkerHealth,
} from './gnmWorkerClient.js';
import {
  applyGnmCastingToPersona,
  fitPersonaGnmIdentity,
  generateRealisticFromGnmPrior,
  getGnmLabOverview,
  renderGnmPriorView,
  runGnmCastingShot,
  runGnmPoseAnalysis,
  runGnmStudioPack,
  runGnmVideoTransfer,
  saveGnmPackToPhotoShoot,
  updateGnmLabWorkerUrl,
  type GnmLabDeps,
} from './gnmLabService.js';
import {
  appendGnmStickerItems,
  batchGenerateGnmStickerGifs,
  deleteGnmStickerItem,
  deleteGnmStickerPack,
  generateGnmStickerComboGif,
  generateGnmStickerItemGif,
  generateGnmStickerPackGif,
  getGnmProductsOverview,
  getGnmStickerPackJob,
  planCustomStickerScript,
  regenerateGnmStickerItem,
  reorderGnmStickerItems,
  rewriteGnmStickerPackCaptions,
  runGnmMirrorSession,
  runGnmPoseStealShoot,
  runGnmStickerPack,
  savePoseStealToPhotoShoot,
  saveStickerPackToPhotoShoot,
  startGnmStickerPackJob,
  stealMemeToSticker,
  suggestStickerCaptions,
  toggleGnmStickerItemFavorite,
  updateGnmStickerItem,
  updateGnmStickerPoster,
  type StickerCameraAngleId,
  type StickerCaptionRewriteThemeId,
  type StickerComboGifRhythm,
  type StickerGifMotion,
} from './gnmProductsService.js';
import {
  buildPersonaGnmIdentityPack,
  getPersonaGnmIdentityPackStatus,
  sanitizeGnmIdentityPackForClient,
  startPersonaGnmIdentityPackBuildJob,
} from './gnmIdentityPackService.js';
import {
  buildOpenLabGlb,
  directOpenLabPoseWithAi,
  exportOpenLabControlNetPack,
  getOpenLabRigMeta,
  shootFromOpenLabPose,
  type OpenLabAiPoseDeps,
} from './gnmOpenLabService.js';
import {
  preparePersonaLivePortraitSource,
  probeLivePortraitHealth,
  saveLivePortraitBaseUrl,
  type LivePortraitDeps,
} from './livePortraitClient.js';
import { PROJECT_ROOT } from '../paths.js';

export function registerGnmLabRoutes(
  app: Express,
  deps: LivePortraitDeps & OpenLabAiPoseDeps = {}
): void {
  const labDir = deps.labDir || GNM_LAB_DIR;
  fs.mkdirSync(labDir, { recursive: true });

  app.use('/gnm-lab-media', express.static(labDir));

  // Local MediaPipe Tasks Vision WASM assets (always mounted dynamically; dotfiles:'allow' needed for pnpm .pnpm store)
  const mediapipeWasmDir = path.join(PROJECT_ROOT, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
  app.use('/mediapipe-wasm', express.static(mediapipeWasmDir, { dotfiles: 'allow' }));

  app.get('/api/labs/gnm/overview', async (_req, res) => {
    try {
      const overview = await getGnmLabOverview(deps);
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '获取 3D 实验室状态失败' });
    }
  });

  app.post('/api/labs/gnm/config', async (req, res) => {
    try {
      const url = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : '';
      const health = await updateGnmLabWorkerUrl(url, deps);
      res.json({ health });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '更新 GNM 服务地址失败' });
    }
  });

  app.post('/api/labs/gnm/fit-identity', async (req, res) => {
    try {
      const personaId = typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : '';
      if (!personaId) {
        res.status(400).json({ error: '缺少 personaId' });
        return;
      }
      const profile = await fitPersonaGnmIdentity(
        {
          personaId,
          imageUrl: typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : undefined,
          quality: req.body?.quality === 'high' ? 'high' : 'fast',
        },
        deps
      );
      res.json({ profile });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 骨相拟合失败' });
    }
  });

  app.post('/api/labs/gnm/render-prior', async (req, res) => {
    try {
      const mode =
        req.body?.mode === 'blend' || req.body?.mode === 'random' ? req.body.mode : 'director';
      const render = await renderGnmPriorView(
        {
          mode,
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          personaIdB: typeof req.body?.personaIdB === 'string' ? req.body.personaIdB : undefined,
          blendWeight: req.body?.blendWeight,
          gender: typeof req.body?.gender === 'string' ? req.body.gender : undefined,
          ethnicity: typeof req.body?.ethnicity === 'string' ? req.body.ethnicity : undefined,
          seed: typeof req.body?.seed === 'number' ? req.body.seed : undefined,
          yawDeg: req.body?.yawDeg,
          pitchDeg: req.body?.pitchDeg,
          rollDeg: req.body?.rollDeg,
          eyeYawDeg: req.body?.eyeYawDeg,
          eyePitchDeg: req.body?.eyePitchDeg,
          expressionPreset:
            typeof req.body?.expressionPreset === 'string' ? req.body.expressionPreset : undefined,
          expressionIntensity: req.body?.expressionIntensity,
          includeObj: Boolean(req.body?.includeObj),
        },
        deps
      );
      res.json({ render });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '渲染 3D 先验视图失败' });
    }
  });

  app.post('/api/labs/gnm/generate-prior-image', async (req, res) => {
    try {
      const renderId = typeof req.body?.renderId === 'string' ? req.body.renderId.trim() : '';
      if (!renderId) {
        res.status(400).json({ error: '缺少 renderId' });
        return;
      }
      const render = await generateRealisticFromGnmPrior(
        {
          renderId,
          sceneNote: typeof req.body?.sceneNote === 'string' ? req.body.sceneNote : undefined,
          aspectRatio: req.body?.aspectRatio,
          includeBaseline: Boolean(req.body?.includeBaseline),
        },
        deps
      );
      res.json({ render });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 先验引导生图失败' });
    }
  });

  app.post('/api/labs/gnm/track-video', async (req, res) => {
    try {
      const record = await runGnmVideoTransfer(
        {
          targetPersonaId:
            typeof req.body?.targetPersonaId === 'string' && req.body.targetPersonaId.trim()
              ? req.body.targetPersonaId.trim()
              : undefined,
          sampleVideoId:
            typeof req.body?.sampleVideoId === 'string' ? req.body.sampleVideoId : undefined,
          videoDataUrl:
            typeof req.body?.videoDataUrl === 'string' ? req.body.videoDataUrl : undefined,
          sourceLabel: typeof req.body?.sourceLabel === 'string' ? req.body.sourceLabel : undefined,
          maxFrames: req.body?.maxFrames,
          fps: req.body?.fps,
        },
        deps
      );
      res.json({ transfer: record });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '视频表演迁移失败' });
    }
  });

  app.post('/api/labs/gnm/analyze-pose', async (req, res) => {
    try {
      const record = await runGnmPoseAnalysis(
        {
          personaId:
            typeof req.body?.personaId === 'string' && req.body.personaId.trim()
              ? req.body.personaId.trim()
              : undefined,
          images: Array.isArray(req.body?.images) ? req.body.images : undefined,
          maxImages: req.body?.maxImages,
        },
        deps
      );
      res.json({ analysis: record });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 机位与神态体检失败' });
    }
  });

  // ===== 产品化一站式路由：一键套餐开拍 / 一键 3D 选角 / 打通数字人主库 =====
  app.post('/api/labs/gnm/studio/run-pack', async (req, res) => {
    try {
      const personaId = typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : '';
      const rawType = req.body?.packType;
      const packType =
        rawType === 'xhs-4shot' || rawType === 'emoji-4pack' ? rawType : 'ab-arena';
      if (!personaId) {
        res.status(400).json({ error: '请先选择要拍摄的数字人' });
        return;
      }
      const pack = await runGnmStudioPack(
        {
          personaId,
          packType,
          sceneNote: typeof req.body?.sceneNote === 'string' ? req.body.sceneNote : undefined,
          aspectRatio: req.body?.aspectRatio,
          abPose: req.body?.abPose && typeof req.body.abPose === 'object' ? req.body.abPose : undefined,
        },
        deps
      );
      res.json({ pack });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 导演棚一键开拍失败' });
    }
  });

  app.post('/api/labs/gnm/studio/run-casting', async (req, res) => {
    try {
      const mode = req.body?.mode === 'random' ? 'random' : 'blend';
      const casting = await runGnmCastingShot(
        {
          mode,
          personaIdA: typeof req.body?.personaIdA === 'string' ? req.body.personaIdA : undefined,
          personaIdB: typeof req.body?.personaIdB === 'string' ? req.body.personaIdB : undefined,
          blendWeight: req.body?.blendWeight,
          gender: typeof req.body?.gender === 'string' ? req.body.gender : undefined,
          ethnicity: typeof req.body?.ethnicity === 'string' ? req.body.ethnicity : undefined,
          seed: typeof req.body?.seed === 'number' ? req.body.seed : undefined,
          extraNote: typeof req.body?.extraNote === 'string' ? req.body.extraNote : undefined,
        },
        deps
      );
      res.json({ casting });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 捏骨选角生成失败' });
    }
  });

  app.post('/api/labs/gnm/studio/save-to-photoshoot', (req, res) => {
    try {
      const packId = typeof req.body?.packId === 'string' ? req.body.packId.trim() : '';
      if (!packId) {
        res.status(400).json({ error: '缺少 packId' });
        return;
      }
      const result = saveGnmPackToPhotoShoot(
        {
          packId,
          shotIds: Array.isArray(req.body?.shotIds) ? req.body.shotIds : undefined,
          titleOverride:
            typeof req.body?.titleOverride === 'string' ? req.body.titleOverride : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '存入场景写真失败' });
    }
  });

  app.post('/api/labs/gnm/studio/apply-casting', (req, res) => {
    try {
      const castingId = typeof req.body?.castingId === 'string' ? req.body.castingId.trim() : '';
      const action = req.body?.action === 'create_new' ? 'create_new' : 'replace_current';
      if (!castingId) {
        res.status(400).json({ error: '缺少 castingId' });
        return;
      }
      const result = applyGnmCastingToPersona(
        {
          castingId,
          action,
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          newPersonaName:
            typeof req.body?.newPersonaName === 'string' ? req.body.newPersonaName : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '应用到数字人失败' });
    }
  });

  // ===== 衍生实验产品 A / B / C 路由 =====
  app.get('/api/labs/gnm/products/overview', (_req, res) => {
    try {
      res.json(getGnmProductsOverview(deps));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '获取实验产品数据失败' });
    }
  });

  app.post('/api/labs/gnm/products/pose-steal', async (req, res) => {
    try {
      const personaId = typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : '';
      if (!personaId) {
        res.status(400).json({ error: '请选择目标数字人' });
        return;
      }
      const steal = await runGnmPoseStealShoot(
        {
          personaId,
          referenceImageDataUrl:
            typeof req.body?.referenceImageDataUrl === 'string'
              ? req.body.referenceImageDataUrl
              : undefined,
          referenceImageUrl:
            typeof req.body?.referenceImageUrl === 'string'
              ? req.body.referenceImageUrl
              : undefined,
          sceneNote: typeof req.body?.sceneNote === 'string' ? req.body.sceneNote : undefined,
          aspectRatio: req.body?.aspectRatio,
          expressionScale: req.body?.expressionScale,
        },
        deps
      );
      res.json({ steal });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '爆款图神态复刻失败' });
    }
  });

  app.post('/api/labs/gnm/products/pose-steal/save-to-photoshoot', (req, res) => {
    try {
      const stealId = typeof req.body?.stealId === 'string' ? req.body.stealId.trim() : '';
      if (!stealId) {
        res.status(400).json({ error: '缺少 stealId' });
        return;
      }
      const result = savePoseStealToPhotoShoot(stealId, deps);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '存入场景写真失败' });
    }
  });

  app.post('/api/labs/gnm/products/stickers/plan-script', async (req, res) => {
    try {
      const idea = typeof req.body?.idea === 'string' ? req.body.idea.trim() : '';
      if (!idea) {
        res.status(400).json({ error: '请输入一句表情包创意' });
        return;
      }
      const plan = await planCustomStickerScript(
        {
          idea,
          count: req.body?.count === 12 ? 12 : req.body?.count === 8 ? 8 : 4,
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
        },
        deps
      );
      res.json({ plan });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI 剧本策划失败' });
    }
  });

  app.post('/api/labs/gnm/products/stickers/steal-meme', async (req, res) => {
    try {
      const referenceImageDataUrl =
        typeof req.body?.referenceImageDataUrl === 'string'
          ? req.body.referenceImageDataUrl.trim()
          : '';
      if (!referenceImageDataUrl) {
        res.status(400).json({ error: '请先上传一张爆款表情参考图' });
        return;
      }
      const result = await stealMemeToSticker(
        {
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          selfieDataUrl:
            typeof req.body?.selfieDataUrl === 'string' ? req.body.selfieDataUrl : undefined,
          subjectName: typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined,
          packId: typeof req.body?.packId === 'string' ? req.body.packId : undefined,
          referenceImageDataUrl,
          caption: typeof req.body?.caption === 'string' ? req.body.caption : undefined,
          styleId: req.body?.styleId,
          cameraAngle:
            typeof req.body?.cameraAngle === 'string'
              ? (req.body.cameraAngle as StickerCameraAngleId)
              : undefined,
          gestureProp: typeof req.body?.gestureProp === 'string' ? req.body.gestureProp : undefined,
          expressionScale:
            typeof req.body?.expressionScale === 'number' ? req.body.expressionScale : undefined,
          moldMode:
            typeof req.body?.moldMode === 'string'
              ? normalizeGnmMoldMode(req.body.moldMode)
              : undefined,
          styleConfig:
            req.body?.styleConfig && typeof req.body.styleConfig === 'object'
              ? req.body.styleConfig
              : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '爆款表情偷神态转贴纸失败';
      const status =
        msg.includes('已满 16 枚') || msg.includes('格式无效') || msg.includes('请选择一位数字人')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/suggest-captions', async (req, res) => {
    try {
      const result = await suggestStickerCaptions(
        {
          currentCaption:
            typeof req.body?.currentCaption === 'string' ? req.body.currentCaption : undefined,
          moodLabel: typeof req.body?.moodLabel === 'string' ? req.body.moodLabel : undefined,
          expressionPreset:
            typeof req.body?.expressionPreset === 'string' ? req.body.expressionPreset : undefined,
          cameraAngle:
            typeof req.body?.cameraAngle === 'string'
              ? (req.body.cameraAngle as StickerCameraAngleId)
              : undefined,
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI 换梗建议生成失败' });
    }
  });

  app.post('/api/labs/gnm/products/stickers', async (req, res) => {
    try {
      const pack = await runGnmStickerPack(
        {
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          selfieDataUrl:
            typeof req.body?.selfieDataUrl === 'string' ? req.body.selfieDataUrl : undefined,
          subjectName: typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined,
          partnerPersonaId:
            typeof req.body?.partnerPersonaId === 'string' ? req.body.partnerPersonaId : undefined,
          partnerImageDataUrl:
            typeof req.body?.partnerImageDataUrl === 'string'
              ? req.body.partnerImageDataUrl
              : undefined,
          partnerLabel:
            typeof req.body?.partnerLabel === 'string' ? req.body.partnerLabel : undefined,
          scriptId: req.body?.scriptId || 'office',
          styleId: req.body?.styleId || 'realistic',
          angleMode:
            req.body?.angleMode === 'classic-headshot' || req.body?.angleMode === 'cinematic-mix'
              ? req.body.angleMode
              : undefined,
          moldMode:
            typeof req.body?.moldMode === 'string'
              ? normalizeGnmMoldMode(req.body.moldMode)
              : undefined,
          count: req.body?.count,
          customCaptions: Array.isArray(req.body?.customCaptions)
            ? req.body.customCaptions
            : undefined,
          customTitle:
            typeof req.body?.customTitle === 'string' ? req.body.customTitle : undefined,
          customSlots: Array.isArray(req.body?.customSlots) ? req.body.customSlots : undefined,
          styleConfig:
            req.body?.styleConfig && typeof req.body.styleConfig === 'object'
              ? req.body.styleConfig
              : undefined,
          posterTheme:
            typeof req.body?.posterTheme === 'string' ? req.body.posterTheme : undefined,
        },
        deps
      );
      res.json({ pack });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '生成表情包失败' });
    }
  });

  app.post('/api/labs/gnm/products/stickers/start', (req, res) => {
    try {
      const job = startGnmStickerPackJob(
        {
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          selfieDataUrl:
            typeof req.body?.selfieDataUrl === 'string' ? req.body.selfieDataUrl : undefined,
          subjectName: typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined,
          partnerPersonaId:
            typeof req.body?.partnerPersonaId === 'string' ? req.body.partnerPersonaId : undefined,
          partnerImageDataUrl:
            typeof req.body?.partnerImageDataUrl === 'string'
              ? req.body.partnerImageDataUrl
              : undefined,
          partnerLabel:
            typeof req.body?.partnerLabel === 'string' ? req.body.partnerLabel : undefined,
          scriptId: req.body?.scriptId || 'office',
          styleId: req.body?.styleId || 'realistic',
          angleMode:
            req.body?.angleMode === 'classic-headshot' || req.body?.angleMode === 'cinematic-mix'
              ? req.body.angleMode
              : undefined,
          moldMode:
            typeof req.body?.moldMode === 'string'
              ? normalizeGnmMoldMode(req.body.moldMode)
              : undefined,
          count: req.body?.count,
          customCaptions: Array.isArray(req.body?.customCaptions)
            ? req.body.customCaptions
            : undefined,
          customTitle:
            typeof req.body?.customTitle === 'string' ? req.body.customTitle : undefined,
          customSlots: Array.isArray(req.body?.customSlots) ? req.body.customSlots : undefined,
          styleConfig:
            req.body?.styleConfig && typeof req.body.styleConfig === 'object'
              ? req.body.styleConfig
              : undefined,
          posterTheme:
            typeof req.body?.posterTheme === 'string' ? req.body.posterTheme : undefined,
        },
        deps
      );
      res.json({ job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '启动表情包任务失败' });
    }
  });

  app.get('/api/labs/gnm/products/stickers/jobs/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '').trim();
    const job = jobId ? getGnmStickerPackJob(jobId) : null;
    if (!job) {
      res.status(404).json({ error: '未找到对应的表情包生成任务' });
      return;
    }
    res.json({ job });
  });

  app.patch('/api/labs/gnm/products/stickers/:packId/items/:itemId', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemId = String(req.params.itemId || '').trim();
      const result = await updateGnmStickerItem(
        {
          packId,
          itemId,
          caption: typeof req.body?.caption === 'string' ? req.body.caption : undefined,
          styleConfig:
            req.body?.styleConfig && typeof req.body.styleConfig === 'object'
              ? req.body.styleConfig
              : undefined,
          applyStyleToAll: Boolean(req.body?.applyStyleToAll),
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '更新贴纸样式失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/labs/gnm/products/stickers/:packId/poster', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const result = await updateGnmStickerPoster(
        {
          packId,
          posterTheme:
            typeof req.body?.posterTheme === 'string' ? req.body.posterTheme : undefined,
          titleOverride:
            typeof req.body?.titleOverride === 'string' ? req.body.titleOverride : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '更新表情包海报失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/append', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const slots = Array.isArray(req.body?.slots) ? req.body.slots : [];
      const moldMode =
        typeof req.body?.moldMode === 'string' ? normalizeGnmMoldMode(req.body.moldMode) : undefined;
      const result = await appendGnmStickerItems({ packId, slots, moldMode }, deps);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '追加新表情到套包失败';
      const status = msg.includes('未找到')
        ? 404
        : msg.includes('最多支持') || msg.includes('需选择')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/items/:itemId/regenerate', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemId = String(req.params.itemId || '').trim();
      const result = await regenerateGnmStickerItem(
        {
          packId,
          itemId,
          presetId: typeof req.body?.presetId === 'string' ? req.body.presetId : undefined,
          caption: typeof req.body?.caption === 'string' ? req.body.caption : undefined,
          expressionPreset:
            typeof req.body?.expressionPreset === 'string' ? req.body.expressionPreset : undefined,
          moodLabel: typeof req.body?.moodLabel === 'string' ? req.body.moodLabel : undefined,
          exprDesc: typeof req.body?.exprDesc === 'string' ? req.body.exprDesc : undefined,
          yawDeg: typeof req.body?.yawDeg === 'number' ? req.body.yawDeg : undefined,
          pitchDeg: typeof req.body?.pitchDeg === 'number' ? req.body.pitchDeg : undefined,
          rollDeg: typeof req.body?.rollDeg === 'number' ? req.body.rollDeg : undefined,
          eyeYawDeg: typeof req.body?.eyeYawDeg === 'number' ? req.body.eyeYawDeg : undefined,
          eyePitchDeg:
            typeof req.body?.eyePitchDeg === 'number' ? req.body.eyePitchDeg : undefined,
          cameraAngle:
            typeof req.body?.cameraAngle === 'string'
              ? (req.body.cameraAngle as StickerCameraAngleId)
              : undefined,
          gestureProp:
            typeof req.body?.gestureProp === 'string' ? req.body.gestureProp : undefined,
          duoInteraction:
            typeof req.body?.duoInteraction === 'string' ? req.body.duoInteraction : undefined,
          moldMode:
            typeof req.body?.moldMode === 'string'
              ? normalizeGnmMoldMode(req.body.moldMode)
              : undefined,
          styleConfig:
            req.body?.styleConfig && typeof req.body.styleConfig === 'object'
              ? req.body.styleConfig
              : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '单枚表情重拍失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/labs/gnm/products/stickers/:packId/items/:itemId', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemId = String(req.params.itemId || '').trim();
      const result = await deleteGnmStickerItem({ packId, itemId }, deps);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除单枚表情包失败';
      const status = msg.includes('未找到')
        ? 404
        : msg.includes('至少需要保留')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/items/:itemId/gif', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemId = String(req.params.itemId || '').trim();
      const result = await generateGnmStickerItemGif(
        {
          packId,
          itemId,
          motion:
            typeof req.body?.motion === 'string'
              ? (req.body.motion as StickerGifMotion)
              : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '合成单枚贴纸动图 GIF 失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/pack-gif', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const result = await generateGnmStickerPackGif(
        {
          packId,
          frameDelayMs:
            typeof req.body?.frameDelayMs === 'number' ? req.body.frameDelayMs : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '合成合集动图 GIF 失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/batch-gif', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const rawMotion = typeof req.body?.motion === 'string' ? req.body.motion.trim() : undefined;
      const result = await batchGenerateGnmStickerGifs(
        {
          packId,
          motion: rawMotion as StickerGifMotion | 'auto' | undefined,
          overwriteExisting:
            typeof req.body?.overwriteExisting === 'boolean'
              ? req.body.overwriteExisting
              : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '批量合成全套动图 GIF 失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/combo-gif', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds : [];
      const rhythm =
        typeof req.body?.rhythm === 'string'
          ? (req.body.rhythm as StickerComboGifRhythm)
          : undefined;
      const result = await generateGnmStickerComboGif(
        {
          packId,
          itemIds,
          rhythm,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '合成多表情鬼畜合体 GIF 失败';
      const status = msg.includes('未找到')
        ? 404
        : msg.includes('需选择') || msg.includes('不足 2 枚')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/rewrite-captions', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const themeId =
        typeof req.body?.themeId === 'string'
          ? (req.body.themeId as StickerCaptionRewriteThemeId)
          : 'unhinged-00s';
      const customTone =
        typeof req.body?.customTone === 'string' ? req.body.customTone : undefined;
      const result = await rewriteGnmStickerPackCaptions(
        {
          packId,
          themeId,
          customTone,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '一键全套换梗改词失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/labs/gnm/products/stickers/:packId/reorder', async (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds : [];
      const result = await reorderGnmStickerItems(
        {
          packId,
          itemIds,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '调整贴纸排序失败';
      const status = msg.includes('未找到')
        ? 404
        : msg.includes('缺少') || msg.includes('未匹配')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/labs/gnm/products/stickers/:packId/items/:itemId/favorite', (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const itemId = String(req.params.itemId || '').trim();
      const result = toggleGnmStickerItemFavorite(
        {
          packId,
          itemId,
          favorited: typeof req.body?.favorited === 'boolean' ? req.body.favorited : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '更新贴纸收藏状态失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/stickers/:packId/save-to-photoshoot', (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const result = saveStickerPackToPhotoShoot(
        {
          packId,
          personaIdOverride:
            typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
        },
        deps
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '存入 IP 素材库失败';
      const status = msg.includes('未找到') ? 404 : msg.includes('请先选择或创建') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/labs/gnm/products/stickers/:packId', (req, res) => {
    try {
      const packId = String(req.params.packId || '').trim();
      const result = deleteGnmStickerPack(packId, deps);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除表情包失败';
      const status = msg.includes('未找到') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/labs/gnm/products/mirror', async (req, res) => {
    try {
      const session = await runGnmMirrorSession(
        {
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId : undefined,
          selfieDataUrl:
            typeof req.body?.selfieDataUrl === 'string' ? req.body.selfieDataUrl : undefined,
          subjectName: typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined,
          category: req.body?.category || 'hairstyle',
          presetId: typeof req.body?.presetId === 'string' ? req.body.presetId : undefined,
          customNote: typeof req.body?.customNote === 'string' ? req.body.customNote : undefined,
        },
        deps
      );
      res.json({ session });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '3D 多角度试镜失败' });
    }
  });

  // ===== 本地 3D 离线渲染实时预览 API（0 GPU / CPU 软件光栅化） =====
  app.post('/api/labs/gnm/offline/render-preview', async (req, res) => {
    try {
      const personaId =
        typeof req.body?.personaId === 'string' && req.body.personaId.trim()
          ? req.body.personaId.trim()
          : undefined;
      const yawDeg = Number.isFinite(Number(req.body?.yawDeg)) ? Number(req.body.yawDeg) : 0;
      const pitchDeg = Number.isFinite(Number(req.body?.pitchDeg)) ? Number(req.body.pitchDeg) : 0;
      const rollDeg = Number.isFinite(Number(req.body?.rollDeg)) ? Number(req.body.rollDeg) : 0;
      const expressionPreset =
        typeof req.body?.expressionPreset === 'string' && req.body.expressionPreset.trim()
          ? req.body.expressionPreset.trim().toUpperCase()
          : 'NEUTRAL';
      const expressionIntensity = Number.isFinite(Number(req.body?.expressionIntensity))
        ? Number(req.body.expressionIntensity)
        : 1.0;

      const rig = loadOfflineExpressionRig(labDir);
      const objPath = findPersonaLocalObjPath(labDir, personaId);
      const personaMesh = objPath ? parseObjFile(objPath) : null;

      if (!personaMesh && !rig) {
        res.status(404).json({
          error: '本地尚无可用 3D 骨相模型或离线表情骨架，请先建档或运行 gnm:bake-rig 烘焙离线骨架',
        });
        return;
      }

      const delta = expressionPreset === 'NEUTRAL' ? null : (rig?.deltas.get(expressionPreset) ?? null);
      let baseVertices: Float32Array;
      let faces: Uint32Array;
      if (personaMesh && (!delta || personaMesh.vertices.length === delta.length)) {
        baseVertices = personaMesh.vertices;
        faces = personaMesh.faces;
      } else if (rig) {
        baseVertices = rig.neutralVertices;
        faces = rig.faces;
      } else {
        baseVertices = personaMesh!.vertices;
        faces = personaMesh!.faces;
      }

      const rendered = await renderOfflineGnmPrior({
        baseVertices,
        faces,
        expressionDelta: delta,
        expressionIntensity,
        yawDeg,
        pitchDeg,
        rollDeg,
        width: 512,
        height: 640,
      });

      const outDir = path.join(labDir, 'offline-previews');
      fs.mkdirSync(outDir, { recursive: true });
      const stamp = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
      const clayName = `preview-${stamp}-clay.png`;
      const depthName = `preview-${stamp}-depth.png`;
      fs.writeFileSync(path.join(outDir, clayName), rendered.clayPng);
      fs.writeFileSync(path.join(outDir, depthName), rendered.depthPng);

      const hasExpressionDelta = Boolean(delta);
      const source =
        expressionPreset === 'NEUTRAL' || hasExpressionDelta
          ? 'offline-3d-rig'
          : 'offline-3d-pose-only';

      res.json({
        clayUrl: `/gnm-lab-media/offline-previews/${clayName}`,
        depthUrl: `/gnm-lab-media/offline-previews/${depthName}`,
        timingMs: rendered.timingMs,
        source,
        vertexCount: rendered.vertexCount,
        hasExpressionDelta,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '本地 3D 离线渲染预览失败',
      });
    }
  });

  // ===== Web 一键离线 3D 资产烘焙 API（20 款表情骨架 + 100 枚静态模具库） =====
  app.get('/api/labs/gnm/offline/bake-status', async (req, res) => {
    try {
      let remoteOnline = getLastKnownGnmRemoteOnline();
      if (req.query?.probe === '1' || req.query?.probe === 'true') {
        const health = await probeGnmWorkerHealth({
          fetchFn: deps.fetchFn,
          tunnelFile: deps.tunnelFile,
        });
        remoteOnline = health.reachable;
      }
      const status = getOfflineBakeStatus({ labDir, remoteOnline });
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '获取离线 3D 烘焙状态失败',
      });
    }
  });

  app.post('/api/labs/gnm/offline/bake-rig', (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const resume = typeof req.body?.resume === 'boolean' ? req.body.resume : !force;
      const baseUrl =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? req.body.baseUrl.trim()
          : undefined;
      const job = startOfflineRigBakeJob({ resume, force, baseUrl }, deps);
      const offlineEngine = inspectOfflineEngineStatus(labDir, getLastKnownGnmRemoteOnline());
      res.json({ job, offlineEngine });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '启动离线 3D 表情骨架烘焙任务失败',
      });
    }
  });

  app.post('/api/labs/gnm/offline/bake-molds', (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const resume = typeof req.body?.resume === 'boolean' ? req.body.resume : !force;
      const baseUrl =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? req.body.baseUrl.trim()
          : undefined;
      const job = startOfflineMoldsBakeJob({ resume, force, baseUrl }, deps);
      const offlineEngine = inspectOfflineEngineStatus(labDir, getLastKnownGnmRemoteOnline());
      res.json({ job, offlineEngine });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '启动离线静态模具库烘焙任务失败',
      });
    }
  });

  app.post('/api/labs/gnm/offline/bake-cancel', (req, res) => {
    try {
      const kind = req.body?.kind;
      if (kind !== 'rig' && kind !== 'molds') {
        res.status(400).json({ error: '请指定有效的烘焙任务类型 kind（rig | molds）' });
        return;
      }
      const job = cancelOfflineBakeJob(kind);
      res.json({ job });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '取消离线烘焙任务失败',
      });
    }
  });

  // ===== 角色离线 3D 骨相资产包（Offline Identity Pack）API =====
  app.get('/api/personas/:id/gnm-identity-pack', (req, res) => {
    try {
      const personaId = String(req.params.id || '').trim();
      if (!personaId) {
        res.status(400).json({ error: '缺少 personaId' });
        return;
      }
      const status = getPersonaGnmIdentityPackStatus(personaId, deps);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '获取 3D 骨相多角度底图包状态失败',
      });
    }
  });

  app.post('/api/personas/:id/gnm-identity-pack/build', async (req, res) => {
    try {
      const personaId = String(req.params.id || '').trim();
      if (!personaId) {
        res.status(400).json({ error: '缺少 personaId' });
        return;
      }
      const forceRebuild = Boolean(req.body?.forceRebuild);
      if (req.body?.async === true) {
        const job = startPersonaGnmIdentityPackBuildJob({ personaId, forceRebuild }, deps);
        void job.completionPromise.catch(() => {});
        const status = getPersonaGnmIdentityPackStatus(personaId, deps);
        res.status(202).json({
          ...status,
          deduped: job.deduped,
        });
        return;
      }
      const built = await buildPersonaGnmIdentityPack({ personaId, forceRebuild }, deps);
      res.json({
        pack: sanitizeGnmIdentityPackForClient(built.personaId, built.personaName, built),
        building: false,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '构建 3D 骨相多角度底图包失败',
      });
    }
  });

  // ===== 开源 3D 实验室（Open 3D Lab：Three.js GLB / MediaPipe 驱偶 / 口型 / ControlNet 四件套）=====
  let faceLandmarkerDownloadPromise: Promise<string> | null = null;
  const FACE_LANDMARKER_UPSTREAM_URL =
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

  app.get('/api/labs/gnm/open-lab/mediapipe-wasm/:filename', (req, res) => {
    const filename = String(req.params.filename || '').trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).json({ error: '无效的 WASM 文件名' });
      return;
    }
    const absPath = path.resolve(mediapipeWasmDir, filename);
    if (!absPath.startsWith(path.resolve(mediapipeWasmDir) + path.sep) || !fs.existsSync(absPath)) {
      res.status(404).json({ error: `未找到本地 MediaPipe WASM 文件：${filename}` });
      return;
    }
    const stat = fs.statSync(absPath);
    if (filename.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    } else if (filename.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
    }
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(absPath).pipe(res);
  });

  app.get('/api/labs/gnm/open-lab/face-landmarker.task', async (_req, res) => {
    try {
      const cacheDir = path.join(labDir, 'mediapipe');
      const cachePath = path.join(cacheDir, 'face_landmarker.task');
      if (!fs.existsSync(cachePath)) {
        if (!faceLandmarkerDownloadPromise) {
          faceLandmarkerDownloadPromise = (async () => {
            fs.mkdirSync(cacheDir, { recursive: true });
            const upstream = await fetch(FACE_LANDMARKER_UPSTREAM_URL);
            if (!upstream.ok) {
              throw new Error(`下载 face_landmarker.task 失败 (HTTP ${upstream.status})`);
            }
            const buf = Buffer.from(await upstream.arrayBuffer());
            if (buf.byteLength < 100_000) {
              throw new Error('下载的 face_landmarker.task 文件不完整');
            }
            const tmp = `${cachePath}.tmp`;
            fs.writeFileSync(tmp, buf);
            fs.renameSync(tmp, cachePath);
            return cachePath;
          })().finally(() => {
            faceLandmarkerDownloadPromise = null;
          });
        }
        await faceLandmarkerDownloadPromise;
      }
      const stat = fs.statSync(cachePath);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'public, max-age=604800');
      fs.createReadStream(cachePath).pipe(res);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : '获取 MediaPipe 人脸模型失败，请检查网络或在高级设置中上传本地 .task 文件',
      });
    }
  });

  app.get('/api/labs/gnm/open-lab/meta', (req, res) => {
    try {
      const personaId =
        typeof req.query?.personaId === 'string' ? req.query.personaId.trim() : undefined;
      const meta = getOpenLabRigMeta(personaId, deps);
      res.json(meta);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '获取开源 3D 实验室元数据失败',
      });
    }
  });

  app.get('/api/labs/gnm/open-lab/rig.glb', (req, res) => {
    try {
      const personaId =
        typeof req.query?.personaId === 'string' ? req.query.personaId.trim() : undefined;
      const download = req.query?.download === '1' || req.query?.download === 'true';
      const built = buildOpenLabGlb(personaId, deps);
      res.setHeader('Content-Type', 'model/gltf-binary');
      res.setHeader('Cache-Control', 'no-cache');
      if (download) {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(built.filename)}`
        );
      }
      res.send(built.buffer);
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : '生成 3D GLB 模型失败',
      });
    }
  });

  app.post('/api/labs/gnm/open-lab/controlnet-pack', async (req, res) => {
    try {
      const pack = await exportOpenLabControlNetPack(
        {
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : undefined,
          yawDeg: req.body?.yawDeg,
          pitchDeg: req.body?.pitchDeg,
          rollDeg: req.body?.rollDeg,
          expressionWeights: req.body?.expressionWeights,
          width: req.body?.width,
          height: req.body?.height,
        },
        deps
      );
      res.json({ pack });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '生成 ControlNet 控制图四件套失败',
      });
    }
  });

  app.post('/api/labs/gnm/open-lab/ai-pose', async (req, res) => {
    try {
      const instruction =
        typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
      if (!instruction) {
        res.status(400).json({ error: '请输入一句神态或动作描述' });
        return;
      }
      const directed = await directOpenLabPoseWithAi(
        {
          instruction,
          personaId: typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : undefined,
        },
        deps
      );
      res.json({ directed });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'AI 解析表情与姿态指令失败',
      });
    }
  });

  app.post('/api/labs/gnm/open-lab/shoot', async (req, res) => {
    try {
      const personaId = typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : '';
      if (!personaId) {
        res.status(400).json({ error: '缺少 personaId' });
        return;
      }
      const result = await shootFromOpenLabPose(
        {
          personaId,
          yawDeg: req.body?.yawDeg,
          pitchDeg: req.body?.pitchDeg,
          rollDeg: req.body?.rollDeg,
          expressionWeights: req.body?.expressionWeights,
          sceneNote: typeof req.body?.sceneNote === 'string' ? req.body.sceneNote : undefined,
          aspectRatio: req.body?.aspectRatio,
        },
        deps
      );
      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '按 3D 视角生成写实照失败',
      });
    }
  });

  // ===== LivePortrait 实时真人分身驱动（Colab GPU WebSocket Worker）=====
  app.get('/api/labs/gnm/open-lab/liveportrait/health', async (_req, res) => {
    try {
      const health = await probeLivePortraitHealth(deps);
      res.json({ health });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '检测 LivePortrait 实时服务失败',
      });
    }
  });

  app.post('/api/labs/gnm/open-lab/liveportrait/config', async (req, res) => {
    try {
      const rawUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : '';
      saveLivePortraitBaseUrl(rawUrl, deps.livePortraitTunnelFile);
      const health = await probeLivePortraitHealth(deps);
      res.json({ health });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '保存 LivePortrait 服务地址失败',
      });
    }
  });

  app.post('/api/labs/gnm/open-lab/liveportrait/prepare', async (req, res) => {
    try {
      const personaId = typeof req.body?.personaId === 'string' ? req.body.personaId.trim() : '';
      if (!personaId) {
        res.status(400).json({ error: '缺少 personaId' });
        return;
      }
      const prepared = await preparePersonaLivePortraitSource(personaId, deps);
      res.json({ prepared });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '预加载人设锁脸源图失败',
      });
    }
  });
}
