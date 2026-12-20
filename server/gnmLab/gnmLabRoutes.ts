import fs from 'node:fs';
import express, { type Express } from 'express';
import { GNM_LAB_DIR } from '../paths.js';
import {
  fitPersonaGnmIdentity,
  generateRealisticFromGnmPrior,
  getGnmLabOverview,
  renderGnmPriorView,
  runGnmPoseAnalysis,
  runGnmVideoTransfer,
  updateGnmLabWorkerUrl,
  type GnmLabDeps,
} from './gnmLabService.js';

export function registerGnmLabRoutes(app: Express, deps: GnmLabDeps = {}): void {
  const labDir = deps.labDir || GNM_LAB_DIR;
  fs.mkdirSync(labDir, { recursive: true });

  app.use('/gnm-lab-media', express.static(labDir));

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
}
