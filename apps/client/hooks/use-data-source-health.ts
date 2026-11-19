'use client'

import { useEffect } from 'react'
import { useAtom } from 'jotai'
import { dataSourceService } from '@/services/data-sources'
import { dataSourceHealthAtom } from '@/store/workspace'
import type { DataSourceHealthRow } from '@/lib/data-source-health'

/** The backend probes every 15 min; re-reading every 2 min is cheap (one
 *  DB read) and shows a user's own Test Connection fix soon after. */
const REFRESH_MS = 120_000

// Module-level dedup, the `useAllModels` shape: the map and the sidebar both
// mount this; only one request is in flight and one interval runs.
let inflight: Promise<void> | null = null
let subscribers = 0
let timer: ReturnType<typeof setInterval> | null = null

function load(set: (rows: DataSourceHealthRow[]) => void): Promise<void> {
  inflight ??= dataSourceService
    .health()
    .then(res => set(res.data ?? []))
    // A failed read keeps the last answer: an outage of this endpoint must
    // not repaint every plant as healthy, nor as broken.
    .catch(() => {})
    .finally(() => {
      inflight = null
    })
  return inflight
}

/**
 * Health of every data source shared with the user's workspaces, or null
 * until the first answer. Polls while anything is mounted.
 */
export function useDataSourceHealth(): DataSourceHealthRow[] | null {
  const [rows, setRows] = useAtom(dataSourceHealthAtom)

  useEffect(() => {
    subscribers += 1
    void load(setRows)
    timer ??= setInterval(() => void load(setRows), REFRESH_MS)
    return () => {
      subscribers -= 1
      if (subscribers === 0 && timer) {
        clearInterval(timer)
        timer = null
      }
    }
  }, [setRows])

  return rows
}
