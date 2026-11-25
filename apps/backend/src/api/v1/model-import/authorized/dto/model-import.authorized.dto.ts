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
