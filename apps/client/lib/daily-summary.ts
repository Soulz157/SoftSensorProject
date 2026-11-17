import type { DailyBand, DailyNow, DailyWorst } from '@/services/daily-summary'

/**
 * Pure display rules for the in-app Daily Summary. Colours follow the status
 * rules: red = alert, amber = warning, purple = a DATA problem (frozen tags),
 * grey = offline / nothing recorded, green = back to normal.
 */

export const NOW_LABEL: Record<NonNullable<DailyNow>, string> = {
  alert: 'Alert',
  warning: 'Warning',
  frozen: 'Frozen',
  offline: 'Offline',
  normal: 'Normal',
}

export const NOW_CLASS: Record<NonNullable<DailyNow>, string> = {
  alert: 'bg-red-500/10 text-red-600 dark:text-red-400',
  warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  frozen: 'bg-purple-500/10 text-purple-700 dark:text-purple-400',
  offline: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400',
  normal: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
}

export const WORST_LABEL: Record<DailyWorst, string> = {
  alert: 'Alert',
  frozen: 'Frozen',
  warning: 'Warning',
}

/** A figure's colour from the band the server graded it into. `ok` and
 *  unknown stay plain: only a breach earns a colour. */
export function bandClass(band: DailyBand | null): string {
  if (band === 'crit') return 'text-red-600 dark:text-red-400 font-medium'
  if (band === 'warn') return 'text-amber-700 dark:text-amber-400 font-medium'
  return 'text-foreground'
}

/** Plant-local day, the only shape the server accepts. */
export const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** The `?date=` to ask for: the one given when it is a well-formed day,
 *  otherwise undefined (the latest) — a mistyped link must not 400 forever. */
export function validDate(date: string | undefined): string | undefined {
  return date !== undefined && LOCAL_DATE_RE.test(date) ? date : undefined
}

/**
 * The days one step older / newer than `current`, from `dates` (newest
 * first). `current` need not have a summary — a shared link, or one past
 * retention, lands on a gap: the neighbours are then the nearest days that
 * DO have one (YYYY-MM-DD sorts as text), so the arrows always lead
 * somewhere. null at either end, or without a current day.
 */
export function neighbourDates(
  dates: readonly string[],
  current: string | null,
): { older: string | null; newer: string | null } {
  if (current === null) return { older: null, newer: null }
  let older: string | null = null
  let newer: string | null = null
  for (const d of dates) {
    if (d < current && (older === null || d > older)) older = d
    if (d > current && (newer === null || d < newer)) newer = d
  }
  return { older, newer }
}

const PLANT_UTC_OFFSET_MS = 7 * 3_600_000
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "10 Nov 08:15" — an instant on the plant's (Bangkok) wall clock, which is
 *  what the summary's 08:00 means. null when it does not parse. */
export function plantStamp(iso: string): string | null {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const local = new Date(at.getTime() + PLANT_UTC_OFFSET_MS)
  const hh = String(local.getUTCHours()).padStart(2, '0')
  const mm = String(local.getUTCMinutes()).padStart(2, '0')
  return `${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]} ${hh}:${mm}`
}

/** "10 Nov 08:15 → 11 Nov 08:15", or '' when either end is unreadable. */
export function windowLabel(startIso: string, endIso: string): string {
  const a = plantStamp(startIso)
  const b = plantStamp(endIso)
  return a && b ? `${a} → ${b}` : ''
}

/** "11 Nov 2026" from a plant-local YYYY-MM-DD; the input back if malformed. */
export function dayLabel(localDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate)
  if (!m) return localDate
  const month = MONTHS[Number(m[2]) - 1]
  return month ? `${Number(m[3])} ${month} ${m[1]}` : localDate
}

/** A plant-local YYYY-MM-DD as a Date at local midnight, for the Calendar.
 *  Built from its parts (never `new Date('2026-11-11')`, which is UTC and
 *  shifts the day west of Greenwich). Undefined when malformed. */
export function localDateToDate(localDate: string): Date | undefined {
  if (!LOCAL_DATE_RE.test(localDate)) return undefined
  const [ys = '', ms = '', ds = ''] = localDate.split('-')
  const y = Number(ys)
  const mo = Number(ms)
  const d = Number(ds)
  const date = new Date(y, mo - 1, d)
  // 2026-02-31 rolls over: a day that does not exist is not a day.
  return date.getMonth() === mo - 1 && date.getDate() === d ? date : undefined
}

/** The Calendar's Date back to the plant-local YYYY-MM-DD it was built from. */
export function dateToLocalDate(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${mm}-${dd}`
}

/** Several workspaces' KPIs as one (the global Alerts page's cards). */
export function sumKpis(
  kpis: ReadonlyArray<{
    watched: number
    alerted: number
    stillOpen: number
    recovered: number
    reachedCritical: number
  }>,
) {
  return kpis.reduce(
    (a, k) => ({
      watched: a.watched + k.watched,
      alerted: a.alerted + k.alerted,
      stillOpen: a.stillOpen + k.stillOpen,
      recovered: a.recovered + k.recovered,
      reachedCritical: a.reachedCritical + k.reachedCritical,
    }),
    { watched: 0, alerted: 0, stillOpen: 0, recovered: 0, reachedCritical: 0 },
  )
}
