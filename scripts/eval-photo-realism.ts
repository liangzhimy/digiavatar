#!/usr/bin/env tsx
/**
 * 场景写真真人感同条件 A/B 对照评测工具（默认 dry-run，绝不自动产生额外费用）
 *
 * 用法示例：
 *   1) 默认 Dry-run（仅列请求数、预算/待确认单价与输出路径，零外部请求）：
 *      pnpm tsx scripts/eval-photo-realism.ts
 *
 *   2) 真实对照实验（必须显式指定 --live 与预算上限 --max-budget-images）：
 *      pnpm tsx scripts/eval-photo-realism.ts --live --max-budget-images 12 \
 *        --face-image docs/20261220-真人感照片生成/cafe-a.webp --ratio 3:4 --enable-qa
 *
 * 隐私与仓库卫生：
 * - 所有输出默认写入已加入 .gitignore 的 data/eval-runs/<runId>/；
 * - 盲测报告（blind-report.md / blind-report.json）仅包含匿名样本编号，不暴露 A/B 与密钥；
 * - 匿名编号与版本映射单独保存于 key-mapping.private.json。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { loadEnvFile } from '../server/env.js';
import { DATA_DIR, MEDIA_DIR, PROJECT_ROOT } from '../server/paths.js';
import { createPersonaEntity, getEffectiveSettings, mutateStore } from '../server/store.js';
import {
  applyPhotoShootQaFix,
  createAndGeneratePhotoShoot,
  getPhotoShootById,
} from '../server/ip/photoShootService.js';
import { saveBufferToMedia } from '../server/providers/imageProvider.js';
import type {
  AspectRatio,
  ImageGenerationDiagnostics,
  PhotoShootDirectorStrategy,
  ProviderSettings,
  VisionQaReview,
} from '../server/types.js';

export interface EvalScenario {
  id: string;
  name: string;
  customPromptNote: string;
  outfitNote?: string;
  focusCheckpoints: string;
  needsProduct?: boolean;
  productName?: string;
}

export const DEFAULT_EVAL_SCENARIOS: EvalScenario[] = [
  {
    id: 'cafe-waist',
    name: '咖啡馆对桌半身',
    customPromptNote:
      '阴天下午在街角小咖啡馆，朋友坐在木桌对面随手拍半身照。人物单人入画，微微侧头看向画外右侧，右手自然搭在白色咖啡杯柄旁，左手放在膝上。左侧玻璃窗自然柔和光。',
    focusCheckpoints: '视线、杯柄握持、窗光和桌面阴影、单人不引入多余交谈者',
  },
  {
    id: 'night-street-full',
    name: '雨后夜街全身',
    customPromptNote:
      '雨后夜晚走出街角便利店，朋友在约三米外平视抓拍全身。人物正迈下湿润路沿低头看路，右手拎着装有日常物品的塑料袋，左手自然摆动。便利店灯光照到近侧肩部并在湿地面形成倒影。',
    focusCheckpoints: '脚底接触、提袋受力、反射方向、远景克制面部毛孔',
  },
  {
    id: 'kitchen-bread',
    name: '厨房切面包',
    customPromptNote:
      '早上在自家厨房窗边切酸面包，朋友从右前方约一米胸口高度侧面拍半身。人物低头看着刀刃与面包的接触点，一手握刀柄、另一手扶稳面包远端，手指自然避开刀刃。',
    focusCheckpoints: '目光落点、手指与刀具关系、人物一致性、接触阴影',
  },
  {
    id: 'phone-selfie',
    name: '手机自拍',
    customPromptNote:
      '午后在户外林荫道边停步，举起手机单手自拍半身照，自然直视镜头轻松微笑，自然日光斜照，保留真实手持广角透视与随手日常感。',
    focusCheckpoints: '自拍视角、允许自然直视镜头、手臂长度和面部比例',
  },
  {
    id: 'product-closeup',
    name: '持商品近景',
    customPromptNote:
      '在明亮室内靠窗处拍摄近景半身照，单手自然举起同框商品展示瓶身与标签文字，另一手放松垂落，手指不遮挡商品标识文字，人物轻松望向镜头方向。',
    focusCheckpoints: '商品形状、清晰标识文字（不与通用禁字冲突）、手指遮挡与接触阴影',
    needsProduct: true,
    productName: '草本精华液',
  },
  {
    id: 'mixed-indoor-light',
    name: '混合灯光室内',
    customPromptNote:
      '傍晚在同时开着暖色台灯和窗外冷蓝暮光的书房桌边，朋友从侧前方平视拍半身，人物正翻看桌面纸质笔记本，保留室内真实暗部层次与冷暖受光过渡。',
    focusCheckpoints: '人脸和环境受光一致、避免面部自带棚拍提亮、保留自然暗部',
  },
];

export interface EvalCliOptions {
  live: boolean;
  dryRun: boolean;
  maxBudgetImages: number;
  maxBudgetUsd?: number;
  unitPriceImageUsd?: number;
  unitPriceLlmUsd?: number;
  unitPriceQaUsd?: number;
  aspectRatio: AspectRatio;
  scenarios: EvalScenario[];
  repeats: number;
  faceImagePath?: string;
  productImagePath?: string;
  channelId?: string;
  realismSkillId: string;
  enableQa: boolean;
  applyFixOnWarning: boolean;
  outDir: string;
  runId: string;
}

function parseNumberArg(val: string | undefined): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function parseEvalCliArgs(argv: string[]): EvalCliOptions {
  const args = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq > 0) {
      args.set(token.slice(2, eq), token.slice(eq + 1));
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args.set(key, next);
        i += 1;
      } else {
        args.set(key, true);
      }
    }
  }

  const live = args.get('live') === true;
  const dryRun = args.get('dry-run') === true || !live;
  const rawRatio = String(args.get('ratio') || '3:4');
  const aspectRatio: AspectRatio =
    rawRatio === '16:9' || rawRatio === '4:3' || rawRatio === '9:16' || rawRatio === '1:1'
      ? rawRatio
      : '3:4';

  const repeats = Math.max(1, Math.min(5, Math.round(Number(args.get('repeats') || 1)) || 1));
  const rawScenarios = typeof args.get('scenarios') === 'string' ? String(args.get('scenarios')) : '';
  const wantedIds = rawScenarios
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const scenarios =
    wantedIds.length > 0
      ? DEFAULT_EVAL_SCENARIOS.filter((s) => wantedIds.includes(s.id))
      : DEFAULT_EVAL_SCENARIOS;

  const maxBudgetImages = Math.max(
    0,
    Math.round(Number(args.get('max-budget-images') ?? (live ? 0 : scenarios.length * 2 * repeats)))
  );
  const maxBudgetUsd = parseNumberArg(
    typeof args.get('max-budget-usd') === 'string' ? String(args.get('max-budget-usd')) : undefined
  );
  const unitPriceImageUsd = parseNumberArg(
    typeof args.get('unit-price-image') === 'string'
      ? String(args.get('unit-price-image'))
      : undefined
  );
  const unitPriceLlmUsd = parseNumberArg(
    typeof args.get('unit-price-llm') === 'string' ? String(args.get('unit-price-llm')) : undefined
  );
  const unitPriceQaUsd = parseNumberArg(
    typeof args.get('unit-price-qa') === 'string' ? String(args.get('unit-price-qa')) : undefined
  );

  const runId =
    (typeof args.get('run-id') === 'string' && String(args.get('run-id')).trim()) ||
    `eval-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const outDir =
    (typeof args.get('out-dir') === 'string' && path.resolve(String(args.get('out-dir')))) ||
    path.join(DATA_DIR, 'eval-runs', runId);

  return {
    live,
    dryRun,
    maxBudgetImages,
    maxBudgetUsd,
    unitPriceImageUsd,
    unitPriceLlmUsd,
    unitPriceQaUsd,
    aspectRatio,
    scenarios: scenarios.length > 0 ? scenarios : DEFAULT_EVAL_SCENARIOS,
    repeats,
    faceImagePath:
      typeof args.get('face-image') === 'string' ? path.resolve(String(args.get('face-image'))) : undefined,
    productImagePath:
      typeof args.get('product-image') === 'string'
        ? path.resolve(String(args.get('product-image')))
        : undefined,
    channelId: typeof args.get('channel') === 'string' ? String(args.get('channel')).trim() : undefined,
    realismSkillId:
      typeof args.get('realism-skill') === 'string'
        ? String(args.get('realism-skill')).trim()
        : 'photorealistic-prompt',
    enableQa: args.get('enable-qa') === true,
    applyFixOnWarning: args.get('apply-fix-on-warning') === true,
    outDir,
    runId,
  };
}

export function buildDryRunSummary(opts: EvalCliOptions) {
  const pairCount = opts.scenarios.length * opts.repeats;
  const firstPassImages = pairCount * 2;
  const directorCalls = pairCount * 2;
  const qaCalls = opts.enableQa ? firstPassImages : 0;
  const maxExtraFixImages = opts.applyFixOnWarning ? firstPassImages : 0;

  const hasAllPrices =
    opts.unitPriceImageUsd !== undefined &&
    opts.unitPriceLlmUsd !== undefined &&
    (!opts.enableQa || opts.unitPriceQaUsd !== undefined);

  const estimatedUsd = hasAllPrices
    ? Number(
        (
          firstPassImages * opts.unitPriceImageUsd! +
          directorCalls * opts.unitPriceLlmUsd! +
          qaCalls * (opts.unitPriceQaUsd || 0)
        ).toFixed(4)
      )
    : undefined;

  return {
    mode: 'dry-run' as const,
    runId: opts.runId,
    outputDir: opts.outDir,
    aspectRatio: opts.aspectRatio,
    realismSkillId: opts.realismSkillId,
    pinnedChannelId: opts.channelId || 'auto(settings)',
    scenarioCount: opts.scenarios.length,
    repeats: opts.repeats,
    scenarios: opts.scenarios.map((s) => ({
      id: s.id,
      name: s.name,
      focusCheckpoints: s.focusCheckpoints,
    })),
    variants: [
      { key: 'A', directorStrategy: 'legacy', description: '基线导演实现' },
      { key: 'B', directorStrategy: 'structured_plan', description: '结构化拍摄计划 + 意图审图' },
    ],
    plannedRequests: {
      firstPassImages,
      directorCalls,
      qaCalls,
      maxExtraFixImages,
    },
    estimatedCostUsd: estimatedUsd ?? '待确认单价',
    budgetCap: {
      maxBudgetImages: opts.maxBudgetImages,
      maxBudgetUsd: opts.maxBudgetUsd ?? '未设置',
    },
  };
}

interface EvalSampleRecord {
  anonymousId: string;
  pairId: string;
  scenarioId: string;
  scenarioName: string;
  repeatIndex: number;
  variant: 'A' | 'B';
  directorStrategy: PhotoShootDirectorStrategy;
  status: 'ok' | 'failed' | 'skipped_budget';
  error?: string;
  firstImageFile?: string;
  faceCropFile?: string;
  handCenterCropFile?: string;
  fixedImageFile?: string;
  elapsedTotalMs: number;
  diagnostics?: ImageGenerationDiagnostics;
  channelGroup: string;
  qaStatus?: VisionQaReview['status'];
  qaSummary?: string;
  qaIssuesCount?: number;
  qaDimensions?: VisionQaReview['dimensions'];
  hasShotPlan?: boolean;
  shotPlanSummary?: Record<string, unknown>;
}

async function createSyntheticProductPng(): Promise<Buffer> {
  // 极简透明/浅色玻璃精华瓶测试占位图（仅在未提供 --product-image 时用于工程链路验证）
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
    <rect width="512" height="512" fill="#f3f1ec"/>
    <rect x="218" y="88" width="76" height="58" rx="8" fill="#2c2c2c"/>
    <rect x="196" y="146" width="120" height="278" rx="22" fill="#2d5a43" stroke="#1b3a2b" stroke-width="4"/>
    <rect x="210" y="205" width="92" height="140" rx="6" fill="#f7f5ee"/>
    <text x="256" y="255" font-size="22" font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="#1b3a2b">HERBA</text>
    <text x="256" y="285" font-size="13" font-family="sans-serif" text-anchor="middle" fill="#4a5d52">SERUM 30ml</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function exportImageAndCrops(params: {
  mediaUrl: string;
  outDir: string;
  anonymousId: string;
}): Promise<{ fullFile: string; faceCropFile: string; handCenterCropFile: string }> {
  const rel = params.mediaUrl.replace(/^\/media\//, '');
  const srcPath = path.join(MEDIA_DIR, rel);
  const buf = await fsp.readFile(srcPath);
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  const imagesDir = path.join(params.outDir, 'images');
  await fsp.mkdir(imagesDir, { recursive: true });

  const fullFile = path.join('images', `${params.anonymousId}-full.png`);
  await fsp.writeFile(path.join(params.outDir, fullFile), buf);

  // 原尺寸 1:1 裁切：面部常规落点（中上部）与手部/道具常规落点（中下部）
  const cropW = Math.min(w, 512);
  const cropH = Math.min(h, 512);
  const faceLeft = Math.max(0, Math.floor((w - cropW) / 2));
  const faceTop = Math.max(0, Math.floor(h * 0.08));
  const faceCropFile = path.join('images', `${params.anonymousId}-crop-upper.png`);
  await sharp(buf)
    .extract({
      left: faceLeft,
      top: Math.min(faceTop, Math.max(0, h - cropH)),
      width: cropW,
      height: cropH,
    })
    .png()
    .toFile(path.join(params.outDir, faceCropFile));

  const handTop = Math.max(0, Math.floor(h * 0.42));
  const handCenterCropFile = path.join('images', `${params.anonymousId}-crop-midlower.png`);
  await sharp(buf)
    .extract({
      left: faceLeft,
      top: Math.min(handTop, Math.max(0, h - cropH)),
      width: cropW,
      height: cropH,
    })
    .png()
    .toFile(path.join(params.outDir, handCenterCropFile));

  return { fullFile, faceCropFile, handCenterCropFile };
}

function buildChannelGroupKey(diag?: ImageGenerationDiagnostics): string {
  if (!diag) return 'failed_or_unknown';
  return `${diag.channelId}|${diag.model}|${diag.actualRequestSize}|q:${diag.qualitySent}|f:${diag.inputFidelitySent}|fb:${diag.sizeFallbackUsed}`;
}

async function runLiveEval(opts: EvalCliOptions): Promise<void> {
  if (opts.maxBudgetImages <= 0) {
    throw new Error(
      '真实调用模式必须显式指定预算上限（例如 --live --max-budget-images 12），达到上限立即停止'
    );
  }

  loadEnvFile();
  const baseSettings = getEffectiveSettings();
  let effectiveSettings: ProviderSettings = {
    ...baseSettings,
    enableVisionQa: opts.enableQa,
  };

  if (opts.channelId && effectiveSettings.imageChannels && effectiveSettings.imageChannels.length > 0) {
    const pinned = effectiveSettings.imageChannels.filter((c) => c.id === opts.channelId);
    if (pinned.length === 0) {
      throw new Error(
        `未找到指定通道 "${opts.channelId}"，可用通道：${effectiveSettings.imageChannels.map((c) => c.id).join(', ')}`
      );
    }
    effectiveSettings = {
      ...effectiveSettings,
      imageChannels: pinned,
      imageRoutingStrategy: 'failover',
    };
  }

  await fsp.mkdir(opts.outDir, { recursive: true });
  const tempStorePath = path.join(opts.outDir, 'eval-store.private.json');

  // 准备锁脸参考图（不触碰线上 data/store.json）
  let faceMediaUrl = '';
  if (opts.faceImagePath) {
    const faceBuf = await fsp.readFile(opts.faceImagePath);
    const pngBuf = await sharp(faceBuf).png().toBuffer();
    faceMediaUrl = await saveBufferToMedia(pngBuf, 'png', 'eval-face');
  } else {
    const defaultSyntheticFace = path.join(
      PROJECT_ROOT,
      'docs',
      '20261220-真人感照片生成',
      'cafe-a.webp'
    );
    if (fs.existsSync(defaultSyntheticFace)) {
      const faceBuf = await fsp.readFile(defaultSyntheticFace);
      const pngBuf = await sharp(faceBuf).png().toBuffer();
      faceMediaUrl = await saveBufferToMedia(pngBuf, 'png', 'eval-face');
    }
  }

  let productMediaUrl: string | undefined;
  if (opts.scenarios.some((s) => s.needsProduct)) {
    const prodBuf = opts.productImagePath
      ? await sharp(await fsp.readFile(opts.productImagePath)).png().toBuffer()
      : await createSyntheticProductPng();
    productMediaUrl = await saveBufferToMedia(prodBuf, 'png', 'eval-prod');
  }

  const persona = createPersonaEntity({
    name: '评测样片人物',
    tagline: '同条件真人感对照实验对象',
    roleBadge: '评测角色',
    initialImageUrl: faceMediaUrl || undefined,
    profile: {
      gender: 'female',
      ageAndIdentity: '32岁都市女性',
      countryAndEthnicity: '中国',
      archetype: '松弛自然日常人物',
      temperamentAndAppeal: '自然温和、不刻意摆拍',
      facialAndBodyAnchor: '短黑微卷波波头、自然清淡日常五官',
      hairstyleSummary: ['自然黑色短波波头'],
      outfitSummary: ['日常棉质衬衫与直筒牛仔裤'],
      visualStyle: { category: 'realistic', presetId: 'realistic-film' },
    },
  });

  mutateStore((s) => {
    s.personas = [persona];
    s.photoShoots = [];
    s.photoCampaigns = [];
  }, tempStorePath);

  const records: EvalSampleRecord[] = [];
  let spentImages = 0;
  let spentUsd = 0;
  let budgetStopped = false;

  for (let sIdx = 0; sIdx < opts.scenarios.length; sIdx++) {
    const scenario = opts.scenarios[sIdx]!;
    for (let rep = 1; rep <= opts.repeats; rep++) {
      const pairId = `P${String(sIdx + 1).padStart(2, '0')}-R${rep}`;
      // 随机隐藏左右匿名顺序，避免评测偏差
      const flip = crypto.randomInt(0, 2) === 1;
      const variants: Array<{
        variant: 'A' | 'B';
        strategy: PhotoShootDirectorStrategy;
        slotLabel: 'X' | 'Y';
      }> = flip
        ? [
            { variant: 'B', strategy: 'structured_plan', slotLabel: 'X' },
            { variant: 'A', strategy: 'legacy', slotLabel: 'Y' },
          ]
        : [
            { variant: 'A', strategy: 'legacy', slotLabel: 'X' },
            { variant: 'B', strategy: 'structured_plan', slotLabel: 'Y' },
          ];

      for (const item of variants) {
        const anonymousId = `${pairId}-${item.slotLabel}`;
        const nextCostEst = (opts.unitPriceImageUsd || 0) + (opts.unitPriceLlmUsd || 0);
        if (
          spentImages >= opts.maxBudgetImages ||
          (opts.maxBudgetUsd !== undefined && spentUsd + nextCostEst > opts.maxBudgetUsd)
        ) {
          budgetStopped = true;
          records.push({
            anonymousId,
            pairId,
            scenarioId: scenario.id,
            scenarioName: scenario.name,
            repeatIndex: rep,
            variant: item.variant,
            directorStrategy: item.strategy,
            status: 'skipped_budget',
            error: '达到预设预算上限，已停止生成',
            elapsedTotalMs: 0,
            channelGroup: 'skipped_budget',
          });
          continue;
        }

        const t0 = Date.now();
        spentImages += 1;
        if (opts.unitPriceImageUsd !== undefined) spentUsd += opts.unitPriceImageUsd;
        if (opts.unitPriceLlmUsd !== undefined) spentUsd += opts.unitPriceLlmUsd;

        console.info(
          `[eval] running ${anonymousId} (${scenario.name}, repeat=${rep}, budget=${spentImages}/${opts.maxBudgetImages})...`
        );

        try {
          const out = await createAndGeneratePhotoShoot(
            {
              personaId: persona.id,
              aspectRatio: opts.aspectRatio,
              customPromptNote: scenario.customPromptNote,
              outfitNote: scenario.outfitNote,
              productImageUrl: scenario.needsProduct ? productMediaUrl : undefined,
              productName: scenario.needsProduct ? scenario.productName : undefined,
              realismSkillId: opts.realismSkillId,
              directorStrategy: item.strategy,
              batchCount: 1,
            },
            {
              customStorePath: tempStorePath,
              settingsOverride: effectiveSettings,
            }
          );

          if (opts.enableQa) {
            if (opts.unitPriceQaUsd !== undefined) spentUsd += opts.unitPriceQaUsd;
            await out.qaPromise;
          }

          const refreshedShoot = getPhotoShootById(out.shoot.id, tempStorePath) || out.shoot;
          const cand = refreshedShoot.candidates[0]!;
          const exported = await exportImageAndCrops({
            mediaUrl: cand.imageUrl,
            outDir: opts.outDir,
            anonymousId,
          });

          let fixedImageFile: string | undefined;
          if (
            opts.applyFixOnWarning &&
            cand.qaReview?.status === 'warning' &&
            cand.qaReview.suggestedFixPrompt &&
            spentImages < opts.maxBudgetImages
          ) {
            spentImages += 1;
            const fixed = await applyPhotoShootQaFix(
              { shootId: refreshedShoot.id, candidateId: cand.id },
              { customStorePath: tempStorePath, settingsOverride: effectiveSettings }
            );
            await fixed.qaPromise;
            const expFix = await exportImageAndCrops({
              mediaUrl: fixed.fixedCandidate.imageUrl,
              outDir: opts.outDir,
              anonymousId: `${anonymousId}-fix`,
            });
            fixedImageFile = expFix.fullFile;
          }

          records.push({
            anonymousId,
            pairId,
            scenarioId: scenario.id,
            scenarioName: scenario.name,
            repeatIndex: rep,
            variant: item.variant,
            directorStrategy: item.strategy,
            status: 'ok',
            firstImageFile: exported.fullFile,
            faceCropFile: exported.faceCropFile,
            handCenterCropFile: exported.handCenterCropFile,
            fixedImageFile,
            elapsedTotalMs: Date.now() - t0,
            diagnostics: cand.generationDiagnostics,
            channelGroup: buildChannelGroupKey(cand.generationDiagnostics),
            qaStatus: cand.qaReview?.status,
            qaSummary: cand.qaReview?.summary,
            qaIssuesCount: cand.qaReview?.issues.length,
            qaDimensions: cand.qaReview?.dimensions,
            hasShotPlan: Boolean(cand.shotPlan),
            shotPlanSummary: cand.shotPlan
              ? {
                  framing: cand.shotPlan.framing,
                  gazeTarget: cand.shotPlan.gazeTarget,
                  subjectCount: cand.shotPlan.subjectCount,
                  referenceReconciled: cand.shotPlan.referenceReconciled,
                }
              : undefined,
          });
        } catch (err) {
          records.push({
            anonymousId,
            pairId,
            scenarioId: scenario.id,
            scenarioName: scenario.name,
            repeatIndex: rep,
            variant: item.variant,
            directorStrategy: item.strategy,
            status: 'failed',
            error: err instanceof Error ? err.message.slice(0, 180) : '生图失败',
            elapsedTotalMs: Date.now() - t0,
            channelGroup: 'failed_or_unknown',
          });
        }
      }
    }
  }

  // 按匿名编号写出盲测报告（严禁泄露 A/B 版本、密钥与原始提示词）
  const blindItems = records.map((r) => ({
    anonymousId: r.anonymousId,
    pairId: r.pairId,
    scenarioId: r.scenarioId,
    scenarioName: r.scenarioName,
    repeatIndex: r.repeatIndex,
    status: r.status,
    error: r.error,
    firstImageFile: r.firstImageFile,
    faceCropFile: r.faceCropFile,
    handCenterCropFile: r.handCenterCropFile,
    fixedImageFile: r.fixedImageFile,
    channelGroup: r.channelGroup,
    elapsedTotalMs: r.elapsedTotalMs,
    qaStatus: r.qaStatus,
    qaIssuesCount: r.qaIssuesCount,
  }));

  const groupMap = new Map<string, number>();
  for (const r of records) {
    groupMap.set(r.channelGroup, (groupMap.get(r.channelGroup) || 0) + 1);
  }

  const blindReportJson = {
    runId: opts.runId,
    createdAt: new Date().toISOString(),
    notice:
      '本报告为匿名对照工程样本（非多人真人盲测结论）。评价时请分别记录：像真实照片 / 像指定人物 / 符合拍摄意图。',
    aspectRatio: opts.aspectRatio,
    realismSkillId: opts.realismSkillId,
    enableQa: opts.enableQa,
    budgetStopped,
    totalAttemptedImages: spentImages,
    estimatedCostUsd: opts.unitPriceImageUsd !== undefined ? Number(spentUsd.toFixed(4)) : '待确认单价',
    channelGroups: Object.fromEntries(groupMap.entries()),
    samples: blindItems,
  };

  await fsp.writeFile(
    path.join(opts.outDir, 'blind-report.json'),
    JSON.stringify(blindReportJson, null, 2),
    'utf8'
  );

  const mdLines: string[] = [
    `# 场景写真匿名对照评测包（${opts.runId}）`,
    '',
    '> 注意：本包仅含匿名编号与同条件出图证据，**不是**多人真人实拍盲测结论。请按全图 + 1:1 面部/手部裁切分别打分：**像真实照片 / 像指定人物 / 符合拍摄意图**（换脸仍算失败）。',
    '',
    `- 画幅：\`${opts.aspectRatio}\` · 摄影包：\`${opts.realismSkillId}\` · 审图：\`${opts.enableQa ? '开启' : '关闭'}\``,
    `- 实际尝试首图/重修张数：${spentImages}（上限 ${opts.maxBudgetImages}${budgetStopped ? '，已触发预算上限停止' : ''}）`,
    `- 费用估算：${blindReportJson.estimatedCostUsd}`,
    `- 通道/参数独立分组：${Array.from(groupMap.entries())
      .map(([g, n]) => `\`${g}\` (${n})`)
      .join('；')}`,
    '',
    '| 匿名编号 | 场景 | 状态 | 耗时(ms) | 通道/参数组 | 审图状态 | 全图 | 上半部1:1 | 中下部1:1 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...blindItems.map(
      (b) =>
        `| ${b.anonymousId} | ${b.scenarioName} | ${b.status}${b.error ? ` (${b.error.slice(0, 30)})` : ''} | ${b.elapsedTotalMs} | \`${b.channelGroup}\` | ${b.qaStatus || '-'} | ${b.firstImageFile || '-'} | ${b.faceCropFile || '-'} | ${b.handCenterCropFile || '-'} |`
    ),
    '',
  ];
  await fsp.writeFile(path.join(opts.outDir, 'blind-report.md'), mdLines.join('\n'), 'utf8');

  // 版本对应表与详细诊断单独保存
  const variantStats = (v: 'A' | 'B') => {
    const list = records.filter((r) => r.variant === v && r.status !== 'skipped_budget');
    const ok = list.filter((r) => r.status === 'ok');
    const failed = list.filter((r) => r.status === 'failed');
    const latencies = ok.map((r) => r.elapsedTotalMs).sort((a, b) => a - b);
    const p95 = latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;
    const avg = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
    return {
      totalInDenominator: list.length,
      succeeded: ok.length,
      failed: failed.length,
      successRate: list.length > 0 ? Number((ok.length / list.length).toFixed(3)) : 0,
      avgElapsedMs: avg,
      p95ElapsedMs: p95,
      qaCounts: {
        pass: ok.filter((r) => r.qaStatus === 'pass').length,
        warning: ok.filter((r) => r.qaStatus === 'warning').length,
        error: ok.filter((r) => r.qaStatus === 'error').length,
        unchecked: ok.filter((r) => !r.qaStatus).length,
      },
    };
  };

  await fsp.writeFile(
    path.join(opts.outDir, 'key-mapping.private.json'),
    JSON.stringify(
      {
        runId: opts.runId,
        summaryByVariant: {
          A_legacy: variantStats('A'),
          B_structured_plan: variantStats('B'),
        },
        mapping: records,
      },
      null,
      2
    ),
    'utf8'
  );

  console.info(`\n[eval] 完成！盲测报告：${path.join(opts.outDir, 'blind-report.md')}`);
  console.info(`[eval] 版本对应表（独立保存）：${path.join(opts.outDir, 'key-mapping.private.json')}`);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  const opts = parseEvalCliArgs(process.argv.slice(2));
  if (opts.dryRun) {
    const summary = buildDryRunSummary(opts);
    console.log(JSON.stringify(summary, null, 2));
  } else {
    runLiveEval(opts).catch((err) => {
      console.error('[eval] 执行失败:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
  }
}
