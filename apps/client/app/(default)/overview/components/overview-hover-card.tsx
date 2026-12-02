'use client'

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { isAbnormal } from '@/lib/overview-status'
import Image from 'next/image'
import { AlertTriangle, Building2, Cpu, DatabaseZap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import type { CanvasNode } from '@/services/canvas'
import type { AIModel, Workspace } from '@/types'
import type { NodeStatus } from '@/store/status-colors'
import { BINARY_STATUS_META, STATUS_META } from '@/lib/overview-status'
import { abnormalEquipment } from '@/lib/overview-tree'
import { HEALTH_REASON_LABEL } from '@/lib/health-status-style'
import {
  DATA_HEALTH_META,
  dataSourceDetail,
  isDataSourceProblem,
  type DataSourceHealthRow,
} from '@/lib/data-source-health'

const SECTION_ORDER: NodeStatus[] = ['alarm', 'warning', 'offline']

/** The card cannot scroll (it ignores the pointer so it never steals the
 *  hover), so it shows a fixed number of rows and says how many it left out. */
export const MAX_CARD_ROWS = 10
export const MAX_MODELS_PER_EQUIPMENT = 3
export const MAX_SOURCE_ROWS = 4

const STATUS_TOKENS: Record<NodeStatus, { dot: string; text: string }> = {
  alarm: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400' },
  warning: { dot: 'bg-amber-400', text: 'text-amber-600 dark:text-amber-400' },
  offline: { dot: 'bg-zinc-400', text: 'text-zinc-500 dark:text-zinc-400' },
  normal: {
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
}

interface OverviewHoverCardProps {
  workspace: Workspace
  equipmentList: CanvasNode[]
  models: AIModel[]
  failedCount: number
  /** This workspace's shared data sources, problems first; null = loading. */
  dataSources: DataSourceHealthRow[] | null
  isDark: boolean
  width: number
  style: CSSProperties
  /** The card's real height, whenever it changes: what it lists decides it,
   *  so the map places it from this rather than from a guess. */
  onHeight?: (height: number) => void
}

/**
 * How many rows each equipment (and its models) gets out of one shared
 * budget, worst group first. An equipment row costs 1 and each model row 1
 * more, so the card's height is bounded however many models hang off it.
 * `groups[g][i]` is how many model rows equipment `i` of group `g` has; the
 * result lists, per group, the equipment that fit and how many of THEIR
 * models do.
 */
export function planRows(
  groups: number[][],
  max: number,
  maxModels: number,
): { models: number }[][] {
  let left = max
  return groups.map(group => {
    const out: { models: number }[] = []
    for (const modelCount of group) {
      if (left < 1) break
      left -= 1
      const models = Math.min(modelCount, maxModels, left)
      left -= models
      out.push({ models })
    }
    return out
  })
}

function SectionHeading({
  icon,
  title,
  badge,
  isDark,
}: {
  icon: ReactNode
  title: string
  badge?: ReactNode
  isDark: boolean
}) {
  return (
    <div
      className={cn(
        'mb-1.5 flex items-center gap-1.5 text-xs font-semibold',
        isDark ? 'text-white/80' : 'text-foreground',
      )}
    >
      {icon}
      {title}
      {badge}
    </div>
  )
}

export function OverviewHoverCard({
  workspace,
  equipmentList,
  models,
  failedCount,
  dataSources,
  isDark,
  width,
  style,
  onHeight,
}: OverviewHoverCardProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rootRef.current
    if (!el || !onHeight) return
    const report = () => onHeight(Math.ceil(el.getBoundingClientRect().height))
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [onHeight])

  const abnormal = abnormalEquipment(equipmentList, models)
  const normalCount = equipmentList.length - abnormal.length
  const binary = abnormal.length > 0 ? 'abnormal' : 'normal'
  const binaryMeta = BINARY_STATUS_META[binary]

  const muted = isDark ? 'text-white/50' : 'text-muted-foreground'
  const faint = isDark ? 'text-white/35' : 'text-muted-foreground/70'

  const dataProblems = (dataSources ?? []).filter(s =>
    isDataSourceProblem(s.health),
  )
  // Only the sources that are NOT delivering: a hover is a warning, not an
  // inventory. The full list (healthy and idle ones too) is in the panel.
  const shownSources = dataProblems.slice(0, MAX_SOURCE_ROWS)
  const extraSources = dataProblems.length - shownSources.length

  // One row budget shared across Alert / Warning / Offline AND their models,
  // worst first.
  const modelsOf = (eq: (typeof abnormal)[number]) =>
    eq.models.filter(m => m.deployFailed || isAbnormal(m.status))
  const byStatus = SECTION_ORDER.map(status => ({
    status,
    items: abnormal.filter(n => n.status === status),
  })).filter(s => s.items.length > 0)
  const plan = planRows(
    byStatus.map(s => s.items.map(eq => modelsOf(eq).length)),
    MAX_CARD_ROWS,
    MAX_MODELS_PER_EQUIPMENT,
  )
  const sections = byStatus.map((s, i) => ({
    ...s,
    shown: (plan[i] ?? []).map((p, k) => {
      const eq = s.items[k]!
      return { eq, models: modelsOf(eq), shownModels: p.models }
    }),
  }))
  const extraEquipment =
    abnormal.length - sections.reduce((n, s) => n + s.shown.length, 0)

  return (
    <div
      ref={rootRef}
      className="pointer-events-none absolute z-20 shadow-xl backdrop-blur-md"
      style={{ width, ...style }}
    >
      <Card
        className={cn(
          'overflow-hidden border',
          isDark
            ? 'border-white/12 bg-black/80 text-white'
            : 'border-black/10 bg-white/95 text-foreground',
        )}
      >
        <CardContent className="p-0">
          {workspace.thumbnailUrl ? (
            <Image
              src={`${process.env.NEXT_PUBLIC_API_URL}${workspace.thumbnailUrl}`}
              alt={workspace.name}
              width={400}
              height={200}
              className="h-20 w-full object-cover"
              unoptimized={true}
            />
          ) : (
            <div
              className={cn(
                'flex h-14 w-full items-center justify-center',
                isDark ? 'bg-white/5' : 'bg-muted/40',
              )}
            >
              <Building2 className="h-5 w-5 text-muted-foreground/40" />
            </div>
          )}

          <div className="space-y-3 px-4 py-3">
            <div>
              <p className="truncate text-sm leading-tight font-semibold">
                {workspace.name}
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    binaryMeta.dot,
                    binary === 'abnormal' &&
                      'ring-2 ring-red-500/30 motion-safe:animate-pulse',
                  )}
                />
                <span
                  className={cn(
                    'text-xs font-semibold tracking-wide',
                    binaryMeta.text,
                  )}
                >
                  {binaryMeta.label.toUpperCase()}
                </span>
                <Badge
                  variant="secondary"
                  className="h-5 px-1.5 text-[11px] font-semibold"
                >
                  {binary === 'normal' ? normalCount : abnormal.length}
                </Badge>
              </div>
            </div>

            {/* Only while a source is not delivering, and first: without data
                the statuses below can't be trusted, which is why the plant
                itself turns purple. Healthy, idle and unchecked sources are
                not a reason to interrupt a hover; they live in the panel. */}
            {dataProblems.length > 0 && (
              <section aria-label="Data sources not delivering">
                <SectionHeading
                  isDark={isDark}
                  icon={
                    <DatabaseZap
                      className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400"
                      aria-hidden="true"
                    />
                  }
                  title="Data sources"
                  badge={
                    <span className="rounded-full bg-purple-500/15 px-1.5 py-px text-[11px] font-semibold text-purple-700 dark:text-purple-300">
                      {dataProblems.length} not delivering
                    </span>
                  }
                />
                <ul className="space-y-1.5 border-l border-border/40 pl-3">
                  {shownSources.map(src => {
                    const meta = DATA_HEALTH_META[src.health]
                    const detail = dataSourceDetail(src)
                    return (
                      <li key={src.id}>
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              meta.dot,
                            )}
                          />
                          <span
                            className="min-w-0 flex-1 truncate text-xs font-medium"
                            title={src.name}
                          >
                            {src.name}
                          </span>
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
                          <p className={cn('pl-3.5 text-[11px]', faint)}>
                            {detail}
                          </p>
                        )}
                      </li>
                    )
                  })}
                  {extraSources > 0 && (
                    <li className={cn('text-[11px]', faint)}>
                      +{extraSources} more
                    </li>
                  )}
                </ul>
                <p className={cn('mt-1.5 text-[11px]', faint)}>
                  Click the plant for every data source
                </p>
              </section>
            )}

            <section aria-label="Equipment and models">
              <SectionHeading
                isDark={isDark}
                icon={<Cpu className={cn('h-3.5 w-3.5', muted)} />}
                title="Equipment & models"
              />

              {failedCount > 0 && (
                <div className="mb-2 flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  {failedCount} model deploy{failedCount > 1 ? 's' : ''} failed
                </div>
              )}

              {abnormal.length === 0 ? (
                <p className={cn('text-xs', muted)}>
                  All equipment operating normally
                </p>
              ) : (
                <div className="space-y-2">
                  {sections.map(section => {
                    const tok = STATUS_TOKENS[section.status]
                    return (
                      <div key={section.status} className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn('text-xs font-semibold', tok.text)}
                          >
                            {STATUS_META[section.status].label}
                          </span>
                          <span className={cn('text-xs tabular-nums', faint)}>
                            ({section.items.length})
                          </span>
                        </div>

                        <ul className="space-y-1 border-l border-border/40 pl-3">
                          {section.shown.map(
                            ({ eq, models: eqModels, shownModels }) => {
                              return (
                                <li key={eq.id}>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={cn(
                                        'h-1.5 w-1.5 shrink-0 rounded-full',
                                        tok.dot,
                                      )}
                                    />
                                    <span
                                      className="truncate text-xs font-medium"
                                      title={eq.name}
                                    >
                                      {eq.name}
                                    </span>
                                  </div>

                                  {eqModels.length > 0 && (
                                    <ul className="mt-0.5 ml-3.5 space-y-0.5 border-l border-border/30 pl-2.5">
                                      {eqModels.slice(0, shownModels).map(m => {
                                        const mtok = STATUS_TOKENS[m.status]
                                        return (
                                          <li
                                            key={m.id}
                                            className="flex items-center gap-2"
                                          >
                                            <span
                                              className={cn(
                                                'h-1.5 w-1.5 shrink-0 rounded-full opacity-70',
                                                mtok.dot,
                                              )}
                                            />
                                            <span
                                              className={cn(
                                                'min-w-0 truncate text-xs',
                                                muted,
                                              )}
                                              title={m.name}
                                            >
                                              {m.name}
                                            </span>
                                            {m.deployFailed && (
                                              <Badge
                                                variant="secondary"
                                                className="h-4 shrink-0 px-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
                                              >
                                                failed
                                              </Badge>
                                            )}
                                            {/* MODEL-SERVE-012-T13. WHY, not
                                              just a coloured dot: the
                                              monitoring axis's own reason
                                              code, through the SAME label
                                              map the model page and the
                                              Alerts page use. Absent
                                              whenever the axis made no
                                              claim; a deploy failure has
                                              its own badge above and is not
                                              repeated here. */}
                                            {!m.deployFailed &&
                                              m.monitoringReason && (
                                                <span
                                                  className={cn(
                                                    'shrink-0 truncate text-[11px]',
                                                    faint,
                                                  )}
                                                >
                                                  {
                                                    HEALTH_REASON_LABEL[
                                                      m.monitoringReason
                                                    ]
                                                  }
                                                </span>
                                              )}
                                          </li>
                                        )
                                      })}
                                    </ul>
                                  )}

                                  {eqModels.length > shownModels && (
                                    <p
                                      className={cn(
                                        'mt-0.5 ml-3.5 pl-2.5 text-[11px]',
                                        faint,
                                      )}
                                    >
                                      +{eqModels.length - shownModels} more
                                      model
                                      {eqModels.length - shownModels > 1
                                        ? 's'
                                        : ''}
                                    </p>
                                  )}
                                </li>
                              )
                            },
                          )}
                        </ul>
                      </div>
                    )
                  })}
                  {extraEquipment > 0 && (
                    <p className={cn('text-[11px]', faint)}>
                      +{extraEquipment} more equipment
                    </p>
                  )}
                </div>
              )}
            </section>

            <Separator className="opacity-20" />
            <p className={cn('text-[11px]', faint)}>
              {equipmentList.length} node{equipmentList.length === 1 ? '' : 's'}{' '}
              · double-click to open
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
