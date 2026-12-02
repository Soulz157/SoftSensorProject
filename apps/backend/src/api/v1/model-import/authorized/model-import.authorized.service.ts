import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { DatasetDraftAuthorizedService } from '@/api/v1/dataset-draft/authorized/dataset-draft.authorized.service';
import {
  PYTHON_TIMEOUT,
  postMultipartFileToPython,
  postToPython,
} from '@/lib/python-client';
import { logEntry } from '@/lib/workspace-log';
import { modelImportKey, modelImportPrefix } from '@/lib/artifact-keys';
import { describeBytes } from '@/lib/csv-source';
import {
  PythonModelImportUploadSchema,
  type PythonModelImportUpload,
  isAllowedModelFileName,
  maxModelImportUploadBytes,
} from '@/lib/model-import';
import { writeIdentityFeatureSpec } from '@/lib/python-preprocess-client';
import { ModelRunLaunchAuthorizedService } from '@/api/v1/model-run/authorized/model-run-launch.authorized.service';
import {
  ImportDatasetDto,
  ImportReferenceDto,
  type ReferenceFeature,
  StartImportRunDto,
} from './dto/model-import.authorized.dto';
import {
  REFERENCE_INPUT_ORIGIN,
  SCORE_ALL_ROWS_FLAG,
  referenceProblem,
  referenceRawTags,
  referenceRows,
  toRecipeStep,
} from '@/lib/model-import-reference';
import { newVersionContext, newVersionRefusal } from '@/lib/model-new-version';
import { ModelImportInspectService } from './model-import-inspect.service';
import { ModelServingAuthorizedService } from '@/api/v1/model-serving/authorized/model-serving.authorized.service';
import { referenceCompare } from '@/lib/python-preprocess-client';
import { predictRows } from '@/lib/serving-client';
import { chunk, PREDICT_CHUNK } from '@/lib/evaluation-compare';
import { regressionMetrics } from '@/lib/regression-metrics';

const fail = (statusCode: number, message: string) =>
  new AppException({ statusCode, message, type: 'ERROR' });

/**
 * MODEL-IMPORT-002. Builds the RAW dataset an uploaded model is scored on,
 * from a data source and tags the user picked.
 *
 * No new storage path: it composes the dataset wizard's own server steps —
 * draft, BRONZE materialize, promote to FINAL, save — with ZERO cleaning,
 * feature engineering or scaling, because the uploaded Pipeline carries its
 * own preprocessing (MODEL-IMPORT-001). The save step is not optional: a
 * training run requires a FINAL artifact that a saved Dataset has adopted
 * (`model-run-launch.buildRunData`).
 *
 * Creates NO Model row (CLAUDE.md §8): it only produces a Dataset and links
 * it to the ModelDraft.
 */

/** A stored JSON value as a list of strings, or null when it is not one. */
function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
    ? value
    : null;
}

@Injectable()
export class ModelImportAuthorizedService {
  private readonly log = new Logger(ModelImportAuthorizedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly datasetDrafts: DatasetDraftAuthorizedService,
    private readonly runs: ModelRunLaunchAuthorizedService,
    private readonly inspection: ModelImportInspectService,
    private readonly descriptor?: ModelServingAuthorizedService,
  ) {}

