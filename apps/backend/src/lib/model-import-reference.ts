import type {
  ReferenceFeature,
  ReferenceFile,
} from '@/api/v1/model-import/authorized/dto/model-import.authorized.dto';

/**
 * MODEL-IMPORT-007. The cross-field rules of an uploaded model's reference
 * file, which the zod shape alone cannot say. Pure, so the service and its
 * specs share one definition.
 */

/** The column every reference row is placed on the time axis by. */
export const REFERENCE_TIMESTAMP_KEY = 'timestamp';

/** `dataset.pipelineConfig.inputOrigin` of an import dataset built from a
 *  reference file rather than fetched. */
export const REFERENCE_INPUT_ORIGIN = 'reference-file';

/** Hyperparameter that tells the trainer to score every row (mirrored in
 *  images/trainer/app/pipelines/imported.py `SCORE_ALL_ROWS`). */
export const SCORE_ALL_ROWS_FLAG = 'scoreAllRows';

/** The trainer refuses fewer labelled rows than this (pipelines/context.py
 *  `labelled_frame`), so the file is refused up front instead. */
export const REFERENCE_MIN_LABELLED_ROWS = 30;

/** MODEL-IMPORT-011. Longest `evaluationPeriod` the platform will read from PI
 *  in one go. */
export const REFERENCE_MAX_PERIOD_DAYS = 366;

const MAX_LISTED = 5;

function listed(names: string[]): string {
  const head = names.slice(0, MAX_LISTED).join(', ');
  return names.length > MAX_LISTED
    ? `${head} and ${names.length - MAX_LISTED} more`
    : head;
}

const isReading = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Why the file cannot be used, in words the person who wrote it can act on,
 * or null when it can.
 */
export function referenceProblem(ref: ReferenceFile): string | null {
  const inputs = ref.inputs.map((t) => t.trim());
  const target = ref.target.trim();

  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const tag of inputs) {
    if (seen.has(tag)) repeated.add(tag);
    seen.add(tag);
  }
  if (repeated.size) {
    return `"inputs" lists ${listed([...repeated])} more than once.`;
  }
  if (inputs.includes(target)) {
    return `The target "${target}" is also listed in "inputs". A model cannot be given the value it predicts.`;
  }
  if (
    inputs.includes(REFERENCE_TIMESTAMP_KEY) ||
    target === REFERENCE_TIMESTAMP_KEY
  ) {
    return `"${REFERENCE_TIMESTAMP_KEY}" is the time of each row, not a tag.`;
  }

  const hasRows = ref.rows !== undefined;
  const period = ref.evaluationPeriod;
  if (hasRows === (period !== undefined)) {
    return 'Give either "rows" (the reference readings) or "evaluationPeriod" (start and end, read from PI), not both and not neither.';
  }
  if (period) {
    return (
      periodProblem(period, Date.now()) ??
      featuresProblem(ref) ??
      rangesProblem(ref)
    );
  }
  if (ref.features) return featuresProblem(ref);
  const rows = ref.rows ?? [];

  const columns = [...inputs, target];
  let untimed = 0;
  let repeatedTimes = 0;
  let labelled = 0;
  const absent = new Set<string>();
  const instants = new Set<number>();
  for (const row of rows) {
    const stamp = row[REFERENCE_TIMESTAMP_KEY];
    const instant = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    if (Number.isNaN(instant)) {
      untimed += 1;
    } else if (instants.has(instant)) {
      repeatedTimes += 1;
    } else {
      instants.add(instant);
    }
    for (const column of columns) {
      if (!(column in row)) absent.add(column);
    }
    if (isReading(row[target])) labelled += 1;
  }
  if (untimed) {
    return `${untimed} row(s) have no usable "${REFERENCE_TIMESTAMP_KEY}". Give every row an ISO 8601 time, e.g. "2026-10-01T08:00:00+07:00".`;
  }
  if (repeatedTimes) {
    return `${repeatedTimes} row(s) repeat a "${REFERENCE_TIMESTAMP_KEY}" already used. Give each time one row.`;
  }
  if (absent.size) {
    return `Some rows have no key for ${listed([...absent])}. Give every row every input and the target; use null for a missing reading.`;
  }
  if (labelled < REFERENCE_MIN_LABELLED_ROWS) {
    return `Only ${labelled} row(s) have a number for the target "${target}". The model is scored on at least ${REFERENCE_MIN_LABELLED_ROWS}.`;
  }
  return rangesProblem(ref);
}

