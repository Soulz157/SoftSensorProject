import { IMPORTED_ALGORITHM } from '@/lib/model-import-approval';

/**
 * MODEL-IMPORT-006/008. When an uploaded model file may become the next
 * version of an existing Model — one uploaded before (MODEL-IMPORT-006) or one
 * trained here (MODEL-IMPORT-008). Pure, so the Step 1 check (model-import)
 * and the Save backstop (model-draft) apply exactly one rule.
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

/** The version a new upload would replace: the live one, else the latest. */
export interface NewVersionIncumbent {
  version: number;
  algorithm: string;
  sourceRun: { featureColumns: unknown; targetY: string } | null;
}

/**
 * Why the uploaded file cannot be the next version, or null when it can.
 *
 * - Same lab tag, always: the model's monitoring, truth matching and history
 *   are all about that one measurement.
 * - Same inputs only when the current version is itself an upload. A version
 *   trained here takes the platform's engineered and scaled features, which an
 *   uploaded Pipeline never does, so its inputs are not comparable; the live
 *   feed follows each version's own feature columns, so they need not match.
 * - The live schedule's PI source: the schedule is the model's, not the
 *   version's, so the new file's tags have to come from that same source.
 */
export function newVersionRefusal(
  incumbent: NewVersionIncumbent | null,
  next: { featureColumns: unknown; targetY: string; sourceIds: string[] },
  scheduleSourceId: string | null,
): string | null {
  if (incumbent?.sourceRun) {
    const current = incumbent.sourceRun;
    if (current.targetY !== next.targetY) {
      return `This file predicts ${next.targetY}, but version ${incumbent.version} predicts ${current.targetY}. Upload it as a new model instead.`;
    }
    if (incumbent.algorithm === IMPORTED_ALGORITHM) {
      const mismatch = inputMismatch(current, next);
      if (mismatch) {
        return `This file does not take the same inputs as version ${incumbent.version}: ${mismatch} Upload it as a new model instead, or pick the same tags.`;
      }
    }
  }
  if (scheduleSourceId && !next.sourceIds.includes(scheduleSourceId)) {
    return "This model's live schedule reads a different data source. Pick that source so the new version gets its inputs from it.";
  }
  return null;
}

/** The two facts `newVersionRefusal` needs, read for one Model. */
export async function newVersionContext(
  prisma: {
    modelVersion: {
      findFirst: (args: {
        where: { modelId: string; stage?: 'PRODUCTION' };
        orderBy?: { version: 'desc' };
        select: {
          version: true;
          algorithm: true;
          sourceRun: { select: { featureColumns: true; targetY: true } };
        };
      }) => Promise<NewVersionIncumbent | null>;
    };
    inferenceSchedule: {
      findUnique: (args: {
        where: { modelId: string };
        select: { sourceId: true };
      }) => Promise<{ sourceId: string } | null>;
    };
  },
  modelId: string,
): Promise<{
  incumbent: NewVersionIncumbent | null;
  scheduleSourceId: string | null;
}> {
  const select = {
    version: true,
    algorithm: true,
    sourceRun: { select: { featureColumns: true, targetY: true } },
  } as const;
  const incumbent =
    (await prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select,
    })) ??
    (await prisma.modelVersion.findFirst({
      where: { modelId },
      orderBy: { version: 'desc' },
      select,
    }));
  const schedule = await prisma.inferenceSchedule.findUnique({
    where: { modelId },
    select: { sourceId: true },
  });
  return { incumbent, scheduleSourceId: schedule?.sourceId ?? null };
}
