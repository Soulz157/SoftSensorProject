'use client'

import { useMemo, useState } from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { toast } from 'sonner'
import {
  Activity,
  Check,
  ChevronDown,
  FlaskConical,
  Hand,
  LineChart,
  Pause,
  Ruler,
  Snowflake,
  Unplug,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { formatHealthReason } from '@/lib/health-status-style'
import { useModelHealthTimeline } from '@/hooks/model/use-model-health-timeline'
import { notificationFeedService } from '@/services/notification'
import {
  CATEGORY_LABEL,
  DIAGNOSIS_LABEL,
  STATUS_WORD_LABEL,
  TRUST_LABEL,
  evidenceFacts,
  filterEntries,
  formatSpan,
  type HealthCategory,
  type HealthHandling,
  type HealthNow,
  type HealthTimelineEntry,
  type ShelveDuration,
  type ShelveScope,
  type TimelineFilter,
} from '@/lib/model-health-timeline'
import { ShelveDialog } from './shelve-dialog'

const CATEGORY_ICON: Record<HealthCategory, LucideIcon> = {
  'not-running': Unplug,
  'input-data': Snowflake,
  'operating-range': Ruler,
  'lab-mismatch': FlaskConical,
  activity: Activity,
}

/** DESIGN_SYSTEM §5 status dots: red alert, amber warning, zinc offline /
 *  neutral, green only for a claim of health. */
function nowTone(word: HealthNow['statusWord']) {
  if (word === 'alert') return { dot: 'bg-red-500', ring: 'ring-red-500/30' }
  if (word === 'warning' || word === 'frozen')
    return { dot: 'bg-amber-500', ring: 'ring-amber-500/30' }
  if (word === 'offline') return { dot: 'bg-zinc-500', ring: 'ring-border' }
  return { dot: 'bg-emerald-500', ring: 'ring-border' }
}

function entryDot(e: HealthTimelineEntry): string {
  if (e.type === 'episode' && !e.open) return 'bg-emerald-500'
  if (e.severity === 'CRITICAL') return 'bg-red-500'
  if (e.severity === 'WARNING') return 'bg-amber-500'
  return 'bg-zinc-500'
}

const when = (iso: string) => format(new Date(iso), 'd MMM HH:mm')

/** Collapsed by default: the newest two rows, the rest behind "Show more". */
const INITIAL_ROWS = 2

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong. Try again.'

/** The chip that says who owns or silenced the open problem. */
function HandlingChip({
  handling,
  small,
}: {
  handling: HealthHandling
  small?: boolean
}) {
  const base = cn(
    'inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-medium',
    small ? 'px-1.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
  )
  if (handling.maintenance) {
    return (
      <span
        className={cn(
          base,
          'border-purple-500/40 text-purple-700 dark:text-purple-300',
        )}
      >
        <Pause className="h-3 w-3" aria-hidden="true" />
        Maintenance until {when(handling.maintenance.until)}
      </span>
    )
  }
  if (handling.shelve) {
    return (
      <span
        className={cn(
          base,
          'border-purple-500/40 text-purple-700 dark:text-purple-300',
        )}
      >
        <Pause className="h-3 w-3" aria-hidden="true" />
        Shelved until {when(handling.shelve.until)}
      </span>
    )
  }
  if (handling.ack) {
    return (
      <span
        className={cn(
          base,
          'border-emerald-500/40 text-emerald-600 dark:text-emerald-400',
        )}
      >
        <Check className="h-3 w-3" aria-hidden="true" />
        Acknowledged by {handling.ack.by}
      </span>
    )
  }
  return (
    <span className={cn(base, 'border-border text-muted-foreground')}>
      Unacknowledged
    </span>
  )
}

interface Props {
  modelId: string
  modelName: string
  refreshKey?: number
  /** Moves the Monitoring charts below to a range that shows `fromIso`. */
  onShowOnChart: (fromIso: string) => void
}

/**
 * MODEL-HEALTH-TIMELINE / V2. Top of the Monitoring tab: what is wrong with
 * this model right now, what to do, and who is on it — then its history as
 * episodes with what the team did. Every meaning comes from the backend;
 * acknowledge, shelve and notes are offered only to people who can manage
 * the model.
 */
export function ModelHealthSection({
  modelId,
  modelName,
  refreshKey = 0,
  onShowOnChart,
}: Props) {
  const { timeline, loading, error, reload } = useModelHealthTimeline(
    modelId,
    refreshKey,
  )
  const [filter, setFilter] = useState<TimelineFilter>('problems')
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shelveOpen, setShelveOpen] = useState(false)
  const [shelveError, setShelveError] = useState<string | null>(null)

  const rows = useMemo(
    () => filterEntries(timeline?.entries ?? [], filter),
    [timeline, filter],
  )
  const visible = showAll ? rows : rows.slice(0, INITIAL_ROWS)

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      toast.success(done)
      reload()
      return true
    } catch (err) {
      toast.error(errorText(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const acknowledge = () =>
    void run(() => notificationFeedService.acknowledge(modelId), 'Acknowledged')
  const unshelve = () =>
    void run(() => notificationFeedService.unshelve(modelId), 'Shelve lifted')
  const shelve = async (input: {
    duration: ShelveDuration
    reason: string
    scope: ShelveScope
  }) => {
    setBusy(true)
    setShelveError(null)
    try {
      await notificationFeedService.shelve(modelId, input)
      toast.success('Alert shelved')
      setShelveOpen(false)
      reload()
    } catch (err) {
      setShelveError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const addNote = (body: string, episodeId: string) =>
    run(
      () => notificationFeedService.addHealthNote(modelId, body, episodeId),
      'Note added',
    )

  if (loading && !timeline) {
    return (
      <div
        className="h-24 animate-pulse rounded-xl bg-muted/40 ring-1 ring-border"
        aria-hidden="true"
      />
    )
  }
  if (error && !timeline) {
    return (
      <p className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        Could not load this model&apos;s health timeline — {error}
      </p>
    )
  }
  if (!timeline) return null

  const { now, handling, canManage, openEpisodeId } = timeline
  const openCategory = now?.playbook?.category ?? 'lab-mismatch'

  return (
    <section aria-labelledby="model-health-heading" className="space-y-3">
      {handling.maintenance && (
        <div className="flex items-start gap-2 rounded-lg border border-purple-500/30 bg-purple-500/10 px-4 py-3 text-sm text-purple-700 dark:text-purple-300">
          <Pause className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold">Plant planned shutdown. </span>
            Alerts for every model on this plant are paused until{' '}
            {when(handling.maintenance.until)}. Set by {handling.maintenance.by}
            : &ldquo;{handling.maintenance.reason}
            &rdquo;. The timeline keeps recording.
          </p>
        </div>
      )}

      <NowCard
        now={now}
        handling={handling}
        canManage={canManage}
        canAct={openEpisodeId !== null}
        busy={busy}
        onAcknowledge={acknowledge}
        onShelve={() => {
          setShelveError(null)
          setShelveOpen(true)
        }}
        onUnshelve={unshelve}
        onShowOnChart={onShowOnChart}
      />

      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5">
          <h3
            id="model-health-heading"
            className="text-sm font-medium text-foreground"
          >
            Health timeline
          </h3>
          <ToggleGroup
            type="single"
            value={filter}
            onValueChange={v => {
              if (!v) return
              setFilter(v as TimelineFilter)
              setShowAll(false)
            }}
            variant="outline"
            size="sm"
          >
            <ToggleGroupItem value="problems" className="px-3 text-xs">
              Problems
            </ToggleGroupItem>
            <ToggleGroupItem value="activity" className="px-3 text-xs">
              Activity
            </ToggleGroupItem>
            <ToggleGroupItem value="all" className="px-3 text-xs">
              All
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            {filter === 'activity'
              ? 'No activity recorded for this model yet.'
              : 'No problems recorded for this model.'}
          </p>
        ) : (
          <ol className="divide-y divide-border/60">
            {visible.map(e => (
              <TimelineRow
                key={e.id}
                entry={e}
                liveHandling={e.type === 'episode' && e.open ? handling : null}
                canManage={canManage}
                busy={busy}
                onAddNote={addNote}
                onShowOnChart={onShowOnChart}
              />
            ))}
          </ol>
        )}

        {(rows.length > INITIAL_ROWS || timeline.truncated) && (
          <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
            <span>
              {timeline.truncated
                ? 'Showing the most recent 300 notifications.'
                : `${visible.length} of ${rows.length} rows`}
            </span>
            {rows.length > INITIAL_ROWS && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setShowAll(s => !s)}
              >
                {showAll
                  ? 'Show less'
                  : `Show more (${rows.length - INITIAL_ROWS})`}
              </Button>
            )}
          </div>
        )}
      </div>

      <ShelveDialog
        open={shelveOpen}
        onOpenChange={setShelveOpen}
        modelName={modelName}
        categoryLabel={CATEGORY_LABEL[openCategory]}
        submitting={busy}
        error={shelveError}
        onSubmit={input => void shelve(input)}
      />
    </section>
  )
}

