import { fetchClient } from '@/lib/fetcher'
import type { DataSourceHealthRow } from '@/lib/data-source-health'
import type {
  SavedDataSource,
  DataSourceConfig,
  DataSourceKind,
} from '@/lib/mock-data-sources'

export interface CreateDataSourceInput {
  name: string
  type: string
  host: string
  username: string
  password: string
  dbName: string
  config?: DataSourceConfig
  /** null = private to the creator. */
  workspaceId?: string | null
}

export interface ResolvedTagItem {
  tagName: string
  exists: boolean
  /**
   * The name as PI stores it — differs from `tagName` only in case. Null when
   * the tag doesn't exist. Used as the map key so a tag typed in a different
   * case doesn't become two separate entries.
   */
  actualName: string | null
  description: string | null
  unit: string | null
  pointType: string | null
  value: number | string | null
  isGood: boolean | null
  questionable: boolean | null
  substituted: boolean | null
  timestamp: string | null
}

export interface TagResolveResponse {
  count: number
  found: number
  tags: ResolvedTagItem[]
}

interface ApiResponse<T> {
  data: T
  statusCode: number
  message: string
  type: string
}

export interface ConnectionTestResult {
  ok: boolean
  message: string
}

/** Current (snapshot) value + quality for one PI tag. */
export interface TagCurrent {
  tag_name: string
  value: number | string | null
  timestamp: string | null
  isGood: boolean | null
  questionable: boolean | null
  substituted: boolean | null
}

export interface TagCurrentResponse {
  tags: TagCurrent[]
}

/** Enriched PI tag metadata (no archive read) — mirrors Python TagItem. */
export interface TagMetaItem {
  tag_name: string
  description: string | null
  value: number | string | null
  unit: string | null
  point_type: string | null
  isGood: boolean | null
  questionable: boolean | null
  substituted: boolean | null
  timestamp: string | null
}

export interface TagMetadataResponse {
  total: number
  tags: TagMetaItem[]
  hasNext: boolean
}

/** Ad-hoc connection details for testing a source before it is saved. */
export interface AdHocSourceInput {
  type: DataSourceKind
  host: string
  username: string
  password: string
  dbName: string
  config?: DataSourceConfig
}

/** One model that depends on a tag. */
export interface ImpactModelRef {
  id: string
  name: string
  workspaceName: string
}

export interface ImpactTag {
  tag: string
  /** Fetch this tag every window: a failure hits them now. */
  running: ImpactModelRef[]
  /** Trained from this source but not running from it: hit at deploy/retrain. */
  trainedOn: ImpactModelRef[]
  /** Models in workspaces the viewer is not in: counted, never named. */
  hiddenRunning: number
  hiddenTrainedOn: number
  /** Running models whose own monitoring reports this tag frozen now. */
  frozenIn: ImpactModelRef[]
}

export interface DataSourceImpact {
  source: { id: string; name: string; type: string }
  tags: ImpactTag[]
  runningWithoutTags: ImpactModelRef[]
  hiddenRunningWithoutTags: number
  totals: { tags: number; runningModels: number; trainedOnModels: number }
}

export type PiTagStatus = 'Good' | 'Questionable' | 'Bad' | 'UNKNOWN'

export interface TagCheck {
  tag: string
  status: PiTagStatus
  reason?: string
  value: number | string | null
  timestamp: string | null
  /** Good by PI's flag but not updated for several intervals. */
  stale: boolean
}

export interface DataSourceCheck {
  checkedAt: string
  staleAfterMinutes: number
  /** More tags than one check reads: only the most exposed were checked. */
  truncated: boolean
  tags: TagCheck[]
}

