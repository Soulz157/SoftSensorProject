'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, DatabaseZap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DataSourceImpactDialog } from '@/components/data-source/data-source-impact-dialog'
import {
  DATA_HEALTH_META,
  dataSourceDetail,
  isDataSourceProblem,
  type DataSourceHealthRow,
} from '@/lib/data-source-health'

/** Rows visible at once; the rest scroll. */
export const VISIBLE_SOURCE_ROWS = 2

export type PanelStatus = 'data' | 'abnormal' | 'normal'

/**
 * The one status line at the top of the workspace panel. A data issue wins,
 * as it does on the map: with a source not delivering, "All Systems Normal"
 * would be a claim nobody can back. The Abnormal count is still in the
 * Summary, so nothing is hidden.
 */
export function panelStatus(
  abnormalCount: number,
  dataIssueCount: number,
): { status: PanelStatus; text: string } {
  if (dataIssueCount > 0) return { status: 'data', text: 'Data issue' }
  if (abnormalCount > 0) return { status: 'abnormal', text: 'Abnormal' }
  return { status: 'normal', text: 'All Systems Normal' }
}

/**
 * The workspace's data sources in the Overview panel: every one, problems
 * first, each with its status in words. The panel scrolls, so unlike the
 * hover card it lists them all. `sources` is null until the first read.
 */
export function OverviewDataSources({
  sources,
}: {
  sources: DataSourceHealthRow[] | null
}) {
  const [detailId, setDetailId] = useState<string | null>(null)
  if (sources === null) return null
  const problems = sources.filter(s => isDataSourceProblem(s.health)).length

  return (
    <section
      aria-labelledby="overview-data-sources-heading"
      className="border-b border-border/50 px-4 py-4"
    >
      <div className="mb-3 flex items-center gap-2">
        <h3
          id="overview-data-sources-heading"
          className="text-xs font-medium text-muted-foreground"
        >
          Data sources
        </h3>
        {problems > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/10 px-1.5 py-px text-[11px] font-semibold text-purple-700 dark:text-purple-300">
            <DatabaseZap className="h-3 w-3" aria-hidden="true" />
            {problems} not delivering
          </span>
        )}
      </div>

      {sources.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No live data source to check
        </p>
      ) : (
        <>
          {/* Two rows at a time, the rest scroll (a workspace can have many).
              Every row is the same height (h-11) so "two rows" is a fixed
              height whether or not a row has a detail line; scroll-snap keeps
              rows aligned; overscroll-contain stops the wheel from carrying on
              into the panel behind at the end of the list. The region is
              focusable so the keyboard can scroll it. */}
          <ul
            role="list"
            tabIndex={sources.length > VISIBLE_SOURCE_ROWS ? 0 : undefined}
            aria-label={`Data sources, ${sources.length} in this workspace`}
            data-scrollable={sources.length > VISIBLE_SOURCE_ROWS}
            className="max-h-24 snap-y snap-mandatory space-y-2 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {sources.map(src => {
              const meta = DATA_HEALTH_META[src.health]
              const detail = dataSourceDetail(src)
              return (
                <li
                  key={src.id}
                  className="flex h-11 snap-start flex-col justify-center"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn('h-2 w-2 shrink-0 rounded-full', meta.dot)}
                    />
                    <button
                      type="button"
                      onClick={() => setDetailId(src.id)}
                      aria-label={`View tags and models for ${src.name}`}
                      className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
                      title={`${src.name} — tags and the models that use them`}
                    >
                      {src.name}
                    </button>
                    <span
                      className={cn(
                        'shrink-0 text-xs font-semibold',
                        meta.text,
                      )}
                    >
                      {meta.label}
                    </span>
                  </div>
                  {detail && (
                    <p
                      className="truncate pl-4 text-[11px] text-muted-foreground"
                      title={detail}
                    >
                      {detail}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          {sources.length > VISIBLE_SOURCE_ROWS && (
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Showing {VISIBLE_SOURCE_ROWS} of {sources.length} · scroll for
              more
            </p>
          )}
          <Link
            href="/data-sources"
            className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Open data sources
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </>
      )}
      <DataSourceImpactDialog
        sourceId={detailId}
        onOpenChange={open => {
          if (!open) setDetailId(null)
        }}
      />
    </section>
  )
}
