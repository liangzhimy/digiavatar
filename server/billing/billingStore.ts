import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BILLING_FILE_PATH, DATA_DIR } from '../paths.js';
import type { CharacterRefinePart, VideoResolution } from '../types.js';

export const VIDEO_CREDIT_COST_BY_RESOLUTION: Record<VideoResolution, number> = {
  '480p': 5,
  '720p': 10,
  '1080p': 20,
};

export interface VideoDurationCreditTier {
  id: string;
  minSec: number;
  maxSec: number | null;
  multiplier: number;
  label: string;
}

export const VIDEO_DURATION_CREDIT_TIERS: VideoDurationCreditTier[] = [
  { id: 'short', minSec: 1, maxSec: 6, multiplier: 1, label: '≤6秒（1x 标准）' },
  { id: 'medium', minSec: 7, maxSec: 12, multiplier: 1.5, label: '7~12秒（1.5x 向上取整）' },
  { id: 'long', minSec: 13, maxSec: 20, multiplier: 2, label: '13~20秒（2x 长段）' },
  { id: 'extended', minSec: 21, maxSec: null, multiplier: 3, label: '>20秒（3x 超长口播）' },
];

export interface VideoCreditCostBreakdown {
  resolution: VideoResolution;
  durationSec: number;
  baseCost: number;
  multiplier: number;
  tierId: string;
  tierLabel: string;
  totalCost: number;
  explanation: string;
}

export function getVideoGenerationCreditCost(resolution: VideoResolution): number {
  return VIDEO_CREDIT_COST_BY_RESOLUTION[resolution] ?? 5;
}

/**
 * 按「分辨率 × 时长」阶梯倍率核算精确视频积分：
 * - <=6s（或未传时长）：1x（480P=5 / 720P=10 / 1080P=20，完全兼容原有基础档）
 * - 7~12s：1.5x 向上取整（480P=8 / 720P=15 / 1080P=30）
 * - 13~20s：2x（480P=10 / 720P=20 / 1080P=40）
 * - >20s：3x（480P=15 / 720P=30 / 1080P=60）
 */
export function getVideoGenerationCreditBreakdown(
  resolution: VideoResolution,
  durationSec?: number
): VideoCreditCostBreakdown {
  const baseCost = getVideoGenerationCreditCost(resolution);
  const effectiveDuration =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec)
      : 5;

  const tier =
    VIDEO_DURATION_CREDIT_TIERS.find(
      (t) => effectiveDuration >= t.minSec && (t.maxSec === null || effectiveDuration <= t.maxSec)
    ) || VIDEO_DURATION_CREDIT_TIERS[0]!;

  const totalCost = Math.ceil(baseCost * tier.multiplier);
  const explanation = `${resolution.toUpperCase()} 基础 ${baseCost} 分 × ${tier.multiplier}x（${tier.label}）= ${totalCost} 积分`;

  return {
    resolution,
    durationSec: effectiveDuration,
    baseCost,
    multiplier: tier.multiplier,
    tierId: tier.id,
    tierLabel: tier.label,
    totalCost,
    explanation,
  };
}

export function getVideoGenerationCreditCostForDuration(
  resolution: VideoResolution,
  durationSec?: number
): number {
  return getVideoGenerationCreditBreakdown(resolution, durationSec).totalCost;
}

export type MembershipTier = 'free' | 'pro' | 'studio';

export type BillingSkuId =
  | 'pro_first_promo'
  | 'pro_month'
  | 'pro_quarter'
  | 'pro_year'
  | 'studio_first_promo'
  | 'studio_month'
  | 'topup_100';

export interface BillingSkuSpec {
  id: BillingSkuId;
  name: string;
  shortLabel: string;
  tierGrant: MembershipTier | null; // null = 仅叠加次数不改等级
  daysGrant: number;
  creditsGrant: number;
  originalPriceCny: number;
  salePriceCny: number;
  isFirstMonthPromo: boolean;
  highlight?: string;
  features: string[];
}

