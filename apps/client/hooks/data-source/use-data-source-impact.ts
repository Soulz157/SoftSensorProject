'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  dataSourceService,
  type DataSourceCheck,
  type DataSourceImpact,
} from '@/services/data-sources'

interface Settled {
  /** The source this answer belongs to. */
  key: string
  impact: DataSourceImpact | null
  error: boolean
}

/**
 * A data source's impact (its tags and the models behind each), loaded when
 * `sourceId` is set, plus the on-demand live check. `loading` is derived —
 * "the settled answer is not for the current source" — so the effect never
 * sets state on its way in, and a slow answer for an old source can never
 * overwrite the current one. The check result is kept per source: opening
 * another source starts with no check.
 */
export function useDataSourceImpact(sourceId: string | null) {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled | null>(null)
  const [checked, setChecked] = useState<{
    key: string
    result: DataSourceCheck
  } | null>(null)
  const [checking, setChecking] = useState(false)
  const key = `${sourceId ?? ''}|${attempt}`

  useEffect(() => {
    if (!sourceId) return
    let cancelled = false
    dataSourceService
      .impact(sourceId)
      .then(res => {
        if (!cancelled) setSettled({ key, impact: res.data, error: false })
      })
      .catch(() => {
        if (!cancelled) setSettled({ key, impact: null, error: true })
      })
    return () => {
      cancelled = true
    }
  }, [sourceId, key])

  const check = useCallback(async () => {
    if (!sourceId) return
    setChecking(true)
    try {
      const res = await dataSourceService.checkImpact(sourceId)
      setChecked({ key: sourceId, result: res.data })
    } catch (err) {
      // The server's own reason: "just checked", "PI only", "not found".
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Couldn’t check the tags',
      )
    } finally {
      setChecking(false)
    }
  }, [sourceId])

  const retry = useCallback(() => setAttempt(n => n + 1), [])
  return {
    impact: settled?.key === key ? settled.impact : null,
    loading: !!sourceId && settled?.key !== key,
    error: settled?.key === key && settled.error,
    check: checked?.key === sourceId ? checked.result : null,
    checking,
    runCheck: check,
    retry,
  }
}
