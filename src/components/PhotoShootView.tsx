import React, { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  PersonaEntity,
  PhotoSceneCategory,
  PhotoSceneTemplatePublic,
} from '../types.js';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconDownload,
  IconFilm,
  IconImagePlus,
  IconLock,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';

const CATEGORY_TABS: Array<{ id: 'all' | PhotoSceneCategory; label: string }> = [
  { id: 'all', label: '全部场景' },
  { id: 'lifestyle', label: '生活日常' },
  { id: 'fashion', label: '穿搭街拍' },
  { id: 'workplace', label: '职场干货' },
  { id: 'commerce', label: '种草同框' },
  { id: 'outdoor', label: '户外氛围' },
];

const RATIO_OPTIONS: Array<{ id: AspectRatio; label: string }> = [
  { id: '3:4', label: '3:4 小红书' },
  { id: '9:16', label: '9:16 竖屏' },
  { id: '1:1', label: '1:1 朋友圈' },
  { id: '4:3', label: '4:3 插图' },
  { id: '16:9', label: '16:9 封面' },
];

const BATCH_OPTIONS: Array<1 | 2 | 4> = [1, 2, 4];

interface PhotoShootViewProps {
  persona: PersonaEntity | null;
  platforms: IpPlatformCardPublic[];
  scenes: PhotoSceneTemplatePublic[];
  shoots: IpPhotoShootEntity[];
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onShootUpserted: (shoot: IpPhotoShootEntity) => void;
  onShootDeleted: (shootId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onOpenMemberCenter: () => void;
  onGoToFaceLock: () => void;
  onCreateIp: () => void;
  onSendToVideo: (shoot: IpPhotoShootEntity, candidate: CandidateImage) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PhotoShootView: React.FC<PhotoShootViewProps> = ({
  persona,
  platforms,
  scenes,
  shoots,
  theme,
  onToggleTheme,
  onShootUpserted,
  onShootDeleted,
  onAccountUpdated,
  onOpenMemberCenter,
  onGoToFaceLock,
  onCreateIp,
  onSendToVideo,
  onNotify,
}) => {
  const personaShoots = useMemo(
    () => (persona ? shoots.filter((s) => s.personaId === persona.id) : []),
    [shoots, persona]
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | PhotoSceneCategory>('all');
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('3:4');
  const [outfitVariantId, setOutfitVariantId] = useState<string>('');
  const [outfitNote, setOutfitNote] = useState<string>('');
  const [customPromptNote, setCustomPromptNote] = useState<string>('');
  const [productImageUrl, setProductImageUrl] = useState<string | undefined>(undefined);
  const [productName, setProductName] = useState<string>('');
  const [batchCount, setBatchCount] = useState<1 | 2 | 4>(2);

  const [activeShootId, setActiveShootId] = useState<string>('');
  const [activeCandidateId, setActiveCandidateId] = useState<string>('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [qaPopoverOpen, setQaPopoverOpen] = useState(false);

  // 初始化默认场景
  useEffect(() => {
    if (!selectedSceneId && scenes[0]) {
      setSelectedSceneId(scenes[0].id);
    }
  }, [scenes, selectedSceneId]);

  // 切换人物时，自动选中该 IP 的主攻平台与最新一条写真记录
  useEffect(() => {
    if (!persona) return;
    const primary = persona.profile.ipStrategy?.primaryPlatforms?.[0];
    const matched =
      (primary && platforms.find((p) => p.id === primary)) ||
      platforms.find((p) => p.id === 'xiaohongshu') ||
      platforms[0];
    if (matched) {
      setSelectedPlatformId(matched.id);
      setAspectRatio(matched.defaultAspectRatio);
    }
    setOutfitVariantId('');
    setQaPopoverOpen(false);
  }, [persona?.id, platforms]);

  // 保证 activeShootId 指向当前人物的有效写真
  const activeShoot = useMemo(() => {
    if (personaShoots.length === 0) return null;
    return personaShoots.find((s) => s.id === activeShootId) || personaShoots[0] || null;
  }, [personaShoots, activeShootId]);

  const activeCandidate = useMemo(() => {
    if (!activeShoot || activeShoot.candidates.length === 0) return null;
    return (
      activeShoot.candidates.find((c) => c.id === activeCandidateId) ||
      activeShoot.candidates.find((c) => c.id === activeShoot.selectedCandidateId) ||
      activeShoot.candidates[0] ||
      null
    );
  }, [activeShoot, activeCandidateId]);

  // 异步拍摄进度 & 异步视觉 QA 轻量轮询（当正在生成或有 pending QA 时每 2.5s 刷新一次，完成后自动停止）
  const isGeneratingShoot = activeShoot?.generationStatus === 'generating';
  const hasPendingQa = Boolean(
    activeShoot?.candidates.some((c) => c.qaReview?.status === 'pending')
  );
  const prevGenStatusRef = React.useRef<string | undefined>(undefined);
  useEffect(() => {
    const cur = activeShoot?.generationStatus;
    if (prevGenStatusRef.current === 'generating' && cur === 'ready') {
      onNotify(`已拍出 ${activeShoot?.candidates.length || 1} 张「${activeShoot?.title || '场景写真'}」`);
      if (activeShoot?.candidates[0]) {
        setActiveCandidateId(activeShoot.candidates[0].id);
      }
    } else if (prevGenStatusRef.current === 'generating' && cur === 'error') {
      onNotify(activeShoot?.generationError || '场景写真生成失败，次数已自动退回');
    }
    prevGenStatusRef.current = cur;
  }, [activeShoot?.id, activeShoot?.generationStatus, activeShoot?.generationError, onNotify]);

  useEffect(() => {
    if (!activeShoot || (!isGeneratingShoot && !hasPendingQa)) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getPhotoShoot(activeShoot.id);
        if (!cancelled) onShootUpserted(res.shoot);
      } catch {
        // ignore transient poll errors
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeShoot?.id, isGeneratingShoot, hasPendingQa, onShootUpserted]);

  // 支持 ⌘V 直接粘贴商品同框图
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = () => {
            setProductImageUrl(String(reader.result || ''));
            onNotify('已粘贴同框商品 / 道具图');
          };
          reader.readAsDataURL(file);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onNotify]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">先创建你的个人 IP</h2>
          <p className="champagne-sub">有了锁脸数字人后，就能在这里一键拍遍咖啡馆、街拍、职场、探店写真。</p>
          <button type="button" className="btn-flat primary" onClick={onCreateIp}>
            <IconSparkles size={14} /> 新建个人 IP
          </button>
        </div>
      </main>
    );
  }

  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const faceUrl = faceVariant?.committedImageUrl || persona.coverImageUrl;
  const outfitVariants = persona.variants.filter(
    (v) => !v.isFaceLockMaster && Boolean(v.committedImageUrl || v.candidates[0]?.imageUrl)
  );
  const filteredScenes =
    categoryFilter === 'all'
      ? scenes
      : scenes.filter((s) => s.category === categoryFilter);
  const selectedScene = scenes.find((s) => s.id === selectedSceneId) || null;
  const effectiveBusy = busyLabel || (isGeneratingShoot ? '正在策划并并发拍摄场景写真（约 1~3 分钟）…' : null);
  const canGenerate = Boolean((selectedSceneId || customPromptNote.trim()) && !effectiveBusy);

  const handleSelectPlatform = (plat: IpPlatformCardPublic) => {
    if (selectedPlatformId === plat.id) {
      setSelectedPlatformId('');
      return;
    }
    setSelectedPlatformId(plat.id);
    setAspectRatio(plat.defaultAspectRatio);
  };

  const handleProductFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => setProductImageUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setBusyLabel(`正在提交 ${batchCount} 张拍摄任务…`);
    setQaPopoverOpen(false);
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        sceneId: selectedSceneId || undefined,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitVariantId: outfitVariantId || undefined,
        outfitNote: outfitNote.trim() || undefined,
        customPromptNote: customPromptNote.trim() || undefined,
        productImageUrl,
        productName: productName.trim() || undefined,
        batchCount,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      if (res.executedCandidates[0]) {
        setActiveCandidateId(res.executedCandidates[0].id);
      }
      if (res.user) onAccountUpdated(res.user);
      if (res.shoot.generationStatus === 'generating') {
        onNotify(`已启动 ${batchCount} 张场景写真拍摄，完成后将自动展示`);
      } else {
        onNotify(`已拍出 ${res.executedCandidates.length} 张「${res.shoot.title}」写真`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '拍摄场景写真失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleQaFix = async () => {
    if (!activeShoot || !activeCandidate || busyLabel) return;
    setQaPopoverOpen(false);
    setBusyLabel('按质检建议精准重修中…');
    try {
      const res = await api.applyPhotoShootQaFix(activeShoot.id, activeCandidate.id);
      onShootUpserted(res.shoot);
      setActiveCandidateId(res.fixedCandidate.id);
      if (res.user) onAccountUpdated(res.user);
      onNotify('重修完成，已自动展示新图');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '一键重修失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleToggleStar = async () => {
    if (!activeShoot) return;
    try {
      const res = await api.updatePhotoShoot(activeShoot.id, {
        starred: !activeShoot.starred,
      });
      onShootUpserted(res.shoot);
      onNotify(res.shoot.starred ? '已收藏到精选写真' : '已取消收藏');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteCandidate = async () => {
    if (!activeShoot || !activeCandidate) return;
    try {
      if (activeShoot.candidates.length <= 1) {
        await api.deletePhotoShoot(activeShoot.id);
        onShootDeleted(activeShoot.id);
        setActiveShootId('');
        setActiveCandidateId('');
        onNotify('已删除该组写真');
      } else {
        const res = await api.deletePhotoShootCandidate(activeShoot.id, activeCandidate.id);
        onShootUpserted(res.shoot);
        setActiveCandidateId(res.shoot.candidates[0]?.id || '');
        onNotify('已删除该张写真');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败');
    }
  };

  const qa = activeCandidate?.qaReview;
  const isPortraitRatio = aspectRatio === '3:4' || aspectRatio === '9:16';
  const activeCandPortrait =
    activeCandidate && (activeCandidate.aspectRatio === '3:4' || activeCandidate.aspectRatio === '9:16');

  return (
    <main className="studio-stage photo-shoot-stage">
      <header className="stage-topbar">
        <div className="stage-heading">
          <h1 className="stage-serif-title">场景写真工坊</h1>
          <span className="ps-ip-pill">
            {faceUrl ? <img src={faceUrl} alt={persona.name} /> : <span>{persona.name.slice(0, 1)}</span>}
            <span>{persona.name}</span>
          </span>
          {!faceVariant?.committedImageUrl && (
            <button
              type="button"
              className="micro-pill amber"
              style={{ cursor: 'pointer' }}
              onClick={onGoToFaceLock}
            >
              <IconLock size={11} /> 建议先去锁脸（保持长相一致）
            </button>
          )}
        </div>
        <div className="topbar-tools">
          <div className="white-pill-group">
            <button
              type="button"
              className="icon-pill-btn"
              title={theme === 'atelier-light' ? '暗色' : '亮色'}
              onClick={onToggleTheme}
            >
              <IconSunMoon />
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      <div className="ps-workspace-grid">
        {/* 左侧：拍摄控制台 */}
        <section className="ps-control-rail">
          <div className="ps-control-scroll">
            {/* 1. 目标平台与画幅 */}
            <div className="ps-card">
              <div className="ps-card-head">
                <span className="ps-card-title">1. 目标平台与画幅</span>
                <span className="ps-ratio-badge">{aspectRatio}</span>
              </div>
              <div className="ps-chip-group">
                {platforms.map((plat) => {
                  const active = selectedPlatformId === plat.id;
                  const isPrimary = persona.profile.ipStrategy?.primaryPlatforms?.includes(plat.id);
                  return (
                    <button
                      key={plat.id}
                      type="button"
                      className={`option-pill ${active ? 'active' : ''}`}
                      title={plat.tagline}
                      onClick={() => handleSelectPlatform(plat)}
                    >
                      {isPrimary ? '★ ' : ''}
                      {plat.shortLabel}
                    </button>
                  );
                })}
              </div>
              <div className="ps-ratio-row">
                {RATIO_OPTIONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={`ps-ratio-pill ${aspectRatio === r.id ? 'active' : ''}`}
                    onClick={() => setAspectRatio(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. 热插拔场景模板 */}
            <div className="ps-card">
              <div className="ps-card-head">
                <span className="ps-card-title">2. 拍摄场景模板</span>
                {selectedScene && (
                  <button
                    type="button"
                    className="wizard-link-btn"
                    onClick={() => setSelectedSceneId('')}
                  >
                    改用自定义场景
                  </button>
                )}
              </div>
              <div className="ps-cat-tabs">
                {CATEGORY_TABS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ps-cat-tab ${categoryFilter === cat.id ? 'active' : ''}`}
                    onClick={() => setCategoryFilter(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="ps-scene-grid">
                {filteredScenes.map((sc) => {
                  const active = selectedSceneId === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      className={`ps-scene-card ${active ? 'active' : ''}`}
                      onClick={() => setSelectedSceneId(active ? '' : sc.id)}
                    >
                      <div className="ps-scene-card-top">
                        <span className="ps-scene-name">{sc.name}</span>
                        {active && (
                          <span className="lime-check-box">
                            <IconCheck size={10} />
                          </span>
                        )}
                      </div>
                      <span className="ps-scene-tagline">{sc.tagline}</span>
                      <div className="ps-scene-meta">
                        <span>{sc.recommendedRatios.slice(0, 2).join(' / ')}</span>
                        {sc.supportsProductImage && <span className="ps-prod-badge">可同框商品</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. 穿搭、同框商品与细节补充 */}
            <div className="ps-card">
              <div className="ps-card-head">
                <span className="ps-card-title">3. 穿搭与同框道具（可选）</span>
              </div>

              {outfitVariants.length > 0 && (
                <div className="field-group">
                  <label className="field-label">复用该 IP 的衣橱造型</label>
                  <div className="ps-chip-group">
                    <button
                      type="button"
                      className={`option-pill ${outfitVariantId === '' ? 'active' : ''}`}
                      onClick={() => setOutfitVariantId('')}
                    >
                      按场景自然穿搭
                    </button>
                    {outfitVariants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        className={`option-pill ${outfitVariantId === v.id ? 'active' : ''}`}
                        onClick={() => setOutfitVariantId(v.id)}
                      >
                        {v.variantLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="field-group">
                <label className="field-label">穿搭 / 氛围补充</label>
                <input
                  className="studio-input"
                  value={outfitNote}
                  maxLength={200}
                  onChange={(e) => setOutfitNote(e.target.value)}
                  placeholder="如：穿燕麦色羊绒开衫 + 金丝眼镜，松弛微笑"
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  {selectedSceneId ? '更多画面细节（可选）' : '自定义场景描述（必填）'}
                </label>
                <textarea
                  className="studio-textarea"
                  rows={2}
                  value={customPromptNote}
                  maxLength={400}
                  onChange={(e) => setCustomPromptNote(e.target.value)}
                  placeholder={
                    selectedSceneId
                      ? '如：手里拿一杯冰美式，窗外是微雨街景…'
                      : '例如：在伦敦雨后的书店落地窗旁翻阅设计杂志，午后胶片质感…'
                  }
                />
              </div>

              <div className="field-group">
                <label className="field-label">同框商品 / 道具图（支持上传或 ⌘V 粘贴）</label>
                <div className="ps-product-row">
                  <label className="btn-flat" style={{ cursor: 'pointer', height: 34, fontSize: 12.5 }}>
                    <IconUpload size={13} /> {productImageUrl ? '更换商品图' : '上传商品图'}
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handleProductFileChange}
                    />
                  </label>
                  {productImageUrl && (
                    <>
                      <img src={productImageUrl} alt="同框商品" className="ps-product-thumb" />
                      <input
                        className="studio-input"
                        style={{ flex: 1, height: 34 }}
                        value={productName}
                        maxLength={60}
                        onChange={(e) => setProductName(e.target.value)}
                        placeholder="商品名称（如：精华液 / 蓝牙耳机）"
                      />
                      <button
                        type="button"
                        className="icon-pill-btn"
                        style={{ width: 28, height: 28 }}
                        title="移除商品图"
                        onClick={() => {
                          setProductImageUrl(undefined);
                          setProductName('');
                        }}
                      >
                        <IconClose size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 底部固定拍摄操作栏 */}
          <div className="ps-control-footer">
            <div className="ps-batch-row">
              <span className="ip-muted-note">并发张数</span>
              <div className="ps-batch-pills">
                {BATCH_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`ps-ratio-pill ${batchCount === n ? 'active' : ''}`}
                    onClick={() => setBatchCount(n)}
                  >
                    {n} 张
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="btn-flat primary ps-shoot-btn"
              disabled={!canGenerate}
              onClick={() => void handleGenerate()}
            >
              <IconSparkles size={14} />
              {effectiveBusy ? effectiveBusy : `开始拍写真（${batchCount} 张 · ${aspectRatio}）`}
            </button>
          </div>
        </section>

        {/* 右侧：预览画布 + 异步 QA 黄牌 + 一键转视频 + 相册历史 */}
        <section className="ps-gallery-stage">
          <div className="ps-preview-area">
            <div
              className={`ps-preview-frame ${
                activeCandidate ? (activeCandPortrait ? 'portrait' : 'landscape') : isPortraitRatio ? 'portrait' : 'landscape'
              } ${!activeCandidate ? 'empty-champagne' : ''}`}
            >
              {activeCandidate ? (
                <img src={activeCandidate.imageUrl} alt={activeShoot?.title || '场景写真'} />
              ) : (
                <div className="champagne-empty-inner">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      <IconImagePlus size={13} />
                    </span>
                    <span>生活实拍 · 告别棚拍三视图</span>
                  </div>
                  <div className="champagne-hero-copy">
                    <h2 className="champagne-serif-title">为「{persona.name}」拍一组自媒体写真</h2>
                    <p className="champagne-sub">
                      左侧选好平台、场景与穿搭，自动锁定人脸骨相，批量拍出自然光生活照与好物同框图。
                    </p>
                  </div>
                </div>
              )}

              {/* 右上角状态与 QA 黄牌 */}
              {activeCandidate && activeShoot && (
                <div className="corner-badges">
                  <span className="micro-pill">
                    {activeShoot.platformName || activeShoot.sceneName} · {activeCandidate.aspectRatio}
                  </span>
                  {qa?.status === 'pending' && (
                    <span className="micro-pill">视觉质检中…</span>
                  )}
                  {qa?.status === 'pass' && (
                    <span className="micro-pill">
                      <span className="lime-check-box">
                        <IconCheck size={10} />
                      </span>
                      质检通过
                    </span>
                  )}
                  {qa?.status === 'warning' && (
                    <button
                      type="button"
                      className="micro-pill amber"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setQaPopoverOpen((v) => !v)}
                    >
                      <IconAlert size={12} /> 发现可优化细节
                    </button>
                  )}
                </div>
              )}

              {/* 黄牌质检详情 + 一键重修弹窗 */}
              {qaPopoverOpen && qa?.status === 'warning' && activeShoot && activeCandidate && (
                <div className="qa-popover">
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--amber)' }}>
                    {qa.summary}
                  </div>
                  {qa.issues.slice(0, 3).map((iss, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      · {iss.description}
                    </div>
                  ))}
                  {qa.hasAutoFix && (
                    <button
                      type="button"
                      className="btn-flat primary"
                      style={{ height: 30, fontSize: 12 }}
                      disabled={Boolean(busyLabel)}
                      onClick={() => void handleQaFix()}
                    >
                      <IconSparkles size={12} /> 一键按建议重修
                    </button>
                  )}
                </div>
              )}

              {effectiveBusy && (
                <div className="artwork-generating-veil">
                  <div className="spinner-ring" />
                  <span>{effectiveBusy}</span>
                </div>
              )}
            </div>

            {/* 成片动作条 */}
            {activeShoot && activeCandidate && (
              <div className="ps-action-bar">
                <div className="ps-director-summary">
                  {activeShoot.directorSummary || activeShoot.title}
                </div>
                <div className="ps-action-buttons">
                  <button
                    type="button"
                    className="btn-flat primary"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void onSendToVideo(activeShoot, activeCandidate)}
                  >
                    <IconFilm size={13} /> 送去拍动态视频
                  </button>
                  <a
                    className="btn-flat"
                    href={activeCandidate.imageUrl}
                    download={`${persona.name}-${activeShoot.sceneId}-${activeCandidate.id}.png`}
                    style={{ textDecoration: 'none' }}
                  >
                    <IconDownload size={13} /> 下载原图
                  </a>
                  <button
                    type="button"
                    className="btn-flat"
                    onClick={() => void handleToggleStar()}
                  >
                    {activeShoot.starred ? '★ 已收藏' : '☆ 收藏'}
                  </button>
                  <button
                    type="button"
                    className="icon-pill-btn"
                    style={{ width: 34, height: 34 }}
                    title="删除当前写真"
                    onClick={() => void handleDeleteCandidate()}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* 当前组的多张并发候选条 */}
            {activeShoot && activeShoot.candidates.length > 1 && (
              <div className="quiet-filmstrip">
                {activeShoot.candidates.map((c) => {
                  const selected = c.id === activeCandidate?.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`film-chip ${selected ? 'active' : ''}`}
                      onClick={() => {
                        setActiveCandidateId(c.id);
                        setQaPopoverOpen(false);
                        void api.updatePhotoShoot(activeShoot.id, { selectedCandidateId: c.id }).then((r) => onShootUpserted(r.shoot)).catch(() => {});
                      }}
                    >
                      <img src={c.imageUrl} alt="" />
                      {c.qaReview?.status === 'pass' && (
                        <span className="film-dot" style={{ background: 'var(--lime-check)' }} />
                      )}
                      {c.qaReview?.status === 'warning' && (
                        <span className="film-dot" style={{ background: 'var(--amber)' }} />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部：本 IP 历史写真相册 */}
          {personaShoots.length > 0 && (
            <div className="ps-history-bar">
              <div className="ps-history-label">
                {persona.name} 的写真相册（{personaShoots.length} 组）
              </div>
              <div className="ps-history-strip">
                {personaShoots.map((sh) => {
                  const cover =
                    sh.candidates.find((c) => c.id === sh.selectedCandidateId)?.imageUrl ||
                    sh.candidates[0]?.imageUrl;
                  const active = sh.id === activeShoot?.id;
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      className={`ps-history-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        setActiveShootId(sh.id);
                        setActiveCandidateId(sh.selectedCandidateId || sh.candidates[0]?.id || '');
                        setQaPopoverOpen(false);
                      }}
                    >
                      <div className="ps-history-thumb">
                        {cover ? <img src={cover} alt={sh.title} /> : <IconImagePlus size={14} />}
                      </div>
                      <div className="ps-history-meta">
                        <span className="ps-history-title">
                          {sh.starred ? '★ ' : ''}
                          {sh.title}
                        </span>
                        <span className="ip-muted-note">
                          {sh.candidates.length} 张 · {sh.aspectRatio}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
