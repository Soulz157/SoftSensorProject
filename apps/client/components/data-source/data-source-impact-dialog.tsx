'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  DatabaseZap,
  Loader2,
  RefreshCw,
  Search,
  Snowflake,
} from 'lucide-react'
import { useDataSourceHealth } from '@/hooks/use-data-source-health'
import { useDataSourceImpact } from '@/hooks/data-source/use-data-source-impact'
import { DATA_HEALTH_META } from '@/lib/data-source-health'
import { plantStamp } from '@/lib/daily-summary'
import {
  ageLabel,
  buildRows,
  canCheckLive,
  filterRows,
  healthForSource,
  impactPhrase,
  impactSummary,
  unlistedModelsNote,
  type ImpactRow,
} from '@/lib/data-source-impact'
import type { ImpactModelRef } from '@/services/data-sources'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

const SHOWN_NAMES = 3

/** Up to three model names (each a link), then "+N more", then the models the
 *  viewer may not see — counted, never named. */
function ModelList({
  models,
  hidden,
  empty,
}: {
  models: ImpactModelRef[]
  hidden: number
  empty: string
}) {
  if (models.length === 0 && hidden === 0) {
    return <span className="text-muted-foreground">{empty}</span>
  }
  const more = models.length - SHOWN_NAMES
  return (
    <ul className="space-y-0.5 text-xs">
      {models.slice(0, SHOWN_NAMES).map(m => (
        <li key={m.id} className="truncate">
          <Link
            href={`/models/${m.id}`}
            className="font-medium text-foreground hover:underline"
            title={`${m.name} · ${m.workspaceName}`}
          >
            {m.name}
          </Link>
          <span className="text-muted-foreground"> · {m.workspaceName}</span>
        </li>
      ))}
      {more > 0 && (
        <li
          className="text-muted-foreground"
          title={models
            .slice(SHOWN_NAMES)
            .map(m => m.name)
            .join(', ')}
        >
          +{more} more
        </li>
      )}
      {hidden > 0 && (
        <li className="text-muted-foreground">
          +{hidden} {hidden === 1 ? 'model' : 'models'} in other workspaces
        </li>
      )}
    </ul>
  )
}

const CHIP =
  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium'
const PURPLE = 'bg-purple-500/10 text-purple-700 dark:text-purple-400'

/** What we know about the tag right now: the live check, else monitoring's
 *  own "frozen", else nothing (a check has not been run). */
function LiveCell({ row, now }: { row: ImpactRow; now: number }) {
  const { live } = row
  const frozen = row.frozenIn.length > 0
  return (
    <div className="space-y-1 text-xs">
      {live && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              CHIP,
              live.status === 'Bad' && PURPLE,
              live.status === 'Questionable' &&
                'bg-amber-500/10 text-amber-700 dark:text-amber-400',
              live.status === 'Good' &&
                'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
              live.status === 'UNKNOWN' &&
                'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400',
            )}
            title={live.reason}
          >
            {live.status === 'UNKNOWN' ? 'No reading' : live.status}
          </span>
          {live.stale && (
            <span className={cn(CHIP, PURPLE)}>
              <Activity className="h-3 w-3" aria-hidden="true" />
              Stale
            </span>
          )}
        </div>
      )}
      {live && (live.value !== null || live.timestamp) && (
        <p className="text-muted-foreground">
          {live.value !== null && (
            <span className="tabular-nums text-foreground">{live.value}</span>
          )}
          {live.timestamp && (
            <span>
              {live.value !== null ? ' · ' : ''}
              {ageLabel(live.timestamp, now)}
            </span>
          )}
        </p>
      )}
      {frozen && (
        <span
          className={cn(CHIP, PURPLE)}
          title={row.frozenIn.map(m => m.name).join(', ')}
        >
          <Snowflake className="h-3 w-3" aria-hidden="true" />
          Frozen in {row.frozenIn.length}{' '}
          {row.frozenIn.length === 1 ? 'model' : 'models'}
        </span>
      )}
      {!live && !frozen && <span className="text-muted-foreground">—</span>}
    </div>
  )
}

/**
 * A data source's tags and the models behind each: "if this tag fails, who is
 * hit?". Opened from the source card, a data-source problem row on the
 * Overview / Alerts pages, and a model's Input Data tab — one component, so
 * every door shows the same thing.
 *
 * Running models are the live exposure; trained-on ones are hit at the next
 * deploy or retrain. "Check tags now" reads PI's own quality and time for the
 * tags once, on demand (PI only) — a stuck sensor reads Good but Stale.
 */
export function DataSourceImpactDialog({
  sourceId,
  onOpenChange,
}: {
  /** null = closed. */
  sourceId: string | null
  onOpenChange: (open: boolean) => void
}) {
  // Mounted only while open, so closing drops everything — the search box and,
  // above all, a live check. A check from twenty minutes ago must never
  // reopen looking fresh: a validation tool's worst failure is a stale "all
  // good".
  if (sourceId === null) return null
  return (
    <ImpactDialogBody
      key={sourceId}
      sourceId={sourceId}
      onOpenChange={onOpenChange}
    />
  )
}