export const BILLING_SKUS: Record<BillingSkuId, BillingSkuSpec> = {
  pro_first_promo: {
    id: 'pro_first_promo',
    name: 'Pro 灵感月卡 · 首月 1 折特惠',
    shortLabel: 'Pro 首月1折',
    tierGrant: 'pro',
    daysGrant: 30,
    creditsGrant: 300,
    originalPriceCny: 29,
    salePriceCny: 2.9,
    isFirstMonthPromo: true,
    highlight: '限时 1 折 · 每账号限享 1 次',
    features: ['当月 300 次高清精修/换装/融脸', '大头照与标准三视图全解锁', '个人私有参考图库', '无水印原图下载'],
  },
  pro_month: {
    id: 'pro_month',
    name: 'Pro 灵感月卡',
    shortLabel: 'Pro 月卡',
    tierGrant: 'pro',
    daysGrant: 30,
    creditsGrant: 300,
    originalPriceCny: 29,
    salePriceCny: 29,
    isFirstMonthPromo: false,
    highlight: '最受欢迎',
    features: ['每月 300 次高清精修/换装/融脸', '大头照与标准三视图全解锁', '个人私有参考图库', '无水印原图下载'],
  },
  pro_quarter: {
    id: 'pro_quarter',
    name: 'Pro 灵感季卡',
    shortLabel: 'Pro 季卡',
    tierGrant: 'pro',
    daysGrant: 90,
    creditsGrant: 900,
    originalPriceCny: 87,
    salePriceCny: 79,
    isFirstMonthPromo: false,
    features: ['90 天有效 · 共 900 次精修额度', '全功能解锁 + 私有素材库'],
  },
  pro_year: {
    id: 'pro_year',
    name: 'Pro 灵感年卡',
    shortLabel: 'Pro 年卡',
    tierGrant: 'pro',
    daysGrant: 365,
    creditsGrant: 3600,
    originalPriceCny: 348,
    salePriceCny: 269,
    isFirstMonthPromo: false,
    features: ['365 天有效 · 共 3,600 次精修额度', '折合 ¥22.4/月 · 个人创作者首选'],
  },
  studio_first_promo: {
    id: 'studio_first_promo',
    name: 'Studio 工作室月卡 · 首月 1 折',
    shortLabel: 'Studio 首月1折',
    tierGrant: 'studio',
    daysGrant: 30,
    creditsGrant: 1500,
    originalPriceCny: 99,
    salePriceCny: 9.9,
    isFirstMonthPromo: true,
    highlight: '首月 1 折 · 团队/重度创作者',
    features: ['当月 1,500 次高频精修/生图', '批量短剧人设资产稳定产出', '专属私有素材库 + 高清无水印'],
  },
  studio_month: {
    id: 'studio_month',
    name: 'Studio 工作室月卡',
    shortLabel: 'Studio 月卡',
    tierGrant: 'studio',
    daysGrant: 30,
    creditsGrant: 1500,
    originalPriceCny: 99,
    salePriceCny: 99,
    isFirstMonthPromo: false,
    features: ['每月 1,500 次高频精修/生图', '短剧/漫剧工作室专属大额度', '专属私有素材库 + 高清无水印'],
  },
  topup_100: {
    id: 'topup_100',
    name: '100 次精修加油包',
    shortLabel: '100次加油包',
    tierGrant: null,
    daysGrant: 0,
    creditsGrant: 100,
    originalPriceCny: 12,
    salePriceCny: 9.9,
    isFirstMonthPromo: false,
    features: ['直接叠加 100 次高清精修额度', '不限有效期，随用随扣'],
  },
};

export const ESTIMATED_IMAGE_COST_CNY = 0.02; // 中转站生图单张成本 ¥0.02
export const ESTIMATED_ALLIN_COST_CNY = 0.04; // 含规划与质检 LLM 分摊综合成本 ¥0.04

