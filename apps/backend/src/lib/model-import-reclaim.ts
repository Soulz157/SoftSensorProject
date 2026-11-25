import type { PrismaService } from '@softsensor/prisma';
import { modelImportPrefix } from '@/lib/artifact-keys';
import { isImportDatasetConfig } from '@/lib/model-import';
import { postToPython, PYTHON_TIMEOUT } from '@/lib/python-client';

export interface DraftImportReclaim {
  /** Uploaded model files whose objects were deleted. */
  files: number;
  /** Import-dataset artifacts whose bytes were reclaimed. */
  artifacts: number;
}

type ReclaimPrisma = Pick<
  PrismaService,
  'modelImport' | 'dataset' | 'datasetArtifact' | 'model' | 'modelVersion'
>;

/**
 * MODEL-IMPORT-006-T05. Reclaim what an abandoned draft's upload path left in
 * storage: the uploaded model file(s) under `drafts/{draftId}/imports/`, and
 * the raw dataset built for that draft (hidden from every dataset list, so no
 * one else can be using it).
 *
 * Called by the ModelDraft sweeper alongside its own run reclaim, and only for
 * a draft that sweeper found eligible: never a SAVED or TRAINED one, so the
 * files of a model someone kept are never touched. Like the run reclaim, it
 * deletes BYTES and keeps rows: the upload row (with its approval history) and
 * the dataset row stay, and each artifact is stamped `objectReclaimedAt` the
 * way artifact cleanup stamps its own.
 *
 * Idempotent: a deleted prefix deletes nothing the second time, and a stamped
 * artifact is not asked for again. Throws on the first failure, so the caller
 * leaves the draft eligible and retries it on its next pass.
 */
export async function reclaimDraftImports(
  prisma: ReclaimPrisma,
  draftId: string,
): Promise<DraftImportReclaim> {
  const uploads = await prisma.modelImport.findMany({
    where: { modelDraftId: draftId },
    select: { id: true },
  });
  for (const upload of uploads) {
    await postToPython(
      '/v1/model-imports/delete',
      { key_prefix: modelImportPrefix(draftId, upload.id) },
      PYTHON_TIMEOUT.metadata,
    );
  }

  const candidates = await prisma.dataset.findMany({
    where: { pipelineConfig: { path: ['modelDraftId'], equals: draftId } },
    select: { id: true, pipelineConfig: true },
  });
  let artifacts = 0;
  for (const dataset of candidates) {
    if (!isImportDatasetConfig(dataset.pipelineConfig)) continue;
    // Belt and braces: an eligible draft has no saved model, but a dataset a
    // Model or a version points at is never emptied by a sweep.
    const [models, versions] = await Promise.all([
      prisma.model.count({ where: { datasetId: dataset.id } }),
      prisma.modelVersion.count({ where: { sourceDatasetId: dataset.id } }),
    ]);
    if (models + versions > 0) continue;

    const live = await prisma.datasetArtifact.findMany({
      where: { datasetId: dataset.id, objectReclaimedAt: null },
      select: { id: true, objectKey: true },
    });
    for (const artifact of live) {
      await postToPython(
        '/v1/preprocess/artifacts/reclaim',
        { object_key: artifact.objectKey },
        PYTHON_TIMEOUT.metadata,
      );
      await prisma.datasetArtifact.update({
        where: { id: artifact.id },
        data: { objectReclaimedAt: new Date() },
      });
      artifacts += 1;
    }
  }

  return { files: uploads.length, artifacts };
}
