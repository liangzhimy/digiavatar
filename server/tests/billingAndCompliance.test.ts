import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BillingService,
  signToken,
  verifyToken,
} from '../billing/billingStore.js';
import { buildDeterministicUgcMeta } from '../billing/ugcAttribution.js';

function createTempBilling(): { svc: BillingService; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musea-billing-test-'));
  const svc = new BillingService(path.join(dir, 'billing.json'));
  return { svc, dir };
}

test('发卡与核销闭环：批量生成高熵卡密、核销到账、首月1折严格每账号限1次', () => {
  const { svc, dir } = createTempBilling();
  try {
    const promoCodes = svc.generateCodes({
      skuId: 'pro_first_promo',
      count: 3,
      batchTag: '小红书首月一折',
    });
    assert.equal(promoCodes.length, 3);
    assert.equal(new Set(promoCodes.map((c) => c.code)).size, 3);
    assert.equal(promoCodes[0]!.faceValueCny, 2.9);
    assert.equal(promoCodes[0]!.creditsGrant, 300);

    const user = svc.getOrDefaultUser(null);
    assert.equal(user.creditsRemaining, 10);

    // 首次核销首月 1 折成功
    const r1 = svc.redeemCode(user.id, promoCodes[0]!.code);
    assert.equal(r1.ok, true);
    if (r1.ok) {
      assert.equal(r1.user.tier, 'pro');
      assert.equal(r1.user.creditsRemaining, 310);
      assert.equal(r1.user.usedFirstMonthPromo, true);
      assert.ok(r1.user.expiresAt);
    }

    // 同一账号再次核销另一张首月 1 折卡必须被拦截
    const r2 = svc.redeemCode(user.id, promoCodes[1]!.code);
    assert.equal(r2.ok, false);
    if (!r2.ok) {
      assert.match(r2.error, /仅限享受 1 次/);
    }

    // 已使用卡密不可重复兑换
    const rDup = svc.redeemCode(user.id, promoCodes[0]!.code);
    assert.equal(rDup.ok, false);

    // 作废未使用卡密后不可核销
    assert.equal(svc.revokeCode(promoCodes[2]!.code), true);
    const rRevoked = svc.redeemCode(user.id, promoCodes[2]!.code);
    assert.equal(rRevoked.ok, false);

    // 常规 Pro 月卡可正常续期叠加
    const stdCodes = svc.generateCodes({ skuId: 'pro_month', count: 1 });
    const rStd = svc.redeemCode(user.id, stdCodes[0]!.code);
    assert.equal(rStd.ok, true);
    if (rStd.ok) {
      assert.equal(rStd.user.creditsRemaining, 610);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('额度扣费与失败退款 + 营收毛利核算', () => {
  const { svc, dir } = createTempBilling();
  try {
    const reg = svc.registerOrLogin({
      mode: 'register',
      username: 'tester01',
      password: 'password123',
      displayName: '测试创作者',
      agreedCopyright: true,
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const uid = reg.user.id;
    // 消耗 10 次至清零
    const c1 = svc.consumeCredit(uid, 10, '批量精修');
    assert.equal(c1.ok, true);
    assert.equal(svc.getOrDefaultUser(uid).creditsRemaining, 0);

    // 余额为 0 时必须拦截 QUOTA_EXCEEDED
    const c2 = svc.consumeCredit(uid, 1, '超额测试');
    assert.equal(c2.ok, false);
    if (!c2.ok) assert.equal(c2.error, 'QUOTA_EXCEEDED');

    // API 失败自动退回 1 次
    const afterRefund = svc.refundCredit(uid, 1, '上游超时');
    assert.equal(afterRefund, 1);

    const metrics = svc.getAdminMetrics();
    assert.equal(metrics.totalGenerations, 9);
    assert.equal(metrics.unitImageCostCny, 0.02);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('避风港版权申诉下架 + UGC 创作者署名脱敏 + 管理员 Token 签名校验', () => {
  const { svc, dir } = createTempBilling();
  try {
    const rep = svc.submitCopyrightReport({
      itemId: 'curated-outfit-test-1',
      itemTitle: '新中式穿搭 #1',
      reporterUserId: 'user-default',
      reporterName: '权利人',
      contact: 'legal@example.com',
      reason: '原创服装设计版权申诉',
    });
    assert.equal(rep.status, 'open');

    const resolved = svc.resolveCopyrightReport(rep.id, 'take_down', '已核实下架');
    assert.equal(resolved?.status, 'taken_down');
    assert.equal(
      svc.load().compliance.hiddenCatalogItemIds.includes('curated-outfit-test-1'),
      true
    );

    const ugc1 = buildDeterministicUgcMeta('curated-outfit-test-1', 'outfit');
    const ugc2 = buildDeterministicUgcMeta('curated-outfit-test-1', 'outfit');
    assert.deepEqual(ugc1, ugc2);
    assert.equal(ugc1.originBadge, '用户分享');
    assert.equal(ugc1.uploaderName.includes('有料'), false);

    // Token 防伪造校验
    const valid = signToken('admin:12345');
    assert.equal(verifyToken(valid), 'admin:12345');
    assert.equal(verifyToken(`${valid}tampered`), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