export interface BillingUser {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  tier: MembershipTier;
  expiresAt: string | null;
  creditsRemaining: number;
  totalCreditsUsed: number;
  usedFirstMonthPromo: boolean;
  agreedCopyrightAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RedemptionCodeRecord {
  code: string;
  skuId: BillingSkuId;
  planName: string;
  tierGrant: MembershipTier | null;
  daysGrant: number;
  creditsGrant: number;
  faceValueCny: number;
  isFirstMonthPromo: boolean;
  batchTag: string;
  status: 'unused' | 'redeemed' | 'revoked';
  createdAt: string;
  expiresAt?: string;
  redeemedByUserId?: string;
  redeemedByName?: string;
  redeemedAt?: string;
}

export interface BillingLedgerEntry {
  id: string;
  userId: string;
  type: 'grant' | 'redeem' | 'consume' | 'refund';
  creditsDelta: number;
  balanceAfter: number;
  amountCny: number;
  estimatedApiCostCny: number;
  note: string;
  refCode?: string;
  createdAt: string;
}

export interface UserUploadedAsset {
  id: string;
  part: CharacterRefinePart;
  title: string;
  categoryLabel: string;
  tags: string[];
  thumbUrl: string;
  fullImageUrl: string;
  visibility: 'private' | 'public';
  ownerUserId: string;
  uploaderName: string;
  createdAt: string;
}

export interface CopyrightReportRecord {
  id: string;
  itemId: string;
  itemTitle: string;
  itemThumbUrl?: string;
  reporterUserId: string;
  reporterName: string;
  contact: string;
  reason: string;
  status: 'open' | 'taken_down' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface PromoConfig {
  firstMonthPromoEnabled: boolean;
  discountRate: number; // 0.1 = 一折
  bannerTitle: string;
  bannerSubtitle: string;
  purchaseGuideText: string;
}

export interface ComplianceConfig {
  /** 开启后广场仅展示用户上传及无肖像风险资产，隐藏预置真人脸 */
  strictPublicFaceMode: boolean;
  hiddenCatalogItemIds: string[];
}

export interface BillingDatabase {
  version: number;
  users: BillingUser[];
  codes: RedemptionCodeRecord[];
  ledger: BillingLedgerEntry[];
  userUploads: UserUploadedAsset[];
  copyrightReports: CopyrightReportRecord[];
  promo: PromoConfig;
  compliance: ComplianceConfig;
}

function hashPassword(password: string, salt = 'musea-auth-v1'): string {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function createInitialDatabase(): BillingDatabase {
  const now = new Date().toISOString();
  const defaultUser: BillingUser = {
    id: 'user-default',
    username: 'creator',
    displayName: '本地创作者',
    passwordHash: hashPassword('musea123'),
    tier: 'free',
    expiresAt: null,
    creditsRemaining: 10,
    totalCreditsUsed: 0,
    usedFirstMonthPromo: false,
    agreedCopyrightAt: now,
    createdAt: now,
    updatedAt: now,
  };

  return {
    version: 1,
    users: [defaultUser],
    codes: [],
    ledger: [
      {
        id: 'led-init-1',
        userId: defaultUser.id,
        type: 'grant',
        creditsDelta: 10,
        balanceAfter: 10,
        amountCny: 0,
        estimatedApiCostCny: 0,
        note: '新用户注册体验礼遇（10 次精修额度）',
        createdAt: now,
      },
    ],
    userUploads: [],
    copyrightReports: [],
    promo: {
      firstMonthPromoEnabled: true,
      discountRate: 0.1,
      bannerTitle: '新客首月 1 折特惠',
      bannerSubtitle: 'Pro 月卡原价 ¥29，首月仅 ¥2.9 · 含 300 次高清精修',
      purchaseGuideText: '请联系客服或前往官方发卡店购买卡密，输入兑换码即刻到账。',
    },
    compliance: {
      strictPublicFaceMode: false,
      hiddenCatalogItemIds: [],
    },
  };
}

export class BillingService {
  private filePath: string;
  private cache: BillingDatabase | null = null;

  constructor(customPath?: string) {
    this.filePath = customPath || BILLING_FILE_PATH;
  }

  load(): BillingDatabase {
    if (this.cache) return this.cache;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as BillingDatabase;
        if (parsed && Array.isArray(parsed.users)) {
          this.cache = parsed;
          return parsed;
        }
      } catch {
        // fall through to recreate
      }
    }
    const fresh = createInitialDatabase();
    this.save(fresh);
    return fresh;
  }

