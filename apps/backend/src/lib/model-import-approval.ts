import { AppException } from '@softsensor/common';
import type { PrismaService } from '@softsensor/prisma';

/**
 * MODEL-IMPORT-004. The gate that stops an uploaded model from running until a
 * platform administrator has approved it.
 *
 * WHY A GATE AT ALL. An uploaded pickle executes code when it is loaded. The
 * sandbox check loads it in a throwaway container, but a DEPLOYED model is
 * loaded again — by the serving plane, by a live-inference container, by a
 * batch job — with whatever access that component has. Someone accountable
 * has to say "this file may run" before any of them does, and that decision
 * has to be on the record (who, when), not implied by the upload.
 *
 * WHERE IT SITS. `ModelServingAuthorizedService.buildDescriptor` is the one
 * place a deployed model's file URL is presigned, and every consumer —
 * synchronous serving, live windows, batch jobs, evaluation — goes through it.
 * One gate there is a gate on all of them, and a new consumer cannot forget it.
 */

/** Mirrors `RAW_INPUT_ALGORITHMS` in softsensor_scaling and the trainer. */
export const IMPORTED_ALGORITHM = 'imported';

/** The upload a version was made from, read off its `hyperparameters`. The id
 *  is written by the server when the check run is launched. */
export function importIdOf(hyperparameters: unknown): string | null {
  if (
    typeof hyperparameters !== 'object' ||
    hyperparameters === null ||
    Array.isArray(hyperparameters)
  ) {
    return null;
  }
  const id = (hyperparameters as Record<string, unknown>).importId;
  return typeof id === 'string' && id !== '' ? id : null;
}

/**
 * Refuses an imported model whose upload has not been approved. Any other
 * algorithm passes untouched, so a trained model's path is exactly as before.
 * Fails CLOSED: an imported version with no upload to point at is refused too,
 * never waved through.
 */
export async function assertImportedModelApproved(
  prisma: Pick<PrismaService, 'modelImport'>,
  version: { algorithm: string; hyperparameters: unknown },
  modelId: string,
): Promise<void> {
  if (version.algorithm !== IMPORTED_ALGORITHM) return;

  const importId = importIdOf(version.hyperparameters);
  const upload = importId
    ? await prisma.modelImport.findUnique({
        where: { id: importId },
        select: { approvedAt: true },
      })
    : null;

  if (!upload?.approvedAt) {
    throw new AppException({
      statusCode: 403,
      message:
        `Model ${modelId} was uploaded from outside the platform and has not ` +
        'been approved to run. A platform administrator must approve its ' +
        'file before it can be served, scheduled or scored.',
      type: 'ERROR',
    });
  }
}
