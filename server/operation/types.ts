import { z } from 'zod';

export type AutonomyMode = 'strict_plan' | 'flexible_daily' | 'explore_interests';

export const AutonomyModeSchema = z.enum([
  'strict_plan',
  'flexible_daily',
  'explore_interests',
]);

export interface PersonaLifeExtension {
  city: string;
  occupation: string;
  personality: string;
  values: string[];
  interests: string[];
  hobbies: string[];
  strengths: string[];
  flaws: string[];
  lifestyleHabits: string[];
  spendingHabits: string;
  socialHabits: string;
  expressionStyle: string;
  longTermGoals: string[];
  currentGoal: string;
  tabooZones: string[];
  disclosureText: string;
  companionSummary?: string;
}

export const PersonaLifeExtensionSchema = z.object({
  city: z.string().max(60).default(''),
  occupation: z.string().max(80).default(''),
  personality: z.string().max(240).default(''),
  values: z.array(z.string().max(80)).max(10).default([]),
  interests: z.array(z.string().max(60)).max(15).default([]),
  hobbies: z.array(z.string().max(60)).max(15).default([]),
  strengths: z.array(z.string().max(80)).max(10).default([]),
  flaws: z.array(z.string().max(80)).max(10).default([]),
  lifestyleHabits: z.array(z.string().max(100)).max(12).default([]),
  spendingHabits: z.string().max(160).default(''),
  socialHabits: z.string().max(160).default(''),
  expressionStyle: z.string().max(200).default(''),
  longTermGoals: z.array(z.string().max(120)).max(8).default([]),
  currentGoal: z.string().max(160).default(''),
  tabooZones: z.array(z.string().max(80)).max(15).default([]),
  disclosureText: z.string().max(160).default('本内容由虚拟数字人 AI 创作，属虚构生活企划'),
  companionSummary: z.string().max(160).optional(),
});

export interface OperationBudgetConfig {
  perPostUnits: number;
  dailyUnits: number;
  monthlyUnits: number;
}

export const OperationBudgetConfigSchema = z.object({
  perPostUnits: z.number().int().min(0).max(10_000),
  dailyUnits: z.number().int().min(0).max(50_000),
  monthlyUnits: z.number().int().min(0).max(500_000),
});

