import type { NodeStatus } from '@/store/status-colors'
export interface UserProfile {
  id: string
  email: string
  firstName: string
  lastName: string
  company?: string
  role: string
  createdAt: Date
  updatedAt: Date
}

export interface RegisterPayload {
  firstName: string
  lastName: string
  company?: string
  email: string
  password: string
  // confirmPassword: string
  // role?: 'USER' | 'ADMIN'
}

export interface LoginPayload {
  email: string
  password: string
}

export interface UpdateProfilePayload {
  firstName?: string
  lastName?: string
  company?: string
}

export interface ModelLog {
  level: 'info' | 'warn' | 'error'
  message: string
  timestamp: string
}

export interface ModelEditHistoryEntry {
  by: string
  at: string
  fields: string[]
}

export interface AIModel {
  id: string
  workspaceId: string
  name: string
  data: {
    deployStatus: 'stopped' | 'running' | 'error' | 'initializing'
    /** MODEL-SERVE-001-T19. The setting the operator owns, separate from
     *  `deployStatus` (derived from it) — a Start/Stop control must bind to
     *  THIS, never to `deployStatus`, or an enabled-but-failing model has no
     *  way to offer Stop. See apps/backend/src/lib/deploy-status.ts's
     *  `DeployState`. */
    enabled: boolean
    prodStatus: 'normal' | 'warning' | 'alert' | 'offline' | 'frozen'
    /**
     * MODEL-SERVE-001-T23. The most recent FAILED InferenceWindow's own
     * reason, already URL-redacted server-side, derived onto every LIST
     * payload by `deriveDeployStatuses`/`overlayDeployStatus` (see
     * apps/backend/src/lib/deploy-status.ts's `DeployState.lastFailure`).
     *
     * This is the REAL deploy-failure source. Distinct from `statusDetail`
     * below, which is a manually operator-typed note explaining a `frozen`
     * prodStatus — not a failure cause. Absent whenever the model's recent
     * terminal windows hold no FAILED row, and on any payload older than
     * this field.
     */
    lastFailure?: { reason: string | null; at: string } | null
    /**
     * MODEL-SERVE-001-T30. The MONITORING axis, carried onto every LIST
     * payload by `deriveDeployStatuses`/`overlayDeployStatus` alongside
     * `deployStatus` — so the Alerts page stays a pure function over the
     * models list instead of N per-model status requests.
     *
     * LIVENESS ONLY on this path, and that is not a temporary gap:
     * `deriveDeployStatuses` hardcodes `driftMonitor: false`,
     * `driftStatus: null`, `missingPct: null` and `frozenColumns: []`
     * (apps/backend/src/lib/deploy-status.ts:318-346), because drift needs a
     * per-model baseline read and frozen needs a per-window `featureStats`
     * select — the exact per-model cost the batched derivation exists to
     * avoid. Only `consecutiveFailures`, `staleness` and `hasEverSucceeded`
     * carry real signal here.
     *
     * CONSEQUENCE, and the whole reason this doc comment is long: `OFF` here
     * means "no fault, no claim" — NEVER "healthy". Do not render it as a
     * drift verdict, and do not treat its absence as a clean bill of health.
     * The detail page's own `getStatus` read is what makes a drift claim.
     *
     * Optional because any payload older than T26 simply does not carry it.
     */
    monitoring?: {
      status:
        | 'OFF'
        | 'UNKNOWN'
        | 'OK'
        | 'WARN'
        | 'CRITICAL'
        | 'ALERT'
        | 'FROZEN'
      reason:
        | 'SOURCE_UNREACHABLE'
        | 'STALE'
        | 'NO_PREDICTIONS'
        | 'BAD_DATA'
        | 'SENSOR_FROZEN'
        | 'DRIFT_CRITICAL'
        | 'DRIFT_WARN'
        /** MODEL-SERVE-012. The output-error codes — see the same union in
         *  `services/inference-window.ts` for why they are not DRIFT_*. */
        | 'RESIDUAL_SD_CRITICAL'
        | 'RESIDUAL_SD_WARN'
        | null
      frozenColumns: string[]
      /** MODEL-SERVE-009-T03. SINCE WHEN each badged column last changed —
       *  evidence beside the badge, never a second detector.
       *  MODEL-SERVE-001-T29 still decides WHICH columns are frozen. A
       *  badged column with no entry here is UNKNOWN duration (no per-tag
       *  row yet), which must not render as "just changed": T27's rule is
       *  that UNKNOWN never folds into a confident value. Optional so a
       *  backend that predates this field does not make the whole health
       *  object fail to parse. */
      frozenSince?: Array<{
        column: string
        lastChangedAt: string | null
        flatMinutes: number | null
      }>
    } | null
    statusDetail?: string
    deployedBy?: string
    deployedAt?: string
    lastEditedBy?: string
    lastEditedAt?: string
    lastEditedFields?: string[]
    editHistory: ModelEditHistoryEntry[]
    logs: ModelLog[]
    /** Wizard data-source/tags/processing config (Model.data.config). */
    config?: import('@/lib/model-config').ModelConfig
  } | null
  nodesId: string | null
  datasetId: string | null
  createdAt: string
  updatedAt: string
  nodes: {
    id: string
    data: Record<string, unknown>
    planId: string
    plan: { id: string; name: string } | null
  } | null
}

