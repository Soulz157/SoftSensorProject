import type { SavedDataSource } from '@/lib/mock-data-sources'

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
