import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import type { AccountMeResponse, AccountProfile } from '../types.js';
import { IconCheck, IconClose, IconSparkles } from './Icons.js';

interface MemberCenterModalProps {
  open: boolean;
  accountData: AccountMeResponse | null;
  onClose: () => void;
  onRefreshAccount: () => Promise<void>;
  onAccountUpdated: (user: AccountProfile) => void;
  onNotify: (msg: string) => void;
}

export const MemberCenterModal: React.FC<MemberCenterModalProps> = ({
  open,
  accountData,
  onClose,
  onRefreshAccount,
  onAccountUpdated,
  onNotify,
}) => {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<'plans' | 'account'>('plans');
  const [codeInput, setCodeInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [agreedCopyright, setAgreedCopyright] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);

  const codeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      void onRefreshAccount();
    }
  }, [open, onRefreshAccount]);

  if (!open || !accountData) return null;

  const { user, promo, recentLedger } = accountData;
  const eligibleFirstPromo = promo.firstMonthPromoEnabled && !user.usedFirstMonthPromo;
  const tierLabel =
    user.tier === 'studio'
      ? t('member.tierStudio')
      : user.tier === 'pro'
        ? t('member.tierPro')
        : t('member.tierFree');
  const expiryText = user.expiresAt
    ? new Date(user.expiresAt).toLocaleDateString(lang)
    : t('member.forever');

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim() || redeeming) return;
    setRedeeming(true);
    try {
      const res = await api.redeemCode(codeInput.trim());
      onAccountUpdated(res.user);
      setCodeInput('');
      onNotify(
        t('member.redeemToast', {
          plan: res.redeemed.planName,
          credits: res.redeemed.creditsGrant,
        })
      );
      await onRefreshAccount();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Redeem failed');
    } finally {
      setRedeeming(false);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim() || authBusy) return;
    setAuthBusy(true);
    try {
      const res = await api.authAccount({
        mode: authMode,
        username: username.trim(),
        password: password.trim(),
        displayName: displayName.trim() || undefined,
        agreedCopyright,
      });
      onAccountUpdated(res.user);
      setUsername('');
      setPassword('');
      setDisplayName('');
      onNotify(authMode === 'register' ? `欢迎加入，已赠送 10 次体验额度` : `已切换账号：${res.user.displayName}`);
      await onRefreshAccount();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '登录失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const focusRedeemWithHint = (planName: string) => {
    codeInputRef.current?.focus();
    onNotify(t('member.buyHint', { plan: planName }));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card member-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <h3 className="modal-title">{t('member.title')}</h3>
            <div className="wizard-mode-switch">
              <button
                type="button"
                className={`wizard-mode-btn ${tab === 'plans' ? 'active' : ''}`}
                onClick={() => setTab('plans')}
              >
                {t('member.tabPlans')}
              </button>
              <button
                type="button"
                className={`wizard-mode-btn ${tab === 'account' ? 'active' : ''}`}
                onClick={() => setTab('account')}
              >
                {t('member.tabAccount')}
              </button>
            </div>
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose}>
            <IconClose />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div className="member-status-strip">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="member-tier-badge">{tierLabel}</span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{user.displayName}</span>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>@{user.username}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 4 }}>
                {t('member.expiry', { date: expiryText, used: user.totalCreditsUsed })}
              </div>
            </div>
            <div className="member-credits-box">
              <span className="member-credits-num">{user.creditsRemaining}</span>
              <span className="member-credits-unit">{t('member.creditsUnit')}</span>
            </div>
          </div>

          {tab === 'plans' ? (
            <>
              {eligibleFirstPromo && (
                <div className="promo-gold-banner">
                  <div className="promo-gold-left">
                    <span className="promo-gold-tag">{t('member.promoTag')}</span>
                    <div>
                      <div className="promo-gold-title">{promo.bannerTitle}</div>
                      <div className="promo-gold-sub">{promo.bannerSubtitle}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ height: 32, fontSize: 12 }}
                    onClick={() => focusRedeemWithHint(`${t('member.proName')} ¥2.9`)}
                  >
                    <IconSparkles size={12} /> {t('member.promoBtn')}
                  </button>
                </div>
              )}

              <form className="redeem-bar" onSubmit={handleRedeem}>
                <input
                  ref={codeInputRef}
                  className="studio-input"
                  style={{ flex: 1, fontFamily: 'ui-monospace, SFMono-Regular, monospace', letterSpacing: '0.04em' }}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder={t('member.redeemPlaceholder')}
                />
                <button
                  type="submit"
                  className="btn-flat primary"
                  disabled={!codeInput.trim() || redeeming}
                >
                  {redeeming ? t('member.redeeming') : t('member.redeemBtn')}
                </button>
              </form>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: -8 }}>
                {promo.purchaseGuideText}
              </div>

              <div className="plan-grid-2">
                <div className="plan-card featured">
                  <div className="plan-card-head">
                    <span className="plan-name">{t('member.proName')}</span>
                    <span className="plan-hot-pill">
                      {eligibleFirstPromo ? t('member.firstMonthTag') : t('member.popularTag')}
                    </span>
                  </div>
                  <div className="plan-price-row">
                    {eligibleFirstPromo ? (
                      <>
                        <span className="plan-price-now">¥2.9</span>
                        <span className="plan-price-unit">{t('member.perFirstMonth')}</span>
                        <span className="plan-price-strike">{t('member.origPrice', { price: 29 })}</span>
                      </>
                    ) : (
                      <>
                        <span className="plan-price-now">¥29</span>
                        <span className="plan-price-unit">{t('member.perMonth')}</span>
                      </>
                    )}
                  </div>
                  <ul className="plan-feature-list">
                    <li><IconCheck size={12} /> {t('member.proF1')}</li>
                    <li><IconCheck size={12} /> {t('member.proF2')}</li>
                    <li><IconCheck size={12} /> {t('member.proF3')}</li>
                    <li><IconCheck size={12} /> {t('member.proF4')}</li>
                  </ul>
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ width: '100%' }}
                    onClick={() => focusRedeemWithHint(t('member.proName'))}
                  >
                    {t('member.activateWithCode')}
                  </button>
                </div>

                <div className="plan-card">
                  <div className="plan-card-head">
                    <span className="plan-name">{t('member.studioName')}</span>
                    <span className="plan-sub-pill">
                      {eligibleFirstPromo ? t('member.firstMonthTag') : t('member.teamTag')}
                    </span>
                  </div>
                  <div className="plan-price-row">
                    {eligibleFirstPromo ? (
                      <>
                        <span className="plan-price-now">¥9.9</span>
                        <span className="plan-price-unit">{t('member.perFirstMonth')}</span>
                        <span className="plan-price-strike">{t('member.origPrice', { price: 99 })}</span>
                      </>
                    ) : (
                      <>
                        <span className="plan-price-now">¥99</span>
                        <span className="plan-price-unit">{t('member.perMonth')}</span>
                      </>
                    )}
                  </div>
                  <ul className="plan-feature-list">
                    <li><IconCheck size={12} /> {t('member.studioF1')}</li>
                    <li><IconCheck size={12} /> {t('member.studioF2')}</li>
                    <li><IconCheck size={12} /> {t('member.studioF3')}</li>
                    <li><IconCheck size={12} /> {t('member.studioF4')}</li>
                  </ul>
                  <button
                    type="button"
                    className="btn-flat"
                    style={{ width: '100%' }}
                    onClick={() => focusRedeemWithHint(t('member.studioName'))}
                  >
                    {t('member.activateWithCode')}
                  </button>
                </div>
              </div>

              <div className="addon-plan-row">
                <button
                  type="button"
                  className="addon-chip-card"
                  onClick={() => focusRedeemWithHint(t('member.quarterTitle'))}
                >
                  <strong>{t('member.quarterTitle')}</strong>
                  <span>{t('member.quarterSub')}</span>
                </button>
                <button
                  type="button"
                  className="addon-chip-card"
                  onClick={() => focusRedeemWithHint(t('member.yearTitle'))}
                >
                  <strong>{t('member.yearTitle')}</strong>
                  <span>{t('member.yearSub')}</span>
                </button>
                <button
                  type="button"
                  className="addon-chip-card"
                  onClick={() => focusRedeemWithHint(t('member.topupTitle'))}
                >
                  <strong>{t('member.topupTitle')}</strong>
                  <span>{t('member.topupSub')}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <form className="account-auth-box" onSubmit={handleAuth}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{t('member.authTitle')}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`drawer-pill ${authMode === 'login' ? 'active' : ''}`}
                      onClick={() => setAuthMode('login')}
                    >
                      {t('member.authLogin')}
                    </button>
                    <button
                      type="button"
                      className={`drawer-pill ${authMode === 'register' ? 'active' : ''}`}
                      onClick={() => setAuthMode('register')}
                    >
                      {t('member.authRegister')}
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: authMode === 'register' ? '1fr 1fr 1fr' : '1fr 1fr', gap: 8 }}>
                  <input
                    className="studio-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('member.usernamePh')}
                  />
                  <input
                    className="studio-input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('member.passwordPh')}
                  />
                  {authMode === 'register' && (
                    <input
                      className="studio-input"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t('member.nicknamePh')}
                    />
                  )}
                </div>
                {authMode === 'register' && (
                  <label className="legal-checkbox-row">
                    <input
                      type="checkbox"
                      checked={agreedCopyright}
                      onChange={(e) => setAgreedCopyright(e.target.checked)}
                    />
                    <span>{t('member.authAgree')}</span>
                  </label>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  {user.username !== 'creator' ? (
                    <button
                      type="button"
                      className="wizard-link-btn"
                      onClick={async () => {
                        const res = await api.logoutAccount();
                        onAccountUpdated(res.user);
                        await onRefreshAccount();
                      }}
                    >
                      {t('member.logout')}
                    </button>
                  ) : (
                    <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {t('member.defaultAccountHint')}
                    </span>
                  )}
                  <button type="submit" className="btn-flat primary" style={{ height: 32, fontSize: 12 }} disabled={authBusy}>
                    {authMode === 'register' ? t('member.submitRegister') : t('member.submitLogin')}
                  </button>
                </div>
              </form>

              <div className="field-group">
                <div className="field-label">{t('member.ledgerTitle')}</div>
                <div className="ledger-list">
                  {recentLedger.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: 12 }}>{t('member.ledgerEmpty')}</div>
                  ) : (
                    recentLedger.map((entry) => (
                      <div key={entry.id} className="ledger-row">
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{entry.note}</div>
                          <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            {new Date(entry.createdAt).toLocaleString(lang)}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span
                            className={`ledger-delta ${
                              entry.creditsDelta > 0 ? 'plus' : 'minus'
                            }`}
                          >
                            {entry.creditsDelta > 0 ? `+${entry.creditsDelta}` : entry.creditsDelta}
                          </span>
                          <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            {t('member.balanceLeft', { count: entry.balanceAfter })}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
