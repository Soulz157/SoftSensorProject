'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { datasetVersionService } from '@/services/dataset-version'
import { pollDatasetJobUntilTerminal } from '@/lib/poll-preprocessing-job'
import { csvFileName, saveUrlAsFile } from '@/lib/download-file'

export type DatasetExportStatus = 'idle' | 'running' | 'ready' | 'error'

export interface UseDatasetExportResult {
  status: DatasetExportStatus
  error: string | null
  /** The CSV bytes are being fetched for the in-page save. */
  downloading: boolean
  start: () => Promise<void>
  cancel: () => void
  download: () => Promise<void>
}

/**
 * DS-LAKE-021-T03. Owns start -> poll -> (on click) fresh-presign-and-open
 * for a saved dataset's "Export CSV" control. `download` fetches a NEW URL
 * on every call rather than caching one from job completion — presigned
 * URLs expire, so a link minted at job-ready time could be stale by the
 * time the user actually clicks Download.
 *
 * Deliberately does NOT expose rowCount/columnCount on its own return
 * value. The obvious source — `datasetArtifactService.metadata` against
 * the new EXPORT artifact — calls Python's `/v1/preprocess/metadata`,
 * which parses the object as PARQUET; an EXPORT artifact's `objectKey` is
 * `export.csv`, so that call would fail. The export never drops or adds
 * rows/columns relative to the FINAL artifact it reads from (Global
 * Constraint, DS-LAKE-021 plan — holdout rows are structurally absent from
 * FINAL, and `__status` columns are the only ones ever dropped, which
 * FINAL's own `columnCount` already excludes), so a caller that already
 * has the FINAL artifact's row/column counts — every consumer here does —
 * should display those rather than triggering a second, broken call.
 */
export function useDatasetExport(
  datasetId: string | null,
  /** Saved-file name stem, usually the dataset's own name. */
  fileName?: string | null,
): UseDatasetExportResult {
  const [status, setStatus] = useState<DatasetExportStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [artifactId, setArtifactId] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const cancelledRef = useRef(false)

  // A caller like `DatasetDetailSheet` reuses ONE hook instance across
  // every dataset a user opens (its own doc comment: "ONE sheet is
  // rendered per page"). Without this reset, a Download button left in
  // `ready` state from dataset A would still render — and still point at
  // dataset A's export artifact id — after switching to dataset B.
  // The state reset happens during render (React's "storing information
  // from previous renders" pattern); only the in-flight poll's cancel flag,
  // a ref, is flipped in the effect.
  const [prevDatasetId, setPrevDatasetId] = useState(datasetId)
  if (prevDatasetId !== datasetId) {
    setPrevDatasetId(datasetId)
    setStatus('idle')
    setError(null)
    setArtifactId(null)
  }
  useEffect(() => {
    cancelledRef.current = true
  }, [datasetId])

  const start = useCallback(async () => {
    if (!datasetId) return
    cancelledRef.current = false
    setStatus('running')
    setError(null)
    try {
      const started = await datasetVersionService.startExport(datasetId)
      const terminal = await pollDatasetJobUntilTerminal(
        datasetId,
        started.data.jobId,
        () => cancelledRef.current,
      )
      if (!terminal) return // cancelled
      if (terminal.status === 'SUCCEEDED' && terminal.resultArtifactId) {
        setArtifactId(terminal.resultArtifactId)
        setStatus('ready')
      } else {
        setStatus('error')
        setError(terminal.error ?? 'Export failed.')
      }
    } catch (err) {
      setStatus('error')
      setError(err instanceof Error ? err.message : 'Could not start export.')
    }
  }, [datasetId])

  const cancel = useCallback(() => {
    cancelledRef.current = true
    setStatus('idle')
  }, [])

  const download = useCallback(async () => {
    if (!datasetId || !artifactId || downloading) return
    setDownloading(true)
    try {
      const res = await datasetVersionService.exportDownload(
        datasetId,
        artifactId,
      )
      // Saved in place: no new tab, nothing for a popup blocker to stop, and
      // the button stays ready for another download without a page refresh.
      await saveUrlAsFile(res.data.downloadUrl, csvFileName(fileName))
    } catch (err) {
      setStatus('error')
      setError(
        err instanceof Error ? err.message : 'Could not download export.',
      )
    } finally {
      setDownloading(false)
    }
  }, [datasetId, artifactId, downloading, fileName])

  return { status, error, downloading, start, cancel, download }
}