  /** Same rule as model edit: the workspace owner, or a member who is not a
   *  VIEWER (an admin passes). */
  private async assertCanManage(workspaceId: string, user: Auth.UserPayload) {
    if (user.role === 'ADMIN') return;
    const owned = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: user.id, deletedAt: null },
      select: { id: true },
    });
    if (owned) return;
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId: user.id },
      select: { role: true },
    });
    if (!member || member.role === 'VIEWER') {
      throw fail(
        403,
        'Forbidden: only people who can manage models in this workspace can import one.',
      );
    }
  }

  /** The draft, if the caller can reach its workspace (any member may look). */
  private async reachableDraft(draftId: string, user: Auth.UserPayload) {
    const draft = await this.prisma.modelDraft.findFirst({
      where: {
        id: draftId,
        ...(user.role === 'ADMIN'
          ? {}
          : {
              workspace: {
                deletedAt: null,
                OR: [
                  { ownerId: user.id },
                  { members: { some: { userId: user.id } } },
                ],
              },
            }),
      },
    });
    if (!draft) throw fail(404, 'Model draft not found');
    return draft;
  }

  /** The draft, if the caller can manage models in its workspace and it is
   *  still open. */
  private async writableDraft(draftId: string, user: Auth.UserPayload) {
    const draft = await this.reachableDraft(draftId, user);
    if (draft.status === 'SAVED' || draft.status === 'ABANDONED') {
      throw fail(
        409,
        'This draft is closed and can no longer be edited. Start a new model from Step 1.',
      );
    }
    await this.assertCanManage(draft.workspaceId, user);
    return draft;
  }

  /**
   * The wizard names a source in the request and the server then connects
   * with that source's decrypted credentials, so the source must belong to
   * this draft's workspace (or be the caller's own unattached source) —
   * never any id a caller can name.
   */
  private async assertSourceUsable(
    sourceId: string,
    workspaceId: string,
    user: Auth.UserPayload,
  ) {
    const source = await this.prisma.dataSource.findFirst({
      where: {
        id: sourceId,
        ...(user.role === 'ADMIN'
          ? {}
          : {
              OR: [
                { workspaceId },
                { workspaceId: null, createdById: user.id },
              ],
            }),
      },
      select: { id: true },
    });
    if (!source) throw fail(404, 'Data source not found');
  }

  /** Features first, target last, each tag once. */
  private tagsOf(dto: ImportDatasetDto): string[] {
    const features = dto.featureTags.map((t) => t.trim());
    const target = dto.targetTag.trim();
    if (new Set(features).size !== features.length) {
      throw fail(400, 'Each input tag can be picked only once.');
    }
    if (features.includes(target)) {
      throw fail(
        400,
        `The target "${target}" is also picked as an input. A model cannot be given the value it predicts.`,
      );
    }
    return [...features, target];
  }

  /**
   * A retry with different tags leaves the previous import dataset behind: it
   * is visible in Data Studio, and deleting a Dataset cascades its artifact
   * ROWS away, so the cleanup sweeper could never find its bytes again.
   * Replaces it, but only when it is provably this draft's own throwaway data:
   *
   * - it is the dataset the draft pointed at before this call,
   * - its pipelineConfig says it was built by an import FOR THIS draft (a real
   *   dataset the user picked in the normal flow is never touched),
   * - nothing references it — no model, saved version or training run.
   *
   * Reclaims the bytes first, then the rows. Best effort: the new dataset is
   * already saved and linked, so a cleanup failure is logged, never raised.
   */
  private async discardPreviousImportDataset(
    modelDraftId: string,
    workspaceId: string,
    previousDatasetId: string | null,
    keepDatasetId: string,
  ): Promise<void> {
    if (!previousDatasetId || previousDatasetId === keepDatasetId) return;
    try {
      const previous = await this.prisma.dataset.findFirst({
        where: {
          id: previousDatasetId,
          workspaceId,
          pipelineConfig: { path: ['origin'], equals: 'model-import' },
        },
        select: { id: true, pipelineConfig: true },
      });
      const config = previous?.pipelineConfig;
      const builtForThisDraft =
        typeof config === 'object' &&
        config !== null &&
        !Array.isArray(config) &&
        (config as Record<string, unknown>).modelDraftId === modelDraftId;
      if (!previous || !builtForThisDraft) return;

      const [models, versions, runs] = await Promise.all([
        this.prisma.model.count({ where: { datasetId: previous.id } }),
        this.prisma.modelVersion.count({
          where: { sourceDatasetId: previous.id },
        }),
        this.prisma.modelTrainingRun.count({
          where: { datasetId: previous.id },
        }),
      ]);
      if (models + versions + runs > 0) {
        this.log.log(
          `kept previous import dataset ${previous.id}: still referenced`,
        );
        return;
      }

      const artifacts = await this.prisma.datasetArtifact.findMany({
        where: { datasetId: previous.id },
        select: { objectKey: true },
      });
      for (const artifact of artifacts) {
        await postToPython(
          '/v1/preprocess/artifacts/reclaim',
          { object_key: artifact.objectKey },
          PYTHON_TIMEOUT.metadata,
        );
      }
      await this.prisma.dataset.delete({ where: { id: previous.id } });
    } catch (err) {
      this.log.warn(
        `could not discard previous import dataset ${previousDatasetId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async createImportDatasetService(
    user: Auth.UserPayload,
    modelDraftId: string,
    dto: ImportDatasetDto,
  ) {
    const draft = await this.writableDraft(modelDraftId, user);
    await this.assertSourceUsable(dto.sourceId, draft.workspaceId, user);
    const tags = this.tagsOf(dto);
    return this.buildImportDataset(user, draft, {
      sourceId: dto.sourceId,
      featureTags: dto.featureTags,
      targetTag: dto.targetTag.trim(),
      tags,
      materialize: (datasetDraftId) =>
        this.datasetDrafts.materializeDraftArtifactService(
          user,
          datasetDraftId,
          {
            sourceId: dto.sourceId,
            tags,
            startTime: dto.startTime,
            endTime: dto.endTime,
            summaryDuration: dto.summaryDuration,
            calBasis: dto.calBasis,
            summaryType: dto.summaryType,
            batchSize: dto.batchSize,
            timestampColumn: dto.timestampColumn,
            table: dto.table,
          },
        ),
      description:
        'Raw data for an imported model: no cleaning, feature engineering or scaling.',
      extraConfig: {},
    });
  }

  /**
   * MODEL-IMPORT-007. The import dataset built from the model's own reference
   * file instead of a fetch: the file names the input and lab tags and carries
   * the readings the model was evaluated on. Same dataset, same identity spec
   * and PSI reference, same Step 3 check — only where the rows come from
   * differs. The file's own metrics are kept beside the dataset, to be shown
   * next to the ones the check measures. Creates NO Model row.
   */
  async createImportReferenceService(
    user: Auth.UserPayload,
    modelDraftId: string,
    dto: ImportReferenceDto,
  ) {
    const draft = await this.writableDraft(modelDraftId, user);
    await this.assertSourceUsable(dto.sourceId, draft.workspaceId, user);
    const ref = dto.reference;
    const problem = referenceProblem(ref);
    if (problem) throw fail(422, problem);

    const featureTags = ref.inputs.map((t) => t.trim());
    const targetTag = ref.target.trim();
    // MODEL-IMPORT-006/008. A new version of an existing model is checked now,
    // not first at Save: same lab tag, the model's live source, and the same
    // inputs when the current version is itself an upload.
    if (draft.targetModelId) {
      const { incumbent, scheduleSourceId } = await newVersionContext(
        this.prisma,
        draft.targetModelId,
      );
      const refusal = newVersionRefusal(
        incumbent,
        {
          featureColumns: featureTags,
          targetY: targetTag,
          sourceIds: [dto.sourceId],
        },
        scheduleSourceId,
      );
      if (refusal) throw fail(422, refusal);
    }
    const period = ref.evaluationPeriod;
    // MODEL-IMPORT-014. With a recipe the PI read is the raw tags behind the
    // inputs; without one the inputs ARE the raw tags.
    const tags = [...referenceRawTags(ref), targetTag];
    // MODEL-IMPORT-011. A period instead of rows: read the same tags from the
    // picked PI source over it (the original fetch path), so the dataset, the
    // identity spec + PSI reference and the check are exactly those of rows.
    if (period) {
      return this.buildImportDataset(user, draft, {
        sourceId: dto.sourceId,
        featureTags,
        targetTag,
        tags,
        materialize: (datasetDraftId) =>
          this.datasetDrafts.materializeDraftArtifactService(
            user,
            datasetDraftId,
            {
              sourceId: dto.sourceId,
              tags,
              startTime: new Date(Date.parse(period.start)).toISOString(),
              endTime: new Date(Date.parse(period.end)).toISOString(),
              ...(ref.interval ? { summaryDuration: ref.interval } : {}),
            },
          ),
        description: ref.features
          ? "Reference data read from PI over an imported model's evaluation period, with the model's features computed by the platform recipe; no cleaning or scaling."
          : "Reference data read from PI over an imported model's evaluation period: no cleaning, feature engineering or scaling.",
        features: ref.features,
        liveInterval: ref.interval,
        ranges: ref.ranges,
        extraConfig: {
          inputOrigin: REFERENCE_INPUT_ORIGIN,
          ...(ref.metrics ? { referenceMetrics: ref.metrics } : {}),
          referencePeriod: period,
          ...(ref.interval ? { referenceInterval: ref.interval } : {}),
          ...(ref.features ? { referenceFeatures: ref.features } : {}),
          ...(ref.trainedWith ? { trainedWith: ref.trainedWith } : {}),
        },
      });
    }
    const rows = referenceRows(ref);
    return this.buildImportDataset(user, draft, {
      sourceId: dto.sourceId,
      featureTags,
      targetTag,
      tags,
      materialize: (datasetDraftId) =>
        this.datasetDrafts.materializeDraftRowsArtifactService(
          user,
          datasetDraftId,
          { sourceId: dto.sourceId, tags, rows },
        ),
      description:
        "Reference data from an imported model's reference file: no cleaning, feature engineering or scaling.",
      ranges: ref.ranges,
      extraConfig: {
        inputOrigin: REFERENCE_INPUT_ORIGIN,
        ...(ref.metrics ? { referenceMetrics: ref.metrics } : {}),
        referenceRowCount: rows.length,
        ...(ref.trainedWith ? { trainedWith: ref.trainedWith } : {}),
      },
    });
  }

  /** Draft, BRONZE, identity spec, FINAL, save, link — the one sequence both
   *  ways into an import dataset share. */
  private async buildImportDataset(
    user: Auth.UserPayload,
    draft: {
      id: string;
      workspaceId: string;
      name: string | null;
      datasetId: string | null;
    },
    plan: {
      sourceId: string;
      featureTags: string[];
      targetTag: string;
      tags: string[];
      materialize: (
        datasetDraftId: string,
      ) => Promise<{ data: { id: string } }>;
      description: string;
      extraConfig: Record<string, unknown>;
      /** MODEL-IMPORT-014. Recipe computing `featureTags` from `tags`. */
      features?: ReferenceFeature[];
      /** The live fetch step (`sourceFetchConfigs`); default 1m. */
      liveInterval?: string;
      /** MODEL-IMPORT-016. Per-tag operating range for input drift. */
      ranges?: Record<string, { min: number; max: number }>;
    },
  ) {
    const modelDraftId = draft.id;
    const { tags, targetTag } = plan;

    const label = draft.name?.trim() || 'Untitled model';
    const datasetName = `Model import · ${label} · ${modelDraftId.slice(0, 8)}-${Date.now().toString(36)}`;

    const dsDraft = (
      await this.datasetDrafts.createDraftService(user, {
        workspaceId: draft.workspaceId,
        sourceIds: [plan.sourceId],
        name: datasetName,
      })
    ).data;

    try {
      const bronze = (await plan.materialize(dsDraft.id)).data;

      let promoteId = bronze.id;
      if (plan.features && plan.features.length > 0) {
        // MODEL-IMPORT-014. The model's inputs are engineered features: the
        // platform's recipe computes them from the raw readings into a SILVER
        // child, whose spec records the recipe so live inference replays it.
        const derived = (
          await this.datasetDrafts.deriveDraftImportFeaturesService(
            user,
            dsDraft.id,
            {
              bronzeId: bronze.id,
              features: plan.features.map((f, i) => ({
                id: `f${i + 1}`,
                ...toRecipeStep(f),
              })),
              inputs: plan.featureTags,
              targetY: targetTag,
              ...(plan.ranges ? { ranges: plan.ranges } : {}),
            },
          )
        ).data;
        promoteId = derived.id;
      } else {
        // The raw frame needs a feature spec to be scored like any other
        // artifact (`model-run-score` refuses a run without one). Written
        // before promote so the FINAL inherits it and Save's adopt copies it.
        const bronzeRow = await this.prisma.datasetArtifact.findUniqueOrThrow({
          where: { id: bronze.id },
          select: { objectKey: true },
        });
        const spec = await writeIdentityFeatureSpec({
          source_key: bronzeRow.objectKey,
          target_y: targetTag,
          ...(plan.ranges ? { ranges: plan.ranges } : {}),
        });
        await this.prisma.datasetArtifact.update({
          where: { id: bronze.id },
          data: { featureSpecKey: spec.feature_spec_key },
        });
      }

      const final = (
        await this.datasetDrafts.promoteDraftArtifactToFinalService(
          user,
          dsDraft.id,
          promoteId,
          {},
        )
      ).data;

      const saved = (
        await this.datasetDrafts.saveDraftAsDatasetService(user, dsDraft.id, {
          name: datasetName,
          description: plan.description,
          tags,
          pipelineConfig: {
            origin: 'model-import',
            rawInput: true,
            modelDraftId,
            featureTags: plan.featureTags,
            targetTag,
            // What a live schedule reads (inference-window resolveSourceBinding):
            // the raw PI tags and the fetch step. Without them a deployed
            // uploaded model could not be scheduled. The target is IN the
            // list, as on a platform-trained dataset: the hourly fetch reads
            // the lab tag's held value, which Monitoring draws as "Actual"
            // (MODEL-SERVE-009-T05). It never enters the scored frame
            // (feature_columns), so the model is not given it.
            baseTags: [...new Set([...plan.tags, targetTag])],
            sourceFetchConfigs: {
              [plan.sourceId]: { intervalTime: plan.liveInterval ?? '1m' },
            },
            ...plan.extraConfig,
          },
        })
      ).data;

      await this.prisma.modelDraft.update({
        where: { id: modelDraftId },
        data: { datasetId: saved.id, targetY: targetTag },
      });

      // Only now that the new dataset is safely in place: a failed retry must
      // never cost the user the one they already had.
      await this.discardPreviousImportDataset(
        modelDraftId,
        draft.workspaceId,
        draft.datasetId,
        saved.id,
      );

      return {
        statusCode: 201,
        message: 'Import dataset created successfully',
        type: 'SUCCESS' as const,
        data: {
          datasetId: saved.id,
          datasetName,
          versionId: saved.versionId,
          finalArtifactId: final.id,
          rowCount: final.rowCount,
          columnCount: final.columnCount,
          missingPct: final.missingPct,
          featureTags: plan.featureTags,
          targetTag,
        },
      };
    } catch (err) {
      // Nothing was saved: close the dataset draft so its BRONZE bytes are
      // reclaimed by the idle sweep instead of being left open. Best effort —
      // the original failure is what the caller needs to see.
      await this.datasetDrafts
        .abandonDraftService(user, dsDraft.id)
        .catch((abandonErr: unknown) =>
          this.log.warn(
            `could not abandon dataset draft ${dsDraft.id} after a failed import: ${
              abandonErr instanceof Error
                ? abandonErr.message
                : String(abandonErr)
            }`,
          ),
        );
      throw err;
    }
  }

  private presentImport(row: {
    id: string;
    fileName: string;
    sizeBytes: bigint;
    checksum: string;
    status: string;
    validation: unknown;
    approvedAt: Date | null;
    createdAt: Date;
    inspectStatus?: string | null;
    inspectInputNames?: unknown;
    inspectInputCount?: number | null;
    inspectError?: string | null;
  }) {
    return {
      id: row.id,
      fileName: row.fileName,
      // A model file is capped well under 2^53 bytes, so this is exact.
      sizeBytes: Number(row.sizeBytes),
      checksum: row.checksum,
      status: row.status,
      validation: row.validation ?? null,
      // An administrator's approval, which an uploaded model needs before it can
      // be deployed. Null until then.
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
      // MODEL-IMPORT-005. Which inputs the model expects, read in the sandbox
      // after upload. A hint for Step 1; the check still decides.
      inspection: row.inspectStatus
        ? {
            status: row.inspectStatus,
            inputNames: stringList(row.inspectInputNames),
            inputCount: row.inspectInputCount ?? null,
            error: row.inspectError ?? null,
          }
        : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** The draft's current uploaded model, or null before one is uploaded. */
  async getImportService(user: Auth.UserPayload, modelDraftId: string) {
    await this.reachableDraft(modelDraftId, user);
    const row = await this.prisma.modelImport.findFirst({
      where: { modelDraftId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      statusCode: 200,
      message: 'Model import fetched',
      type: 'SUCCESS' as const,
      data: row ? this.presentImport(row) : null,
    };
  }

  /**
   * MODEL-IMPORT-003. Stores an uploaded .joblib / .pkl as BYTES. Nothing here
   * or in the connector opens it: loading a pickle runs code, so only the
   * isolated trainer container does (MODEL-IMPORT-004). A new upload replaces
   * the draft's previous one; the new row is written first so a failure never
   * costs the user the file they already had.
   *
   * Streamed to a temp file and on to python, never held in memory. The
   * multipart plugin is registered with a 5 MB cap (main.ts), so the model
   * ceiling is passed per call; exceeding it truncates the stream rather than
   * throwing, which is checked explicitly.
   */
  async uploadModelService(
    user: Auth.UserPayload,
    modelDraftId: string,
    req: FastifyRequest,
  ) {
    const draft = await this.writableDraft(modelDraftId, user);

    const max = maxModelImportUploadBytes();
    const upload = await req.file({ limits: { fileSize: max } });
    if (!upload) throw fail(400, 'No file uploaded');
    const fileName = upload.filename || 'model.joblib';
    if (!isAllowedModelFileName(fileName)) {
      // Drain what the client is still sending; it would otherwise stall.
      upload.file.resume();
      throw fail(400, 'Upload a .joblib, .pkl or .pickle file');
    }

    const importId = randomUUID();
    const prefix = modelImportPrefix(draft.id, importId);
    const stored = await this.streamToConnector(upload, fileName, prefix, max);

    const previous = await this.prisma.modelImport.findMany({
      where: { modelDraftId },
      select: { id: true },
    });
    const created = await this.recordImport(
      user,
      draft.workspaceId,
      modelDraftId,
      importId,
      stored,
    );

    // Only now that the new row exists: replace what was there before.
    for (const old of previous) {
      try {
        await this.prisma.modelImport.delete({ where: { id: old.id } });
        await this.dropStoredImport(modelDraftId, old.id);
      } catch (err) {
        this.log.warn(
          `could not remove previous model import ${old.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // MODEL-IMPORT-005. Read which inputs the model expects, in the sandbox.
    // Best effort and never awaited by the user: a lost enqueue is repaired by
    // the dispatch sweep, and Step 1 works by hand until the answer arrives.
    void this.inspection
      .start(created.id)
      .catch((err: unknown) =>
        this.log.warn(
          `could not queue the inspection of ${created.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
      );

    return {
      statusCode: 201,
      message: 'Model file uploaded successfully',
      type: 'SUCCESS' as const,
      data: this.presentImport(created),
    };
  }

  /**
   * Land the multipart part in a temp file and forward it to python, deleting
   * the file afterwards whatever happens. The upload is NEVER held in memory.
   */
  private async streamToConnector(
    upload: NonNullable<Awaited<ReturnType<FastifyRequest['file']>>>,
    fileName: string,
    prefix: string,
    max: number,
  ): Promise<PythonModelImportUpload> {
    const path = join(tmpdir(), `model-import-${randomUUID()}.bin`);
    try {
      await pipeline(upload.file, createWriteStream(path));
      if (upload.file.truncated) {
        throw fail(
          413,
          `The file is over ${describeBytes(max)}. Save a smaller model, or ask an admin to raise the limit.`,
        );
      }
      if ((await stat(path)).size === 0) {
        throw fail(400, 'The uploaded file is empty.');
      }
      const stored = PythonModelImportUploadSchema.parse(
        await postMultipartFileToPython<unknown>(
          '/v1/model-imports/upload',
          {
            fields: { key_prefix: prefix },
            file: { path, name: fileName, type: 'application/octet-stream' },
          },
          PYTHON_TIMEOUT.csvUpload,
        ),
      );
      if (stored.object_key !== modelImportKey(prefix)) {
        throw fail(
          502,
          'The data connector stored the file somewhere unexpected.',
        );
      }
      return stored;
    } finally {
      await rm(path, { force: true });
    }
  }

  /** The row that makes the stored bytes referenced. If it cannot be written
   *  the bytes are removed, so nothing is left pointing at nothing. */
  private async recordImport(
    user: Auth.UserPayload,
    workspaceId: string,
    modelDraftId: string,
    importId: string,
    stored: PythonModelImportUpload,
  ) {
    try {
      // The row and its trail in ONE transaction: an upload that is on record
      // always has its line in the workspace log, and a failed one never does.
      const [created] = await this.prisma.$transaction([
        this.prisma.modelImport.create({
          data: {
            id: importId,
            modelDraftId,
            fileName: stored.file_name,
            objectKey: stored.object_key,
            sizeBytes: BigInt(stored.size_bytes),
            checksum: stored.checksum,
            createdById: user.id,
            // MODEL-IMPORT-005. Queued for its input read as it is created, so
            // the dispatch sweep finds it even if the enqueue below is lost.
            inspectStatus: 'PENDING',
          },
        }),
        logEntry(this.prisma, {
          workspaceId,
          userId: user.id,
          action: 'MODEL_IMPORT_UPLOADED',
          details: { subject: stored.file_name },
        }),
      ]);
      return created;
    } catch (err) {
      await this.dropStoredImport(modelDraftId, importId);
      throw err;
    }
  }

  /**
   * MODEL-IMPORT-004. Launches the sandbox check: an ordinary run (same claim,
   * token, container, completion) whose algorithm is `imported`, so the trainer
   * LOADS the uploaded file and scores it instead of fitting one. This is the
   * only way an `imported` run is created — the public draft-run route
   * validates against the trainable algorithms and refuses it — and it requires
   * the same manage rule as the upload, because launching it is what executes
   * the file.
   *
   * Creates NO Model row (CLAUDE.md §8). The upload's status moves to VALIDATING
   * before the container starts, so a fast completion can never be overwritten
   * by this write, and is put back if the launch itself fails.
   */
  async startImportRunService(
    user: Auth.UserPayload,
    modelDraftId: string,
    dto: StartImportRunDto,
  ) {
    const draft = await this.writableDraft(modelDraftId, user);
    if (!draft.datasetId || !draft.targetY) {
      throw fail(
        409,
        'Pick the data source and tags first: the model is checked against them.',
      );
    }
    const upload = await this.prisma.modelImport.findFirst({
      where: { modelDraftId },
      orderBy: { createdAt: 'desc' },
    });
    if (!upload) throw fail(409, 'Upload a model file first.');
    if (upload.status === 'VALIDATING') {
      throw fail(409, 'This model is already being checked.');
    }

    const dataset = await this.prisma.dataset.findFirst({
      where: {
        id: draft.datasetId,
        workspaceId: draft.workspaceId,
        pipelineConfig: { path: ['origin'], equals: 'model-import' },
      },
      select: { id: true, pipelineConfig: true },
    });
    const config = dataset?.pipelineConfig;
    const featureTags =
      typeof config === 'object' && config !== null && !Array.isArray(config)
        ? (config as Record<string, unknown>).featureTags
        : undefined;
    if (
      !dataset ||
      !Array.isArray(featureTags) ||
      featureTags.length === 0 ||
      !featureTags.every((t): t is string => typeof t === 'string')
    ) {
      throw fail(
        409,
        'This draft has no import dataset. Pick the data source and tags first.',
      );
    }
    const final = await this.prisma.datasetArtifact.findFirst({
      where: { datasetId: dataset.id, type: 'FINAL' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!final) throw fail(409, 'The import dataset has no saved data yet.');
    const fromReference =
      (config as Record<string, unknown>).inputOrigin ===
      REFERENCE_INPUT_ORIGIN;

    await this.prisma.modelImport.update({
      where: { id: upload.id },
      data: { status: 'VALIDATING', validation: PrismaTypes.DbNull },
    });
    try {
      const run = await this.runs.launchDraftRun(modelDraftId, {
        goldArtifactId: final.id,
        targetY: draft.targetY,
        algorithm: 'imported',
        hyperparameters: {
          importId: upload.id,
          // MODEL-IMPORT-007. Reference rows are the model's own evaluation
          // set: score them all instead of skipping the earlier part.
          ...(fromReference ? { [SCORE_ALL_ROWS_FLAG]: true } : {}),
        },
        trainTestSplit: dto.trainTestSplit ?? 0.5,
        featureColumns: featureTags,
      });
      return {
        statusCode: 201,
        message: 'Model check started',
        type: 'SUCCESS' as const,
        data: { runId: run.id, importId: upload.id },
      };
    } catch (err) {
      await this.prisma.modelImport
        .update({
          where: { id: upload.id },
          data: { status: upload.status },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  /**
   * MODEL-IMPORT-010. "Upload a new version" only: the checked upload and the
   * model's LIVE version, scored on the SAME reference rows and lab values.
   *
   * The live version's own recipe is replayed over the upload's raw reference
   * rows (python, the inference-window path), the rows both can score are kept,
   * and the live version is scored on them by serving — routed per version,
   * so an uploaded live version goes only to the isolated instance. Reads and
   * scores; writes nothing, and creates no Model or version.
   *
   * Whenever a like-for-like comparison is not possible, returns
   * `comparable: false` with the reason (a 200, not an error): the page then
   * falls back to the two versions' own figures and says why.
   */
  async compareWithLiveVersionService(
    user: Auth.UserPayload,
    modelDraftId: string,
  ) {
    const draft = await this.reachableDraft(modelDraftId, user);
    if (!draft.targetModelId) {
      throw fail(409, 'This draft is not a new version of an existing model.');
    }
    const ok = <T extends object>(data: T) => ({
      statusCode: 200,
      message: 'Comparison computed',
      type: 'SUCCESS' as const,
      data,
    });
    const notComparable = (reason: string) =>
      ok({ comparable: false as const, reason });

    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { modelDraftId, algorithm: 'imported', status: 'SUCCEEDED' },
      orderBy: { createdAt: 'desc' },
      select: { goldObjectKey: true, predictionsKey: true },
    });
    if (!run?.predictionsKey) {
      return notComparable('Check the uploaded model first.');
    }
    const live = await this.prisma.modelVersion.findFirst({
      where: { modelId: draft.targetModelId, stage: 'PRODUCTION' },
      select: { id: true, version: true, featureSpecKey: true },
    });
    if (!live) {
      return notComparable(
        'The model has no live version to score on these rows.',
      );
    }
    if (!live.featureSpecKey || !this.descriptor) {
      return notComparable(
        `Version ${live.version} records no feature recipe to rebuild its inputs from.`,
      );
    }

    try {
      const d = (await this.descriptor.getDescriptorByVersionIdService(live.id))
        .data;
      if (d.sequenceLength) {
        return notComparable(
          `Version ${live.version} is a sequence model, which scores from runs of consecutive rows; the reference rows are compared by their own figures only.`,
        );
      }
      const frame = await referenceCompare({
        source_key: run.goldObjectKey,
        predictions_key: run.predictionsKey,
        feature_spec_key: live.featureSpecKey,
        feature_columns: d.featureColumns,
      });
      if (frame.rows.length === 0) {
        return notComparable(
          `No reference row has every input version ${live.version} needs.`,
        );
      }
      const livePredictions: (number | null)[] = [];
      for (const part of chunk(frame.rows, PREDICT_CHUNK)) {
        const res = await predictRows({
          modelId: d.modelId,
          algorithm: d.algorithm,
          rows: part.map((r) => r.features),
        });
        livePredictions.push(...res.predictions);
      }
      if (livePredictions.length !== frame.rows.length) {
        return notComparable(
          'Serving returned a different number of predictions.',
        );
      }
      // A row the live version could not score leaves BOTH sides, so the two
      // sets of metrics stay over identical rows.
      const scored = frame.rows.flatMap((r, i) => {
        const predicted = livePredictions[i];
        return typeof predicted === 'number' ? [{ ...r, predicted }] : [];
      });
      if (scored.length === 0) {
        return notComparable(
          `Version ${live.version} returned no prediction for the reference rows.`,
        );
      }
      const actual = scored.map((r) => r.y_true);
      return ok({
        comparable: true as const,
        version: live.version,
        rows: scored.length,
        skippedRows: frame.skipped_rows + (frame.rows.length - scored.length),
        current: regressionMetrics(
          actual,
          scored.map((r) => r.predicted),
        ),
        upload: regressionMetrics(
          actual,
          scored.map((r) => r.y_pred_upload),
        ),
      });
    } catch (err) {
      return notComparable(
        `Version ${live.version} could not be scored on the reference rows: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** Best effort: the object is unreferenced, so a failure here is a logged
   *  leak of bytes, never a failed request. */
  private async dropStoredImport(modelDraftId: string, importId: string) {
    try {
      await postToPython(
        '/v1/model-imports/delete',
        { key_prefix: modelImportPrefix(modelDraftId, importId) },
        PYTHON_TIMEOUT.metadata,
      );
    } catch (err) {
      this.log.warn(
        `could not delete stored model import ${importId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
