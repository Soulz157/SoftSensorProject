import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * MODEL-IMPORT-002. The user picks the data source, the input tags and the
 * lab (target) tag for an uploaded model. The server builds a RAW dataset
 * from them — no cleaning, no feature engineering, no scaling — because the
 * uploaded scikit-learn Pipeline carries its own preprocessing.
 *
 * Mirrors the fetch fields of `CreateRawVersionSchema` (the Step 2 fetch
 * settings) so one source behaves the same here as it does in the dataset
 * wizard. Credentials are never accepted: they are loaded server-side from
 * the DataSource row.
 *
 * Cross-field rules (target not among the features, no duplicate tags) live
 * in the service, not in a `.refine` here: a ZodEffects would change what
 * `createZodDto` generates for the endpoint.
 */
export const ImportDatasetSchema = z.object({
  sourceId: z.string().uuid(),
  /** Model inputs, in the order the user wants them listed. */
  featureTags: z.array(z.string().min(1)).min(1),
  /** The lab measurement the model predicts. */
  targetTag: z.string().min(1),
  startTime: z.string().min(1),
  endTime: z.string().min(1),
  summaryDuration: z.string().optional(),
  calBasis: z.string().optional(),
  summaryType: z.array(z.string()).min(1).optional(),
  batchSize: z.number().int().min(1).max(1000).optional(),
  /** SQL sources only. */
  timestampColumn: z.string().optional(),
  table: z.string().optional(),
});

export class ImportDatasetDto extends createZodDto(ImportDatasetSchema) {}

/**
 * MODEL-IMPORT-007. The reference file that comes with an uploaded model, in
 * place of fetching data. Written once by whoever trained the model, from the
 * data they evaluated it on (see docs/model-import-reference.schema.json and
 * docs/model-import-reference.example.json — keep the three in step).
 *
 * - `inputs` / `target` are PI tag names. The deployed model reads live values
 *   for exactly these tags, so they must exist on the picked source.
 * - `metrics` are the figures the trainer reported. Shown next to the ones the
 *   platform measures when it scores the file on `rows`; never used in their
 *   place.
 * - `rows` are the reference readings, one object per timestamp: every input
 *   and the target. They are the drift and residual baseline once the model is
 *   deployed. A missing reading is `null`; a row whose target is `null` is kept
 *   for drift but not scored.
 *
 * This is data, parsed and bounded here. Cross-field rules (each tag once, the
 * target not an input, every row timestamped) live in the service, so the
 * generated DTO stays a plain object schema.
 */
export const REFERENCE_SCHEMA_VERSION = 1;
export const REFERENCE_MAX_ROWS = 200_000;
/** Same bound as the inputs an inspected model may report. */
export const REFERENCE_MAX_INPUTS = 2000;

const tagName = z.string().trim().min(1).max(256);
const finite = z.number().finite();

export const ReferenceMetricsSchema = z
  .object({
    r2: finite,
    rmse: finite.nonnegative(),
    mae: finite.nonnegative(),
  })
  .catchall(finite);

/**
 * MODEL-IMPORT-014. One step of the platform's feature recipe, for a model
 * whose inputs are engineered features. The generated kinds plus formula
 * (MODEL-IMPORT-017); the column each produces is named the platform's way
 * (lib/model-import-reference.ts `featureColumnName`).
 */
