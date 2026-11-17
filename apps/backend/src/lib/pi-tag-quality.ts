/**
 * PI's own quality flags for one tag's current reading, in this system's
 * display words. One implementation for the model Input Data tab and the
 * data source impact view, so they can never grade the same tag differently.
 *
 * A tag PI did not return at all is UNKNOWN, never Good: a missing answer is
 * itself an answer.
 */
export type PiTagStatus = 'Good' | 'Questionable' | 'Bad' | 'UNKNOWN';

export interface PiCurrentFlags {
  isGood?: boolean | null;
  questionable?: boolean | null;
  substituted?: boolean | null;
}

export function classifyPiTag(row: PiCurrentFlags | undefined): {
  status: PiTagStatus;
  reason?: string;
} {
  if (!row || row.isGood === null || row.isGood === undefined) {
    return {
      status: 'UNKNOWN',
      reason: 'PI returned no current reading for this tag.',
    };
  }
  if (row.isGood === false) {
    return { status: 'Bad', reason: 'PI reports this tag as Bad.' };
  }
  if (row.questionable === true) {
    return {
      status: 'Questionable',
      reason: 'PI flags this reading as Questionable.',
    };
  }
  return {
    status: 'Good',
    ...(row.substituted === true
      ? { reason: 'Good, but PI reports the value as substituted.' }
      : {}),
  };
}