  save(db: BillingDatabase): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
    this.cache = db;
  }

  mutate<T>(fn: (db: BillingDatabase) => T): T {
    const db = this.load();
    const out = fn(db);
    this.save(db);
    return out;
  }

  getOrDefaultUser(userId?: string | null): BillingUser {
    const db = this.load();
    if (userId) {
      const hit = db.users.find((u) => u.id === userId);
      if (hit) return this.refreshUserExpiry(hit);
    }
    const fallback = db.users[0]!;
    return this.refreshUserExpiry(fallback);
  }

  private refreshUserExpiry(user: BillingUser): BillingUser {
    if (user.tier !== 'free' && user.expiresAt) {
      if (new Date(user.expiresAt).getTime() < Date.now()) {
        user.tier = 'free';
        user.expiresAt = null;
        this.save(this.load());
      }
    }
    return user;
  }

  registerOrLogin(params: {
    username: string;
    password: string;
    displayName?: string;
    mode: 'login' | 'register';
    agreedCopyright?: boolean;
  }): { ok: true; user: BillingUser } | { ok: false; error: string } {
    const uname = params.username.trim().toLowerCase();
    const pwd = params.password.trim();
    if (!/^[a-z0-9_@.-]{3,32}$/i.test(uname)) {
      return { ok: false, error: '账号需为 3~32 位字母、数字或手机号/邮箱字符' };
    }
    if (pwd.length < 4) {
      return { ok: false, error: '密码长度至少 4 位' };
    }

    const db = this.load();
    const existing = db.users.find((u) => u.username === uname);

    if (params.mode === 'login') {
      if (!existing) {
        return { ok: false, error: '账号不存在，请先注册' };
      }
      if (existing.passwordHash !== hashPassword(pwd)) {
        return { ok: false, error: '密码不正确' };
      }
      return { ok: true, user: this.refreshUserExpiry(existing) };
    }

    if (existing) {
      return { ok: false, error: '该账号已存在，请直接登录' };
    }
    if (!params.agreedCopyright) {
      return { ok: false, error: '请先阅读并勾选同意《用户协议与版权免责声明》' };
    }

    const now = new Date().toISOString();
    const user: BillingUser = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      username: uname,
      displayName: (params.displayName || '').trim() || uname,
      passwordHash: hashPassword(pwd),
      tier: 'free',
      expiresAt: null,
      creditsRemaining: 10,
      totalCreditsUsed: 0,
      usedFirstMonthPromo: false,
      agreedCopyrightAt: now,
      createdAt: now,
      updatedAt: now,
    };

