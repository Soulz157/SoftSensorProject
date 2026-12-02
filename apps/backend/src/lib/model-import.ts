import { z } from 'zod';
import { env } from '@/config/env.config';

/**
 * MODEL-IMPORT-003. The pure half of uploading an externally trained model:
 * which files are accepted, how large, and what python answers with. No Prisma,
 * no I/O.
 *
 * The file is only ever STORED here. A joblib/pickle executes code when it is
 * loaded, so nothing in this process deserialises it — see the `ModelImport`
 * model's own comment.
 */

/** Extensions a user's file may carry. Compared case-insensitively. */
export const MODEL_FILE_EXTENSIONS = ['.joblib', '.pkl', '.pickle'] as const;

export function isAllowedModelFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return MODEL_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * The largest model file one upload may carry. Read per call, not at import,
 * so it follows the environment.
 */
export function maxModelImportUploadBytes(): number {
  return env.MODEL_IMPORT_MAX_UPLOAD_BYTES;
}

/** snake_case, as `schemas/model_import.py::ModelImportUploadResponse` sends it. */
export const PythonModelImportUploadSchema = z.object({
  object_key: z.string().min(1),
  size_bytes: z.number().int().positive(),
  /** sha256, hex. */
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  file_name: z.string(),
});

export type PythonModelImportUpload = z.infer<
  typeof PythonModelImportUploadSchema
>;

/** `pipelineConfig.origin` of a dataset the upload path built for a draft. */
export const IMPORT_DATASET_ORIGIN = 'model-import';

/**
 * Whether a dataset's recipe says it was built for an uploaded model. Those
 * datasets belong to one ModelDraft, so no list a user browses (Data Studio, the
 * Create Model picker, retrain) shows them. Done on the value rather than as a
 * Prisma JSON-path `NOT`, which would also drop every dataset with no `origin`.
 */
export function isImportDatasetConfig(config: unknown): boolean {
  return (
    typeof config === 'object' &&
    config !== null &&
    !Array.isArray(config) &&
    (config as Record<string, unknown>).origin === IMPORT_DATASET_ORIGIN
  );
}
