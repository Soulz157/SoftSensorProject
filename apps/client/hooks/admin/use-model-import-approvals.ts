'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  modelImportAdminService,
  type ApprovalFilter,
  type UploadedModelRow,
} from '@/services/model-import-admin'

function reason(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

/**
 * MODEL-IMPORT-005. The uploaded model files an administrator can decide on.
 *
 * `decide` approves or revokes one file and then re-reads the list, so the
 * screen never shows a state the server did not confirm. While one decision is
 * in flight that file's row is `busyId`, and a failure is `actionError` (with
 * the server's own reason) rather than a silent no-op.
 */
export function useModelImportApprovals() {
  const { status } = useSession()
  const [filter, setFilter] = useState<ApprovalFilter>('pending')
  const [rows, setRows] = useState<UploadedModelRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    if (status !== 'authenticated') return
    let ignore = false
    // `queueMicrotask`: state is set after the effect body, not inside it.
    queueMicrotask(async () => {
      if (ignore) return
      setError(null)
      try {
        const res = await modelImportAdminService.list(filter)
        if (!ignore) setRows(res.data)
      } catch (err) {
        if (!ignore) {
          setRows(null)
          setError(reason(err, "Couldn't load uploaded models."))
        }
      }
    })
    return () => {
      ignore = true
    }
  }, [status, filter, nonce])

  const refetch = useCallback(() => setNonce(n => n + 1), [])

  const decide = useCallback(
    async (id: string, action: 'approve' | 'revoke') => {
      setBusyId(id)
      setActionError(null)
      try {
        if (action === 'approve') await modelImportAdminService.approve(id)
        else await modelImportAdminService.revoke(id)
        setNonce(n => n + 1)
      } catch (err) {
        setActionError(reason(err, `Could not ${action} this file.`))
      } finally {
        setBusyId(null)
      }
    },
    [],
  )

  return {
    filter,
    setFilter,
    rows,
    loading: rows === null && error === null,
    error,
    refetch,
    busyId,
    actionError,
    approve: (id: string) => decide(id, 'approve'),
    revoke: (id: string) => decide(id, 'revoke'),
  }
}