/** Only the keys the artifact is built from, so nothing else in the file is
 *  forwarded or stored. */
export function referenceRows(ref: ReferenceFile): Record<string, unknown>[] {
  if (!ref.rows) return [];
  const keys = [
    REFERENCE_TIMESTAMP_KEY,
    ...ref.inputs.map((t) => t.trim()),
    ref.target.trim(),
  ];
  return ref.rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const key of keys) out[key] = row[key] ?? null;
    return out;
  });
}

/** Why an `evaluationPeriod` cannot be read, or null when it can. */
export function periodProblem(
  period: { start: string; end: string },
  now: number,
): string | null {
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return '"evaluationPeriod" needs an ISO 8601 "start" and "end", e.g. "2026-10-01T00:00:00+07:00".';
  }
  if (end <= start) return '"evaluationPeriod.end" must be after its "start".';
  if (end > now) {
    return '"evaluationPeriod.end" is in the future; PI has no readings there yet.';
  }
  const days = (end - start) / 864e5;
  if (days > REFERENCE_MAX_PERIOD_DAYS) {
    return `"evaluationPeriod" spans ${Math.ceil(days)} days; the limit is ${REFERENCE_MAX_PERIOD_DAYS}. Use the period the model was evaluated on.`;
  }
  return null;
}

/**
 * MODEL-IMPORT-014. The column a recipe step produces — mirrors
 * softsensor_scaling.features.feature_column_name exactly (change both).
 */
export function featureColumnName(f: ReferenceFeature): string | null {
  // MODEL-IMPORT-015. Same override as softsensor_scaling: the model's own
  // column name when given.
  if (f.output && f.output.trim()) return f.output.trim();
  switch (f.kind) {
    case 'lag':
      return f.tag && f.k ? `${f.tag}__lag${f.k}` : null;
    case 'rolling':
      return f.tag && f.window && f.agg
        ? `${f.tag}__roll${f.window}_${f.agg}`
        : null;
    case 'delta':
      return f.tag ? `${f.tag}__delta` : null;
    case 'log':
      return f.tag ? `${f.tag}__log` : null;
    case 'arith':
      return f.tags && f.op ? f.tags.join(`__${f.op}__`) : null;
    case 'ratio':
      return f.tags ? f.tags.join('__over__') : null;
    case 'formula':
      // Only ever named by `output` (handled above): a formula has no
      // platform-generated name.
      return null;
  }
}

/** MODEL-IMPORT-017. A formula over real tag names, rewritten to aliases
 *  (`c0 + c1`) the connector's whitelist evaluator takes, with the alias ->
 *  tag map. Tags are matched longest-first and only from `tags`, so a name
 *  holding "/" or "." (`S001Spgr60/60f.Lab`) is never read as arithmetic.
 *  `unknown` lists any identifier left over: a tag missing from `tags`. */
export function tokenizeFormula(
  expr: string,
  tags: readonly string[],
): { expr: string; vars: Record<string, string>; unknown: string[] } {
  const ordered = [...new Set(tags)].sort((a, b) => b.length - a.length);
  const vars: Record<string, string> = {};
  let out = '';
  let i = 0;
  while (i < expr.length) {
    const tag = ordered.find((t) => expr.startsWith(t, i));
    if (tag) {
      let alias = Object.keys(vars).find((k) => vars[k] === tag);
      if (!alias) {
        alias = `c${Object.keys(vars).length}`;
        vars[alias] = tag;
      }
      out += ` ${alias} `;
      i += tag.length;
    } else {
      out += expr[i];
      i += 1;
    }
  }
  const leftover = out
    .replace(/\b\d+(\.\d+)?(e[+-]?\d+)?\b/gi, ' ')
    .match(/[A-Za-z_][A-Za-z0-9_.]*/g);
  const unknown = [...new Set((leftover ?? []).filter((t) => !(t in vars)))];
  return { expr: out.replace(/\s+/g, ' ').trim(), vars, unknown };
}

/** MODEL-IMPORT-017. The step as the connector's recipe engine takes it:
 *  a formula becomes the platform's own formula config (name, alias expr,
 *  vars); every other kind is sent as written. */
export function toRecipeStep(f: ReferenceFeature): Record<string, unknown> {
  if (f.kind !== 'formula') return { ...f };
  const t = tokenizeFormula(f.expr ?? '', f.tags ?? []);
  return {
    kind: 'formula',
    name: (f.output ?? '').trim(),
    expr: t.expr,
    vars: t.vars,
    // MODEL-IMPORT-020. The expression over real tag names, as a
    // platform-trained formula records it: the Input Data tab shows it.
    display: (f.expr ?? '').trim(),
  };
}