export const ReferenceFeatureSchema = z
  .object({
    kind: z.enum([
      'lag',
      'rolling',
      'delta',
      'arith',
      'ratio',
      'log',
      'formula',
    ]),
    tag: tagName.optional(),
    /** Two for arith/ratio; for formula, every base tag `expr` reads
     *  (matched longest-first, so a name holding "/" or "." stays whole). */
    tags: z.array(tagName).min(1).max(50).optional(),
    k: z.number().int().min(1).max(10_000).optional(),
    window: z.number().int().min(1).max(10_000).optional(),
    agg: z.enum(['mean', 'min', 'max', 'std']).optional(),
    op: z.enum(['add', 'sub', 'mul', 'div']).optional(),
    /** MODEL-IMPORT-015. The produced column's name: the uploaded model's
     *  own (e.g. "FIC307.PV_lag24h") instead of the platform's. */
    output: tagName.optional(),
    /** MODEL-IMPORT-017. formula: arithmetic over `tags` (+ - * / and
     *  parentheses), e.g. "FI001.PV + FI003.PV". Needs `output`. */
    expr: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

export type ReferenceFeature = z.infer<typeof ReferenceFeatureSchema>;

export const ReferenceFileSchema = z.object({
  schemaVersion: z.literal(REFERENCE_SCHEMA_VERSION),
  target: tagName,
  inputs: z.array(tagName).min(1).max(REFERENCE_MAX_INPUTS),
  /** What the trainer reported. Optional (MODEL-IMPORT-012): without it the
   *  check shows only the platform's own measurement. */
  metrics: ReferenceMetricsSchema.optional(),
  /**
   * The reference readings themselves. Either these OR `evaluationPeriod`
   * (MODEL-IMPORT-011), never both — the rule lives in `referenceProblem`.
   */
  rows: z
    .array(
      z.record(z.string(), z.union([z.number(), z.string().max(64), z.null()])),
    )
    .min(1)
    .max(REFERENCE_MAX_ROWS)
    .optional(),
  /**
   * MODEL-IMPORT-011. The period the model was evaluated on, in place of
   * `rows`: the platform reads `inputs` + `target` from the picked PI source
   * over it and uses those readings exactly as it would `rows`.
   */
  evaluationPeriod: z
    .object({
      start: z.string().min(1).max(64),
      end: z.string().min(1).max(64),
    })
    .optional(),
  /** MODEL-IMPORT-011. PI summary step for `evaluationPeriod`, e.g. "1m",
   *  "5m", "1h". Absent: the source's default (1 minute). */
  interval: z
    .string()
    .regex(/^\d+[smhd]$/, 'interval is a number and s, m, h or d, e.g. "5m"')
    .optional(),
  /** MODEL-IMPORT-014. The recipe that turns raw PI tags into `inputs`.
   *  Needs `evaluationPeriod` (the raw tags are read from PI). */
  features: z.array(ReferenceFeatureSchema).min(1).max(500).optional(),
  /** MODEL-IMPORT-016. Operating range per input or base tag, raw units:
   *  live values outside it count as input drift. Replaces the range the
   *  reference period alone would give. */
  ranges: z
    .record(
      tagName,
      z.object({ min: z.number().finite(), max: z.number().finite() }).strict(),
    )
    .optional(),
  /** Optional, for the reader: library versions the model was saved with. */
  trainedWith: z.record(z.string().max(64), z.string().max(64)).optional(),
  description: z.string().max(2000).optional(),
});

export type ReferenceFile = z.infer<typeof ReferenceFileSchema>;

export const ImportReferenceSchema = z.object({
  /** The PI source the deployed model reads its live inputs from. */
  sourceId: z.string().uuid(),
  reference: ReferenceFileSchema,
});

export class ImportReferenceDto extends createZodDto(ImportReferenceSchema) {}

/**
 * MODEL-IMPORT-004. Start the sandbox check of the uploaded file.
 *
 * `trainTestSplit` is the share of the picked time range that is SKIPPED before
 * the evaluation window starts (the model was not fitted here, so those rows
 * are never scored); the rest is scored. 0.5 evaluates on the later half. Same
 * bounds as a trained run's split so the Evaluation step reads it unchanged.
 */
export const StartImportRunSchema = z.object({
  trainTestSplit: z.coerce.number().min(0.5).max(0.95).optional(),
});

export class StartImportRunDto extends createZodDto(StartImportRunSchema) {}

/** MODEL-IMPORT-004. Which uploaded files the administrator is looking at. */
export const ListImportsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'all']).default('pending'),
});

export class ListImportsQueryDto extends createZodDto(ListImportsQuerySchema) {}

/**
 * MODEL-IMPORT-005. What the inspect container reports. That process has just
 * run the uploader's code while holding the token, so nothing it sends is
 * trusted beyond this shape: strings only, bounded in number and length, and a
 * count that is a non-negative integer. The trainer applies the same bounds.
 */
export const INSPECT_MAX_INPUT_NAMES = 2000;
export const INSPECT_MAX_NAME_LENGTH = 256;

export const InspectCompleteSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('DONE'),
      inputNames: z
        .array(z.string().min(1).max(INSPECT_MAX_NAME_LENGTH))
        .max(INSPECT_MAX_INPUT_NAMES)
        .nullable(),
      inputCount: z
        .number()
        .int()
        .min(0)
        .max(INSPECT_MAX_INPUT_NAMES)
        .nullable(),
    })
    .strict(),
  z
    .object({
      status: z.literal('FAILED'),
      failureReason: z.string().max(2000),
    })
    .strict(),
]);

export type InspectComplete = z.infer<typeof InspectCompleteSchema>;

export const InspectLogSchema = z.object({
  level: z.enum(['info', 'warn', 'error']).default('info'),
  message: z.string().max(4000),
});

export class InspectLogDto extends createZodDto(InspectLogSchema) {}