function NowCard({
  now,
  handling,
  canManage,
  canAct,
  busy,
  onAcknowledge,
  onShelve,
  onUnshelve,
  onShowOnChart,
}: {
  now: HealthNow | null
  handling: HealthHandling
  canManage: boolean
  /** An open episode exists to acknowledge or shelve. */
  canAct: boolean
  busy: boolean
  onAcknowledge: () => void
  onShelve: () => void
  onUnshelve: () => void
  onShowOnChart: (fromIso: string) => void
}) {
  if (!now) {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        Not checked yet — the health check runs once the model has produced
        predictions.
      </div>
    )
  }
  const tone = nowTone(now.statusWord)
  const facts = evidenceFacts(now.evidence)

  if (!now.statusWord || !now.playbook) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-4 py-3">
        <span className={cn('h-2.5 w-2.5 rounded-full', tone.dot)} />
        <span className="text-sm font-medium text-foreground">
          Working normally
        </span>
        {now.diagnosis && (
          <span className="text-xs text-muted-foreground">
            {now.diagnosis.summary}
          </span>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          checked {formatDistanceToNow(new Date(now.checkedAt))} ago
        </span>
      </div>
    )
  }

  const Icon = CATEGORY_ICON[now.playbook.category]
  const reason = formatHealthReason(now.reason)
  const silenced = handling.shelve !== null || handling.maintenance !== null
  const offline = now.statusWord === 'offline'
  return (
    <div
      className={cn(
        'rounded-xl bg-card p-4 ring-1',
        silenced ? 'ring-purple-500/35' : tone.ring,
      )}
      role="status"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('h-2.5 w-2.5 rounded-full', tone.dot)} />
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-semibold text-foreground">
          {CATEGORY_LABEL[now.playbook.category]}
        </span>
        <span className="text-xs text-muted-foreground">
          · {STATUS_WORD_LABEL[now.statusWord] ?? now.statusWord}
          {now.since &&
            ` for ${formatSpan(Date.parse(now.checkedAt) - Date.parse(now.since))}`}
          {reason && ` · ${reason}`}
        </span>
        {!offline && (
          <span className="ml-auto">
            <HandlingChip handling={handling} />
          </span>
        )}
      </div>

      {now.diagnosis && (
        <p className="mt-2 text-sm text-foreground">
          <span className="font-medium">
            {DIAGNOSIS_LABEL[now.diagnosis.diagnosis]}:
          </span>{' '}
          {now.diagnosis.summary}
        </p>
      )}
      {facts.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          {facts.map(f => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}

      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-[auto_1fr] sm:gap-x-4">
        <dt className="text-muted-foreground">Current value</dt>
        <dd className="font-medium text-foreground">
          {TRUST_LABEL[now.playbook.trust]}
        </dd>
        {now.playbook.action && (
          <>
            <dt className="text-muted-foreground">What to do</dt>
            <dd className="text-foreground">
              {now.playbook.action}
              {now.playbook.owner && (
                <span className="text-muted-foreground">
                  {' '}
                  — usually {now.playbook.owner}
                </span>
              )}
            </dd>
          </>
        )}
        {handling.ack && !silenced && (
          <>
            <dt className="text-muted-foreground">Owner</dt>
            <dd className="text-foreground">
              {handling.ack.by} since {when(handling.ack.at)}. Teams and e-mail
              send again only if it gets worse or recovers.
            </dd>
          </>
        )}
        {handling.shelve && (
          <>
            <dt className="text-muted-foreground">Shelved</dt>
            <dd className="text-foreground">
              Until {when(handling.shelve.until)} by {handling.shelve.by}: “
              {handling.shelve.reason}” ·{' '}
              {handling.shelve.scope === 'ALL'
                ? 'all alerts for this model'
                : `only ${CATEGORY_LABEL[(handling.shelve.category ?? 'lab-mismatch') as HealthCategory]} alerts`}
            </dd>
          </>
        )}
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canManage && canAct && !offline && !handling.maintenance && (
          <>
            {!handling.ack && !handling.shelve && (
              <Button
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={busy}
                onClick={onAcknowledge}
              >
                <Hand className="h-3.5 w-3.5" />
                Acknowledge
              </Button>
            )}
            {handling.shelve ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={busy}
                onClick={onUnshelve}
              >
                Unshelve now
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={busy}
                onClick={onShelve}
              >
                <Pause className="h-3.5 w-3.5" />
                Shelve…
              </Button>
            )}
          </>
        )}
        {now.since && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => onShowOnChart(now.since ?? now.checkedAt)}
          >
            <LineChart className="h-3.5 w-3.5" />
            Show on chart
          </Button>
        )}
        {!canManage && !offline && (
          <span className="text-[11px] text-muted-foreground">
            Only people who can manage this model can acknowledge or shelve it.
          </span>
        )}
      </div>
    </div>
  )
}

