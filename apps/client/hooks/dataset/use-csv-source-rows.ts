'use client'

import { useEffect, useMemo, useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { dataSourceService } from '@/services/data-sources'
import {
  csvRowsToDataset,
  csvSourceColumns,
  pickCsvInterval,
  type CsvRowsResponse,
} from '@/lib/csv-source'
import { useDatasetBronzeWarm } from './use-dataset-bronze-warm'
import {
  dwCsvDatasetAtom,
  dwCsvFileNameAtom,
  dwFetchStateAtom,
  dwSelectedSourcesAtom,
  dwSelectedTagsAtom,
} from '@/store/dataset-studio'

/** The most rows one load asks for. The server lowers it for wide reads. */
export const CSV_SOURCE_ROW_CAP = 200_000

export type CsvSourceRowsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'done'
      rowCount: number
      /** More rows matched than were returned. */
      truncated: boolean
      /** The cap the server actually applied. */
      rowLimit: number
      /** Bucket width the rows were averaged into (`1m`, `1h`, ...). */
      interval: string | null
    }

/**
 * Rows for a dataset whose single selected source is a CSV source with a file.
 *
 * Loads the selected tags (only the ones that are columns of the file) from the
 * server into the SAME atoms the browser "Upload CSV" path fills, so
 * `useCsvMaterialize` does the rest unchanged: narrow to the selection, apply
 * constants, write the raw dataset, settle the fetch state.
 *
 * It is a BOUNDED slice (`CSV_SOURCE_ROW_CAP` rows). A file of several GB cannot
 * be held in a tab; building a dataset from the whole file is the server-side
 * path (CSV-B3). `truncated` says when the cap cut the read short.
 *
 * While a load is in flight the previous rows are cleared and the fetch state is
 * idle, so the Step-2 gate stays shut: advancing on rows that belong to the
 * PREVIOUS tag selection would build a dataset with the wrong columns.
 */
export function useCsvSourceRows() {
  const sources = useAtomValue(dwSelectedSourcesAtom)
  const selectedTags = useAtomValue(dwSelectedTagsAtom)
  const setCsvDataset = useSetAtom(dwCsvDatasetAtom)
  const setCsvFileName = useSetAtom(dwCsvFileNameAtom)
  const setFetchState = useSetAtom(dwFetchStateAtom)
  const warmBronze = useDatasetBronzeWarm()

  // The outcome of the load for ONE key. "Loading" is not stored: it is simply
  // "the current key has no outcome yet", so a new selection reads as loading
  // the moment it changes, with no state set from inside the effect.
  const [settled, setSettled] = useState<{
    key: string
    result: Exclude<CsvSourceRowsState, { status: 'idle' | 'loading' }>
  } | null>(null)
  const [attempt, setAttempt] = useState(0)

  // One selected source, and it must hold a file; anything else is not ours.
  const source = sources.length === 1 ? sources[0] : undefined
  const columns = source ? csvSourceColumns(source) : null
  const tags = useMemo(
    () => (columns ? selectedTags.filter(tag => columns.includes(tag)) : []),
    [columns, selectedTags],
  )
  const sourceId = source?.id
  const fileName = source?.config?.fileName ?? source?.name ?? ''
  // The bucket is a pure function of the file and the selection width, so the
  // BRONZE the server builds (`ensureBronzeArtifactId`) uses the same one.
  const interval = source ? pickCsvInterval(source, tags.length) : null
  const key =
    sourceId && columns && tags.length > 0
      ? `${sourceId}|${attempt}|${interval}|${tags.join('\u0000')}`
      : null

  useEffect(() => {
    if (key === null || !sourceId) return
    const controller = new AbortController()

    setCsvDataset({ tags: [], rows: [] })
    setFetchState({ status: 'idle', progress: 0 })

    dataSourceService
      .fetchData<CsvRowsResponse>(
        sourceId,
        {
          tagList: tags,
          maxRows: CSV_SOURCE_ROW_CAP,
          ...(interval && { summaryDuration: interval }),
        },
        controller.signal,
      )
      .then(res => {
        if (controller.signal.aborted) return
        const dataset = csvRowsToDataset(res.data)
        setCsvDataset(dataset)
        setCsvFileName(fileName)
        setSettled({
          key,
          result: {
            status: 'done',
            rowCount: dataset.rows.length,
            truncated: res.data.truncated,
            rowLimit: res.data.row_limit,
            interval,
          },
        })
        // The server builds the whole-file BRONZE in the background, exactly
        // as it does after a PI fetch; a failure is silent here and retried
        // lazily on the first real Apply in Step 3.
        warmBronze(tags, { fresh: true })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setSettled({
          key,
          result: {
            status: 'error',
            message:
              err instanceof Error
                ? err.message
                : 'Could not read the CSV file.',
          },
        })
      })

    return () => controller.abort()
    // `tags` and `fileName` are folded into `key` / the source: re-running on
    // their identity would refetch on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return {
    /** True when this hook owns the rows (a CSV source with a file is selected). */
    active: columns !== null,
    state: (key === null
      ? { status: 'idle' }
      : settled?.key === key
        ? settled.result
        : { status: 'loading' }) as CsvSourceRowsState,
    retry: () => setAttempt(n => n + 1),
  }
}
