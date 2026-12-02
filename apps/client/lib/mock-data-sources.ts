export type DataSourceKind = 'aveva' | 'sql' | 'csv' | 'api'

/**
 * Non-secret, type-specific connection fields. Persisted as DataSource.config
 * (JSON) on the backend; the secret (password / token / api key) is stored
 * separately encrypted and never lives here.
 */
export interface DataSourceConfig {
  // PI (aveva)
  piServer?: string
  // SQL
  driver?: string
  port?: number
  schema?: string
  // REST (api)
  baseUrl?: string
  endpoint?: string
  method?: string
  authType?: string
  apiKeyName?: string
  apiKeyLocation?: string
  headers?: Record<string, string>
  // CSV — written by the server when the file is uploaded; never sent from
  // here. `columns` are the tags (every column except the time column).
  fileName?: string
  columns?: string[]
  timestampColumn?: string | null
  rowCount?: number
  /** Time span of the file, naive Bangkok wall-clock ISO strings. */
  from?: string | null
  to?: string | null
  sizeBytes?: number
  warnings?: string[]
}

export interface SavedDataSource {
  id: string
  name: string
  type: DataSourceKind
  host: string
  username: string
  /** Not returned by API — only present when locally constructed in the dialog. */
  password?: string
  dbName: string
  /** Non-secret type-specific fields (SQL driver/port, REST baseUrl/method, …). */
  config?: DataSourceConfig | null
  status: 'connected' | 'offline'
  /** ISO date YYYY-MM-DD */
  lastUsed: string
  createdBy: string
  /** Workspace the source is shared with; null = private to the creator. */
  workspaceId?: string | null
  /** True only for the creator — teammates can query through a shared
   *  source but cannot edit or delete it (and never see its username). */
  canManage?: boolean
}