export interface WorkspacePlant {
  id: string
  workspaceId: string
  name: string
  icon?: string
  color?: string
  description?: string
  nodeCount?: number
  /** MODEL-SERVE-024-D05: ALARM nodes only (it counted every non-normal node
   * before). Warning/offline nodes are in the two fields below. */
  alarmCount?: number
  warningCount?: number
  offlineCount?: number
  status?: 'normal' | 'warning' | 'alarm' | 'offline'
  createdAt: string
  updatedAt: string
}

export interface Workspace {
  id: string
  ownerId: string
  name: string
  description?: string
  icon?: string
  color?: string
  thumbnailUrl?: string
  /** MODEL-SERVE-035. Admin-set caps; null = no limit. Optional because not
   *  every workspace endpoint selects them. */
  maxModels?: number | null
  maxMembers?: number | null
  createdAt: string
  updatedAt: string
  _count: {
    members: number
    models: number
    plans?: number
    datasets?: number
  }
  /**
   * Relation counts from the workspace list payload. `null`/`undefined` means
   * the payload did not supply the count — render it as unknown, never as 0.
   */
  modelsCount?: number | null
  plantsCount?: number | null
  datasetsCount?: number | null
  nodeCount?: number
  /** MODEL-SERVE-024-D05: ALARM nodes only (it counted every non-normal node
   * before). Warning/offline nodes are in the two fields below. */
  alarmCount?: number
  warningCount?: number
  offlineCount?: number
  /**
   * Operating state, derived server-side by `deriveNodeSummary`. REQUIRED: an
   * absent status is read as `abnormal` by `toBinaryStatus`, which would paint
   * a false alarm. Every path that puts a Workspace into `workspacesAtom` must
   * supply it — see services/workspace.ts:createWorkspace.
   */
  status: NodeStatus
}

export interface WorkspaceIconProps {
  iconId: string
  colorId: string
}

export interface CreateWorkspaceInput {
  name: string
  icon?: string
  color?: string
}

export interface UpdateWorkspacePayload {
  name?: string
  icon?: string
  color?: string
  role?: WorkspaceRole
  description?: string | null
}