function ImpactDialogBody({
  sourceId,
  onOpenChange,
}: {
  sourceId: string
  onOpenChange: (open: boolean) => void
}) {
  const impactState = useDataSourceImpact(sourceId)
  const health = useDataSourceHealth()
  const [search, setSearch] = useState('')
  const [problemsFirst, setProblemsFirst] = useState(false)

  const { impact, check } = impactState
  const rows = buildRows(impact, check)
  const shown = filterRows(rows, { search, problemsFirst })
  const verdict = healthForSource(health, sourceId)
  const meta = verdict ? DATA_HEALTH_META[verdict] : null
  const now = check ? Date.parse(check.checkedAt) : 0
  const problems = rows.filter(r => r.problem !== null).length

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="space-y-1 border-b border-border px-6 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-lg">
              {impact?.source.name ?? 'Data source'}
            </DialogTitle>
            {meta && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 text-xs font-semibold',
                  meta.text,
                )}
              >
                <span className={cn('h-2 w-2 rounded-full', meta.dot)} />
                {meta.label}
              </span>
            )}
          </div>
          <DialogDescription>
            {impact
              ? impactSummary(impact.totals)
              : 'The tags this source supplies and the models that depend on them.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-3">
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search a tag or a model"
              aria-label="Search tags and models"
              className="h-9 pl-8"
            />
          </div>
          <Button
            type="button"
            variant={problemsFirst ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={problemsFirst}
            onClick={() => setProblemsFirst(v => !v)}
          >
            Problems first
            {problems > 0 && (
              <span className="ml-1.5 rounded-full bg-purple-500/10 px-1.5 text-xs text-purple-700 dark:text-purple-400">
                {problems}
              </span>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              !impact ||
              impactState.checking ||
              !canCheckLive(impact.source.type) ||
              impact.tags.length === 0
            }
            onClick={() => void impactState.runCheck()}
            title={
              impact && !canCheckLive(impact.source.type)
                ? 'Live check is only available for PI sources'
                : 'Reads PI’s current quality and time for these tags once'
            }
          >
            {impactState.checking ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            Check tags now
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {impactState.loading ? (
            <div
              className="flex items-center justify-center py-16"
              aria-busy="true"
              aria-label="Loading data source tags"
            >
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : impactState.error || !impact ? (
            <div className="space-y-3 py-16 text-center">
              <p className="text-sm font-medium text-foreground">
                Couldn’t load this data source
              </p>
              <Button variant="outline" size="sm" onClick={impactState.retry}>
                Try again
              </Button>
            </div>
          ) : (
            <>
              {check && (
                <p className="border-b border-border bg-muted/30 px-6 py-2 text-xs text-muted-foreground">
                  Checked {plantStamp(check.checkedAt) ?? '—'} (plant time) ·
                  ages are as of then · a tag with no update for{' '}
                  {check.staleAfterMinutes} min is stale
                  {check.truncated && ' · only the most used tags were checked'}
                </p>
              )}
              {unlistedModelsNote(
                impact.runningWithoutTags.length +
                  impact.hiddenRunningWithoutTags,
              ) && (
                <p className="border-b border-border px-6 py-2 text-xs text-muted-foreground">
                  {unlistedModelsNote(
                    impact.runningWithoutTags.length +
                      impact.hiddenRunningWithoutTags,
                  )}
                </p>
              )}
              {rows.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-16 text-center">
                  <DatabaseZap
                    className="h-8 w-8 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-semibold text-foreground">
                    No model uses this source yet
                  </p>
                  <p className="max-w-xs text-xs text-muted-foreground">
                    Tags appear here once a model is trained on a dataset from
                    it, or runs from it.
                  </p>
                </div>
              ) : shown.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  No tag or model matches “{search}”.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-56">Tag</TableHead>
                      <TableHead>Running models</TableHead>
                      <TableHead>Trained on</TableHead>
                      <TableHead className="w-52">Live</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map(row => (
                      <TableRow
                        key={row.tag}
                        className={cn(
                          row.problem !== null && 'bg-purple-500/5',
                        )}
                      >
                        <TableCell className="align-top">
                          <p
                            className="truncate font-mono text-xs font-semibold text-foreground"
                            title={row.tag}
                          >
                            {row.tag}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {impactPhrase(row)}
                          </p>
                        </TableCell>
                        <TableCell className="align-top">
                          <ModelList
                            models={row.running}
                            hidden={row.hiddenRunning}
                            empty="None running"
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <ModelList
                            models={row.trainedOn}
                            hidden={row.hiddenTrainedOn}
                            empty="—"
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <LiveCell row={row} now={now} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
