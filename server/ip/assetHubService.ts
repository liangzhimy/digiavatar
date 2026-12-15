import type {
  IpAssetHubItem,
  IpAssetHubResponse,
  IpAssetKind,
  IpPostEntity,
} from '../types.js';
import { loadStore } from '../store.js';

export interface AssetHubFilter {
  kind?: IpAssetKind | 'all';
  platformId?: string;
  starredOnly?: boolean;
  query?: string;
}

/**
 * 汇总某个个人 IP 下的全部跨工坊资产（定妆锚点 / 场景写真 / 爆款图文 / 短视频与主播成片）：
 * 全部字段均为严格脱敏公开元数据，绝不包含内部提示词、Skill ID、模型名或哈希签名。
 */
export function buildIpAssetHub(
  personaId: string,
  filter: AssetHubFilter = {},
  customStorePath?: string
): IpAssetHubResponse | null {
  const store = loadStore(customStorePath);
  const persona = store.personas.find((p) => p.id === personaId);
  if (!persona) return null;

  const allItems: IpAssetHubItem[] = [];

  // 1. 定妆锚点（仅收集已有生成/上传图的造型）
  for (const variant of persona.variants) {
    const primaryUrl = variant.committedImageUrl || variant.candidates[0]?.imageUrl;
    if (!primaryUrl) continue;
    const urls = Array.from(
      new Set([
        primaryUrl,
        ...variant.candidates.map((c) => c.imageUrl).filter(Boolean),
      ])
    );
    allItems.push({
      id: `asset-anchor-${variant.id}`,
      kind: 'anchor',
      sourceId: variant.id,
      personaId: persona.id,
      title: variant.variantLabel || variant.name,
      subtitle: variant.isFaceLockMaster ? '锁脸母版（跨工坊唯一长相锚点）' : '角色造型定妆',
      aspectRatio: variant.aspectRatio,
      previewUrl: primaryUrl,
      mediaUrls: urls,
      itemCount: urls.length,
      starred: Boolean(variant.isFaceLockMaster),
      createdAt: variant.createdAt,
      updatedAt: variant.updatedAt,
    });
  }

  // 2. 场景写真
  for (const shoot of store.photoShoots || []) {
    if (shoot.personaId !== persona.id) continue;
    if (shoot.candidates.length === 0) continue;
    const cover =
      shoot.candidates.find((c) => c.id === shoot.selectedCandidateId)?.imageUrl ||
      shoot.candidates[0]?.imageUrl;
    const urls = shoot.candidates.map((c) => c.imageUrl).filter(Boolean);
    allItems.push({
      id: `asset-photo-${shoot.id}`,
      kind: 'photo',
      sourceId: shoot.id,
      personaId: persona.id,
      title: shoot.title || shoot.sceneName,
      subtitle: shoot.directorSummary || shoot.sceneName,
      platformId: shoot.platformId,
      platformName: shoot.platformName,
      aspectRatio: shoot.aspectRatio,
      previewUrl: cover,
      mediaUrls: urls,
      itemCount: urls.length,
      starred: Boolean(shoot.starred),
      createdAt: shoot.createdAt,
      updatedAt: shoot.updatedAt,
    });
  }

  // 3. 爆款图文
  for (const post of store.ipPosts || []) {
    if (post.personaId !== persona.id) continue;
    const urls = post.slides.map((s) => s.imageUrl).filter((u): u is string => Boolean(u));
    allItems.push({
      id: `asset-post-${post.id}`,
      kind: 'post',
      sourceId: post.id,
      personaId: persona.id,
      title: post.title || post.topic,
      subtitle: `${post.slides.length} 页图文 · ${post.hashtags.slice(0, 3).map((h) => `#${h}`).join(' ')}`.trim(),
      platformId: post.platformId,
      platformName: post.platformName,
      aspectRatio: post.aspectRatio,
      previewUrl: urls[0],
      mediaUrls: urls,
      itemCount: post.slides.length,
      starred: Boolean(post.starred),
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
    });
  }

  // 4. 剧情 / Vlog 视频工作台成片
  for (const clip of store.videoClips || []) {
    const belongs =
      clip.primaryPersonaId === persona.id ||
      (Array.isArray(clip.referencedPersonaIds) && clip.referencedPersonaIds.includes(persona.id));
    if (!belongs) continue;
    const videoUrl = clip.committedVideoUrl || clip.candidates[0]?.videoUrl;
    if (!videoUrl) continue;
    const cover =
      clip.candidates.find((c) => c.id === clip.committedCandidateId)?.coverImageUrl ||
      clip.candidates[0]?.coverImageUrl ||
      clip.referenceSlots[0]?.imageUrl;
    allItems.push({
      id: `asset-vclip-${clip.id}`,
      kind: 'video',
      sourceId: clip.id,
      subSource: 'video_clip',
      personaId: persona.id,
      title: clip.title || '视频短片',
      subtitle: clip.directorSummary || clip.synopsis || `${clip.durationSec}s · ${clip.resolution}`,
      aspectRatio: clip.aspectRatio,
      previewUrl: cover,
      mediaUrls: [videoUrl],
      videoUrl,
      itemCount: Math.max(1, clip.candidates.length),
      starred: Boolean(clip.committedVideoUrl),
      createdAt: clip.createdAt,
      updatedAt: clip.updatedAt,
    });
  }

  // 5. 数字主播台口播 / 模板视频与打包成片
  for (const stage of store.avatarStages || []) {
    if (stage.personaId !== persona.id) continue;

    for (const clip of stage.clips || []) {
      const videoUrl = clip.videoUrl || clip.candidates?.[0]?.videoUrl;
      if (!videoUrl) continue;
      const cover = clip.coverImageUrl || clip.candidates?.[0]?.coverImageUrl;
      allItems.push({
        id: `asset-sclip-${stage.id}-${clip.id}`,
        kind: 'video',
        sourceId: stage.id,
        subSource: 'stage_clip',
        personaId: persona.id,
        title: `${clip.title || clip.commandLabel || '主播口播'}`,
        subtitle: clip.speechScript
          ? `口播：${clip.speechScript.slice(0, 40)}`
          : clip.synopsis || `${clip.durationSec}s · ${clip.resolution}`,
        aspectRatio: stage.aspectRatio,
        previewUrl: cover,
        mediaUrls: [videoUrl],
        videoUrl,
        itemCount: 1,
        starred: false,
        createdAt: clip.createdAt,
        updatedAt: clip.updatedAt,
      });
    }

    for (const exp of stage.exports || []) {
      if (!exp.videoUrl) continue;
      allItems.push({
        id: `asset-sexp-${stage.id}-${exp.id}`,
        kind: 'video',
        sourceId: stage.id,
        subSource: 'stage_export',
        personaId: persona.id,
        title: exp.title || '主播打包成片',
        subtitle: `打包成片 · ${Math.round(exp.durationSec)}s${exp.resolutionLabel ? ` · ${exp.resolutionLabel}` : ''}`,
        aspectRatio: stage.aspectRatio,
        mediaUrls: [exp.videoUrl],
        videoUrl: exp.videoUrl,
        itemCount: exp.clipIds.length || 1,
        starred: true,
        createdAt: exp.createdAt,
        updatedAt: exp.createdAt,
      });
    }
  }

  allItems.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const counts = {
    total: allItems.length,
    anchor: allItems.filter((i) => i.kind === 'anchor').length,
    photo: allItems.filter((i) => i.kind === 'photo').length,
    post: allItems.filter((i) => i.kind === 'post').length,
    video: allItems.filter((i) => i.kind === 'video').length,
    starred: allItems.filter((i) => i.starred).length,
  };

  let filtered = allItems;
  if (filter.kind && filter.kind !== 'all') {
    filtered = filtered.filter((i) => i.kind === filter.kind);
  }
  if (filter.platformId && filter.platformId !== 'all') {
    filtered = filtered.filter((i) => i.platformId === filter.platformId);
  }
  if (filter.starredOnly) {
    filtered = filtered.filter((i) => i.starred);
  }
  const q = (filter.query || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.subtitle || '').toLowerCase().includes(q) ||
        (i.platformName || '').toLowerCase().includes(q)
    );
  }

  return {
    personaId: persona.id,
    personaName: persona.name,
    counts,
    items: filtered,
  };
}

/**
 * 生成可直接粘贴发布的标准纯文本发布文案（用于单篇发布包中的 00_发布文案与标签.txt）。
 */
export function formatPostPublishCopyText(post: IpPostEntity): string {
  const tags = post.hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  const lines = [
    `【个人 IP】${post.personaName}`,
    `【发布平台】${post.platformName}（${post.aspectRatio}）`,
    `【发布标题】`,
    post.title,
    '',
    `【正文文案】`,
    post.body,
    '',
    tags ? `【话题标签】\n${tags}\n` : '',
    post.spokenScript ? `【配套口播短视频脚本】\n${post.spokenScript}\n` : '',
    `【配图页清单（共 ${post.slides.length} 页）】`,
    ...post.slides.map(
      (s, i) =>
        `P${String(i + 1).padStart(2, '0')} [${s.role}] ${s.overlayHeadline || s.visualBrief}`
    ),
  ];
  return lines.join('\n').trim() + '\n';
}