export interface WorkspaceModel {
  id: string
  workspaceId: string
  name: string
  data: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export interface WorkspaceDetail {
  id: string
  name: string
  icon: string
  color: string
  description: string | null
  /** MODEL-SERVE-035. Read-only for members; null = no limit. These are the
   *  admin overrides only — `quota` is what actually applies. */
  maxModels?: number | null
  maxMembers?: number | null
  /** MODEL-SERVE-040. Usage against the EFFECTIVE cap (admin override, else
   *  the owner's subscription plan), with where each cap came from. */
  quota?: WorkspaceQuota
  /** MODEL-SERVE-040. The workspace owner's name (never the e-mail). */
  owner?: { firstName: string | null; lastName: string | null } | null
  createdAt: string
  updatedAt: string
  _count: { members: number; models: number }
}

/** MODEL-SERVE-040. Where a cap comes from. */
export type QuotaSource = 'admin' | 'plan' | 'none'

export interface WorkspaceQuotaItem extends WorkspaceLimitUsage {
  source: QuotaSource
}

export interface WorkspaceQuota {
  models: WorkspaceQuotaItem
  members: WorkspaceQuotaItem
}

/** MODEL-SERVE-041. Workspaces the caller owns against their plan's cap. */
export interface MyWorkspaceQuota {
  workspaces: WorkspaceQuotaItem
}

/** MODEL-SERVE-040. What the owner's plan alone gives (null = no limit). */
export interface PlanQuotaValues {
  maxModels: number | null
  maxMembers: number | null
}

export interface AdminWorkspaceDetail {
  id: string
  name: string
  icon: string
  color: string
  description: string | null
  /** MODEL-SERVE-035. null = no limit. Admin overrides only. */
  maxModels: number | null
  maxMembers: number | null
  /** MODEL-SERVE-040. */
  quota?: WorkspaceQuota
  planQuota?: PlanQuotaValues
  createdAt: string
  updatedAt: string
  _count: { members: number; models: number }
  members: WorkspaceMember[]
}

/** MODEL-SERVE-035. One cap's state, as the admin limits route reports it. */
export interface WorkspaceLimitUsage {
  current: number
  limit: number | null
  full: boolean
  over: boolean
}

export interface WorkspaceLimits {
  maxModels: number | null
  maxMembers: number | null
  usage: { models: WorkspaceQuotaItem; members: WorkspaceQuotaItem }
  /** MODEL-SERVE-040. What the owner's plan alone gives. */
  planQuota?: PlanQuotaValues
}

export type AuthAction = 'LOGIN' | 'LOGOUT'

export interface ActivityLog {
  id: string
  userId: string
  action: AuthAction
  ipAddress: string | null
  userAgent: string | null
  createdAt: string
  user: { id: string; firstName: string; lastName: string; email: string }
}

/** A user's place in one workspace: membership and 7 days of work there. */
export interface UserWorkspace {
  id: string
  name: string
  icon: string
  color: string
  /** Null: worked there without being a member (an admin, a removed member). */
  role: 'OWNER' | 'STAFF' | 'VIEWER' | null
  /** Actions in this workspace's activity log over the last 7 days. */
  actions7d: number
  lastActionAt: string | null
}

export interface UserActivityStats {
  id: string
  firstName: string
  lastName: string
  email: string
  role: string
  createdAt: string
  logins7d: number
  /** Active workspaces first (most actions), then by name. */
  workspaces: UserWorkspace[]
}

/** Platform totals for the Activity Log page, last 7 days. */
export interface ActivitySummary {
  signedInUsers7d: number
  logins7d: number
  activeUsers7d: number
  activeWorkspaces7d: number
  actions7d: number
  /** The busiest workspaces, most actions first. */
  workspaces: {
    id: string
    name: string
    icon: string
    color: string
    activeUsers: number
    actions7d: number
    lastActionAt: string | null
  }[]
}

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  limit: number
}

export type UserRole = 'USER' | 'ADMIN'

export interface PlanInfo {
  id: string
  name: string
  price: number | null
  maxWorkspaces: number
  /** MODEL-SERVE-040. Per-workspace quota; null = no limit. */
  maxModelsPerWorkspace?: number | null
  maxMembersPerWorkspace?: number | null
  durationMonths: number
}

export type SubscriptionStatus = 'ACTIVE' | 'EXPIRED' | 'CANCELED' | 'TRIALING'

export interface SubscriptionInfo {
  id: string
  status: SubscriptionStatus
  startDate: string
  endDate: string
  plan: PlanInfo
}

export interface AdminUser {
  id: string
  email: string
  firstName: string | null
  lastName: string | null
  company: string | null
  role: UserRole
  createdAt: string
  blockedAt: string | null
  deletedAt: string | null
  _count: { workspaces: number }
  /** One entry: the current plan, or the latest that ended. None if never. */
  subscriptions: AdminUserPlan[]
}

/** A user's plan with its period (the admin Users page). */
export interface AdminUserPlan {
  status: 'ACTIVE' | 'TRIALING' | 'EXPIRED'
  startDate: string
  endDate: string
  plan: { id: string; name: string }
}

/** Platform plan totals for the Users page header. */
export interface UsersSummary {
  totalUsers: number
  /** Paid plans still running (FREE never expires, so it is not counted). */
  paidRunning: number
  /** Of those, ending within 30 days. */
  endingSoon: number
  /** People whose paid plan ended and who have not renewed. */
  expired: number
}

export type WorkspaceRole = 'OWNER' | 'VIEWER' | 'STAFF'

/** Read-only feature grants an OWNER can give a VIEWER (OWNER and STAFF
 *  already have both). */
export type ReadGrant = 'MONITORING_VIEW' | 'NOTIFICATIONS_VIEW'

/** MODEL-SERVE-034. Member-management grants an OWNER can give a STAFF. */
export type StaffGrant = 'MEMBER_ROLE_ASSIGN' | 'MEMBER_INVITE'

/** Stored per role: read grants on a VIEWER, staff grants on a STAFF,
 *  nothing on an OWNER. */
export type WorkspacePermission = ReadGrant | StaffGrant

export interface WorkspaceMember {
  id: string
  userId: string
  role: WorkspaceRole
  permissions: WorkspacePermission[]
  createdAt: string
  user: {
    id: string
    firstName: string | null
    lastName: string | null
    email: string
  }
}

