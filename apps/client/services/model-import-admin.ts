import { fetchClient } from '@/lib/fetcher'
import type { ModelImportStatus } from '@/services/model-import'

/**
 * MODEL-IMPORT-005. Platform-administrator view of uploaded model files. An
 * uploaded model is code the platform will load, so an administrator decides
 * whether it may run; the server refuses everyone else (ADMIN only) and writes
 * each decision to the audit log.
 */

interface ApiResponse<T> {
  data: T
  statusCode: number
  message: string
  type: string
}

export type ApprovalFilter = 'pending' | 'approved' | 'all'

export interface UploadedModelRow {
  id: string
  fileName: string
  sizeBytes: number
  checksum: string
  status: ModelImportStatus
  /** What the sandbox check found; null until it has run. */
  validation: unknown
  uploadedBy: string
  uploadedAt: string
  approvedBy: string | null
  approvedAt: string | null
  draft: {
    id: string
    name: string | null
    workspace: { id: string; name: string }
  }
}

const base = '/api/v1/authorized/model-imports/admin'

export const modelImportAdminService = {
  list: (filter: ApprovalFilter): Promise<ApiResponse<UploadedModelRow[]>> =>
    fetchClient(`${base}?status=${filter}`, { method: 'GET' }),

  approve: (id: string): Promise<ApiResponse<{ approvedAt: string }>> =>
    fetchClient(`${base}/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
    }),

  revoke: (id: string): Promise<ApiResponse<unknown>> =>
    fetchClient(`${base}/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    }),
}