    this.mutate((d) => {
      d.users.push(user);
      d.ledger.unshift({
        id: `led-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        type: 'grant',
        creditsDelta: 10,
        balanceAfter: 10,
        amountCny: 0,
        estimatedApiCostCny: 0,
        note: '新用户注册体验礼遇（10 次精修额度）',
        createdAt: now,
      });
    });

    return { ok: true, user };
  }

  /**
   * 批量生成防猜解高熵兑换码（供独立 /admin 发卡后台调用）
   */
  generateCodes(params: {
    skuId: BillingSkuId;
    count: number;
    batchTag?: string;
    validDays?: number;
  }): RedemptionCodeRecord[] {
    const sku = BILLING_SKUS[params.skuId];
    if (!sku) throw new Error(`未知卡种：${params.skuId}`);
    const qty = Math.max(1, Math.min(500, Math.floor(params.count || 1)));
    const now = new Date();
    const expiresAt =
      params.validDays && params.validDays > 0
        ? new Date(now.getTime() + params.validDays * 86_400_000).toISOString()
        : undefined;

    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const randSeg = (len: number) => {
      const bytes = crypto.randomBytes(len);
      let s = '';
      for (let i = 0; i < len; i++) {
        s += alphabet[bytes[i]! % alphabet.length];
      }
      return s;
    };

    const prefixMap: Record<BillingSkuId, string> = {
      pro_first_promo: 'P1',
      pro_month: 'PM',
      pro_quarter: 'PQ',
      pro_year: 'PY',
      studio_first_promo: 'S1',
      studio_month: 'SM',
      topup_100: 'TP',
    };

    return this.mutate((db) => {
      const existingSet = new Set(db.codes.map((c) => c.code));
      const created: RedemptionCodeRecord[] = [];
      for (let i = 0; i < qty; i++) {
        let code = '';
        do {
          code = `MS-${prefixMap[sku.id]}-${randSeg(4)}-${randSeg(4)}-${randSeg(4)}`;
        } while (existingSet.has(code));
        existingSet.add(code);

        const rec: RedemptionCodeRecord = {
          code,
          skuId: sku.id,
          planName: sku.name,
          tierGrant: sku.tierGrant,
          daysGrant: sku.daysGrant,
          creditsGrant: sku.creditsGrant,
          faceValueCny: sku.salePriceCny,
          isFirstMonthPromo: sku.isFirstMonthPromo,
          batchTag: (params.batchTag || '').trim() || `批次-${now.toISOString().slice(0, 10)}`,
          status: 'unused',
          createdAt: now.toISOString(),
          expiresAt,
        };
        created.push(rec);
      }
      db.codes.unshift(...created);
      return created;
    });
  }

  /**
   * 核销兑换码：校验状态、过期时间、首月一折每账号限 1 次规则，原子增加有效期与额度
   */
  redeemCode(
    userId: string,
    rawCode: string
  ):
    | { ok: true; user: BillingUser; code: RedemptionCodeRecord }
    | { ok: false; error: string } {
    const normalized = rawCode.trim().toUpperCase().replace(/\s+/g, '');
    if (!normalized) {
      return { ok: false, error: '请输入兑换码' };
    }

    return this.mutate((db) => {
      const user = db.users.find((u) => u.id === userId) || db.users[0];
      if (!user) return { ok: false as const, error: '用户不存在' };

      const rec = db.codes.find((c) => c.code === normalized);
      if (!rec) return { ok: false as const, error: '兑换码无效，请核对后重试' };
      if (rec.status === 'redeemed') return { ok: false as const, error: '该兑换码已被使用' };
      if (rec.status === 'revoked') return { ok: false as const, error: '该兑换码已作废' };
      if (rec.expiresAt && new Date(rec.expiresAt).getTime() < Date.now()) {
        return { ok: false as const, error: '该兑换码已过期' };
      }

      if (rec.isFirstMonthPromo) {
        if (!db.promo.firstMonthPromoEnabled) {
          return { ok: false as const, error: '首月 1 折活动已暂停' };
        }
        if (user.usedFirstMonthPromo) {
          return {
            ok: false as const,
            error: '每个账号仅限享受 1 次首月 1 折特惠，请使用常规月卡/季卡/加油包兑换码',
          };
        }
      }

      const now = new Date();
      const nowIso = now.toISOString();

      // 升级或延续会员等级与有效期
      if (rec.tierGrant) {
        const tierRank: Record<MembershipTier, number> = { free: 0, pro: 1, studio: 2 };
        if (tierRank[rec.tierGrant] >= tierRank[user.tier]) {
          user.tier = rec.tierGrant;
        }
        const baseMs =
          user.expiresAt && new Date(user.expiresAt).getTime() > now.getTime()
            ? new Date(user.expiresAt).getTime()
            : now.getTime();
        user.expiresAt = new Date(baseMs + rec.daysGrant * 86_400_000).toISOString();
      }

      user.creditsRemaining += rec.creditsGrant;
      if (rec.isFirstMonthPromo) {
        user.usedFirstMonthPromo = true;
      }
      user.updatedAt = nowIso;

      rec.status = 'redeemed';
      rec.redeemedByUserId = user.id;
      rec.redeemedByName = user.displayName;
      rec.redeemedAt = nowIso;

      db.ledger.unshift({
        id: `led-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        type: 'redeem',
        creditsDelta: rec.creditsGrant,
        balanceAfter: user.creditsRemaining,
        amountCny: rec.faceValueCny,
        estimatedApiCostCny: 0,
        note: `卡密兑换：${rec.planName}`,
        refCode: rec.code,
        createdAt: nowIso,
      });

      return { ok: true as const, user, code: rec };
    });
  }

  revokeCode(code: string): boolean {
    return this.mutate((db) => {
      const rec = db.codes.find((c) => c.code === code.trim().toUpperCase());
      if (!rec || rec.status !== 'unused') return false;
      rec.status = 'revoked';
      return true;
    });
  }

  consumeCredit(
    userId: string,
    count: number,
    note: string
  ): { ok: true; balanceAfter: number } | { ok: false; error: string } {
    const cost = Math.max(1, Math.floor(count || 1));
    return this.mutate((db) => {
      const user = db.users.find((u) => u.id === userId) || db.users[0];
      if (!user) return { ok: false as const, error: '账户未登录' };
      if (user.creditsRemaining < cost) {
        return {
          ok: false as const,
          error: 'QUOTA_EXCEEDED',
        };
      }
      const nowIso = new Date().toISOString();
      user.creditsRemaining -= cost;
      user.totalCreditsUsed += cost;
      user.updatedAt = nowIso;

      db.ledger.unshift({
        id: `led-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        type: 'consume',
        creditsDelta: -cost,
        balanceAfter: user.creditsRemaining,
        amountCny: 0,
        estimatedApiCostCny: Number((cost * ESTIMATED_ALLIN_COST_CNY).toFixed(4)),
        note,
        createdAt: nowIso,
      });
      if (db.ledger.length > 2000) db.ledger.length = 2000;

      return { ok: true as const, balanceAfter: user.creditsRemaining };
    });
  }

  refundCredit(userId: string, count: number, reason: string): number {
    const qty = Math.max(1, Math.floor(count || 1));
    return this.mutate((db) => {
      const user = db.users.find((u) => u.id === userId) || db.users[0];
      if (!user) return 0;
      const nowIso = new Date().toISOString();
      user.creditsRemaining += qty;
      user.totalCreditsUsed = Math.max(0, user.totalCreditsUsed - qty);
      user.updatedAt = nowIso;

      db.ledger.unshift({
        id: `led-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        type: 'refund',
        creditsDelta: qty,
        balanceAfter: user.creditsRemaining,
        amountCny: 0,
        estimatedApiCostCny: -Number((qty * ESTIMATED_ALLIN_COST_CNY).toFixed(4)),
        note: `失败自动退回：${reason}`,
        createdAt: nowIso,
      });
      return user.creditsRemaining;
    });
  }

  addUserUpload(asset: Omit<UserUploadedAsset, 'id' | 'createdAt'>): UserUploadedAsset {
    return this.mutate((db) => {
      const created: UserUploadedAsset = {
        ...asset,
        id: `ugc-up-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: new Date().toISOString(),
      };
      db.userUploads.unshift(created);
      return created;
    });
  }

  deleteUserUpload(assetId: string, ownerUserId: string): boolean {
    return this.mutate((db) => {
      const idx = db.userUploads.findIndex(
        (a) => a.id === assetId && a.ownerUserId === ownerUserId
      );
      if (idx < 0) return false;
      db.userUploads.splice(idx, 1);
      return true;
    });
  }

  submitCopyrightReport(params: {
    itemId: string;
    itemTitle: string;
    itemThumbUrl?: string;
    reporterUserId: string;
    reporterName: string;
    contact: string;
    reason: string;
  }): CopyrightReportRecord {
    return this.mutate((db) => {
      const rec: CopyrightReportRecord = {
        id: `dmca-${crypto.randomUUID().slice(0, 8)}`,
        itemId: params.itemId,
        itemTitle: params.itemTitle,
        itemThumbUrl: params.itemThumbUrl,
        reporterUserId: params.reporterUserId,
        reporterName: params.reporterName,
        contact: params.contact.trim(),
        reason: params.reason.trim(),
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      db.copyrightReports.unshift(rec);
      return rec;
    });
  }

  resolveCopyrightReport(
    reportId: string,
    action: 'take_down' | 'dismiss',
    note?: string
  ): CopyrightReportRecord | null {
    return this.mutate((db) => {
      const rep = db.copyrightReports.find((r) => r.id === reportId);
      if (!rep) return null;
      rep.status = action === 'take_down' ? 'taken_down' : 'dismissed';
      rep.resolvedAt = new Date().toISOString();
      rep.resolutionNote = (note || '').trim() || (action === 'take_down' ? '已核实并立即下架' : '经核查暂不构成侵权');

      if (action === 'take_down') {
        if (!db.compliance.hiddenCatalogItemIds.includes(rep.itemId)) {
          db.compliance.hiddenCatalogItemIds.push(rep.itemId);
        }
        // 如果是用户真实上传的素材，一并转为私有/移除公开
        db.userUploads = db.userUploads.filter((u) => u.id !== rep.itemId);
      }
      return rep;
    });
  }

  updatePromoAndCompliance(patch: {
    promo?: Partial<PromoConfig>;
    compliance?: Partial<ComplianceConfig>;
  }) {
    return this.mutate((db) => {
      if (patch.promo) {
        db.promo = { ...db.promo, ...patch.promo };
      }
      if (patch.compliance) {
        db.compliance = { ...db.compliance, ...patch.compliance };
      }
      return { promo: db.promo, compliance: db.compliance };
    });
  }

  getAdminMetrics() {
    const db = this.load();
    const totalCodes = db.codes.length;
    const redeemedCodes = db.codes.filter((c) => c.status === 'redeemed');
    const unusedCodes = db.codes.filter((c) => c.status === 'unused');
    const totalRevenueCny = redeemedCodes.reduce((sum, c) => sum + c.faceValueCny, 0);
    const totalGenerations = db.users.reduce((sum, u) => sum + u.totalCreditsUsed, 0);
    const estimatedImageOnlyCostCny = Number((totalGenerations * ESTIMATED_IMAGE_COST_CNY).toFixed(2));
    const estimatedAllInCostCny = Number((totalGenerations * ESTIMATED_ALLIN_COST_CNY).toFixed(2));
    const grossProfitCny = Number((totalRevenueCny - estimatedAllInCostCny).toFixed(2));
    const grossMarginPct =
      totalRevenueCny > 0 ? Number(((grossProfitCny / totalRevenueCny) * 100).toFixed(1)) : 0;

    return {
      userCount: db.users.length,
      paidMemberCount: db.users.filter((u) => u.tier !== 'free').length,
      totalCodes,
      redeemedCount: redeemedCodes.length,
      unusedCount: unusedCodes.length,
      totalRevenueCny: Number(totalRevenueCny.toFixed(2)),
      totalGenerations,
      unitImageCostCny: ESTIMATED_IMAGE_COST_CNY,
      unitAllInCostCny: ESTIMATED_ALLIN_COST_CNY,
      estimatedImageOnlyCostCny,
      estimatedAllInCostCny,
      grossProfitCny,
      grossMarginPct,
      openCopyrightReports: db.copyrightReports.filter((r) => r.status === 'open').length,
      hiddenItemCount: db.compliance.hiddenCatalogItemIds.length,
      userUploadCount: db.userUploads.length,
    };
  }
}

export const billingService = new BillingService();

// ==================== Session & Admin Token Helpers ====================
const TOKEN_SECRET =
  process.env.MUSEA_SESSION_SECRET ||
  crypto.createHash('sha256').update(`musea-local:${DATA_DIR}`).digest('hex');

export function getAdminPassword(): string {
  return (process.env.MUSEA_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'musea2026').trim();
}

export function signToken(payload: string): string {
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex').slice(0, 32);
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`;
}

export function verifyToken(token?: string | null): string | null {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  try {
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const expected = crypto
      .createHmac('sha256', TOKEN_SECRET)
      .update(payload)
      .digest('hex')
      .slice(0, 32);
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const seg of cookieHeader.split(';')) {
    const idx = seg.indexOf('=');
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}
