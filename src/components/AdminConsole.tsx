import React, { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import type { AdminOverviewResponse, AdminRedemptionCode } from '../types.js';
import { IconCheck, IconDownload, IconLock, IconSparkles } from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';

type AdminTab = 'codes' | 'metrics' | 'config' | 'copyright';

export const AdminConsole: React.FC = () => {
  const { t } = useI18n();
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [tab, setTab] = useState<AdminTab>('codes');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [batchSearch, setBatchSearch] = useState('');

  // 批量发卡表单
  const [skuId, setSkuId] = useState('pro_first_promo');
  const [count, setCount] = useState(10);
  const [batchTag, setBatchTag] = useState('首月1折活动批次');
  const [validDays, setValidDays] = useState(90);
  const [issuing, setIssuing] = useState(false);
  const [latestIssued, setLatestIssued] = useState<AdminRedemptionCode[]>([]);

  // 促销与合规配置表单
  const [promoEnabled, setPromoEnabled] = useState(true);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [purchaseGuideText, setPurchaseGuideText] = useState('');
  const [strictFaceMode, setStrictFaceMode] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const res = await api.adminOverview({
        status: statusFilter,
        batch: batchSearch.trim() || undefined,
      });
      setOverview(res);
      setAuthed(true);
      setPromoEnabled(res.promo.firstMonthPromoEnabled);
      setBannerTitle(res.promo.bannerTitle);
      setBannerSubtitle(res.promo.bannerSubtitle);
      setPurchaseGuideText(res.promo.purchaseGuideText);
      setStrictFaceMode(res.compliance.strictPublicFaceMode);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthed(false);
      } else {
        notify(err instanceof Error ? err.message : '加载后台失败');
      }
    }
  }, [statusFilter, batchSearch, notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      await api.adminLogin(password);
      setPassword('');
      await loadOverview();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : '登录失败');
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issuing) return;
    setIssuing(true);
    try {
      const res = await api.adminGenerateCodes({
        skuId,
        count,
        batchTag: batchTag.trim() || undefined,
        validDays: validDays > 0 ? validDays : undefined,
      });
      setLatestIssued(res.created);
      notify(`已成功生成 ${res.created.length} 张兑换码`);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : '发卡失败');
    } finally {
      setIssuing(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(label);
    } catch {
      notify('浏览器未授予剪贴板权限，请手动全选复制');
    }
  };

  const exportFile = (codes: AdminRedemptionCode[], format: 'txt' | 'csv') => {
    if (codes.length === 0) return;
    const content =
      format === 'txt'
        ? codes.map((c) => c.code).join('\n')
        : [
            '兑换码,卡种名称,面值(元),有效天数,赠送次数,批次,状态',
            ...codes.map(
              (c) =>
                `${c.code},"${c.planName}",${c.faceValueCny},${c.daysGrant},${c.creditsGrant},"${c.batchTag}",${c.status}`
            ),
          ].join('\n');
    const blob = new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `musea-codes-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await api.adminUpdateConfig({
        promo: {
          firstMonthPromoEnabled: promoEnabled,
          bannerTitle: bannerTitle.trim(),
          bannerSubtitle: bannerSubtitle.trim(),
          purchaseGuideText: purchaseGuideText.trim(),
        },
        compliance: {
          strictPublicFaceMode: strictFaceMode,
        },
      });
      notify('促销与合规配置已即时生效');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingConfig(false);
    }
  };

  if (authed === null) {
    return (
      <div className="admin-login-shell">
        <div style={{ color: 'var(--ink-muted)', fontSize: 13 }}>正在校验后台权限…</div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="admin-login-shell">
        <form className="admin-login-card" onSubmit={handleLogin}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="black-dot-icon">
              <IconLock size={14} />
            </span>
            <div>
              <h1 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 500 }}>
                {t('admin.title')}
              </h1>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {t('admin.subtitle')}
              </div>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">{t('admin.passwordLabel')}</label>
            <input
              type="password"
              className="studio-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('admin.passwordPh')}
              autoFocus
            />
          </div>

          {loginError && (
            <div style={{ fontSize: 12, color: '#b42318' }}>{loginError}</div>
          )}

          <button type="submit" className="btn-flat primary" style={{ width: '100%' }}>
            {t('admin.loginBtn')}
          </button>
        </form>
      </div>
    );
  }

  const m = overview?.metrics;

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 500 }}>
            {t('admin.title')}
          </h1>
          <div className="workspace-mode-tabs">
            <button
              type="button"
              className={`workspace-mode-tab ${tab === 'codes' ? 'active' : ''}`}
              onClick={() => setTab('codes')}
            >
              {t('admin.tabCodes')}
            </button>
            <button
              type="button"
              className={`workspace-mode-tab ${tab === 'metrics' ? 'active' : ''}`}
              onClick={() => setTab('metrics')}
            >
              {t('admin.tabMetrics')}
            </button>
            <button
              type="button"
              className={`workspace-mode-tab ${tab === 'config' ? 'active' : ''}`}
              onClick={() => setTab('config')}
            >
              {t('admin.tabConfig')}
            </button>
            <button
              type="button"
              className={`workspace-mode-tab ${tab === 'copyright' ? 'active' : ''}`}
              onClick={() => setTab('copyright')}
            >
              {t('admin.tabCopyright')}
              {m && m.openCopyrightReports > 0 && (
                <span className="admin-badge-dot">{m.openCopyrightReports}</span>
              )}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <LanguageSwitcher />
          <a href="/" className="btn-flat" style={{ height: 32, fontSize: 12, textDecoration: 'none' }}>
            {t('admin.backStudio')}
          </a>
          <button
            type="button"
            className="btn-flat"
            style={{ height: 32, fontSize: 12 }}
            onClick={async () => {
              await api.adminLogout();
              setAuthed(false);
            }}
          >
            {t('admin.logout')}
          </button>
        </div>
      </header>

      {m && (
        <section className="admin-kpi-grid">
          <div className="admin-kpi-card">
            <span className="admin-kpi-label">{t('admin.kpiRev')}</span>
            <strong className="admin-kpi-val">¥{m.totalRevenueCny.toFixed(2)}</strong>
            <span className="admin-kpi-sub">
              {m.redeemedCount} / {m.totalCodes} ({m.unusedCount})
            </span>
          </div>
          <div className="admin-kpi-card">
            <span className="admin-kpi-label">{t('admin.kpiCost', { unit: m.unitImageCostCny })}</span>
            <strong className="admin-kpi-val">¥{m.estimatedAllInCostCny.toFixed(2)}</strong>
            <span className="admin-kpi-sub">
              {m.totalGenerations} × ¥{m.unitImageCostCny} = ¥{m.estimatedImageOnlyCostCny.toFixed(2)}
            </span>
          </div>
          <div className="admin-kpi-card">
            <span className="admin-kpi-label">{t('admin.kpiProfit')}</span>
            <strong className="admin-kpi-val">
              ¥{m.grossProfitCny.toFixed(2)}
              <small style={{ fontSize: 14, marginLeft: 6, color: 'var(--ink-secondary)' }}>
                ({m.grossMarginPct}%)
              </small>
            </strong>
            <span className="admin-kpi-sub">¥{m.unitAllInCostCny} / render all-in</span>
          </div>
          <div className="admin-kpi-card">
            <span className="admin-kpi-label">{t('admin.kpiUsers')}</span>
            <strong className="admin-kpi-val">
              {m.paidMemberCount} <small style={{ fontSize: 14 }}>/ {m.userCount}</small>
            </strong>
            <span className="admin-kpi-sub">
              DMCA: {m.openCopyrightReports} · Hidden: {m.hiddenItemCount} · UGC: {m.userUploadCount}
            </span>
          </div>
        </section>
      )}

      <main className="admin-main">
        {tab === 'codes' && overview && (
          <div className="admin-two-col">
            {/* 左侧发卡器 */}
            <form className="admin-panel" onSubmit={handleGenerate}>
              <h2 className="admin-panel-title">批量生成兑换码（发卡）</h2>
              <div className="field-group">
                <label className="field-label">选择套餐卡种</label>
                <select
                  className="studio-select"
                  value={skuId}
                  onChange={(e) => setSkuId(e.target.value)}
                >
                  {overview.skus.map((sku) => (
                    <option key={sku.id} value={sku.id}>
                      {sku.name} — ¥{sku.salePriceCny}（{sku.daysGrant > 0 ? `${sku.daysGrant}天 / ` : ''}{sku.creditsGrant}次）
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <label className="field-label">生成数量（1~500 张）</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    className="studio-input"
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                  />
                  {[10, 50, 100].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`drawer-pill ${count === n ? 'active' : ''}`}
                      onClick={() => setCount(n)}
                    >
                      {n}张
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <label className="field-label">发卡渠道 / 批次备注</label>
                <input
                  className="studio-input"
                  value={batchTag}
                  onChange={(e) => setBatchTag(e.target.value)}
                  placeholder="例如：小红书首月1折 / 闲鱼发卡网"
                />
              </div>

              <div className="field-group">
                <label className="field-label">卡密兑换有效期（天，0 表示永久有效）</label>
                <input
                  type="number"
                  min={0}
                  max={3650}
                  className="studio-input"
                  value={validDays}
                  onChange={(e) => setValidDays(Number(e.target.value))}
                />
              </div>

              <button type="submit" className="btn-flat primary" disabled={issuing}>
                <IconSparkles size={14} /> {issuing ? '制卡中…' : `立即批量生成 ${count} 张卡密`}
              </button>

              {latestIssued.length > 0 && (
                <div className="issued-preview-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                      刚生成 {latestIssued.length} 张卡密
                    </strong>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="drawer-pill active"
                        style={{ whiteSpace: 'nowrap' }}
                        onClick={() =>
                          void copyText(
                            latestIssued.map((c) => c.code).join('\n'),
                            `已复制 ${latestIssued.length} 张卡密`
                          )
                        }
                      >
                        复制全部
                      </button>
                      <button
                        type="button"
                        className="drawer-pill"
                        style={{ whiteSpace: 'nowrap' }}
                        onClick={() => exportFile(latestIssued, 'txt')}
                      >
                        导出 TXT
                      </button>
                      <button
                        type="button"
                        className="drawer-pill"
                        style={{ whiteSpace: 'nowrap' }}
                        onClick={() => exportFile(latestIssued, 'csv')}
                      >
                        导出 CSV
                      </button>
                    </div>
                  </div>
                  <textarea
                    readOnly
                    className="studio-textarea"
                    rows={Math.min(7, latestIssued.length)}
                    style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 12 }}
                    value={latestIssued.map((c) => c.code).join('\n')}
                  />
                </div>
              )}
            </form>

            {/* 右侧卡密库存与核销台账 */}
            <div className="admin-panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h2 className="admin-panel-title" style={{ margin: 0 }}>
                  卡密台账（{overview.codes.length}）
                </h2>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {(['all', 'unused', 'redeemed', 'revoked'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`drawer-pill ${statusFilter === st ? 'active' : ''}`}
                      onClick={() => setStatusFilter(st)}
                    >
                      {st === 'all' ? '全部' : st === 'unused' ? '未使用' : st === 'redeemed' ? '已核销' : '已作废'}
                    </button>
                  ))}
                  <input
                    className="studio-input"
                    style={{ width: 150, height: 28, padding: '0 10px', fontSize: 12 }}
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder="按批次筛选…"
                  />
                  <button
                    type="button"
                    className="drawer-pill"
                    onClick={() => exportFile(overview.codes, 'csv')}
                  >
                    <IconDownload size={12} /> 导出
                  </button>
                </div>
              </div>

              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>兑换码</th>
                      <th>卡种 / 额度</th>
                      <th>面值</th>
                      <th>批次</th>
                      <th>状态 / 核销人</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.codes.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-muted)', padding: 24 }}>
                          暂无卡密记录，请在左侧点击「批量生成卡密」发卡
                        </td>
                      </tr>
                    ) : (
                      overview.codes.map((c) => (
                        <tr key={c.code}>
                          <td style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontWeight: 600 }}>
                            {c.code}
                          </td>
                          <td>
                            <div>{c.planName}</div>
                            <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                              {c.daysGrant > 0 ? `${c.daysGrant}天 · ` : ''}{c.creditsGrant}次
                            </div>
                          </td>
                          <td>¥{c.faceValueCny}</td>
                          <td>{c.batchTag}</td>
                          <td>
                            <span className={`status-tag ${c.status}`}>
                              {c.status === 'unused' ? '未使用' : c.status === 'redeemed' ? '已核销' : '已作废'}
                            </span>
                            {c.redeemedByName && (
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {c.redeemedByName}
                              </div>
                            )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="wizard-link-btn"
                                onClick={() => void copyText(c.code, `已复制 ${c.code}`)}
                              >
                                复制
                              </button>
                              {c.status === 'unused' && (
                                <button
                                  type="button"
                                  className="wizard-link-btn"
                                  style={{ color: '#b42318' }}
                                  onClick={async () => {
                                    await api.adminRevokeCode(c.code);
                                    notify(`已作废 ${c.code}`);
                                    await loadOverview();
                                  }}
                                >
                                  作废
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'metrics' && overview && (
          <div className="admin-panel">
            <h2 className="admin-panel-title">注册用户与会员消耗明细</h2>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>用户昵称 / 账号</th>
                    <th>会员等级</th>
                    <th>剩余次数</th>
                    <th>累计消耗</th>
                    <th>首月1折已用</th>
                    <th>到期时间</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.displayName}</strong>{' '}
                        <span style={{ color: 'var(--ink-muted)' }}>@{u.username}</span>
                      </td>
                      <td>
                        <span className={`status-tag ${u.tier === 'free' ? 'unused' : 'redeemed'}`}>
                          {u.tier.toUpperCase()}
                        </span>
                      </td>
                      <td>{u.creditsRemaining}</td>
                      <td>{u.totalCreditsUsed} 次（约 ¥{(u.totalCreditsUsed * 0.04).toFixed(2)}）</td>
                      <td>{u.usedFirstMonthPromo ? '已享' : '未享'}</td>
                      <td>{u.expiresAt ? new Date(u.expiresAt).toLocaleDateString('zh-CN') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'config' && (
          <form className="admin-panel" style={{ maxWidth: 680 }} onSubmit={handleSaveConfig}>
            <h2 className="admin-panel-title">首月一折促销 & 版权合规开关</h2>

            <label className="admin-toggle-row">
              <div>
                <strong>开启「新客首月 1 折」促销活动</strong>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  开启后用户前台展示首月 ¥2.9（Pro）/ ¥9.9（Studio）特惠，且支持核销首月一折体验卡（每账号严格限 1 次）
                </div>
              </div>
              <input
                type="checkbox"
                checked={promoEnabled}
                onChange={(e) => setPromoEnabled(e.target.checked)}
              />
            </label>

            <div className="field-group">
              <label className="field-label">促销横幅主标题</label>
              <input
                className="studio-input"
                value={bannerTitle}
                onChange={(e) => setBannerTitle(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label">促销副标题</label>
              <input
                className="studio-input"
                value={bannerSubtitle}
                onChange={(e) => setBannerSubtitle(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label">购卡指引文案（展示在兑换码输入框下方）</label>
              <input
                className="studio-input"
                value={purchaseGuideText}
                onChange={(e) => setPurchaseGuideText(e.target.value)}
              />
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border-hairline)', margin: '8px 0' }} />

            <label className="admin-toggle-row">
              <div>
                <strong>公网强版权合规模式（隐藏预置真人脸）</strong>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  公网正式商业收费上线时建议开启：广场「换脸/融脸」区仅展示用户真实上传素材，发型（无五官头模）与服装（无头人台）不受影响。
                </div>
              </div>
              <input
                type="checkbox"
                checked={strictFaceMode}
                onChange={(e) => setStrictFaceMode(e.target.checked)}
              />
            </label>

            <div>
              <button type="submit" className="btn-flat primary" disabled={savingConfig}>
                <IconCheck size={14} /> {savingConfig ? '保存中…' : '保存并立即生效'}
              </button>
            </div>
          </form>
        )}

        {tab === 'copyright' && overview && (
          <div className="admin-panel">
            <h2 className="admin-panel-title">版权避风港申诉审核台（Notice & Takedown）</h2>
            {overview.copyrightReports.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13 }}>
                暂无版权申诉工单。前台用户在灵感广场点击任一素材卡片右上角「版权反馈」提交后将实时出现在这里。
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>被申诉素材</th>
                      <th>申诉人 / 联系方式</th>
                      <th>申诉理由</th>
                      <th>状态</th>
                      <th>处理操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.copyrightReports.map((rep) => (
                      <tr key={rep.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {rep.itemThumbUrl && (
                              <img
                                src={rep.itemThumbUrl}
                                alt=""
                                style={{ width: 38, height: 50, objectFit: 'cover', borderRadius: 6 }}
                              />
                            )}
                            <div>
                              <strong>{rep.itemTitle}</strong>
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{rep.itemId}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div>{rep.reporterName}</div>
                          <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{rep.contact}</div>
                        </td>
                        <td style={{ maxWidth: 260 }}>{rep.reason}</td>
                        <td>
                          <span
                            className={`status-tag ${
                              rep.status === 'open'
                                ? 'unused'
                                : rep.status === 'taken_down'
                                  ? 'revoked'
                                  : 'redeemed'
                            }`}
                          >
                            {rep.status === 'open'
                              ? '待处理'
                              : rep.status === 'taken_down'
                                ? '已下架'
                                : '已驳回'}
                          </span>
                        </td>
                        <td>
                          {rep.status === 'open' ? (
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                type="button"
                                className="btn-flat primary"
                                style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                                onClick={async () => {
                                  await api.adminResolveReport(rep.id, 'take_down');
                                  notify('已核实并从灵感广场立即下架该素材');
                                  await loadOverview();
                                }}
                              >
                                立即下架
                              </button>
                              <button
                                type="button"
                                className="btn-flat"
                                style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                                onClick={async () => {
                                  await api.adminResolveReport(rep.id, 'dismiss');
                                  notify('已驳回该申诉');
                                  await loadOverview();
                                }}
                              >
                                驳回
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                              {rep.resolutionNote || '已处理'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>

      {toast && <div className="toast-float">{toast}</div>}
    </div>
  );
};
