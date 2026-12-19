import crypto from 'node:crypto';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import { getOperationWorkById, getWorkRevision, listOperationWorks } from './reviewService.js';

// ==================== B01: 衣橱和物品库 ====================

export interface WardrobeItemRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  name: string;
  category: 'outfit' | 'accessory' | 'prop';
  color: string;
  material: string;
  seasons: string[];
  referenceUrls: string[];
  ownership: string;
  isLocked: boolean;
  active: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

function rowToWardrobe(r: any): WardrobeItemRecord {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    name: r.name,
    category: r.category,
    color: r.color || '',
    material: r.material || '',
    seasons: JSON.parse(r.seasons_json || '[]'),
    referenceUrls: JSON.parse(r.reference_urls_json || '[]'),
    ownership: r.ownership || 'owned',
    isLocked: Boolean(r.is_locked),
    active: Boolean(r.active),
    notes: r.notes || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createWardrobeItem(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    name: string;
    category?: 'outfit' | 'accessory' | 'prop';
    color?: string;
    material?: string;
    seasons?: string[];
    referenceUrls?: string[];
    ownership?: string;
    isLocked?: boolean;
    notes?: string;
  },
  clock: OperationClock = createSystemClock()
): WardrobeItemRecord {
  const nowIso = clock.now().toISOString();
  const id = `opward-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_wardrobe_items (
        id, owner_user_id, persona_id, name, category, color, material,
        seasons_json, reference_urls_json, ownership, is_locked, active, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.name.trim(),
      params.category || 'outfit',
      params.color || '',
      params.material || '',
      JSON.stringify(params.seasons || ['四季']),
      JSON.stringify(params.referenceUrls || []),
      params.ownership || 'owned',
      params.isLocked ? 1 : 0,
      params.notes || '',
      nowIso,
      nowIso
    );
  const row = db.raw.prepare('SELECT * FROM operation_wardrobe_items WHERE id = ?').get(id);
  return rowToWardrobe(row);
}

export function listWardrobeItems(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  opts?: { activeOnly?: boolean }
): WardrobeItemRecord[] {
  const sql = opts?.activeOnly
    ? 'SELECT * FROM operation_wardrobe_items WHERE owner_user_id = ? AND persona_id = ? AND active = 1 ORDER BY is_locked DESC, created_at DESC'
    : 'SELECT * FROM operation_wardrobe_items WHERE owner_user_id = ? AND persona_id = ? ORDER BY active DESC, is_locked DESC, created_at DESC';
  const rows = db.raw.prepare(sql).all(ownerUserId, personaId);
  return rows.map(rowToWardrobe);
}

export function updateWardrobeItemStatus(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  itemId: string,
  patch: { active?: boolean; isLocked?: boolean },
  clock: OperationClock = createSystemClock()
): WardrobeItemRecord | null {
  const existing = db.raw
    .prepare('SELECT * FROM operation_wardrobe_items WHERE id = ? AND owner_user_id = ? AND persona_id = ?')
    .get(itemId, ownerUserId, personaId) as any;
  if (!existing) return null;
  db.raw
    .prepare(
      `UPDATE operation_wardrobe_items
       SET active = ?, is_locked = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active,
      patch.isLocked !== undefined ? (patch.isLocked ? 1 : 0) : existing.is_locked,
      clock.now().toISOString(),
      itemId
    );
  return rowToWardrobe(db.raw.prepare('SELECT * FROM operation_wardrobe_items WHERE id = ?').get(itemId));
}

// ==================== B02: 固定空间与关系档案 ====================