function TimelineRow({
  entry: e,
  liveHandling,
  canManage,
  busy,
  onAddNote,
  onShowOnChart,
}: {
  entry: HealthTimelineEntry
  /** The live handling, given only to the open episode. */
  liveHandling: HealthHandling | null
  canManage: boolean
  busy: boolean
  onAddNote: (body: string, episodeId: string) => Promise<boolean>
  onShowOnChart: (fromIso: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const Icon = CATEGORY_ICON[e.category]
  const facts = evidenceFacts(e.evidence)
  const span = Date.parse(e.lastAt) - Date.parse(e.startedAt)
  const hasDetail =
    e.category !== 'activity' || facts.length > 0 || e.playbook.action !== null
  const reasons = e.reasons
    .map(r => formatHealthReason(r))
    .filter((r): r is string => r !== null)
  const episodeId = e.episodeIds[e.episodeIds.length - 1]
  const noteId = `health-note-${e.id}`

  return (
    <li>
      <button
        type="button"
        onClick={() => hasDetail && setOpen(o => !o)}
        aria-expanded={hasDetail ? open : undefined}
        className={cn(
          'flex w-full items-start gap-3 px-4 py-2.5 text-left',
          hasDetail && 'cursor-pointer hover:bg-muted/40',
        )}
      >
        <span
          className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', entryDot(e))}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-foreground">
              {e.headline}
            </span>
            {e.occurrences > 1 && (
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground">
                ×{e.occurrences}
              </span>
            )}
            {liveHandling ? (
              <HandlingChip handling={liveHandling} small />
            ) : (
              e.ack && (
                <HandlingChip
                  handling={{ ack: e.ack, shelve: null, maintenance: null }}
                  small
                />
              )
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
            <Icon className="h-3 w-3" aria-hidden="true" />
            {CATEGORY_LABEL[e.category]}
            {e.type === 'episode' && e.statusPath.length > 1 && (
              <>
                {' · '}
                {e.statusPath.map(s => STATUS_WORD_LABEL[s] ?? s).join(' → ')}
              </>
            )}
          </span>
        </span>
        <span className="shrink-0 text-right text-[11px] text-muted-foreground">
          {when(e.startedAt)}
          <span className="block">
            {e.type === 'episode'
              ? e.open
                ? 'still open'
                : `lasted ${formatSpan(span)}`
              : e.occurrences > 1
                ? `until ${when(e.lastAt)}`
                : ''}
          </span>
        </span>
        {hasDetail && (
          <ChevronDown
            className={cn(
              'mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden="true"
          />
        )}
      </button>

      {open && hasDetail && (
        <div className="space-y-1.5 px-4 pb-3 pl-9 text-xs">
          {e.diagnosis && (
            <p className="text-foreground">
              <span className="font-medium">
                {DIAGNOSIS_LABEL[e.diagnosis.diagnosis]}:
              </span>{' '}
              {e.diagnosis.summary}
            </p>
          )}
          {facts.length > 0 && (
            <ul className="text-muted-foreground">
              {facts.map(f => (
                <li key={f}>Peak: {f}</li>
              ))}
            </ul>
          )}
          {facts.length === 0 && e.type === 'episode' && (
            <p className="text-muted-foreground">
              No numbers were recorded for this alert — it predates evidence
              recording.
            </p>
          )}
          {reasons.length > 0 && (
            <p className="text-muted-foreground">
              Checks: {reasons.join(', ')}
            </p>
          )}
          {e.playbook.action && (
            <p className="text-foreground">
              <span className="text-muted-foreground">What to do: </span>
              {e.playbook.action}
              {e.playbook.owner && (
                <span className="text-muted-foreground">
                  {' '}
                  — usually {e.playbook.owner}
                </span>
              )}
            </p>
          )}

          {(e.ack || e.shelves.length > 0 || e.notes.length > 0) && (
            <ul className="mt-1 space-y-1.5 border-l-2 border-border pl-2.5">
              {e.ack && (
                <li>
                  <span className="font-medium">{e.ack.by}</span>{' '}
                  <span className="text-muted-foreground">
                    {when(e.ack.at)}
                  </span>
                  <span className="block">Acknowledged.</span>
                </li>
              )}
              {e.shelves.map(s => (
                <li key={s.at}>
                  <span className="font-medium">{s.by}</span>{' '}
                  <span className="text-muted-foreground">{when(s.at)}</span>
                  <span className="block">
                    Shelved until {when(s.until)}: {s.reason}
                    {s.endReason === 'lifted' && ' (lifted early)'}
                  </span>
                </li>
              ))}
              {e.notes.map(n => (
                <li key={n.id}>
                  <span className="font-medium">{n.by}</span>{' '}
                  <span className="text-muted-foreground">{when(n.at)}</span>
                  <span className="block whitespace-pre-wrap">{n.body}</span>
                </li>
              ))}
            </ul>
          )}

          {canManage && e.type === 'episode' && episodeId && (
            <form
              className="mt-1 grid gap-1.5"
              onSubmit={ev => {
                ev.preventDefault()
                const body = note.trim()
                if (!body) return
                void onAddNote(body, episodeId).then(ok => {
                  if (ok) setNote('')
                })
              }}
            >
              <label htmlFor={noteId} className="text-muted-foreground">
                What we did (everyone on this model sees it)
              </label>
              <Textarea
                id={noteId}
                rows={2}
                maxLength={2000}
                value={note}
                onChange={ev => setNote(ev.target.value)}
                placeholder="e.g. Lab confirmed the sample was valid. Started a retrain."
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                className="h-7 w-fit text-xs"
                disabled={busy || note.trim() === ''}
              >
                Add note
              </Button>
            </form>
          )}

          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => onShowOnChart(e.startedAt)}
          >
            <LineChart className="h-3.5 w-3.5" />
            Show on chart
          </Button>
        </div>
      )}
    </li>
  )
}