function readsTags(f: ReferenceFeature): string[] {
  return f.tag ? [f.tag] : (f.tags ?? []);
}

/** The PI tags to read: inputs the recipe does not produce, plus every tag a
 *  step reads that no earlier step produced. Never the target. */
export function referenceRawTags(ref: ReferenceFile): string[] {
  const inputs = ref.inputs.map((t) => t.trim());
  const target = ref.target.trim();
  const produced = new Set<string>();
  const raw: string[] = [];
  const add = (t: string) => {
    if (t !== target && !produced.has(t) && !raw.includes(t)) raw.push(t);
  };
  for (const f of ref.features ?? []) {
    for (const t of readsTags(f)) add(t);
    const name = featureColumnName(f);
    if (name) produced.add(name);
  }
  for (const t of inputs) add(t);
  return raw;
}

/** Why a recipe cannot be used, or null. */
export function featuresProblem(ref: ReferenceFile): string | null {
  if (!ref.features) return null;
  if (!ref.evaluationPeriod) {
    return '"features" needs "evaluationPeriod": the raw tags are read from PI and the features computed from them.';
  }
  const names: string[] = [];
  for (const [i, f] of ref.features.entries()) {
    const name = featureColumnName(f);
    if (!name) {
      return `Feature ${i + 1} (${f.kind}) is missing a field: lag needs tag and k, rolling needs tag, window and agg, arith needs two tags and op, formula needs output, expr and tags.`;
    }
    if ((f.kind === 'arith' || f.kind === 'ratio') && f.tags?.length !== 2) {
      return `Feature ${i + 1} (${f.kind}) needs exactly two tags.`;
    }
    if (f.kind === 'formula') {
      const why = formulaProblem(f);
      if (why) return `Feature ${i + 1} ("${name}"): ${why}`;
    }
    names.push(name);
  }
  const target = ref.target.trim();
  if (ref.features.some((f) => readsTags(f).includes(target))) {
    return `A feature reads the target "${target}". A model cannot be given the value it predicts.`;
  }
  const unused = names.filter((n) => !ref.inputs.includes(n));
  if (unused.length === names.length) {
    return 'None of the features is listed in "inputs". "inputs" are the model\'s columns, named as the features produce them (e.g. "FIC505.PV__lag24").';
  }
  return null;
}

/** MODEL-IMPORT-017. Why a formula step cannot be computed, or null. The
 *  connector re-checks the grammar; this catches what a reader can fix. */
export function formulaProblem(f: ReferenceFeature): string | null {
  if (!f.expr || !f.tags || f.tags.length === 0) {
    return 'a formula needs "expr" and the "tags" it reads.';
  }
  const t = tokenizeFormula(f.expr, f.tags);
  if (t.unknown.length > 0) {
    return `"${t.unknown.slice(0, 3).join('", "')}" is not in its "tags". List every tag the formula reads.`;
  }
  if (Object.keys(t.vars).length === 0)
    return 'the formula reads none of its "tags".';
  if (/[^\sc0-9.+\-*/()eE]/.test(t.expr)) {
    return 'only + - * / and parentheses are supported.';
  }
  const unused = f.tags.filter((tag) => !Object.values(t.vars).includes(tag));
  if (unused.length > 0) {
    return `"${unused[0]}" is listed in "tags" but the formula does not read it.`;
  }
  return null;
}

/** MODEL-IMPORT-016. Why the `ranges` cannot be used, or null. */
export function rangesProblem(ref: ReferenceFile): string | null {
  if (!ref.ranges) return null;
  const entries = Object.entries(ref.ranges);
  if (entries.length > 2000) return '"ranges" names more than 2000 tags.';
  const known = new Set([
    ...ref.inputs.map((t) => t.trim()),
    ...referenceRawTags(ref),
  ]);
  const target = ref.target.trim();
  for (const [tag, r] of entries) {
    if (tag === target) {
      return `"ranges" names the target "${target}"; ranges are for the model's inputs.`;
    }
    if (!known.has(tag)) {
      return `"ranges" names "${tag}", which is neither an input nor a base tag of this model.`;
    }
    if (!(r.max > r.min)) {
      return `"ranges.${tag}": max must be greater than min.`;
    }
  }
  return null;
}
