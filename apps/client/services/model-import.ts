import { fetchClient } from '@/lib/fetcher'

/**
 * MODEL-IMPORT-005. Client for bringing an externally trained scikit-learn model
 * (.joblib / .pkl) into the Create Model flow. Every route belongs to a
 * ModelDraft and creates NO Model row — Save Model stays the only place that
 * does (CLAUDE.md §8).
 *
 * The file is sent as bytes and never opened by the API; it is loaded only in
 * the sandboxed trainer container when the check runs.
 */

interface ApiResponse<T> {
  data: T
  statusCode: number
  message: string
  type: string
}

export type ModelImportStatus = 'UPLOADED' | 'VALIDATING' | 'VALID' | 'INVALID'

export interface ModelImportInfo {
  id: string
  fileName: string
  sizeBytes: number
  checksum: string
  status: ModelImportStatus
  /** What the sandbox check found; null until it has run. */
  validation: unknown
  /** When an administrator approved the file; null until then. An uploaded
   *  model cannot be deployed before this is set. */
  approvedAt: string | null
  /** What the isolated container read from the file right after upload: the
   *  input names and count the model expects. A hint for Step 1 only — the
   *  Step 3 check stays the authority. Absent from an older server. */
  inspection?: ModelInspection | null
  createdAt: string
}

export type InspectionStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED'

export interface ModelInspection {
  status: InspectionStatus
  /** Column names the model was fitted on, in its order; null when it was
   *  fitted on a plain array and recorded none. */
  inputNames: string[] | null
  /** How many inputs the model expects; null when it records no count. */
  inputCount: number | null
  /** Why the file could not be read (FAILED only), written for the user. */
  error: string | null
}

export interface ImportDatasetInput {
  sourceId: string
  /** Model inputs, in the order the user listed them. */
  featureTags: string[]
  /** The lab measurement the model predicts. */
  targetTag: string
  startTime: string
  endTime: string
}

/** MODEL-IMPORT-007. Metrics the model's trainer reported. `r2`, `rmse` and
 *  `mae` are required; any other numeric metric is kept as given. */
export type ReferenceMetrics = {
  r2: number
  rmse: number
  mae: number
} & Record<string, number>

/** MODEL-IMPORT-014. One step of the platform's feature recipe. */
export interface ReferenceFeature {
  kind: 'lag' | 'rolling' | 'delta' | 'arith' | 'ratio' | 'log' | 'formula'
  tag?: string
  tags?: string[]
  k?: number
  window?: number
  agg?: 'mean' | 'min' | 'max' | 'std'
  op?: 'add' | 'sub' | 'mul' | 'div'
  /** MODEL-IMPORT-015. The produced column's name (the model's own). */
  output?: string
  /** MODEL-IMPORT-017. formula: arithmetic over `tags` (+ - * / and
   *  parentheses), e.g. "FI001.PV + FI003.PV". Needs `output`. */
  expr?: string
}

/** MODEL-IMPORT-007. The reference file that comes with an uploaded model
 *  (docs/model-import-reference.schema.json). */
export interface ReferenceFile {
  schemaVersion: 1
  /** The lab tag the model predicts. */
  target: string
  /** The model's input tags. */
  inputs: string[]
  metrics: ReferenceMetrics
  /** One object per time: `timestamp` (ISO 8601), every input and the target;
   *  `null` for a missing reading. Either this or `evaluationPeriod`. */
  rows?: Record<string, number | string | null>[]
  /** MODEL-IMPORT-011. The period the model was evaluated on; the platform
   *  reads the tags from PI over it. Either this or `rows`. */
  evaluationPeriod?: { start: string; end: string }
  /** PI summary step for `evaluationPeriod`, e.g. "5m". */
  interval?: string
  /** MODEL-IMPORT-014. Recipe turning raw PI tags into `inputs`. */
  features?: ReferenceFeature[]
  /** MODEL-IMPORT-016. Operating range per input or base tag (raw units);
   *  live values outside it count as input drift. */
  ranges?: Record<string, { min: number; max: number }>
  trainedWith?: Record<string, string>
  description?: string
}

export interface ImportDatasetResult {
  datasetId: string
  datasetName: string
  versionId: string
  finalArtifactId: string
  rowCount: number
  columnCount: number
  missingPct: number
  featureTags: string[]
  targetTag: string
}

/** MODEL-IMPORT-010. R², RMSE and MAE over one set of rows; R² is null for a
 *  constant lab value. */
export interface RowMetrics {
  r2: number | null
  rmse: number
  mae: number
}

/** MODEL-IMPORT-010. The upload and the live version on the same rows, or why
 *  that is not possible. */
export type LiveVersionComparison =
  | {
      comparable: true
      version: number
      rows: number
      skippedRows: number
      current: RowMetrics | null
      upload: RowMetrics | null
    }
  | { comparable: false; reason: string }

export interface StartImportRunResult {
  runId: string
  importId: string
}

/** Extensions the server accepts; checked here only to fail before uploading. */
export const MODEL_FILE_EXTENSIONS = ['.joblib', '.pkl', '.pickle'] as const

/**
 * The library versions an uploaded model must be saved with: the platform's
 * own runtime (images/trainer/requirements.txt, apps/serving/requirements.txt).
 * A file saved with another scikit-learn is refused at the check, because a
 * model loaded across versions can predict differently without an error.
 * Kept equal to the trainer pins by lib/__tests__/model-runtime.test.ts.
 */
export const MODEL_RUNTIME = {
  python: '3.12',
  'scikit-learn': '1.9.0',
  xgboost: '3.3.0',
  lightgbm: '4.5.0',
  numpy: '2.1.3',
  pandas: '2.2.3',
} as const

export function hasModelFileExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  return MODEL_FILE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

const one = (draftId: string) =>
  `/api/v1/authorized/model-drafts/${encodeURIComponent(draftId)}/import`

export const modelImportService = {
  createDataset: (
    draftId: string,
    body: ImportDatasetInput,
  ): Promise<ApiResponse<ImportDatasetResult>> =>
    fetchClient(`${one(draftId)}/dataset`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** MODEL-IMPORT-007. The import dataset from the reference file, no fetch. */
  createFromReference: (
    draftId: string,
    body: { sourceId: string; reference: ReferenceFile },
  ): Promise<ApiResponse<ImportDatasetResult>> =>
    fetchClient(`${one(draftId)}/reference`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  upload: (
    draftId: string,
    file: File,
  ): Promise<ApiResponse<ModelImportInfo>> => {
    const form = new FormData()
    form.append('file', file)
    return fetchClient(`${one(draftId)}/model`, { method: 'POST', body: form })
  },

  /** MODEL-IMPORT-010. New-version drafts only. Writes nothing. */
  compareWithLive: (
    draftId: string,
  ): Promise<ApiResponse<LiveVersionComparison>> =>
    fetchClient(`${one(draftId)}/compare`, { method: 'GET' }),

  get: (draftId: string): Promise<ApiResponse<ModelImportInfo | null>> =>
    fetchClient(one(draftId), { method: 'GET' }),

  /** `trainTestSplit` is a FRACTION (0.5–0.95): the share of the picked time
   *  range skipped before the evaluation window starts. */
  startRun: (
    draftId: string,
    body: { trainTestSplit?: number } = {},
  ): Promise<ApiResponse<StartImportRunResult>> =>
    fetchClient(`${one(draftId)}/run`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}
