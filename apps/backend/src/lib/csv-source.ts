import { z } from 'zod';
import { env } from '@/config/env.config';

/**
 * CSV-B1. The pure half of a CSV data source: what python answers an upload
 * with, and the `DataSource.config` NestJS keeps from it. No Prisma, no I/O.
 *
 * The whole config of a CSV source is SERVER-OWNED. It names an object in the
 * bucket, and python reads that key with the only storage credentials, so a
 * client must never be able to write it: the normal create/update routes drop
 * any `config` they are sent for a CSV source (`isCsvSource` + the service).
 */

/**
 * The largest file one upload may carry: `CSV_MAX_UPLOAD_BYTES`, 10 GiB unless
 * configured. Read per call, not at import, so it follows the environment. The
 * python connector reads the same variable as its backstop.
 */
export function maxCsvUploadBytes(): number {
  return env.CSV_MAX_UPLOAD_BYTES;
}

/** "10 GB" / "512 MB" for a message to the person who hit the limit. */
export function describeBytes(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  return gib >= 1
    ? `${Number(gib.toFixed(1))} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** snake_case, as `schemas/csv_source.py::CsvUploadResponse` sends it. */
export const PythonCsvUploadSchema = z.object({
  object_key: z.string().min(1),
  checksum: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
  file_name: z.string(),
  columns: z.array(z.string()),
  timestamp_column: z.string().nullable(),
  row_count: z.number().int().nonnegative(),
  from_time: z.string().nullable(),
  to_time: z.string().nullable(),
  numeric_columns: z.array(z.string()),
  non_numeric_columns: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type PythonCsvUpload = z.infer<typeof PythonCsvUploadSchema>;

/** What is stored in `DataSource.config` for `type = 'csv'`. */
export const CsvSourceConfigSchema = z.object({
  objectKey: z.string().min(1),
  checksum: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  fileName: z.string(),
  /** Every column except the time column: the tags. */
  columns: z.array(z.string()),
  timestampColumn: z.string().nullable(),
  rowCount: z.number().int().nonnegative(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  numericColumns: z.array(z.string()),
  nonNumericColumns: z.array(z.string()),
  /** What python warned about, kept so the UI can show it after a reload. */
  warnings: z.array(z.string()),
  uploadId: z.string().min(1),
  uploadedAt: z.string(),
});
export type CsvSourceConfig = z.infer<typeof CsvSourceConfigSchema>;

export function toCsvConfig(
  res: PythonCsvUpload,
  uploadId: string,
  uploadedAt: Date,
): CsvSourceConfig {
  return {
    objectKey: res.object_key,
    checksum: res.checksum,
    sizeBytes: res.size_bytes,
    fileName: res.file_name,
    columns: res.columns,
    timestampColumn: res.timestamp_column,
    rowCount: res.row_count,
    from: res.from_time,
    to: res.to_time,
    numericColumns: res.numeric_columns,
    nonNumericColumns: res.non_numeric_columns,
    warnings: res.warnings,
    uploadId,
    uploadedAt: uploadedAt.toISOString(),
  };
}

/**
 * The stored config, or null when the source has no file (a CSV connection
 * saved before upload existed has `config = {}`). Parsed, not cast: a row
 * written by an older shape must read as "no file" rather than hand python a
 * half-formed key.
 */
export function readCsvConfig(config: unknown): CsvSourceConfig | null {
  const parsed = CsvSourceConfigSchema.safeParse(config);
  return parsed.success ? parsed.data : null;
}

export function isCsvSource(type: string | undefined | null): boolean {
  return type === 'csv';
}