// MODEL-SERVE-022. Wire shapes match the backend's own literals
// (apps/backend/src/lib/notification-events.ts, prisma schema enums) —
// keep in sync rather than widening to `string`.
export type NotificationChannelKind = 'TEAMS_WORKFLOW' | 'EMAIL'
export type NotificationSeverity = 'INFO' | 'WARNING' | 'CRITICAL'
export type NotificationDeliveryStatus =
  | 'PENDING'
  | 'SENDING'
  | 'SENT'
  | 'FAILED'
export type NotificationAxis = 'DEPLOY' | 'MONITORING'

export interface NotificationChannel {
  id: string
  kind: NotificationChannelKind
  name: string
  enabled: boolean
  minSeverity: NotificationSeverity
  events: string[]
  cooldownMinutes: number
  /** MODEL-SERVE-022-D-FOCUS. Models this channel sends for (allow-list). */
  focusModelIds: string[]
  recipientUserIds: string[]
  /** The stored Teams URL is never returned in full after save — only
   *  whether one is configured (TEAMS_WORKFLOW channels only). */
  hasTarget: boolean
}

export interface NotificationDelivery {
  id: string
  channelId: string
  modelId: string | null
  axis: NotificationAxis | null
  event: string
  severity: NotificationSeverity
  status: NotificationDeliveryStatus
  attempts: number
  lastError: string | null
  sentAt: string | null
  createdAt: string
  payload: { title: string; bodyText: string; modelUrl: string }
}

// MODEL-SERVE-022-T07/T08. One row from the navbar bell's feed
// (GET authorized/notifications) — the SAME NotificationEvent row Teams/
// e-mail deliveries reference (D10), never a client-side derivation.
export interface NotificationEventItem {
  id: string
  modelId: string
  modelName: string
  axis: NotificationAxis | null
  kind: string
  severity: NotificationSeverity
  /** The five-word vocabulary (normal/warning/alert/offline/frozen),
   *  server-computed (D09) — null for a discrete event with no axis
   *  reading. */
  fromStatus: string | null
  toStatus: string | null
  /** Raw HealthReason code — label it client-side via the SHARED
   *  HEALTH_REASON_LABEL map (lib/health-status-style.ts), never a second
   *  copy (D02). */
  reason: string | null
  createdAt: string
  unread: boolean
  /**
   * MODEL-SERVE-039. What the e-mail / Teams alert for this event said,
   * read back from its stored message so the bell uses the same wording.
   * Optional and nullable: a server that predates them, or an event whose
   * payload carries no body, sends nothing and the bell falls back to
   * `modelName` + `notificationEventDetail`.
   */
  title?: string | null
  /** Plain-sentence headline ("TS-101 is critical"), worded server-side
   *  (`apps/backend/src/lib/notification-headline.ts`) — the same words the
   *  Teams / e-mail alert uses. */
  headline?: string | null
  /** "What to do next" for events that need someone to act; null otherwise. */
  hint?: string | null
  /** MODEL-HEALTH-V2. Someone owns or silenced this model's open problem
   *  (acknowledged, shelved, plant maintenance) — the bell lists it under
   *  Activity with that label instead of under Needs attention. */
  handled?: {
    kind: 'ack' | 'shelved' | 'maintenance'
    by: string | null
    until: string | null
  } | null
  workspaceName?: string | null
  detailText?: string | null
  reasonText?: string | null
  frozenText?: string | null
  /** The alert's own "22 Oct 2026 01:29 UTC". */
  alertTimestamp?: string | null
}

export interface AdminWorkspaceOwner {
  id: string
  firstName: string | null
  lastName: string | null
  email: string
}

export interface AdminWorkspace {
  id: string
  name: string
  color: string
  icon: string
  createdAt: string
  updatedAt: string
  owner: AdminWorkspaceOwner
  _count: { models: number }
  /** Counts and the equipment roll-up ride the admin list. Optional only so
   *  a client that outruns the backend renders "—", never a fake 0. */
  modelsCount?: number
  plantsCount?: number
  datasetsCount?: number
  nodeCount?: number
  alarmCount?: number
  warningCount?: number
  offlineCount?: number
  status?: 'normal' | 'warning' | 'alarm' | 'offline'
}

/** `GET /admin/workspace/summary` — the whole platform, never one page. */
export interface AdminWorkspaceSummary {
  total: number
  models: number
  /** How many workspaces are in alarm; `attention` lists only the worst few. */
  attentionTotal: number
  /** Workspaces whose equipment is in ALARM, worst first, capped. Equipment
   *  only: the admin API does not know model-level status. */
  attention: {
    id: string
    name: string
    owner: AdminWorkspaceOwner
    status: 'alarm'
    alarmCount: number
    warningCount: number
    offlineCount: number
  }[]
}
