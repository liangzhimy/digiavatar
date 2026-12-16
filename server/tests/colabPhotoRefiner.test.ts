import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computePhotoShootContentSignature,
  loadColabPhotoRefinerConfig,
} from '../skills/skillRegistry.js';
import {
  buildFluxRealismRefinerWorkflow,
  probeComfyPhotoRefinerStatus,
} from '../providers/comfyPhotoRefiner.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import {
  createAndGeneratePhotoShoot,
  refinePhotoShootCandidateRealism,
} from '../ip/photoShootService.js';
import { sanitizePhotoShootForClient } from '../index.js';
import type { ProviderSettings } from '../types.js';

const MOCK_SETTINGS: ProviderSettings = {
  agentProvider: 'openai',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: 'test-key',
  openaiModel: 'gpt-5.4',
  deepseekBaseUrl: 'https://api.deepseek.com/v1',
  deepseekApiKey: '',
  deepseekModel: 'deepseek-chat',
  imageBaseUrl: 'https://api.openai.com/v1',
  imageApiKey: 'test-key',
  imageModel: 'gpt-image-2.6',
  videoProvider: 'volcengine-seedance',
  seedanceBaseUrl: 'https://example.com',
  seedanceApiKey: '',
  seedanceModel: 'test',
  seedanceApiFormat: 'auto',
  minimaxBaseUrl: '',
  minimaxSteps: 8,
  defaultVideoResolution: '480p',
  defaultBatchCount: 1,
  enableVisionQa: false,
  theme: 'atelier-light',
};

function makeTmpStore(): { dir: string; storePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-colab-refiner-'));
  return { dir, storePath: path.join(dir, 'store.json') };
}

function makeMockPersona(storePath: string) {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/face-lock.png',
  });
  mutateStore((s) => {
    s.personas.push(persona);
  }, storePath);
  return persona;
}

test('Colab Refiner 1：Skill-First 磁盘 .md 动态解析与内容签名哈希联动', () => {
  const builtinCfg = loadColabPhotoRefinerConfig();
  assert.ok(builtinCfg.overlayIds.includes('ip-photo-colab-refiner'));
  assert.equal(builtinCfg.presets.light.denoise, 0.28);
  assert.equal(builtinCfg.presets.standard.denoise, 0.36);
  assert.equal(builtinCfg.presets.deep.denoise, 0.44);
  assert.ok(builtinCfg.positivePromptBase.length > 30);
  assert.ok(builtinCfg.preferredModels.checkpoints.includes('flux1-dev-fp8.safetensors'));

  const tmpOvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-colab-ov-'));
  try {
    const ovPath = path.join(tmpOvDir, 'ip-photo-colab-refiner.md');
    fs.writeFileSync(
      ovPath,
      [
        '---',
        'id: ip-photo-colab-refiner',
        'name: 测试 Colab Refiner 规范',
        'stage: photo-shoot',
        'scope: colab-refiner',
        'appliesTo: ["*"]',
        'enabled: true',
        '---',
        '## Presets',
        '```json',
        '{"standard": {"label": "测试真拍", "tagline": "v1", "denoise": 0.33, "guidance": 2.1, "steps": 18, "sampler": "euler", "scheduler": "simple", "primaryLoraStrength": 0.75, "secondaryLoraStrength": 0.3}}',
        '```',
        '## Positive Prompt Base',
        'Raw phone camera photo v1',
      ].join('\n'),
      'utf8'
    );

    const parsed1 = loadColabPhotoRefinerConfig(tmpOvDir);
    assert.equal(parsed1.presets.standard.denoise, 0.33);
    assert.equal(parsed1.positivePromptBase, 'Raw phone camera photo v1');

    const sigOff = computePhotoShootContentSignature({
      sceneId: 'custom',
      colabRefinerStrength: 'off',
      overlayDir: tmpOvDir,
    });
    const sigStd1 = computePhotoShootContentSignature({
      sceneId: 'custom',
      colabRefinerStrength: 'standard',
      overlayDir: tmpOvDir,
    });
    assert.notEqual(sigOff, sigStd1, '启用 Colab Refiner 必须改变内容哈希签名');

    fs.writeFileSync(
      ovPath,
      fs.readFileSync(ovPath, 'utf8').replace('Raw phone camera photo v1', 'Raw phone camera photo v2'),
      'utf8'
    );
    const sigStd2 = computePhotoShootContentSignature({
      sceneId: 'custom',
      colabRefinerStrength: 'standard',
      overlayDir: tmpOvDir,
    });
    assert.notEqual(sigStd1, sigStd2, '热编辑 colab-refiner .md 必须立即改变签名');
  } finally {
    fs.rmSync(tmpOvDir, { recursive: true, force: true });
  }
});