export const dataSourceService = {
  list: (): Promise<ApiResponse<SavedDataSource[]>> =>
    fetchClient('/api/v1/authorized/data-source', { method: 'GET' }),

  /** Connection health of the sources shared with the user's workspaces. */
  health: (): Promise<ApiResponse<DataSourceHealthRow[]>> =>
    fetchClient('/api/v1/authorized/data-source/health', { method: 'GET' }),

  /** The source's tags and the models that depend on each. */
  impact: (id: string): Promise<ApiResponse<DataSourceImpact>> =>
    fetchClient(
      `/api/v1/authorized/data-source/${encodeURIComponent(id)}/impact`,
      { method: 'GET' },
    ),

  /** Read PI's current quality and time for the source's tags, now. */
  checkImpact: (id: string): Promise<ApiResponse<DataSourceCheck>> =>
    fetchClient(
      `/api/v1/authorized/data-source/${encodeURIComponent(id)}/impact/check`,
      { method: 'POST' },
    ),

  create: (
    body: CreateDataSourceInput,
  ): Promise<ApiResponse<SavedDataSource>> =>
    fetchClient('/api/v1/authorized/data-source', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /**
   * Create a CSV source from a file. Multipart, and the text fields go BEFORE
   * the file: the server only sees the fields that arrive ahead of it.
   */
  createCsv: (input: {
    name: string
    workspaceId: string | null
    timestampColumn?: string
    file: File
  }): Promise<ApiResponse<SavedDataSource>> => {
    const form = new FormData()
    form.append('name', input.name)
    if (input.workspaceId) form.append('workspaceId', input.workspaceId)
    if (input.timestampColumn) {
      form.append('timestampColumn', input.timestampColumn)
    }
    form.append('file', input.file)
    return fetchClient('/api/v1/authorized/data-source/csv', {
      method: 'POST',
      body: form,
    })
  },

  /** Replace a CSV source's file (also gives an old file-less one its first). */
  replaceCsv: (
    id: string,
    input: { timestampColumn?: string; file: File },
  ): Promise<ApiResponse<SavedDataSource>> => {
    const form = new FormData()
    if (input.timestampColumn) {
      form.append('timestampColumn', input.timestampColumn)
    }
    form.append('file', input.file)
    return fetchClient(
      `/api/v1/authorized/data-source/${encodeURIComponent(id)}/csv`,
      { method: 'PUT', body: form },
    )
  },

  update: (
    id: string,
    body: Partial<CreateDataSourceInput>,
  ): Promise<ApiResponse<SavedDataSource>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  delete: (id: string): Promise<ApiResponse<null>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}`, { method: 'DELETE' }),

  /** Test a saved source's live connection. */
  testConnection: (id: string): Promise<ApiResponse<ConnectionTestResult>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}/test-connection`, {
      method: 'POST',
    }),

  /** Test connection details before the source is saved. */
  testAdHoc: (
    body: AdHocSourceInput,
  ): Promise<ApiResponse<ConnectionTestResult>> =>
    fetchClient('/api/v1/authorized/data-source/test-connection', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** Fetch raw rows from a saved source. `T` is the connector's response shape
   * (e.g. PI DataFetchResponse). Params are the connect-endpoint fetch DTO. */
  fetchData: <T>(
    id: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ApiResponse<T>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}/fetch`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),

  /** Current (snapshot) values + quality for selected PI tags (no archive read). */
  tagsCurrent: (
    id: string,
    tagList: string[],
    batchSize?: number,
  ): Promise<ApiResponse<TagCurrentResponse>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}/tags/current`, {
      method: 'POST',
      body: JSON.stringify({ tagList, ...(batchSize ? { batchSize } : {}) }),
    }),

  resolveTags: (
    id: string,
    tagNames: string[],
    opts?: { signal?: AbortSignal },
  ): Promise<ApiResponse<TagResolveResponse>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}/tags/resolve`, {
      method: 'POST',
      body: JSON.stringify({ tagNames }),
      signal: opts?.signal,
    }),

  /** Browse tag metadata for a source (PI tag search) — metadata only, no archive. */
  metadata: (
    id: string,
    params?: {
      nameFilter?: string
      page?: number
      pageSize?: number
      table?: string
    },
    cancel?: { signal: AbortSignal },
  ): Promise<ApiResponse<TagMetadataResponse>> =>
    fetchClient(`/api/v1/authorized/data-source/${id}/metadata`, {
      method: 'POST',
      body: JSON.stringify(params ?? {}),
      signal: cancel?.signal,
    }),
}
