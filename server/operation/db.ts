import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { OPERATIONS_DB_PATH } from '../paths.js';

export interface OperationMigration {
  version: number;
  name: string;
  upSql: string;
}

const MIGRATIONS: OperationMigration[] = [
  {
    version: 1,
    name: 'stage0_core_infrastructure',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_global_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        emergency_stop INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        updated_by TEXT,
        updated_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO operation_global_state (id, emergency_stop, reason, updated_by, updated_at)
      VALUES (1, 0, NULL, 'system', '1970-01-01T00:00:00.000Z');

      CREATE TABLE IF NOT EXISTS operation_profiles (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        is_latest INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 0,
        autonomy_mode TEXT NOT NULL,
        timezone TEXT NOT NULL,
        wake_time_local TEXT NOT NULL DEFAULT '09:00',
        posts_per_week INTEGER NOT NULL,
        max_posts_per_day INTEGER NOT NULL DEFAULT 1,
        rest_weekdays_json TEXT NOT NULL,
        budget_per_post INTEGER NOT NULL,
        budget_daily INTEGER NOT NULL,
        budget_monthly INTEGER NOT NULL,
        allow_auto_reshoot INTEGER NOT NULL DEFAULT 0,
        max_reshoot_per_shot INTEGER NOT NULL DEFAULT 1,
        primary_platform_id TEXT NOT NULL DEFAULT 'xiaohongshu',
        persona_extension_json TEXT NOT NULL,
        locked_fields_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner_user_id, persona_id, revision)
      );

      CREATE INDEX IF NOT EXISTS idx_op_profiles_latest
        ON operation_profiles (owner_user_id, persona_id, is_latest);

      CREATE TABLE IF NOT EXISTS operation_runs (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        profile_revision INTEGER NOT NULL,
        profile_snapshot_json TEXT NOT NULL,
        status TEXT NOT NULL,
        start_local_date TEXT NOT NULL,
        end_local_date TEXT NOT NULL,
        timezone TEXT NOT NULL,
        next_run_at TEXT,
        random_seed INTEGER NOT NULL,
        last_heartbeat_at TEXT,
        pause_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_runs_owner_persona
        ON operation_runs (owner_user_id, persona_id, status);

      CREATE TABLE IF NOT EXISTS operation_jobs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES operation_runs(id),
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        local_date TEXT NOT NULL,
        step TEXT NOT NULL,
        plan_revision INTEGER NOT NULL DEFAULT 1,
        shot_id TEXT NOT NULL DEFAULT '',
        variant INTEGER NOT NULL DEFAULT 0,
        dedupe_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        lease_owner TEXT,
        lease_version INTEGER NOT NULL DEFAULT 0,
        lease_until TEXT,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        next_run_at TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        result_ref_json TEXT,
        error_code TEXT,
        error_message TEXT,
        provider_request_id TEXT,
        provider_task_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_jobs_queue
        ON operation_jobs (status, next_run_at, created_at);

      CREATE INDEX IF NOT EXISTS idx_op_jobs_run
        ON operation_jobs (run_id, local_date, step);

      CREATE TABLE IF NOT EXISTS cost_reservations (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        job_id TEXT,
        post_key TEXT,
        operation_key TEXT NOT NULL UNIQUE,
        billing_period_month TEXT NOT NULL,
        billing_period_date TEXT NOT NULL,
        reserved_units INTEGER NOT NULL,
        actual_units INTEGER,
        billing_ref TEXT,
        status TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cost_res_budget_month
        ON cost_reservations (owner_user_id, persona_id, billing_period_month, status);

      CREATE INDEX IF NOT EXISTS idx_cost_res_budget_date
        ON cost_reservations (owner_user_id, persona_id, billing_period_date, status);

      CREATE TABLE IF NOT EXISTS idempotency_requests (
        request_key TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        response_status INTEGER NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'stage1_memory_life_and_content_plans',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_memories (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        fact_class TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'system',
        source_id TEXT,
        event_date TEXT,
        participants_json TEXT NOT NULL DEFAULT '[]',
        items_json TEXT NOT NULL DEFAULT '[]',
        places_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        valid_from TEXT,
        valid_to TEXT,
        visibility TEXT NOT NULL DEFAULT 'private',
        is_locked INTEGER NOT NULL DEFAULT 0,
        supersedes_id TEXT,
        superseded_by_id TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_memories_scope
        ON operation_memories (owner_user_id, persona_id, deleted_at, superseded_by_id);

      CREATE INDEX IF NOT EXISTS idx_op_memories_source
        ON operation_memories (owner_user_id, persona_id, source_id);

      CREATE TABLE IF NOT EXISTS operation_daily_states (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        local_date TEXT NOT NULL,
        mood TEXT NOT NULL,
        energy INTEGER NOT NULL,
        weather TEXT NOT NULL DEFAULT '晴',
        status_summary TEXT NOT NULL,
        is_rest_day INTEGER NOT NULL DEFAULT 0,
        rest_reason TEXT,
        active_goal TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner_user_id, persona_id, local_date)
      );

      CREATE TABLE IF NOT EXISTS operation_life_events (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        local_date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'daily',
        location TEXT NOT NULL,
        participants_json TEXT NOT NULL DEFAULT '[]',
        props_json TEXT NOT NULL DEFAULT '[]',
        action_summary TEXT NOT NULL,
        mood_impact INTEGER NOT NULL DEFAULT 0,
        energy_impact INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'planned',
        depends_on_event_id TEXT,
        arc_id TEXT,
        arc_title TEXT,
        is_locked INTEGER NOT NULL DEFAULT 0,
        is_random_event INTEGER NOT NULL DEFAULT 0,
        random_trigger TEXT,
        outcome TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_events_persona_date
        ON operation_life_events (owner_user_id, persona_id, local_date);

      CREATE INDEX IF NOT EXISTS idx_op_events_dep
        ON operation_life_events (owner_user_id, persona_id, depends_on_event_id);

      CREATE TABLE IF NOT EXISTS operation_content_plans (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        local_date TEXT NOT NULL,
        event_id TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        platform_id TEXT NOT NULL DEFAULT 'xiaohongshu',
        pillar TEXT NOT NULL DEFAULT '',
        angle TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        layout_mode TEXT NOT NULL DEFAULT 'life_album',
        series_id TEXT,
        selected_reason TEXT,
        skip_reason TEXT,
        score_breakdown_json TEXT,
        candidates_json TEXT NOT NULL DEFAULT '[]',
        camera_signature TEXT NOT NULL DEFAULT '',
        estimated_units INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_content_plans_date
        ON operation_content_plans (owner_user_id, persona_id, local_date, status);
    `,
  },
  {
    version: 3,
    name: 'stage2_photography_and_curation',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_shot_plans (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        plan_id TEXT NOT NULL,
        shoot_id TEXT,
        shot_index INTEGER NOT NULL,
        shot_id TEXT NOT NULL,
        method_id TEXT NOT NULL,
        photo_style TEXT NOT NULL DEFAULT 'natural',
        shot_title TEXT NOT NULL,
        camera_owner TEXT NOT NULL,
        device TEXT NOT NULL,
        distance TEXT NOT NULL,
        angle TEXT NOT NULL,
        framing TEXT NOT NULL,
        action TEXT NOT NULL,
        expression TEXT NOT NULL DEFAULT '',
        outfit TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL,
        lighting TEXT NOT NULL,
        subject TEXT NOT NULL,
        requires_person INTEGER NOT NULL DEFAULT 1,
        requires_face_lock INTEGER NOT NULL DEFAULT 1,
        asset_ids_json TEXT NOT NULL DEFAULT '[]',
        narrative_role TEXT NOT NULL DEFAULT 'process',
        required INTEGER NOT NULL DEFAULT 1,
        scene_detail TEXT NOT NULL,
        reshoot_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'planned',
        candidate_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_shot_plans_plan
        ON operation_shot_plans (owner_user_id, persona_id, plan_id, shot_index);

      CREATE TABLE IF NOT EXISTS operation_curation_records (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        shoot_id TEXT NOT NULL,
        selected_candidate_ids_json TEXT NOT NULL,
        cover_candidate_id TEXT,
        rejected_candidates_json TEXT NOT NULL DEFAULT '[]',
        missing_required_shot_ids_json TEXT NOT NULL DEFAULT '[]',
        needs_human_review INTEGER NOT NULL DEFAULT 0,
        review_reason TEXT,
        rationale_summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_curation_plan
        ON operation_curation_records (owner_user_id, persona_id, plan_id, created_at);
    `,
  },
  {
    version: 4,
    name: 'stage3_works_revisions_and_reviews',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_works (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        run_id TEXT,
        plan_id TEXT NOT NULL,
        event_id TEXT,
        shoot_id TEXT NOT NULL,
        post_id TEXT NOT NULL,
        local_date TEXT NOT NULL,
        platform_id TEXT NOT NULL DEFAULT 'xiaohongshu',
        status TEXT NOT NULL DEFAULT 'pending_review',
        latest_revision INTEGER NOT NULL DEFAULT 1,
        approved_revision INTEGER,
        approved_content_hash TEXT,
        exported_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_works_scope
        ON operation_works (owner_user_id, persona_id, status, local_date);

      CREATE TABLE IF NOT EXISTS operation_work_revisions (
        id TEXT PRIMARY KEY,
        work_id TEXT NOT NULL REFERENCES operation_works(id),
        revision INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        ordered_candidate_ids_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        issues_json TEXT NOT NULL DEFAULT '[]',
        change_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(work_id, revision)
      );

      CREATE TABLE IF NOT EXISTS operation_review_logs (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        work_id TEXT NOT NULL REFERENCES operation_works(id),
        work_revision INTEGER NOT NULL,
        actor TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        target_shot_id TEXT,
        issues_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_review_logs_work
        ON operation_review_logs (work_id, created_at);
    `,
  },
  {
    version: 5,
    name: 'phase_b_world_series_and_video',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_wardrobe_items (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'outfit',
        color TEXT NOT NULL DEFAULT '',
        material TEXT NOT NULL DEFAULT '',
        seasons_json TEXT NOT NULL DEFAULT '[]',
        reference_urls_json TEXT NOT NULL DEFAULT '[]',
        ownership TEXT NOT NULL DEFAULT 'owned',
        is_locked INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_op_wardrobe_scope
        ON operation_wardrobe_items (owner_user_id, persona_id, active);

      CREATE TABLE IF NOT EXISTS operation_spaces (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        name TEXT NOT NULL,
        layout_note TEXT NOT NULL,
        angle_refs_json TEXT NOT NULL DEFAULT '[]',
        fixed_items_json TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_relationships (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'friend',
        relationship_stage TEXT NOT NULL DEFAULT '熟悉',
        appearance_scope TEXT NOT NULL DEFAULT '背景或合拍',
        authorized INTEGER NOT NULL DEFAULT 1,
        revoked_at TEXT,
        reference_image_url TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_series (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        theme TEXT NOT NULL,
        open_threads_json TEXT NOT NULL DEFAULT '[]',
        last_summary TEXT NOT NULL DEFAULT '',
        episode_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_series_episodes (
        id TEXT PRIMARY KEY,
        series_id TEXT NOT NULL REFERENCES operation_series(id),
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        episode_number INTEGER NOT NULL,
        work_id TEXT,
        event_id TEXT,
        local_date TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        is_retrospective INTEGER NOT NULL DEFAULT 0,
        source_event_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        revision_warning TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_video_drafts (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        work_id TEXT,
        event_id TEXT,
        title TEXT NOT NULL,
        duration_sec INTEGER NOT NULL DEFAULT 20,
        aspect_ratio TEXT NOT NULL DEFAULT '9:16',
        voice_authorized INTEGER NOT NULL DEFAULT 0,
        voice_asset_id TEXT,
        disclosure_text TEXT NOT NULL,
        segments_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'preview',
        approved_at TEXT,
        linked_video_clip_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: 'phase_cd_distribution_intervention_analytics_multi_persona',
    upSql: `
      CREATE TABLE IF NOT EXISTS operation_platform_capabilities (
        platform_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        allowed_actions_json TEXT NOT NULL,
        authorization_scope TEXT NOT NULL,
        evidence_url TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT NOT NULL,
        owner_name TEXT NOT NULL DEFAULT 'system',
        status TEXT NOT NULL DEFAULT 'active',
        updated_at TEXT NOT NULL
      );

      INSERT OR IGNORE INTO operation_platform_capabilities (
        platform_id, display_name, allowed_actions_json, authorization_scope,
        evidence_url, reviewed_at, owner_name, status, updated_at
      ) VALUES
        (
          'xiaohongshu',
          '小红书',
          '["assist_create","review","export","remind","manual_log"]',
          '仅辅助创作、审核、导出、提醒与人工发布登记（严格禁止自动代发与自动互动）',
          'https://www.thepaper.cn/newsDetail_forward_32741496',
          '2026-12-20T00:00:00.000Z',
          'compliance',
          'active',
          '2026-12-20T00:00:00.000Z'
        ),
        (
          'self_hosted_site',
          '自有站点 / Webhook 测试渠道',
          '["assist_create","review","export","remind","manual_log","auto_publish"]',
          '仅限用户显式授权且持有最小权限凭据的自有站点',
          '',
          '2026-12-20T00:00:00.000Z',
          'platform',
          'active',
          '2026-12-20T00:00:00.000Z'
        );

      CREATE TABLE IF NOT EXISTS operation_work_variants (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        work_id TEXT NOT NULL REFERENCES operation_works(id),
        platform_id TEXT NOT NULL,
        aspect_ratio TEXT NOT NULL DEFAULT '3:4',
        layout_mode TEXT NOT NULL DEFAULT 'life_album',
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        hashtags_json TEXT NOT NULL DEFAULT '[]',
        disclosure_text TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(work_id, platform_id)
      );

      CREATE TABLE IF NOT EXISTS operation_publish_records (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        work_id TEXT NOT NULL REFERENCES operation_works(id),
        platform_id TEXT NOT NULL,
        variant_revision INTEGER NOT NULL DEFAULT 1,
        scheduled_at TEXT,
        reminder_note TEXT,
        actual_url TEXT,
        published_at TEXT,
        status TEXT NOT NULL DEFAULT 'scheduled',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_delivery_channels (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        platform_id TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_delivery_receipts (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        work_id TEXT NOT NULL,
        work_revision INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        remote_receipt_id TEXT,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_interventions (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        instruction_text TEXT NOT NULL,
        kind TEXT NOT NULL,
        requires_confirmation INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'preview',
        effective_from TEXT,
        effective_until TEXT,
        preview_diff_json TEXT NOT NULL,
        rollback_snapshot_json TEXT NOT NULL DEFAULT '{}',
        applied_at TEXT,
        undone_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_metrics_snapshots (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        platform_id TEXT NOT NULL,
        work_id TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        impressions INTEGER,
        reads INTEGER,
        saves INTEGER,
        comments INTEGER,
        shares INTEGER,
        new_followers INTEGER,
        completion_rate REAL,
        production_cost REAL,
        data_source TEXT NOT NULL DEFAULT 'manual_import',
        created_at TEXT NOT NULL,
        UNIQUE(owner_user_id, persona_id, platform_id, work_id, observed_at)
      );

      CREATE TABLE IF NOT EXISTS operation_comments (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        platform_id TEXT NOT NULL,
        work_id TEXT NOT NULL,
        sanitized_text TEXT NOT NULL,
        topic_cluster TEXT NOT NULL,
        sentiment TEXT NOT NULL DEFAULT 'neutral',
        has_prompt_injection INTEGER NOT NULL DEFAULT 0,
        reply_draft TEXT NOT NULL DEFAULT '',
        deleted_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_strategy_experiments (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        platform_id TEXT NOT NULL,
        pillar TEXT NOT NULL,
        variable_name TEXT NOT NULL,
        control_value TEXT NOT NULL,
        treatment_value TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        primary_metric TEXT NOT NULL,
        cost_cap INTEGER NOT NULL DEFAULT 50,
        control_samples INTEGER NOT NULL DEFAULT 0,
        treatment_samples INTEGER NOT NULL DEFAULT 0,
        control_score REAL,
        treatment_score REAL,
        status TEXT NOT NULL DEFAULT 'draft',
        rollback_snapshot_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_account_limits (
        owner_user_id TEXT PRIMARY KEY,
        global_monthly_cap INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_persona_collaborations (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        persona_a_id TEXT NOT NULL,
        persona_b_id TEXT NOT NULL,
        shared_fields_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'approved',
        revoked_by TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];

export class OperationDatabase {
  readonly dbPath: string;
  readonly raw: DatabaseSync;
  private inTransaction = false;

  constructor(customPath?: string) {
    this.dbPath = customPath || OPERATIONS_DB_PATH;
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.raw = new DatabaseSync(this.dbPath);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.runMigrations();
  }

  private runMigrations(): void {
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.raw
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => Number(r.version)));

    for (const mig of MIGRATIONS) {
      if (applied.has(mig.version)) continue;
      this.transaction(() => {
        this.raw.exec(mig.upSql);
        this.raw
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(mig.version, mig.name, new Date().toISOString());
      });
    }
  }

  getSchemaVersion(): number {
    const row = this.raw
      .prepare('SELECT MAX(version) AS v FROM schema_migrations')
      .get() as { v: number | null } | undefined;
    return Number(row?.v ?? 0);
  }

  transaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.raw.exec('BEGIN IMMEDIATE;');
    this.inTransaction = true;
    try {
      const result = fn();
      this.raw.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK;');
      } catch {
        // ignore rollback failure if connection already rolled back
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  /**
   * 幂等请求存储：重复 requestId 直接返回首次响应。
   */
  getIdempotentResponse(
    ownerUserId: string,
    personaId: string,
    endpoint: string,
    requestId: string
  ): { status: number; body: unknown } | null {
    const key = `${ownerUserId}:${personaId}:${endpoint}:${requestId}`;
    const row = this.raw
      .prepare(
        'SELECT response_status, response_json FROM idempotency_requests WHERE request_key = ?'
      )
      .get(key) as { response_status: number; response_json: string } | undefined;
    if (!row) return null;
    try {
      return { status: Number(row.response_status), body: JSON.parse(row.response_json) };
    } catch {
      return null;
    }
  }

  saveIdempotentResponse(
    ownerUserId: string,
    personaId: string,
    endpoint: string,
    requestId: string,
    status: number,
    body: unknown
  ): void {
    const key = `${ownerUserId}:${personaId}:${endpoint}:${requestId}`;
    this.raw
      .prepare(
        `INSERT OR IGNORE INTO idempotency_requests
         (request_key, owner_user_id, persona_id, endpoint, response_status, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(key, ownerUserId, personaId, endpoint, status, JSON.stringify(body), new Date().toISOString());
  }

  backupTo(backupPath: string): void {
    if (this.dbPath === ':memory:') {
      throw new Error('Cannot file-backup an in-memory SQLite database');
    }
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    // Flush WAL into main db file before copying
    this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const tmp = `${backupPath}.tmp.${crypto.randomUUID().slice(0, 8)}`;
    fs.copyFileSync(this.dbPath, tmp);
    fs.renameSync(tmp, backupPath);
  }

  close(): void {
    this.raw.close();
  }
}

export function restoreOperationDatabaseFromBackup(backupPath: string, targetPath: string): void {
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  for (const suffix of ['-wal', '-shm']) {
    const aux = `${targetPath}${suffix}`;
    if (fs.existsSync(aux)) fs.rmSync(aux, { force: true });
  }
  const tmp = `${targetPath}.restore.${crypto.randomUUID().slice(0, 8)}`;
  fs.copyFileSync(backupPath, tmp);
  fs.renameSync(tmp, targetPath);
}

let singletonDb: OperationDatabase | null = null;

export function getOperationDb(): OperationDatabase {
  if (!singletonDb) {
    singletonDb = new OperationDatabase();
  }
  return singletonDb;
}

export function createOperationDb(customPath: string): OperationDatabase {
  return new OperationDatabase(customPath);
}
