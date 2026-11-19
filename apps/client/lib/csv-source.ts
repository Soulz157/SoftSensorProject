import type { SavedDataSource } from '@/lib/mock-data-sources'
import { MATERIALIZE_EPOCH } from '@/lib/pipeline-config'
import type { DataRow, Dataset } from '@/lib/preprocessing'

/**
 * The largest file a CSV SOURCE accepts. Mirrors `CSV_MAX_UPLOAD_BYTES` (10 GiB)
 * on the backend and python, which are the real gate; this only tells the person
 * before they wait. The file streams server-side and is never held in the tab.
 */
export const MAX_CSV_SOURCE_BYTES = 10 * 1024 * 1024 * 1024

/**
 * The largest file the Create Dataset dialog accepts. That path parses the file
 * IN THE BROWSER (`lib/csv.ts`), so it is bounded by what a tab can hold, not
 * by the server; anything bigger belongs in a CSV source (Data Sources).
 */
export const MAX_BROWSER_CSV_BYTES = 50 * 1024 * 1024

/**
 * The tags (columns) of a CSV data source's stored file, or null when the
 * source has none.
 *
 * Read from `config.columns`, which the server wrote when the file was
 * uploaded (CSV-B1). A CSV connection saved before upload existed has an empty
 * config and reads as "no file". Not the browser parser in `lib/csv.ts`: that
 * one reads a file the user holds right now; this describes the one the server
 * keeps.
 */
export function csvSourceColumns(source: SavedDataSource): string[] | null {
  if (source.type !== 'csv') return null
  const columns = source.config?.columns
  return Array.isArray(columns) && columns.length > 0 ? columns : null
}

export function csvSourceHasFile(source: SavedDataSource): boolean {
  return csvSourceColumns(source) !== null
}

/** The most time buckets one CSV load asks for (the browser holds them all). */
export const CSV_BUCKET_ROW_CAP = 200_000
/** Mirrors python `MAX_SLICE_CELLS`: a response is bounded in rows x tags. */
const CSV_BUCKET_CELL_CAP = 3_000_000

/** Bucket widths a CSV source can be averaged into, finest first. Every one
 * parses with python's `parse_interval` (`<number><s|m|h|d>`). */
const CSV_INTERVALS: ReadonlyArray<{ label: string; seconds: number }> = [
  { label: '1s', seconds: 1 },
  { label: '10s', seconds: 10 },
  { label: '30s', seconds: 30 },
  { label: '1m', seconds: 60 },
  { label: '5m', seconds: 300 },
  { label: '10m', seconds: 600 },
  { label: '15m', seconds: 900 },
  { label: '30m', seconds: 1800 },
  { label: '1h', seconds: 3600 },
  { label: '2h', seconds: 7200 },
  { label: '6h', seconds: 21_600 },
  { label: '12h', seconds: 43_200 },
  { label: '1d', seconds: 86_400 },
]

function csvSpanSeconds(from: string, to: string): number | null {
  // Naive wall-clock text: read both as the same zone so only the difference
  // matters.
  const a = Date.parse(`${from}Z`)
  const b = Date.parse(`${to}Z`)
  return Number.isFinite(a) && Number.isFinite(b) && b >= a
    ? (b - a) / 1000
    : null
}

/**
 * The bucket width a CSV source is averaged into, a pure function of the
 * file's own description so the browser's rows and the server's BRONZE agree.
 *
 * The finest standard interval that is no finer than the file's own cadence
 * (hourly data stays hourly, never 98% Bad holes at one minute) and that keeps
 * the result within `CSV_BUCKET_ROW_CAP` rows (and the cell cap for a wide
 * selection). A long, dense file is therefore coarsened; the server refuses
 * anything still too large by name.
 */
export function pickCsvInterval(
  source: SavedDataSource,
  tagCount: number,
): string {
  const { from, to, rowCount } = source.config ?? {}
  if (source.type !== 'csv' || !from || !to || !rowCount) return '1m'
  const span = csvSpanSeconds(from, to)
  if (span === null) return '1m'

  const native = rowCount > 1 ? span / (rowCount - 1) : span
  const cap = Math.min(
    CSV_BUCKET_ROW_CAP,
    Math.floor(CSV_BUCKET_CELL_CAP / Math.max(1, tagCount)),
  )
  const fits = (seconds: number) => Math.floor(span / seconds) + 1 <= cap
  const chosen =
    CSV_INTERVALS.find(i => i.seconds >= native - 1e-9 && fits(i.seconds)) ??
    CSV_INTERVALS[CSV_INTERVALS.length - 1]!
  return chosen.label
}

/**
 * The file's whole time span in the wizard's fetch format
 * (`YYYY-MM-DD HH:MM:SS`), or null when the file has no readable span.
 */
export function csvSourceRange(
  source: SavedDataSource,
): { startTime: string; endTime: string } | null {
  const { from, to } = source.config ?? {}
  if (source.type !== 'csv' || !from || !to) return null
  return { startTime: from.replace('T', ' '), endTime: to.replace('T', ' ') }
}

/** `POST …/data-source/:id/fetch` for a CSV source (python `CsvRowsResponse`). */
export interface CsvRowsResponse {
  columns: string[]
  timestamp_column: string | null
  /** `[time or null, value-or-null for each column]` per row. */
  rows: (string | number | null)[][]
  /** True when more rows matched than were returned. */
  truncated: boolean
  row_limit: number
  scanned_rows: number
  skipped_unreadable_time: number
}

const SYNTHETIC_STEP_MS = 60_000

/**
 * A slice of a CSV source as the wizard's raw `Dataset`.
 *
 * Shaped like the PI path's `piResponseToDataset`: timestamps stay the server's
 * naive Bangkok wall-clock text (`YYYY-MM-DD HH:MM:SS`), a value that is not a
 * finite number is a Bad cell carrying 0, and two rows with one time merge.
 * A file with no time column has no times to keep, so its rows are numbered one
 * minute apart from the same epoch `csvToDataset` uses.
 */
export function csvRowsToDataset(res: CsvRowsResponse): Dataset {
  const byTs = new Map<string, DataRow>()
  res.rows.forEach((row, index) => {
    const time = row[0]
    const timestamp =
      typeof time === 'string' && time !== ''
        ? time.replace('T', ' ')
        : new Date(MATERIALIZE_EPOCH + index * SYNTHETIC_STEP_MS).toISOString()
    const cells = byTs.get(timestamp)?.cells ?? {}
    res.columns.forEach((tag, i) => {
      const value = row[i + 1]
      cells[tag] =
        typeof value === 'number' && Number.isFinite(value)
          ? { value, status: 'Good' }
          : { value: 0, status: 'Bad' }
    })
    byTs.set(timestamp, { timestamp, cells })
  })
  const rows = Array.from(byTs.values()).sort((a, b) =>
    a.timestamp < b.timestamp ? -1 : 1,
  )
  return { tags: res.columns, rows }
}