export interface OperationSpaceRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  name: string;
  layoutNote: string;
  angleRefs: Array<{ angle: string; imageUrl: string }>;
  fixedItems: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OperationRelationshipRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  name: string;
  kind: 'friend' | 'pet' | 'family' | 'colleague';
  relationshipStage: string;
  appearanceScope: string;
  authorized: boolean;
  revokedAt: string | null;
  referenceImageUrl: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export function createOperationSpace(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    name: string;
    layoutNote: string;
    angleRefs?: Array<{ angle: string; imageUrl: string }>;
    fixedItems?: string[];
  },
  clock: OperationClock = createSystemClock()
): OperationSpaceRecord {
  const nowIso = clock.now().toISOString();
  const id = `opspc-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_spaces (
        id, owner_user_id, persona_id, name, layout_note, angle_refs_json, fixed_items_json, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.name.trim(),
      params.layoutNote.trim(),
      JSON.stringify(params.angleRefs || []),
      JSON.stringify(params.fixedItems || []),
      nowIso,
      nowIso
    );
  const r = db.raw.prepare('SELECT * FROM operation_spaces WHERE id = ?').get(id) as any;
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    name: r.name,
    layoutNote: r.layout_note,
    angleRefs: JSON.parse(r.angle_refs_json || '[]'),
    fixedItems: JSON.parse(r.fixed_items_json || '[]'),
    active: Boolean(r.active),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listOperationSpaces(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): OperationSpaceRecord[] {
  const rows = db.raw
    .prepare('SELECT * FROM operation_spaces WHERE owner_user_id = ? AND persona_id = ? AND active = 1 ORDER BY created_at DESC')
    .all(ownerUserId, personaId) as any[];
  return rows.map((r) => ({
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    name: r.name,
    layoutNote: r.layout_note,
    angleRefs: JSON.parse(r.angle_refs_json || '[]'),
    fixedItems: JSON.parse(r.fixed_items_json || '[]'),
    active: Boolean(r.active),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createOperationRelationship(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    name: string;
    kind?: 'friend' | 'pet' | 'family' | 'colleague';
    relationshipStage?: string;
    appearanceScope?: string;
    authorized?: boolean;
    referenceImageUrl?: string;
    notes?: string;
  },
  clock: OperationClock = createSystemClock()
): OperationRelationshipRecord {
  const nowIso = clock.now().toISOString();
  const id = `oprel-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_relationships (
        id, owner_user_id, persona_id, name, kind, relationship_stage, appearance_scope,
        authorized, revoked_at, reference_image_url, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.name.trim(),
      params.kind || 'friend',
      params.relationshipStage || '好友',
      params.appearanceScope || '生活合照与共同外出',
      params.authorized === false ? 0 : 1,
      params.referenceImageUrl ?? null,
      params.notes || '',
      nowIso,
      nowIso
    );
  const r = db.raw.prepare('SELECT * FROM operation_relationships WHERE id = ?').get(id) as any;
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    name: r.name,
    kind: r.kind,
    relationshipStage: r.relationship_stage,
    appearanceScope: r.appearance_scope,
    authorized: Boolean(r.authorized),
    revokedAt: r.revoked_at,
    referenceImageUrl: r.reference_image_url,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listOperationRelationships(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  opts?: { authorizedOnly?: boolean }
): OperationRelationshipRecord[] {
  const sql = opts?.authorizedOnly
    ? 'SELECT * FROM operation_relationships WHERE owner_user_id = ? AND persona_id = ? AND authorized = 1 ORDER BY created_at DESC'
    : 'SELECT * FROM operation_relationships WHERE owner_user_id = ? AND persona_id = ? ORDER BY authorized DESC, created_at DESC';
  const rows = db.raw.prepare(sql).all(ownerUserId, personaId) as any[];
  return rows.map((r) => ({
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    name: r.name,
    kind: r.kind,
    relationshipStage: r.relationship_stage,
    appearanceScope: r.appearance_scope,
    authorized: Boolean(r.authorized),
    revokedAt: r.revoked_at,
    referenceImageUrl: r.reference_image_url,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/**
 * 撤回关系角色授权（B02）：撤回后后续拍摄与引用检查将严格拦截该角色素材。
 */
export function revokeRelationshipAuthorization(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  relationshipId: string,
  clock: OperationClock = createSystemClock()
): OperationRelationshipRecord | null {
  const nowIso = clock.now().toISOString();
  const res = db.raw
    .prepare(
      `UPDATE operation_relationships
       SET authorized = 0, revoked_at = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .run(nowIso, nowIso, relationshipId, ownerUserId, personaId);
  if (Number(res.changes) === 0) return null;
  return listOperationRelationships(db, ownerUserId, personaId).find((r) => r.id === relationshipId) || null;
}

export function assertParticipantsAuthorized(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  participantNames: string[]
): { ok: boolean; blockedNames: string[] } {
  const rels = listOperationRelationships(db, ownerUserId, personaId);
  const blockedNames: string[] = [];
  for (const name of participantNames) {
    const match = rels.find((r) => r.name === name);
    if (match && !match.authorized) {
      blockedNames.push(match.name);
    }
  }
  return { ok: blockedNames.length === 0, blockedNames };
}

// ==================== B04: 系列连载与跨事件回顾相册 ====================

export interface OperationSeriesRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  title: string;
  theme: string;
  openThreads: string[];
  lastSummary: string;
  episodeCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface OperationSeriesEpisodeRecord {
  id: string;
  seriesId: string;
  episodeNumber: number;
  workId: string | null;
  eventId: string | null;
  localDate: string;
  title: string;
  summary: string;
  isRetrospective: boolean;
  sourceEventIds: string[];
  status: 'active' | 'revoked' | 'needs_revision';
  revisionWarning: string | null;
  createdAt: string;
}

export function createOperationSeries(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    title: string;
    theme: string;
    openThreads?: string[];
  },
  clock: OperationClock = createSystemClock()
): OperationSeriesRecord {
  const nowIso = clock.now().toISOString();
  const id = `opser-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_series (
        id, owner_user_id, persona_id, title, theme, open_threads_json, last_summary, episode_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', 0, ?, ?)`
    )
    .run(id, params.ownerUserId, params.personaId, params.title.trim(), params.theme.trim(), JSON.stringify(params.openThreads || []), nowIso, nowIso);
  const r = db.raw.prepare('SELECT * FROM operation_series WHERE id = ?').get(id) as any;
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    title: r.title,
    theme: r.theme,
    openThreads: JSON.parse(r.open_threads_json || '[]'),
    lastSummary: r.last_summary,
    episodeCount: Number(r.episode_count),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listOperationSeries(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): Array<{ series: OperationSeriesRecord; episodes: OperationSeriesEpisodeRecord[] }> {
  const rows = db.raw
    .prepare('SELECT * FROM operation_series WHERE owner_user_id = ? AND persona_id = ? ORDER BY created_at DESC')
    .all(ownerUserId, personaId) as any[];
  return rows.map((r) => {
    const eps = db.raw
      .prepare('SELECT * FROM operation_series_episodes WHERE series_id = ? ORDER BY episode_number ASC')
      .all(r.id) as any[];
    return {
      series: {
        id: r.id,
        ownerUserId: r.owner_user_id,
        personaId: r.persona_id,
        title: r.title,
        theme: r.theme,
        openThreads: JSON.parse(r.open_threads_json || '[]'),
        lastSummary: r.last_summary,
        episodeCount: Number(r.episode_count),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      },
      episodes: eps.map((e) => ({
        id: e.id,
        seriesId: e.series_id,
        episodeNumber: Number(e.episode_number),
        workId: e.work_id,
        eventId: e.event_id,
        localDate: e.local_date,
        title: e.title,
        summary: e.summary,
        isRetrospective: Boolean(e.is_retrospective),
        sourceEventIds: JSON.parse(e.source_event_ids_json || '[]'),
        status: e.status,
        revisionWarning: e.revision_warning,
        createdAt: e.created_at,
      })),
    };
  });
}

export function appendSeriesEpisode(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    seriesId: string;
    localDate: string;
    title: string;
    summary: string;
    workId?: string;
    eventId?: string;
    isRetrospective?: boolean;
    sourceEventIds?: string[];
  },
  clock: OperationClock = createSystemClock()
): OperationSeriesEpisodeRecord {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const ser = db.raw
      .prepare('SELECT * FROM operation_series WHERE id = ? AND owner_user_id = ? AND persona_id = ?')
      .get(params.seriesId, params.ownerUserId, params.personaId) as any;
    if (!ser) throw new Error('连载栏目不存在');

    const nextNum = Number(ser.episode_count) + 1;
    const epId = `opep-${crypto.randomUUID().slice(0, 10)}`;
    db.raw
      .prepare(
        `INSERT INTO operation_series_episodes (
          id, series_id, owner_user_id, persona_id, episode_number, work_id, event_id,
          local_date, title, summary, is_retrospective, source_event_ids_json, status, revision_warning, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)`
      )
      .run(
        epId,
        ser.id,
        params.ownerUserId,
        params.personaId,
        nextNum,
        params.workId ?? null,
        params.eventId ?? null,
        params.localDate,
        params.title.trim(),
        params.summary.trim(),
        params.isRetrospective ? 1 : 0,
        JSON.stringify(params.sourceEventIds || (params.eventId ? [params.eventId] : [])),
        nowIso,
        nowIso
      );

    db.raw
      .prepare('UPDATE operation_series SET episode_count = ?, last_summary = ?, updated_at = ? WHERE id = ?')
      .run(nextNum, params.summary.trim(), nowIso, ser.id);

    const e = db.raw.prepare('SELECT * FROM operation_series_episodes WHERE id = ?').get(epId) as any;
    return {
      id: e.id,
      seriesId: e.series_id,
      episodeNumber: Number(e.episode_number),
      workId: e.work_id,
      eventId: e.event_id,
      localDate: e.local_date,
      title: e.title,
      summary: e.summary,
      isRetrospective: Boolean(e.is_retrospective),
      sourceEventIds: JSON.parse(e.source_event_ids_json || '[]'),
      status: e.status,
      revisionWarning: e.revision_warning,
      createdAt: e.created_at,
    };
  });
}

/**
 * 撤销连载第 N 期：自动将后续第 N+1 及之后期数标记为 needs_revision 并提示修订（B04 验收）。
 */
export function revokeSeriesEpisode(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  episodeId: string,
  clock: OperationClock = createSystemClock()
): { revokedEpisodeId: string; flaggedEpisodeIds: string[] } {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const ep = db.raw
      .prepare('SELECT * FROM operation_series_episodes WHERE id = ? AND owner_user_id = ? AND persona_id = ?')
      .get(episodeId, ownerUserId, personaId) as any;
    if (!ep) throw new Error('连载期数不存在');

    db.raw
      .prepare("UPDATE operation_series_episodes SET status = 'revoked', updated_at = ? WHERE id = ?")
      .run(nowIso, ep.id);

    const downstream = db.raw
      .prepare(
        `SELECT id, episode_number FROM operation_series_episodes
         WHERE series_id = ? AND episode_number > ? AND status = 'active'`
      )
      .all(ep.series_id, ep.episode_number) as Array<{ id: string; episode_number: number }>;

    const flaggedEpisodeIds: string[] = [];
    for (const d of downstream) {
      db.raw
        .prepare(
          `UPDATE operation_series_episodes
           SET status = 'needs_revision', revision_warning = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(`前置第 ${ep.episode_number} 期已撤销，请核对并修订本期的承接内容`, nowIso, d.id);
      flaggedEpisodeIds.push(d.id);
    }

    return { revokedEpisodeId: ep.id, flaggedEpisodeIds };
  });
}

/**
 * 跨事件一周回顾混合相册组装（B04）：按日期从多篇作品中挑选代表图并标明回顾标签与时间变化。
 */
export function buildRetrospectiveAlbumSummary(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  startDate: string,
  endDate: string
): {
  isRetrospective: true;
  dateRange: { startDate: string; endDate: string };
  photos: Array<{ localDate: string; workId: string; eventId: string | null; imageUrl: string; caption: string }>;
  sourceEventIds: string[];
} {
  const works = listOperationWorks(db, { ownerUserId, personaId, limit: 100 })
    .filter((w) => w.work.localDate >= startDate && w.work.localDate <= endDate && w.work.status !== 'discarded')
    .sort((a, b) => a.work.localDate.localeCompare(b.work.localDate));

  const photos: Array<{ localDate: string; workId: string; eventId: string | null; imageUrl: string; caption: string }> = [];
  const sourceEventIds: string[] = [];
  for (const item of works) {
    const rev = getWorkRevision(db, item.work.id, item.work.latestRevision);
    const firstSlide = rev?.snapshot.slides[0];
    if (firstSlide?.imageUrl) {
      photos.push({
        localDate: item.work.localDate,
        workId: item.work.id,
        eventId: item.work.eventId,
        imageUrl: firstSlide.imageUrl,
        caption: `[回顾 · ${item.work.localDate}] ${rev?.snapshot.title || firstSlide.caption}`,
      });
    }
    if (item.work.eventId && !sourceEventIds.includes(item.work.eventId)) {
      sourceEventIds.push(item.work.eventId);
    }
  }
  return {
    isRetrospective: true,
    dateRange: { startDate, endDate },
    photos,
    sourceEventIds,
  };
}

// ==================== B05: 短视频与授权声音草稿 ====================

export interface OperationVideoSegment {
  segmentIndex: number;
  durationSec: number;
  visualBrief: string;
  subtitle: string;
  referenceImageUrl?: string;
  status: 'pending' | 'rendered' | 'failed';
  renderedUrl?: string;
}

export interface OperationVideoDraftRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  workId: string | null;
  eventId: string | null;
  title: string;
  durationSec: number;
  aspectRatio: '9:16';
  voiceAuthorized: boolean;
  voiceAssetId: string | null;
  disclosureText: string;
  segments: OperationVideoSegment[];
  status: 'preview' | 'approved' | 'rendering' | 'ready' | 'partial_failed';
  approvedAt: string | null;
  linkedVideoClipId: string | null;
  createdAt: string;
  updatedAt: string;
}

function rowToVideoDraft(r: any): OperationVideoDraftRecord {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    personaId: r.persona_id,
    workId: r.work_id,
    eventId: r.event_id,
    title: r.title,
    durationSec: Number(r.duration_sec),
    aspectRatio: '9:16',
    voiceAuthorized: Boolean(r.voice_authorized),
    voiceAssetId: r.voice_asset_id,
    disclosureText: r.disclosure_text,
    segments: JSON.parse(r.segments_json || '[]'),
    status: r.status,
    approvedAt: r.approved_at,
    linkedVideoClipId: r.linked_video_clip_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * 基于已生成作品/口播脚本创建低成本 15–30 秒竖屏短视频预览草稿（B05）：
 * - 先低成本分镜预览，必须批准且声音已授权才能进入渲染；
 * - 未授权声音严禁合成。
 */
export function createOperationVideoDraftFromWork(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    workId: string;
    voiceAuthorized: boolean;
    voiceAssetId?: string;
  },
  clock: OperationClock = createSystemClock()
): OperationVideoDraftRecord {
  const work = getOperationWorkById(db, params.ownerUserId, params.personaId, params.workId);
  if (!work) throw new Error('关联作品不存在');
  const rev = getWorkRevision(db, work.id, work.latestRevision);
  if (!rev) throw new Error('作品版本不存在');

  const scriptLines = (rev.snapshot.spokenScript || rev.snapshot.body)
    .split(/[。！？\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);

  const slides = rev.snapshot.slides;
  const segments: OperationVideoSegment[] = Array.from(
    { length: Math.max(3, Math.min(4, slides.length || 3)) },
    (_, idx) => ({
      segmentIndex: idx,
      durationSec: 5,
      visualBrief: slides[idx]?.caption || `第 ${idx + 1} 段镜头`,
      subtitle: scriptLines[idx] || rev.snapshot.title,
      referenceImageUrl: slides[idx]?.imageUrl,
      status: 'pending',
    })
  );

  const totalSec = segments.reduce((acc, s) => acc + s.durationSec, 0);
  const nowIso = clock.now().toISOString();
  const id = `opvid-${crypto.randomUUID().slice(0, 10)}`;

  db.raw
    .prepare(
      `INSERT INTO operation_video_drafts (
        id, owner_user_id, persona_id, work_id, event_id, title, duration_sec, aspect_ratio,
        voice_authorized, voice_asset_id, disclosure_text, segments_json, status, approved_at, linked_video_clip_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '9:16', ?, ?, ?, ?, 'preview', NULL, NULL, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      work.id,
      work.eventId,
      `${rev.snapshot.title} · 短视频版`,
      totalSec,
      params.voiceAuthorized ? 1 : 0,
      params.voiceAssetId ?? null,
      rev.snapshot.disclosureText,
      JSON.stringify(segments),
      nowIso,
      nowIso
    );

  return rowToVideoDraft(db.raw.prepare('SELECT * FROM operation_video_drafts WHERE id = ?').get(id));
}

export function listOperationVideoDrafts(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): OperationVideoDraftRecord[] {
  const rows = db.raw
    .prepare('SELECT * FROM operation_video_drafts WHERE owner_user_id = ? AND persona_id = ? ORDER BY created_at DESC')
    .all(ownerUserId, personaId);
  return rows.map(rowToVideoDraft);
}

export function approveOperationVideoDraft(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  draftId: string,
  clock: OperationClock = createSystemClock()
): OperationVideoDraftRecord {
  const row = db.raw
    .prepare('SELECT * FROM operation_video_drafts WHERE id = ? AND owner_user_id = ? AND persona_id = ?')
    .get(draftId, ownerUserId, personaId);
  if (!row) throw new Error('短视频草稿不存在');
  const draft = rowToVideoDraft(row);
  if (!draft.voiceAuthorized) {
    throw new Error('声音素材尚未获得授权，严禁批准合成带配音的短视频');
  }
  const nowIso = clock.now().toISOString();
  db.raw
    .prepare("UPDATE operation_video_drafts SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?")
    .run(nowIso, nowIso, draft.id);
  return rowToVideoDraft(db.raw.prepare('SELECT * FROM operation_video_drafts WHERE id = ?').get(draft.id));
}

/**
 * 渲染短视频片段并支持断点续渲：中断后仅补渲染缺失片段，已渲染片段绝不重复调用（B05 验收）。
 */
export async function renderMissingVideoSegments(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    draftId: string;
    renderSegmentFn: (seg: OperationVideoSegment) => Promise<string>;
    clock?: OperationClock;
  }
): Promise<{ draft: OperationVideoDraftRecord; renderedNowCount: number; skippedExistingCount: number }> {
  const clock = params.clock || createSystemClock();
  const row = db.raw
    .prepare('SELECT * FROM operation_video_drafts WHERE id = ? AND owner_user_id = ? AND persona_id = ?')
    .get(params.draftId, params.ownerUserId, params.personaId);
  if (!row) throw new Error('短视频草稿不存在');
  const draft = rowToVideoDraft(row);

  if (!draft.voiceAuthorized) {
    throw new Error('未授权声音素材禁止渲染合成');
  }
  if (draft.status === 'preview') {
    throw new Error('短视频草稿必须先经人工批准后才允许付费渲染');
  }

  let renderedNowCount = 0;
  let skippedExistingCount = 0;
  const nextSegments: OperationVideoSegment[] = [];

  for (const seg of draft.segments) {
    if (seg.status === 'rendered' && seg.renderedUrl) {
      skippedExistingCount++;
      nextSegments.push(seg);
      continue;
    }
    try {
      const url = await params.renderSegmentFn(seg);
      renderedNowCount++;
      nextSegments.push({ ...seg, status: 'rendered', renderedUrl: url });
    } catch {
      nextSegments.push({ ...seg, status: 'failed' });
    }
  }

  const allDone = nextSegments.every((s) => s.status === 'rendered');
  const nextStatus = allDone ? 'ready' : 'partial_failed';

  db.raw
    .prepare('UPDATE operation_video_drafts SET segments_json = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(nextSegments), nextStatus, clock.now().toISOString(), draft.id);

  return {
    draft: rowToVideoDraft(db.raw.prepare('SELECT * FROM operation_video_drafts WHERE id = ?').get(draft.id)),
    renderedNowCount,
    skippedExistingCount,
  };
}