test('Colab Refiner 2：FLUX 原生 ComfyUI 工作流节点装配正确（支持双 LoRA 与低 Guidance）', () => {
  const wf = buildFluxRealismRefinerWorkflow({
    uploadedImageName: 'musea_p1_test.jpg',
    checkpointName: 'flux1-dev-fp8.safetensors',
    loras: [
      { name: 'amateurphoto-v6-forcu.safetensors', strength: 0.8 },
      { name: 'flux-realism-lora.safetensors', strength: 0.35 },
    ],
    positivePrompt: 'candid phone snapshot',
    negativePrompt: 'plastic skin',
    denoise: 0.36,
    guidance: 2.2,
    steps: 20,
    sampler: 'euler',
    scheduler: 'simple',
    seed: 123456,
  });

  assert.equal(wf['1'].class_type, 'CheckpointLoaderSimple');
  assert.equal(wf['20'].class_type, 'LoraLoaderModelOnly');
  assert.deepEqual(wf['20'].inputs.model, ['1', 0]);
  assert.equal(wf['21'].class_type, 'LoraLoaderModelOnly');
  assert.deepEqual(wf['21'].inputs.model, ['20', 0]);
  assert.equal(wf['9'].class_type, 'FluxGuidance');
  assert.equal(wf['9'].inputs.guidance, 2.2);
  assert.equal(wf['10'].class_type, 'KSampler');
  assert.deepEqual(wf['10'].inputs.model, ['21', 0]);
  assert.equal(wf['10'].inputs.cfg, 1.0);
  assert.equal(wf['10'].inputs.denoise, 0.36);
  assert.equal(wf['12'].class_type, 'SaveImage');
});