export interface OperationProfileRecord {
  personaId: string;
  ownerUserId: string;
  revision: number;
  enabled: boolean;
  autonomyMode: AutonomyMode;
  timezone: string;
  wakeTimeLocal: string;
  postsPerWeek: number;
  maxPostsPerDay: number;
  restWeekdays: number[];
  budget: OperationBudgetConfig;
  allowAutoReshoot: boolean;
  maxReshootPerShot: number;
  primaryPlatformId: string;
  personaExtension: PersonaLifeExtension;
  lockedFields: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OperationActivationValidation {
  valid: boolean;
  missingFields: Array<{
    field: string;
    message: string;
    remediation: string;
  }>;
}

export interface OperationPreviewDay {
  dayIndex: number;
  localDate: string;
  weekday: number;
  weekdayLabel: string;
  isRestDay: boolean;
  plannedCreation: boolean;
  focusPillar?: string;
  summary: string;
  estimatedMinUnits: number;
  estimatedMaxUnits: number;
}

export interface OperationPreviewResult {
  personaId: string;
  profileRevision: number;
  timezone: string;
  startDate: string;
  days: OperationPreviewDay[];
  plannedPostCount: number;
  estimatedWeeklyMinUnits: number;
  estimatedWeeklyMaxUnits: number;
  budgetCheck: {
    withinMonthlyLimit: boolean;
    withinDailyLimit: boolean;
    warnings: string[];
  };
}

export type OperationRunStatus =
  | 'planned'
  | 'running'
  | 'pausing'
  | 'paused'
  | 'cancelled'
  | 'completed';

export interface OperationRunRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  profileRevision: number;
  profileSnapshot: OperationProfileRecord;
  status: OperationRunStatus;
  startLocalDate: string;
  endLocalDate: string;
  timezone: string;
  nextRunAt: string | null;
  randomSeed: number;
  lastHeartbeatAt: string | null;
  pauseReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type OperationJobStep =
  | 'wake_tick'
  | 'plan_day_life'
  | 'plan_content_topic'
  | 'plan_photography'
  | 'execute_shoot'
  | 'wait_qa_and_curate'
  | 'reshoot_shot'
  | 'generate_post_work'
  | 'review_check'
  | 'update_memory'
  | 'catchup_life_summary';

export type OperationJobStatus =
  | 'queued'
  | 'running'
  | 'reconciling'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface OperationJobRecord {
  id: string;
  runId: string;
  ownerUserId: string;
  personaId: string;
  localDate: string;
  step: OperationJobStep;
  planRevision: number;
  shotId: string;
  variant: number;
  dedupeKey: string;
  status: OperationJobStatus;
  leaseOwner: string | null;
  leaseVersion: number;
  leaseUntil: string | null;
  attempt: number;
  maxAttempts: number;
  nextRunAt: string;
  payload: Record<string, unknown>;
  resultRef: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
  providerRequestId: string | null;
  providerTaskId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CostReservationStatus = 'reserved' | 'settled' | 'released' | 'reconciling';

export interface CostReservationRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  jobId: string | null;
  postKey: string | null;
  operationKey: string;
  billingPeriodMonth: string;
  billingPeriodDate: string;
  reservedUnits: number;
  actualUnits: number | null;
  billingRef: string | null;
  status: CostReservationStatus;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetSummary {
  personaId: string;
  localDate: string;
  localMonth: string;
  limits: OperationBudgetConfig;
  dailySettled: number;
  dailyReserved: number;
  dailyRemaining: number;
  monthlySettled: number;
  monthlyReserved: number;
  monthlyRemaining: number;
  accountCreditsRemaining: number;
  reconcilingCount: number;
}

export interface OperationGlobalState {
  emergencyStop: boolean;
  reason: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

// ==================== Stage 1: Memory, Life, Content Plan ====================

export type OperationMemoryKind =
  | 'identity'
  | 'experience'
  | 'relationship'
  | 'item'
  | 'place'
  | 'operation'
  | 'unfinished_promise'
  | 'user_intervention';

export type OperationMemoryFactClass =
  | 'locked_setting'
  | 'fictional_story'
  | 'verified_fact'
  | 'operation_observation';

export type OperationMemoryVisibility = 'private' | 'public';

export interface OperationMemoryRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  kind: OperationMemoryKind;
  factClass: OperationMemoryFactClass;
  title: string;
  content: string;
  sourceType: string;
  sourceId: string | null;
  eventDate: string | null;
  participants: string[];
  items: string[];
  places: string[];
  tags: string[];
  validFrom: string | null;
  validTo: string | null;
  visibility: OperationMemoryVisibility;
  isLocked: boolean;
  supersedesId: string | null;
  supersededById: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LifeEventState = 'planned' | 'completed' | 'cancelled' | 'skipped';

export interface OperationDailyStateRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  localDate: string;
  mood: string;
  energy: number;
  weather: string;
  statusSummary: string;
  isRestDay: boolean;
  restReason: string | null;
  activeGoal: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface OperationLifeEventRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  localDate: string;
  startTime: string;
  endTime: string;
  title: string;
  category: string;
  location: string;
  participants: string[];
  props: string[];
  actionSummary: string;
  moodImpact: number;
  energyImpact: number;
  state: LifeEventState;
  dependsOnEventId: string | null;
  arcId: string | null;
  arcTitle: string | null;
  isLocked: boolean;
  isRandomEvent: boolean;
  randomTrigger: string | null;
  outcome: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export type ContentLayoutMode = 'life_album' | 'knowledge_card';

export interface TopicScoreBreakdown {
  personaFit: number;
  audienceValue: number;
  storyContinuity: number;
  visualDiversity: number;
  budgetEfficiency: number;
  total: number;
}

export interface ContentTopicCandidate {
  candidateKey: string;
  eventId: string;
  pillar: string;
  angle: string;
  title: string;
  cameraSignature: string;
  layoutMode: ContentLayoutMode;
  rationale: string;
  scores: TopicScoreBreakdown;
  riskFlags: string[];
  rejectedReason?: string;
}

export type ContentPlanStatus = 'planned' | 'selected' | 'skipped' | 'produced' | 'superseded';

export interface OperationContentPlanRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  localDate: string;
  eventId: string | null;
  revision: number;
  status: ContentPlanStatus;
  platformId: string;
  pillar: string;
  angle: string;
  title: string;
  layoutMode: ContentLayoutMode;
  seriesId: string | null;
  selectedReason: string | null;
  skipReason: string | null;
  scoreBreakdown: TopicScoreBreakdown | null;
  candidates: ContentTopicCandidate[];
  cameraSignature: string;
  estimatedUnits: number;
  createdAt: string;
  updatedAt: string;
}

export interface OperationCalendarDay {
  localDate: string;
  dailyState: OperationDailyStateRecord | null;
  events: OperationLifeEventRecord[];
  contentPlans: OperationContentPlanRecord[];
  jobs: OperationJobRecord[];
}

// ==================== Stage 2: Photography, Curation, Grounded Post ====================

export type PhotographyMethodId =
  | 'front_selfie'
  | 'mirror_selfie'
  | 'full_body_mirror_selfie'
  | 'rear_timer_selfie'
  | 'phone_stand_shot'
  | 'friend_candid'
  | 'natural_candid'
  | 'distant_street'
  | 'back_view'
  | 'first_person_pov'
  | 'hand_pov'
  | 'detail_closeup'
  | 'food_photo'
  | 'still_life'
  | 'empty_environment'
  | 'pet_photo'
  | 'fixed_camera'
  | 'life_fragment'
  | 'video_frame_style'
  | 'group_photo';

export type PhotoStyleTag = 'natural' | 'film' | 'video_frame' | 'polaroid';

export type ShotNarrativeRole = 'opening' | 'process' | 'detail' | 'climax' | 'closing';

export interface PhotographyMethodSpec {
  id: PhotographyMethodId;
  label: string;
  category: 'selfie' | 'third_person' | 'pov' | 'no_person' | 'atmospheric';
  defaultRequiresPerson: boolean;
  defaultRequiresFaceLock: boolean;
  requiresCompanion: boolean;
  requiresSupportDevice: boolean;
  description: string;
}

export interface OperationShotPlanRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  planId: string;
  shootId: string | null;
  shotIndex: number;
  shotId: string;
  methodId: PhotographyMethodId;
  photoStyle: PhotoStyleTag;
  shotTitle: string;
  cameraOwner: 'self' | 'friend' | 'tripod' | 'fixed' | 'none';
  device: string;
  distance: string;
  angle: string;
  framing: string;
  action: string;
  expression: string;
  outfit: string;
  location: string;
  lighting: string;
  subject: string;
  requiresPerson: boolean;
  requiresFaceLock: boolean;
  assetIds: string[];
  narrativeRole: ShotNarrativeRole;
  required: boolean;
  sceneDetail: string;
  reshootCount: number;
  status: 'planned' | 'generated' | 'selected' | 'failed' | 'reshot';
  candidateId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CurationRejectedCandidate {
  candidateId: string;
  shotId?: string;
  reason: string;
}

export interface OperationCurationRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  planId: string;
  shootId: string;
  selectedCandidateIds: string[];
  coverCandidateId: string | null;
  rejectedCandidates: CurationRejectedCandidate[];
  missingRequiredShotIds: string[];
  needsHumanReview: boolean;
  reviewReason: string | null;
  rationaleSummary: string;
  createdAt: string;
}

// ==================== Stage 3: Works, Revisions, Reviews, Export & Report ====================

export type OperationWorkStatus =
  | 'draft'
  | 'qa_checking'
  | 'pending_review'
  | 'approved'
  | 'exported'
  | 'discarded';

export type ReviewIssueLevel = 'must_fix' | 'needs_confirm' | 'suggestion';

export interface WorkReviewIssue {
  level: ReviewIssueLevel;
  category: 'disclosure' | 'authorization' | 'factual_grounding' | 'compliance' | 'quality';
  location: string;
  message: string;
  fixAction: string;
}

export interface WorkRevisionSlideSnapshot {
  index: number;
  candidateId: string;
  shotId?: string;
  methodId?: PhotographyMethodId;
  imageUrl: string;
  caption: string;
  overlayTemplate: string;
}

export interface WorkRevisionSnapshot {
  title: string;
  titleOptions: string[];
  body: string;
  hashtags: string[];
  spokenScript: string;
  disclosureText: string;
  layoutMode: ContentLayoutMode;
  authorizationOk: boolean;
  authorizationNote?: string;
  slides: WorkRevisionSlideSnapshot[];
  factSources: Array<{ type: string; id: string; summary: string }>;
  selectionRationale: string;
}

export interface OperationWorkRevisionRecord {
  id: string;
  workId: string;
  revision: number;
  contentHash: string;
  orderedCandidateIds: string[];
  snapshot: WorkRevisionSnapshot;
  issues: WorkReviewIssue[];
  changeNote: string;
  createdAt: string;
}

export interface OperationReviewLogRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  workId: string;
  workRevision: number;
  actor: string;
  decision: 'approve' | 'reject_shot' | 'request_edit' | 'discard' | 'export';
  reason: string;
  targetShotId: string | null;
  issues: WorkReviewIssue[];
  createdAt: string;
}

export interface OperationWorkRecord {
  id: string;
  ownerUserId: string;
  personaId: string;
  runId: string | null;
  planId: string;
  eventId: string | null;
  shootId: string;
  postId: string;
  localDate: string;
  platformId: string;
  status: OperationWorkStatus;
  latestRevision: number;
  approvedRevision: number | null;
  approvedContentHash: string | null;
  exportedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerifiedWorkExportManifest {
  workId: string;
  revision: number;
  contentHash: string;
  platformId: string;
  title: string;
  body: string;
  hashtags: string[];
  spokenScript: string;
  disclosureText: string;
  copyText: string;
  files: Array<{
    filename: string;
    index: number;
    candidateId: string;
    imageUrl: string;
    caption: string;
  }>;
  declarationChecklist: string[];
  exportedAt: string;
}
