import { logEntry } from '@/lib/workspace-log';
import { Injectable } from '@nestjs/common';
import { PrismaService, PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { assertWorkspaceCapacity } from '@/lib/workspace-limits';
import { noteIfAtLimit } from '@/lib/activity';
import { getRunManifest } from '@/lib/python-preprocess-client';
import {
  buildModelVersionData,
  nextModelVersionNumber,
} from '@/lib/model-version-from-run';
import { IMPORTED_ALGORITHM } from '@/lib/model-import-approval';
import { ModelConfigSchema } from '@/api/v1/model/authorized/dto/model.authorized.dto';
import {
  type CreateModelDraftDto,
  type ListModelDraftQueryDto,
  type PatchModelDraftDto,
  type SaveModelDraftDto,
  type SelectDraftRunDto,
} from './dto/model-draft.authorized.dto';

const NODE_INCLUDE = {
  nodes: {
    select: {
      id: true,
      data: true,
      planId: true,
      plan: { select: { id: true, name: true } },
    },
  },
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * ModelDraft — the Model Creation wizard's server-side owner while no
 * `Model` row exists yet (MODEL-FLOW-002, see decisions.draft_persistence
 * and CLAUDE.md §8). A training container has no browser: it authenticates
 * with a run token hashed into a `ModelTrainingRun` row, reads its spec
 * from `/claim`, and writes logs/metrics back over HTTP — none of which a
 * client-only jotai draft can serve. This is the row it reads instead.
 *
 * Mirrors `DatasetDraftAuthorizedService`'s access-control shape closely —
 * `assertModelAccess` (model-run-launch.authorized.service.ts) cannot be
 * reused here, both because it resolves through `model.workspaceId` (no
 * Model exists pre-Save) and because its own comment documents the
 * module-cycle constraint that blocks importing it directly.
 */

/** A stored JSON value as a list of strings, or null when it is not one. */
function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
    ? value
    : null;
}

/**
 * MODEL-IMPORT-006-T04. Why a new uploaded version does not take the same
 * inputs as the current one, or null when it does. Inputs compare as a SET:
 * the trainer feeds a model in its own recorded order, so the order the tags
 * were picked in does not make two files different.
 */
export function inputMismatch(
  current: { featureColumns: unknown; targetY: string } | null,
  next: { featureColumns: unknown; targetY: string },
): string | null {
  if (!current) return null;
  if (current.targetY !== next.targetY) {
    return `it predicts ${next.targetY}, not ${current.targetY}.`;
  }
  const was = stringList(current.featureColumns);
  const now = stringList(next.featureColumns);
  // A version that recorded no inputs cannot be compared; only a recorded
  // difference refuses.
  if (!was || !now) return null;
  const missing = was.filter((t) => !now.includes(t));
  const added = now.filter((t) => !was.includes(t));
  if (missing.length === 0 && added.length === 0) return null;
  const parts: string[] = [];
  if (missing.length) parts.push(`missing ${missing.join(', ')}`);
  if (added.length) parts.push(`adds ${added.join(', ')}`);
  return parts.join('; ') + '.';
}

@Injectable()
export class ModelDraftAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  // ── access ───────────────────────────────────────────────────────────────

  /**
   * The one owner-or-member workspace filter every route here scopes by.
   * Extracted so the list (MODEL-FLOW-010-T08) filters by exactly the clause
   * the single-draft asserts already enforce — a second, hand-written copy is
   * how a list ends up broader than the GET it links to.
   */
  private workspaceScope(user: Auth.UserPayload) {
    const isAdmin = user.role === 'ADMIN';
    return {
      deletedAt: null,
      ...(isAdmin
        ? {}
        : {
            OR: [
              { ownerId: user.id },
              { members: { some: { userId: user.id } } },
            ],
          }),
    };
  }

  private async assertWorkspaceAccess(
    workspaceId: string,
    user: Auth.UserPayload,
  ) {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ...this.workspaceScope(user) },
      select: { id: true },
    });
    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }
  }

  /** Owner-or-member on the draft's workspace, matching assertDraftAccess. */
  private async assertDraftAccess(draftId: string, user: Auth.UserPayload) {
    const draft = await this.prisma.modelDraft.findFirst({
      where: { id: draftId, workspace: this.workspaceScope(user) },
    });
    if (!draft) {
      throw new AppException({
        statusCode: 404,
        message: 'Model draft not found',
        type: 'ERROR',
      });
    }
    return draft;
  }

  // ── draft lifecycle ──────────────────────────────────────────────────────

  async createDraftService(user: Auth.UserPayload, dto: CreateModelDraftDto) {
    await this.assertWorkspaceAccess(dto.workspaceId, user);
    const target = dto.targetModelId
      ? await this.assertNewVersionTarget(dto.targetModelId, dto.workspaceId)
      : null;
    const draft = await this.prisma.modelDraft.create({
      data: {
        workspaceId: dto.workspaceId,
        // A new version keeps its model's name and place.
        name: target ? target.name : dto.name,
        plantId: dto.plantId,
        nodeId: target ? (target.nodesId ?? undefined) : dto.nodeId,
        datasetId: dto.datasetId,
        targetModelId: target?.id,
        createdById: user.id,
      },
    });

    return {
      statusCode: 201,
      message: 'Model draft created successfully',
      type: 'SUCCESS' as const,
      data: this.mapDraft(draft),
    };
  }

  /**
   * MODEL-IMPORT-006-T04. The model a "new version" draft adds to: in the same
   * workspace, and itself uploaded from outside the platform (a trained model
   * gets new versions by retraining, never by an upload).
   */
  private async assertNewVersionTarget(modelId: string, workspaceId: string) {
    const model = await this.prisma.model.findFirst({
      where: { id: modelId, workspaceId },
      select: { id: true, name: true, nodesId: true },
    });
    if (!model) {
      throw new AppException({
        statusCode: 404,
        message: 'Model not found in this workspace.',
        type: 'ERROR',
      });
    }
    const latest = await this.prisma.modelVersion.findFirst({
      where: { modelId },
      orderBy: { version: 'desc' },
      select: { algorithm: true },
    });
    if (latest?.algorithm !== IMPORTED_ALGORITHM) {
      throw new AppException({
        statusCode: 422,
        message:
          'Only a model uploaded from outside the platform takes a new ' +
          'version by upload. Retrain this model instead.',
        type: 'ERROR',
      });
    }
    return model;
  }

  /**
   * Drafts the user can reach, newest-touched first (MODEL-FLOW-010-T08) —
   * the only way back into a wizard the user left to go and edit a dataset.
   *
   * Both filters are optional and neither widens access: the workspace scope
   * is applied regardless, so an unfiltered call lists the caller's own
   * drafts rather than everyone's. `updatedAt` orders it because that is what
   * "the one I was just in" means to the user; `createdAt` would bury a
   * long-running draft under fresher abandoned ones.
   */
  async listDraftsService(
    user: Auth.UserPayload,
    query: ListModelDraftQueryDto,
  ) {
    // Explicit 404 for an inaccessible workspace rather than an empty list:
    // asking for a workspace that is not yours is a different fact from
    // having no drafts in one that is.
    if (query.workspaceId) {
      await this.assertWorkspaceAccess(query.workspaceId, user);
    }

    const drafts = await this.prisma.modelDraft.findMany({
      where: {
        ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
        ...(query.status ? { status: query.status } : {}),
        workspace: this.workspaceScope(user),
      },
      orderBy: { updatedAt: 'desc' },
    });

    return {
      statusCode: 200,
      message: 'Model drafts fetched successfully',
      type: 'SUCCESS' as const,
      data: drafts.map((draft) => this.mapDraft(draft)),
    };
  }

  async getDraftService(user: Auth.UserPayload, draftId: string) {
    const draft = await this.assertDraftAccess(draftId, user);
    const resolvedRunId = await this.resolveActiveRunId(draft);
    return {
      statusCode: 200,
      message: 'Model draft fetched successfully',
      type: 'SUCCESS' as const,
      data: { ...this.mapDraft(draft), resolvedRunId },
    };
  }

  /**
   * MODEL-FLOW-018-T02. THREE sources, precedence stated ONCE, here, so
   * Evaluation and Save Model adoption can never disagree about which run
   * they mean:
   *
   *   1. `draft.selectedRunId` — a STANDALONE selection (this feature): a
   *      user's explicit choice for a run no ModelCandidateJob owns (a
   *      one-at-a-time launch, or any CV run — CV and Find Best Model are
   *      mutually exclusive, so a CV run can never belong to a sweep).
   *      Written by `selectDraftRunService` below; CLEARED by every
   *      `launchDraftRun` call and by `selectCandidateService`, so it can
   *      never outlive the choice it recorded and a job-level selection
   *      always wins over a stale standalone one.
   *   2. The draft's most recent TERMINAL candidate job's own
   *      `selectedRunId ?? bestRunId` (MODEL-FLOW-013-T08) — a user's
   *      override of the metric's winner, or the metric's own winner.
   *      `status` is filtered INSIDE the query (T01's fix) so a newer
   *      QUEUED/RUNNING job can never shadow an older terminal one's
   *      selection by outranking it in `orderBy` alone.
   *   3. `draft.currentRunId` — an ordinary single-run launch, or a job's
   *      own completion branch. Unchanged by this feature: this resolver is
   *      a READ, never a write, so `currentRunId` keeps its existing
   *      writers (`launchDraftRun`'s transaction, a non-candidate run's own
   *      completion branch, and `advanceJobForRun`'s completion branch).
   *
   * Evaluation (`useDraftRunEvaluation`'s `resolveRunId`) reads this field;
   * Save Model adoption (`saveDraftService` below) reads it too.
   */
  private async resolveActiveRunId(draft: {
    id: string;
    currentRunId: string | null;
    selectedRunId: string | null;
  }): Promise<string | null> {
    if (draft.selectedRunId) return draft.selectedRunId;

    const job = await this.prisma.modelCandidateJob.findFirst({
      where: {
        modelDraftId: draft.id,
        status: { in: ['SUCCEEDED', 'FAILED', 'CANCELED'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { selectedRunId: true, bestRunId: true },
    });
    if (job) {
      const resolved = job.selectedRunId ?? job.bestRunId;
      if (resolved) return resolved;
    }
    return draft.currentRunId;
  }

  /**
   * MODEL-FLOW-018-T02. Writes ONLY `ModelDraft.selectedRunId` — never
   * `currentRunId`, which keeps its existing writers untouched (see
   * `resolveActiveRunId`'s own comment). Mirrors
   * `selectCandidateService`'s refusal shape (model-candidate-job.
   * authorized.service.ts) rather than inventing a second vocabulary for
   * the same checks, with one addition: a run that belongs to a candidate
   * job still QUEUED/RUNNING is refused too (MODEL-FLOW-012-T11's deferred
   * job-level rule, discharged here) — that run's job may still overwrite
   * it, and a selection made mid-sweep has no coherent meaning.
   *
   * Target/dataset mismatch is NOT refused here — `saveDraftService` derives
   * the whole saved config from the adopted run, never from the draft's own
   * `datasetId`, so a mismatch against the draft's CURRENT Step 2 dataset
   * creates no inconsistency at Save Model. The client warns; this route
   * does not refuse a perfectly good, already-trained run over an unrelated
   * later Step 2 change.
   */
  async selectDraftRunService(
    user: Auth.UserPayload,
    draftId: string,
    dto: SelectDraftRunDto,
  ) {
    const draft = await this.assertDraftAccess(draftId, user);
    if (draft.status === 'SAVED') {
      throw new AppException({
        statusCode: 409,
        message:
          'Draft has already been saved as a Model — its runs are frozen.',
        type: 'ERROR',
      });
    }
    if (draft.status === 'ABANDONED') {
      throw new AppException({
        statusCode: 409,
        message: 'This draft has been abandoned.',
        type: 'ERROR',
      });
    }

    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: dto.runId, modelDraftId: draftId },
      select: { status: true, candidateJobId: true },
    });
    if (!run) {
      throw new AppException({
        statusCode: 400,
        message: `${dto.runId} is not a run of this draft.`,
        type: 'ERROR',
      });
    }
    if (run.status === 'QUEUED' || run.status === 'RUNNING') {
      throw new AppException({
        statusCode: 400,
        message: `${dto.runId} is ${run.status}, not terminal — selection is only meaningful once it has a result.`,
        type: 'ERROR',
      });
    }
    if (run.status !== 'SUCCEEDED') {
      throw new AppException({
        statusCode: 400,
        message: `${dto.runId} is ${run.status} — there is nothing to carry forward.`,
        type: 'ERROR',
      });
    }
    if (run.candidateJobId) {
      const job = await this.prisma.modelCandidateJob.findUnique({
        where: { id: run.candidateJobId },
        select: { status: true },
      });
      if (job && (job.status === 'QUEUED' || job.status === 'RUNNING')) {
        throw new AppException({
          statusCode: 400,
          message: `This run's candidate job is still ${job.status} — selection is only meaningful once the job finishes.`,
          type: 'ERROR',
        });
      }
    }

    const updated = await this.prisma.modelDraft.update({
      where: { id: draftId },
      data: { selectedRunId: dto.runId },
    });
    return {
      statusCode: 200,
      message: 'Run selected',
      type: 'SUCCESS' as const,
      data: this.mapDraft(updated),
    };
  }

  /**
   * Whichever fields changed, not the whole config — Step 2 debounces this
   * per edit. Refuses (409) once the draft is SAVED: an already-adopted
   * draft's config must not keep drifting after the Model it fed exists.
   *
   * MODEL-FLOW-011: also refuses ABANDONED, for the open-tab case a sweep
   * introduces. Before this, a draft the sweep abandoned while the wizard
   * sat open kept accepting the debounced PATCH (into
   * useModelDraftSync's silent catch) — the user would learn nothing until
   * Start Training refused the row for a completely different reason
   * (assertDraftWritableStatus). Refusing here surfaces it at the very next
   * edit instead.
   */
  async patchDraftService(
    user: Auth.UserPayload,
    draftId: string,
    dto: PatchModelDraftDto,
  ) {
    const existing = await this.assertDraftAccess(draftId, user);
    if (existing.status === 'SAVED') {
      throw new AppException({
        statusCode: 409,
        message:
          'Draft has already been saved as a Model — its configuration ' +
          'can no longer be edited.',
        type: 'ERROR',
      });
    }
    if (existing.status === 'ABANDONED') {
      throw new AppException({
        statusCode: 409,
        message:
          'This draft was abandoned (idle too long, or removed) and can no ' +
          'longer be edited. Start a new model from Step 1.',
        type: 'ERROR',
      });
    }
    const draft = await this.prisma.modelDraft.update({
      where: { id: draftId },
      data: {
        name: dto.name,
        plantId: dto.plantId,
        nodeId: dto.nodeId,
        datasetId: dto.datasetId,
        targetY: dto.targetY,
        algorithm: dto.algorithm,
        hyperparameters: dto.hyperparameters,
        splitRatio: dto.splitRatio,
      },
    });
    return {
      statusCode: 200,
      message: 'Model draft updated successfully',
      type: 'SUCCESS' as const,
      data: this.mapDraft(draft),
    };
  }

  /**
   * Abandon rather than delete: the runs the draft owns stay in Postgres —
   * only the draft's own status changes, so a stale wizard tab that keeps
   * polling gets an honest ABANDONED rather than a 404 for a row that
   * vanished under it. Mirrors abandonDraftService's own rationale.
   */
  async abandonDraftService(user: Auth.UserPayload, draftId: string) {
    await this.assertDraftAccess(draftId, user);
    const draft = await this.prisma.modelDraft.update({
      where: { id: draftId },
      data: { status: 'ABANDONED' },
    });
    return {
      statusCode: 200,
      message: 'Model draft abandoned',
      type: 'SUCCESS' as const,
      data: this.mapDraft(draft),
    };
  }

  private isUniqueViolation(err: unknown): boolean {
    return (
      err instanceof PrismaTypes.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    );
  }

  /** `ModelTrainingRun.splitSpec` is untyped Json — `{method, ratio, ...}` at
   *  launch (`model-run-launch.authorized.service.ts`), `ratio` a FRACTION
   *  (0.5-0.95). Narrowed by hand rather than cast, per CLAUDE.md's "no any". */
  private extractSplitRatio(splitSpec: unknown): number | null {
    if (!isPlainObject(splitSpec)) return null;
    const ratio = splitSpec.ratio;
    return typeof ratio === 'number' ? ratio : null;
  }

  /**
   * MODEL-FLOW-016-T12. The adopted run's CV provenance, or `null` for an
   * ordinary chronological run — see `ModelConfigSchema.crossValidation` for
   * why a saved Model has to carry this at all.
   *
   * Read off `splitSpec`, NOT `cvFoldsKey`: `triggerScoringService` keys its
   * own CV check on `cvFoldsKey` because that is the durable typed column
   * set only by a CV run's `complete()`, but it carries no k — and k is
   * exactly what this field exists to record. `splitSpec.method` is the same
   * discriminant `SplitSpecSchema`'s discriminated union switches on, and
   * `claim()` already narrows this untyped Json the same way.
   *
   * `holdoutScored` comes from the run's own `holdoutMetrics` column rather
   * than a re-derivation: `scoreCompleteService` is its only writer, so a
   * non-null value IS the fact that the refit has a held-out number.
   */
  private extractCvConfig(
    splitSpec: unknown,
    holdoutMetrics: unknown,
  ): {
    method: 'cv_expanding';
    nSplits: number;
    holdoutScored: boolean;
  } | null {
    if (!isPlainObject(splitSpec)) return null;
    if (splitSpec.method !== 'cv_expanding') return null;
    const nSplits = splitSpec.n_splits;
    if (typeof nSplits !== 'number' || !Number.isInteger(nSplits)) return null;
    return {
      method: 'cv_expanding',
      nSplits,
      holdoutScored: holdoutMetrics != null,
    };
  }

  /** `ModelTrainingRun.hyperparameters` is untyped Json, but every value on
   *  it already passed `HyperparametersSchema` at launch — this narrows the
   *  type for `ModelConfigSchema`, it does not re-validate; a non-scalar
   *  value (unreachable today) is dropped rather than thrown, since a
   *  stricter posture here would fail a Save over a value Start Training
   *  already accepted. */
  private extractHyperparameters(
    hyperparameters: unknown,
  ): Record<string, string | number | boolean | null> {
    if (!isPlainObject(hyperparameters)) return {};
    const out: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(hyperparameters)) {
      if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value === null
      ) {
        out[key] = value;
      }
    }
    return out;
  }

  /**
   * MODEL-FLOW-007. The ONLY route allowed to create the final persistent
   * `Model` (CLAUDE.md §13) — mirrors `saveDraftAsDatasetService`'s shape:
   * 409-on-already-SAVED, then artifact/run validation, then one
   * `$transaction`. Unlike that dataset-side save, this one does NOT copy
   * bytes: `ModelTrainingRun.modelId` is set on the winning run and its
   * objects stay at `drafts/{draftId}/runs/{runId}/...` forever — MODEL-
   * FLOW-011-T05's sweeper guard is what makes that safe (an adopted run is
   * never reclaimed).
   *
   * Config is DERIVED SERVER-SIDE from the adopted run, never trusted from
   * the client — `ModelConfigSchema`'s own comment names this as this
   * feature's job, specifically for `trainTestSplit` (a client-sent
   * percentage vs. the run's own `splitSpec.ratio` fraction).
   */
  async saveDraftService(
    user: Auth.UserPayload,
    draftId: string,
    dto: SaveModelDraftDto,
  ) {
    const draft = await this.assertDraftAccess(draftId, user);
    if (draft.status === 'SAVED') {
      throw new AppException({
        statusCode: 409,
        message:
          'Draft has already been saved as a Model — a draft can only be ' +
          'saved once.',
        type: 'ERROR',
      });
    }

    const runId = await this.resolveActiveRunId(draft);
    if (!runId) {
      throw new AppException({
        statusCode: 422,
        message:
          'This draft has no training run yet — start training before ' +
          'saving.',
        type: 'ERROR',
      });
    }
    const run = await this.prisma.modelTrainingRun.findUnique({
      where: { id: runId },
    });
    if (!run) {
      throw new AppException({
        statusCode: 422,
        message: `Run ${runId} no longer exists.`,
        type: 'ERROR',
      });
    }
    if (run.status !== 'SUCCEEDED') {
      throw new AppException({
        statusCode: 422,
        message:
          `The run backing this draft has status ${run.status}, not ` +
          'SUCCEEDED — nothing to save yet.',
        type: 'ERROR',
      });
    }
    if (!run.modelKey) {
      throw new AppException({
        statusCode: 422,
        message:
          'The run has no saved model artifact — cannot save. This should ' +
          'not happen for a SUCCEEDED run; check the run logs.',
        type: 'ERROR',
      });
    }
    // Bound to a new const, not reused as `run.modelKey` further down —
    // TS's narrowing on a property access (as opposed to a local binding)
    // is not guaranteed to survive the `await getRunManifest(...)` call
    // between this check and the transaction below.
    const modelObjectKey = run.modelKey;

    // MODEL-IMPORT-006-T04. A draft made from "Upload a new version" adds the
    // next version to its model instead of creating one.
    if (draft.targetModelId) {
      return this.saveAsNewVersion(user, draft, run, modelObjectKey);
    }

    const existingName = await this.prisma.model.findFirst({
      where: {
        workspaceId: draft.workspaceId,
        name: { equals: dto.name, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (existingName) {
      throw new AppException({
        statusCode: 400,
        message: 'A model with this name already exists in this location.',
        type: 'ERROR',
      });
    }

    // Same check createModelService makes on its own dto.nodeId — a node id
    // is meaningless (and a cross-tenant leak: getModels' own NODE_INCLUDE
    // resolves plan.name through it) unless it belongs to THIS workspace.
    // Covers both the request body's nodeId and the draft's own fallback —
    // PatchModelDraftSchema.nodeId is unvalidated z.string(), not .uuid(),
    // so a junk draft value must be caught here, not left to reach the FK
    // as an uncaught P2003.
    const nodeId = dto.nodeId ?? draft.nodeId ?? null;
    if (nodeId) {
      const node = await this.prisma.nodes.findFirst({
        where: { id: nodeId, workspaceId: draft.workspaceId },
      });
      if (!node) {
        throw new AppException({
          statusCode: 404,
          message: 'Node not found',
          type: 'ERROR',
        });
      }
    }

    // T11. Best-effort — a missing/unreadable manifest (every run trained
    // before the trainer image that added this field) must not fail the
    // save; framework_versions is simply absent from this Model's
    // provenance, same "honest legacy null" MODEL-FLOW-010-T06 established.
    // MODEL-SERVE-001-T01: model_sha256 read in the same call — it goes
    // onto ModelVersion.modelChecksum below, same honest-legacy-null policy.
    let frameworkVersions: Record<string, string> | null = null;
    let modelChecksum: string | null = null;
    if (run.manifestKey) {
      try {
        const manifest = await getRunManifest(run.manifestKey);
        frameworkVersions = manifest.framework_versions;
        modelChecksum = manifest.model_sha256 ?? null;
      } catch {
        frameworkVersions = null;
        modelChecksum = null;
      }
    }

    const ratio = this.extractSplitRatio(run.splitSpec);
    // MODEL-IMPORT-007. An uploaded model scored on its reference rows has
    // ratio 0: nothing was held for training, so there is no split to record
    // (and 0 is outside the schema's 50-95 percentage).
    const trainTestSplit =
      ratio != null && ratio > 0 ? Math.round(ratio * 100) : undefined;
    // T12. `null` for every non-CV run, which is what makes this an additive
    // field rather than a behaviour change for the rows that already exist.
    const crossValidation = this.extractCvConfig(
      run.splitSpec,
      run.holdoutMetrics,
    );

    const config = ModelConfigSchema.parse({
      ...(dto.description !== undefined && { description: dto.description }),
      datasetId: run.datasetId,
      algorithm: run.algorithm,
      algorithms: [run.algorithm],
      targetVariables: [run.targetY],
      hyperparameters: this.extractHyperparameters(run.hyperparameters),
      ...(trainTestSplit !== undefined && { trainTestSplit }),
      ...(dto.deployment !== undefined && { deployment: dto.deployment }),
      // T11. Nested inside `config`, not a sibling of it — `normalizeData`
      // (model.authorized.service.ts) whitelists top-level `Model.data` keys
      // explicitly, and `frameworkVersions` is not one of them; `config` is,
      // so this is what makes it survive the very next `updateModel` call
      // (e.g. Save & Deploy's immediate `deployStatus: 'running'` write).
      frameworkVersions,
      // T12. Same nesting rationale as `frameworkVersions` directly above —
      // and `trainTestSplit` is correctly absent whenever this is non-null:
      // a `cv_expanding` splitSpec carries no `ratio` for extractSplitRatio
      // to find, because a CV run genuinely has no single train/test cut.
      crossValidation,
    });

    const initData = {
      deployStatus: 'stopped' as const,
      prodStatus: 'normal' as const,
      logs: [] as unknown[],
      config,
    };

    try {
      const model = await this.prisma.$transaction(async (tx) => {
        // MODEL-SERVE-035: refuse when the workspace is at its model limit.
        await assertWorkspaceCapacity(tx, draft.workspaceId, 'models');
        const created = await tx.model.create({
          data: {
            workspaceId: draft.workspaceId,
            name: dto.name,
            nodesId: nodeId,
            datasetId: run.datasetId,
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            data: JSON.parse(JSON.stringify(initData)),
          },
          include: NODE_INCLUDE,
        });
        await tx.modelTrainingRun.update({
          where: { id: run.id },
          data: { modelId: created.id },
        });
        await tx.modelDraft.update({
          where: { id: draftId },
          data: { status: 'SAVED', savedModelId: created.id },
        });
        // The workspace log, in the Save Model transaction: the model exists
        // only if the row saying who saved it does. Not a new commit point.
        await logEntry(tx, {
          workspaceId: draft.workspaceId,
          userId: user.id,
          action: 'MODEL_ADDED',
          details: { subject: created.name },
        });

        // MODEL-SERVE-001-T03. Save Model creates version 1 in STAGING,
        // never PRODUCTION — saving is not deploying (CLAUDE.md §8/§13). In
        // the SAME transaction as the Model create: a Model with no version
        // row is a state nothing downstream (promote/rollback/serving) can
        // interpret. `version: 1` is hardcoded, not max()+1 — `created` is a
        // brand-new Model in this same transaction, so no other version can
        // exist yet; a retrain (MODEL-SERVE-004) creating a later version
        // needs the max()+1 allocation DS-LAKE-009-T03 uses, this path does
        // not. Every field below is copied from the adopted run's own
        // pinned columns (goldArtifactId/goldObjectKey/artifactChecksum/
        // featureSpecKey), one hop, never re-derived through the dataset's
        // CURRENT artifact (MODEL-SERVE-000-T03/T07's findings) — resolved
        // per decisions.open_question_pin_by_pointer_or_copy_bytes as a
        // POINTER, matching MODEL-FLOW-007-T10's own adopt-by-pointer rule:
        // this row references the run's bytes, it never copies them.
        // MODEL-SERVE-004: the field mapping moved to
        // `@/lib/model-version-from-run` so a retrain builds the IDENTICAL
        // row with only `version` differing (max+1 there, 1 here). Behaviour
        // unchanged — same fields, same values, same STAGING default.
        const version = await tx.modelVersion.create({
          data: buildModelVersionData({
            modelId: created.id,
            version: 1,
            run,
            modelObjectKey,
            modelChecksum,
            frameworkVersions,
          }),
        });

        return { model: created, version };
      });

      // AFTER Save has committed, outside its transaction: the persistence
      // boundary stays exactly as it was. Never throws.
      await noteIfAtLimit(this.prisma, draft.workspaceId, 'models', user.id);

      return {
        statusCode: 201,
        message: 'Model saved successfully',
        type: 'SUCCESS' as const,
        // MODEL-SERVE-001-T08. The wizard's own Save & Deploy needs THIS
        // save's version number to promote it — never a literal `1`, which
        // was only ever correct because this path mints version 1 today,
        // not because promote's contract guarantees it (MODEL-SERVE-004-T04
        // mints max(version)+1 for a retrain). Additive alongside the
        // existing `Model` fields, never replacing them.
        data: {
          ...model.model,
          modelVersion: {
            id: model.version.id,
            version: model.version.version,
          },
        },
      };
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new AppException({
          statusCode: 409,
          message: 'A model with this name already exists in this location.',
          type: 'ERROR',
        });
      }
      throw err;
    }
  }

  /**
   * MODEL-IMPORT-006-T04. Save an uploaded model as the NEXT VERSION of the
   * model the draft was made for. Same persistence boundary as a new model:
   * this is the only write, and it is one transaction (the version, the run's
   * adoption, the draft's SAVED status and the log line land together or not
   * at all). The version starts STAGING; it goes live only through the usual
   * approval and promote, never here.
   *
   * The new file must take the same inputs and predict the same lab tag as
   * the version it would replace: the model's schedule, monitoring and drift
   * baseline are all keyed on those, so a different set is a different model.
   */
  private async saveAsNewVersion(
    user: Auth.UserPayload,
    draft: { id: string; workspaceId: string; targetModelId: string | null },
    run: PrismaTypes.ModelTrainingRunGetPayload<object>,
    modelObjectKey: string,
  ) {
    const refuse = (statusCode: number, message: string) =>
      new AppException({ statusCode, message, type: 'ERROR' });

    if (run.algorithm !== IMPORTED_ALGORITHM) {
      throw refuse(
        422,
        'Only an uploaded model can be saved as a new version this way.',
      );
    }
    const model = await this.prisma.model.findFirst({
      where: { id: draft.targetModelId ?? '', workspaceId: draft.workspaceId },
      select: { id: true, name: true },
    });
    if (!model)
      throw refuse(404, 'The model this version is for no longer exists.');

    const incumbent =
      (await this.prisma.modelVersion.findFirst({
        where: { modelId: model.id, stage: 'PRODUCTION' },
        select: {
          version: true,
          sourceRun: { select: { featureColumns: true, targetY: true } },
        },
      })) ??
      (await this.prisma.modelVersion.findFirst({
        where: { modelId: model.id },
        orderBy: { version: 'desc' },
        select: {
          version: true,
          sourceRun: { select: { featureColumns: true, targetY: true } },
        },
      }));
    if (incumbent) {
      const mismatch = inputMismatch(incumbent.sourceRun, {
        featureColumns: run.featureColumns,
        targetY: run.targetY,
      });
      if (mismatch) {
        throw refuse(
          422,
          `This file does not take the same inputs as version ${incumbent.version}: ${mismatch} ` +
            'Upload it as a new model instead, or pick the same tags.',
        );
      }
    }

    let frameworkVersions: Record<string, string> | null = null;
    let modelChecksum: string | null = null;
    if (run.manifestKey) {
      try {
        const manifest = await getRunManifest(run.manifestKey);
        frameworkVersions = manifest.framework_versions;
        modelChecksum = manifest.model_sha256 ?? null;
      } catch {
        frameworkVersions = null;
        modelChecksum = null;
      }
    }

    const version = await this.prisma.$transaction(async (tx) => {
      const number = await nextModelVersionNumber(tx, model.id);
      const created = await tx.modelVersion.create({
        data: buildModelVersionData({
          modelId: model.id,
          version: number,
          run,
          modelObjectKey,
          modelChecksum,
          frameworkVersions,
        }),
        select: { id: true, version: true },
      });
      await tx.modelTrainingRun.update({
        where: { id: run.id },
        data: { modelId: model.id },
      });
      await tx.modelDraft.update({
        where: { id: draft.id },
        data: { status: 'SAVED', savedModelId: model.id },
      });
      await logEntry(tx, {
        workspaceId: draft.workspaceId,
        userId: user.id,
        action: 'MODEL_UPDATED',
        details: { subject: `${model.name} (version ${number} uploaded)` },
      });
      return created;
    });

    return {
      statusCode: 201,
      message: `Saved as version ${version.version}`,
      type: 'SUCCESS' as const,
      data: {
        id: model.id,
        name: model.name,
        modelVersion: { id: version.id, version: version.version },
      },
    };
  }

  private mapDraft(draft: {
    id: string;
    name: string | null;
    workspaceId: string;
    plantId: string | null;
    nodeId: string | null;
    datasetId: string | null;
    targetY: string | null;
    algorithm: string | null;
    hyperparameters: unknown;
    splitRatio: number | null;
    status: string;
    currentRunId: string | null;
    selectedRunId: string | null;
    savedModelId: string | null;
    targetModelId?: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: draft.id,
      name: draft.name,
      workspaceId: draft.workspaceId,
      plantId: draft.plantId,
      nodeId: draft.nodeId,
      datasetId: draft.datasetId,
      targetY: draft.targetY,
      algorithm: draft.algorithm,
      hyperparameters: draft.hyperparameters,
      splitRatio: draft.splitRatio,
      status: draft.status,
      currentRunId: draft.currentRunId,
      selectedRunId: draft.selectedRunId,
      savedModelId: draft.savedModelId,
      targetModelId: draft.targetModelId ?? null,
      createdAt: draft.createdAt.toISOString(),
      updatedAt: draft.updatedAt.toISOString(),
    };
  }
}