test('Colab Refiner 3：健康探测准确区分就绪、缺模型与离线三种状态', async () => {
  const mockReadyFetch: typeof fetch = (async (url: string | URL) => {
    const s = String(url);
    if (s.endsWith('/system_stats')) {
      return new Response(
        JSON.stringify({ devices: [{ name: 'NVIDIA L4', vram_total: 24 * 1024 ** 3 }] }),
        { status: 200 }
      );
    }
    if (s.includes('CheckpointLoaderSimple')) {
      return new Response(
        JSON.stringify({
          CheckpointLoaderSimple: {
            input: { required: { ckpt_name: [['flux1-dev-fp8.safetensors']] } },
          },
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        LoraLoaderModelOnly: {
          input: {
            required: {
              lora_name: [['amateurphoto-v6-forcu.safetensors', 'flux-realism-lora.safetensors']],
            },
          },
        },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const ready = await probeComfyPhotoRefinerStatus({
    baseUrl: 'http://mock-colab:8188',
    fetchFn: mockReadyFetch,
  });
  assert.equal(ready.online, true);
  assert.equal(ready.ready, true);
  assert.equal(ready.checkpointName, 'flux1-dev-fp8.safetensors');
  assert.deepEqual(ready.availableLoras, [
    'amateurphoto-v6-forcu.safetensors',
    'flux-realism-lora.safetensors',
  ]);
  assert.equal(ready.missingAssets.length, 0);

  const mockOfflineFetch: typeof fetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as typeof fetch;
  const offline = await probeComfyPhotoRefinerStatus({
    baseUrl: 'http://mock-colab:8188',
    fetchFn: mockOfflineFetch,
  });
  assert.equal(offline.online, false);
  assert.equal(offline.ready, false);
  assert.ok(offline.presets.length === 3);
});

test('Colab Refiner 4：拍摄时自动二阶段精修（跳过 Pass-1 物理降质）并在 Colab 离线时无损回退原图', async () => {
  const { dir, storePath } = makeTmpStore();
  try {
    const persona = makeMockPersona(storePath);
    const degradeSeen: unknown[] = [];

    // 4A：Colab 在线成功执行 Pass-2
    const okOut = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        customPromptNote: '傍晚街角喝咖啡',
        batchCount: 1,
        colabRefinerStrength: 'standard',
      },
      {
        customStorePath: storePath,
        settingsOverride: MOCK_SETTINGS,
        planPromptFn: async () => ({
          directorSummary: '傍晚街角抓拍',
          imagePrompt: 'mock pass1 prompt',
        }),
        generateImageFn: async (p) => {
          degradeSeen.push(p.realismDegrade);
          return {
            imageUrl: '/media/mock-pass1.png',
            modelLabel: 'gpt-image-2.6',
            aspectRatio: p.aspectRatio,
          };
        },
        refineRealismFn: async (p) => {
          assert.equal(p.sourceImageUrl, '/media/mock-pass1.png');
          assert.equal(p.strength, 'standard');
          return {
            imageUrl: '/media/mock-pass2-refined.png',
            modelLabel: 'Colab FLUX 真拍精修 (标准手机真拍 · denoise 0.36)',
            meta: {
              strength: 'standard',
              denoise: 0.36,
              guidance: 2.2,
              steps: 20,
              checkpointName: 'flux1-dev-fp8.safetensors',
              loraNames: ['amateurphoto-v6-forcu.safetensors'],
              elapsedMs: 12400,
              refinedAt: new Date().toISOString(),
            },
          };
        },
      }
    );

    assert.equal(degradeSeen[0], undefined, '开启 Colab Pass-2 时应跳过 Pass-1 物理噪点微降质');
    assert.equal(okOut.shoot.colabRefinerStrength, 'standard');
    assert.equal(okOut.executedCandidates[0]?.imageUrl, '/media/mock-pass2-refined.png');
    assert.equal(okOut.executedCandidates[0]?.realismRefiner?.denoise, 0.36);

    const sanitized = sanitizePhotoShootForClient(okOut.shoot);
    assert.equal(sanitized.colabRefinerStrength, 'standard');
    assert.equal(sanitized.candidates[0]?.realismRefiner?.denoise, 0.36);
    assert.equal('directorPrompt' in sanitized, false);

    // 4B：Colab 离线抛错时无损保留 Pass-1 原图，不失败不丢图
    const fallbackOut = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        customPromptNote: '午后书店靠窗看书',
        batchCount: 1,
        colabRefinerStrength: 'deep',
      },
      {
        customStorePath: storePath,
        settingsOverride: MOCK_SETTINGS,
        planPromptFn: async () => ({
          directorSummary: '午后书店',
          imagePrompt: 'mock pass1 prompt 2',
        }),
        generateImageFn: async (p) => ({
          imageUrl: '/media/mock-pass1-keep.png',
          modelLabel: 'gpt-image-2.6',
          aspectRatio: p.aspectRatio,
        }),
        refineRealismFn: async () => {
          throw new Error('Colab ComfyUI 离线');
        },
      }
    );

    assert.equal(fallbackOut.shoot.generationStatus, 'ready');
    assert.equal(fallbackOut.executedCandidates[0]?.imageUrl, '/media/mock-pass1-keep.png');
    assert.equal(fallbackOut.executedCandidates[0]?.realismRefiner, undefined);

    // 4C：一键对已有候选图补做 Colab 真拍精修，原图完整保留在列表后方以便对比
    const origCandId = fallbackOut.executedCandidates[0]!.id;
    const oneClick = await refinePhotoShootCandidateRealism(
      {
        shootId: fallbackOut.shoot.id,
        candidateId: origCandId,
        strength: 'light',
      },
      {
        customStorePath: storePath,
        settingsOverride: MOCK_SETTINGS,
        refineRealismFn: async (p) => {
          assert.equal(p.sourceImageUrl, '/media/mock-pass1-keep.png');
          assert.equal(p.strength, 'light');
          assert.equal(p.sourceCandidateId, origCandId);
          return {
            imageUrl: '/media/mock-oneclick-refined.png',
            modelLabel: 'Colab FLUX 真拍精修 (轻度去塑料感 · denoise 0.28)',
            meta: {
              strength: 'light',
              denoise: 0.28,
              guidance: 2.3,
              steps: 18,
              checkpointName: 'flux1-dev-fp8.safetensors',
              loraNames: ['amateurphoto-v6-forcu.safetensors'],
              sourceCandidateId: origCandId,
              elapsedMs: 9800,
              refinedAt: new Date().toISOString(),
            },
          };
        },
      }
    );

    assert.equal(oneClick.shoot.candidates.length, 2, '精修后必须保留原图方便对比');
    assert.equal(oneClick.shoot.selectedCandidateId, oneClick.refinedCandidate.id);
    assert.equal(oneClick.shoot.candidates[0]?.imageUrl, '/media/mock-oneclick-refined.png');
    assert.equal(oneClick.shoot.candidates[1]?.id, origCandId);
    assert.equal(oneClick.refinedCandidate.realismRefiner?.sourceCandidateId, origCandId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
