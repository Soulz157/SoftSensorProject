/**
 * "What breaks if this tag fails": a data source's tags, and for each the
 * models that depend on it. Pure derivation over rows the service reads —
 * no Prisma, no I/O — like `notification-daily-summary.ts`.
 *
 * Two kinds of dependence, kept apart on purpose:
 *  - RUNNING: an enabled inference schedule fetches the tag from this source
 *    every window. A failure hits those models now.
 *  - TRAINED ON: the model's dataset came from this source but it is not
 *    running from it. A failure hits at deploy or retrain, not today.
 */

export interface ImpactModel {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
}

export interface ImpactModelRef {
  id: string;
  name: string;
  workspaceName: string;
}

export interface RunningInput extends ImpactModel {
  /** The tags its schedule fetches from this source; null when the stored
   *  fetch config does not say (it is then listed, never guessed at). */
  tags: string[] | null;
}

export interface TrainedOnInput extends ImpactModel {
  /** The dataset's own base tags (what training read from this source). */
  tags: string[];
}

export interface ImpactTagRow {
  tag: string;
  running: ImpactModelRef[];
  trainedOn: ImpactModelRef[];
  /** Models the viewer may not see by name: counted, never named. */
  hiddenRunning: number;
  hiddenTrainedOn: number;
  /** Running models whose own monitoring says this tag is frozen NOW. */
  frozenIn: ImpactModelRef[];
}

export interface ImpactResult {
  tags: ImpactTagRow[];
  /** Running here, but their fetch config names no tags. */
  runningWithoutTags: ImpactModelRef[];
  hiddenRunningWithoutTags: number;
  totals: { tags: number; runningModels: number; trainedOnModels: number };
}

/** Workspaces the viewer belongs to, or every workspace for an admin. */
export type VisibleWorkspaces = ReadonlySet<string> | 'ALL';

const canSee = (v: VisibleWorkspaces, workspaceId: string): boolean =>
  v === 'ALL' || v.has(workspaceId);

const ref = (m: ImpactModel): ImpactModelRef => ({
  id: m.id,
  name: m.name,
  workspaceName: m.workspaceName,
});

/** `fetchConfig.baseTags` as a string list, or null when it is not one. */
export function scheduleTags(fetchConfig: unknown): string[] | null {
  if (!fetchConfig || typeof fetchConfig !== 'object') return null;
  const raw = (fetchConfig as Record<string, unknown>).baseTags;
  if (!Array.isArray(raw)) return null;
  const tags = raw.filter((t): t is string => typeof t === 'string');
  return tags.length > 0 ? tags : null;
}

/** A dataset's base tags: `pipelineConfig.baseTags` (what the scheduler and
 *  training actually read), else the dataset's own `tags`. */
export function datasetTags(
  pipelineConfig: unknown,
  tags: readonly string[],
): string[] {
  const raw =
    pipelineConfig && typeof pipelineConfig === 'object'
      ? (pipelineConfig as Record<string, unknown>).baseTags
      : undefined;
  if (Array.isArray(raw)) {
    const own = raw.filter((t): t is string => typeof t === 'string');
    if (own.length > 0) return own;
  }
  return [...tags];
}

export function buildImpact(input: {
  running: RunningInput[];
  trainedOn: TrainedOnInput[];
  /** modelId -> the columns its MONITORING axis currently reports frozen. */
  frozen: ReadonlyMap<string, readonly string[]>;
  visible: VisibleWorkspaces;
}): ImpactResult {
  const { visible } = input;
  const rows = new Map<
    string,
    {
      running: Map<string, ImpactModel>;
      trainedOn: Map<string, ImpactModel>;
      frozen: Map<string, ImpactModel>;
    }
  >();
  const row = (tag: string) => {
    let r = rows.get(tag);
    if (!r) {
      r = { running: new Map(), trainedOn: new Map(), frozen: new Map() };
      rows.set(tag, r);
    }
    return r;
  };

  const noTags: ImpactModel[] = [];
  const runningIds = new Set<string>();
  for (const m of input.running) {
    runningIds.add(m.id);
    if (!m.tags) {
      noTags.push(m);
      continue;
    }
    const frozen = new Set(input.frozen.get(m.id) ?? []);
    for (const tag of new Set(m.tags)) {
      const r = row(tag);
      r.running.set(m.id, m);
      if (frozen.has(tag)) r.frozen.set(m.id, m);
    }
  }
  const trainedIds = new Set<string>();
  for (const m of input.trainedOn) {
    // Already counted as running: a model is never both for one source.
    if (runningIds.has(m.id)) continue;
    trainedIds.add(m.id);
    for (const tag of new Set(m.tags)) row(tag).trainedOn.set(m.id, m);
  }

  const split = (models: Map<string, ImpactModel>) => {
    const shown: ImpactModelRef[] = [];
    let hidden = 0;
    for (const m of models.values()) {
      if (canSee(visible, m.workspaceId)) shown.push(ref(m));
      else hidden += 1;
    }
    shown.sort((a, b) => a.name.localeCompare(b.name));
    return { shown, hidden };
  };

  const tags: ImpactTagRow[] = [...rows].map(([tag, r]) => {
    const running = split(r.running);
    const trained = split(r.trainedOn);
    return {
      tag,
      running: running.shown,
      trainedOn: trained.shown,
      hiddenRunning: running.hidden,
      hiddenTrainedOn: trained.hidden,
      // Frozen is a subset of running, so the same visibility rule applies.
      frozenIn: split(r.frozen).shown,
    };
  });

  // Most exposed first: running models (named + hidden), then frozen tags,
  // then name.
  const exposure = (t: ImpactTagRow) => t.running.length + t.hiddenRunning;
  tags.sort(
    (a, b) =>
      exposure(b) - exposure(a) ||
      b.frozenIn.length - a.frozenIn.length ||
      a.tag.localeCompare(b.tag),
  );

  const none = split(new Map(noTags.map((m) => [m.id, m])));
  return {
    tags,
    runningWithoutTags: none.shown,
    hiddenRunningWithoutTags: none.hidden,
    totals: {
      tags: tags.length,
      runningModels: runningIds.size,
      trainedOnModels: trainedIds.size,
    },
  };
}

/** Every tag the source supplies, most exposed first — what a live check
 *  reads. Trained-on tags are included: they matter at the next retrain. */
export function allTagList(result: ImpactResult): string[] {
  return result.tags.map((t) => t.tag);
}
