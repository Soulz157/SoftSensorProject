'use client'

import { memo, useMemo, useState } from 'react'
import { AlertCircle, Cpu, Search } from 'lucide-react'
import {
  BINARY_STATUS_META,
  isEquipmentAbnormal,
  type BinaryStatus,
} from '@/lib/overview-status'
import { plantStamp } from '@/lib/daily-summary'
import { cn } from '@/lib/utils'
import type { CanvasNode } from '@/services/canvas'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

// Binary equipment status through THE one rule (MODEL-SERVE-024-D02, widened
// 2026-11-03): Abnormal for an alerting OR warning node, or one carrying an
// abnormal model; offline reads Normal. Dot / word colours come from
// BINARY_STATUS_META — the same tokens the map, the panel and Overview use.

/** Cards per page: a multiple of 2 and 3, the grid's column counts. */
export const GRID_PAGE_SIZE = 24

/**
 * The plant's Grid view: one card per piece of equipment, Abnormal first,
 * with a name search and a status filter.
 */
export const EquipmentGridView = memo(function EquipmentGridView({
  equipmentList,
  selectedEquipmentId,
  onEquipmentClick,
  failedEquipmentIds,
  abnormalModelEquipmentIds,
}: {
  equipmentList: CanvasNode[]
  selectedEquipmentId: string | null
  onEquipmentClick: (equipmentId: string) => void
  failedEquipmentIds: Set<string>
  /** MODEL-SERVE-024-D02. Equipment carrying an abnormal model. */
  abnormalModelEquipmentIds: ReadonlySet<string>
}) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | BinaryStatus>('all')
  const [page, setPage] = useState(1)

  // Binary reading once per piece of equipment (the one rule), Abnormal first
  // — the thing to look at leads (Serial Position) — then by name.
  const entries = useMemo(
    () =>
      equipmentList
        .map(equipment => ({
          equipment,
          binary: (isEquipmentAbnormal(equipment, abnormalModelEquipmentIds)
            ? 'abnormal'
            : 'normal') as BinaryStatus,
        }))
        .sort(
          (a, b) =>
            Number(b.binary === 'abnormal') - Number(a.binary === 'abnormal') ||
            a.equipment.data.name.localeCompare(b.equipment.data.name),
        ),
    [equipmentList, abnormalModelEquipmentIds],
  )
  const abnormalTotal = entries.filter(e => e.binary === 'abnormal').length
  const needle = query.trim().toLowerCase()
  const rows = entries.filter(
    e =>
      (statusFilter === 'all' || e.binary === statusFilter) &&
      (needle === '' ||
        e.equipment.data.name.toLowerCase().includes(needle) ||
        e.equipment.data.type.toLowerCase().includes(needle)),
  )

  // A new search or filter starts again on page 1; a page past the end (the
  // list shrank) is clamped, not blank.
  const pageCount = Math.max(1, Math.ceil(rows.length / GRID_PAGE_SIZE))
  const current = Math.min(page, pageCount)
  const shown = rows.slice(
    (current - 1) * GRID_PAGE_SIZE,
    current * GRID_PAGE_SIZE,
  )

  if (equipmentList.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-background text-center">
        <Cpu aria-hidden="true" className="h-10 w-10 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium text-foreground">
            No equipment in this plant
          </p>
          <p className="text-xs text-muted-foreground">
            Open a plant and use Add Equipment to populate this grid.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto bg-background p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-64">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={e => {
              setQuery(e.target.value)
              setPage(1)
            }}
            placeholder="Search equipment"
            aria-label="Search equipment"
            className="pl-8"
          />
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={statusFilter}
          onValueChange={v => {
            if (v === 'all' || v === 'normal' || v === 'abnormal') {
              setStatusFilter(v)
              setPage(1)
            }
          }}
          aria-label="Status"
        >
          <ToggleGroupItem value="all" className="cursor-pointer px-3 text-xs">
            All ({entries.length})
          </ToggleGroupItem>
          <ToggleGroupItem
            value="abnormal"
            className="cursor-pointer px-3 text-xs"
          >
            Abnormal ({abnormalTotal})
          </ToggleGroupItem>
          <ToggleGroupItem
            value="normal"
            className="cursor-pointer px-3 text-xs"
          >
            Normal ({entries.length - abnormalTotal})
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="text-sm font-medium text-foreground">
            No equipment matches
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery('')
              setStatusFilter('all')
              setPage(1)
            }}
          >
            Clear filters
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map(({ equipment, binary }) => {
          const hasFailedModel = failedEquipmentIds.has(equipment.id)
          const selected = selectedEquipmentId === equipment.id
          return (
            <div
              key={equipment.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              onClick={() => onEquipmentClick(equipment.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onEquipmentClick(equipment.id)
                }
              }}
              // A card: hairline ring, no shadow, no hover lift — hover is a
              // background tint (DESIGN.md "Elevation").
              className={cn(
                'group flex cursor-pointer flex-col justify-between rounded-xl bg-card p-4 text-left ring-1 ring-foreground/10 transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50',
                selected &&
                  'bg-primary/5 ring-2 ring-primary hover:bg-primary/5',
              )}
            >
              <div>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-foreground">
                      {equipment.data.name}
                    </p>
                    <p className="text-xs capitalize text-muted-foreground">
                      {equipment.data.type} node
                    </p>
                  </div>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1 size-2.5 shrink-0 rounded-full',
                      BINARY_STATUS_META[binary].dot,
                      binary === 'abnormal' &&
                        'ring-2 ring-red-500/30 motion-safe:animate-pulse',
                    )}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md bg-muted/50 p-2.5">
                    <p className="text-muted-foreground mb-1">Status</p>
                    <p
                      className={cn(
                        'font-semibold',
                        BINARY_STATUS_META[binary].text,
                      )}
                    >
                      {BINARY_STATUS_META[binary].label}
                    </p>
                  </div>
                  <div className="rounded-md bg-muted/50 p-2.5">
                    <p className="text-muted-foreground mb-1">Models</p>
                    <p className="font-semibold text-foreground">
                      {equipment.models?.length || 0} Connected
                    </p>
                  </div>
                  {hasFailedModel && (
                    <div className="col-span-2 mt-1 flex items-center gap-1.5 rounded-md bg-red-500/15 px-2.5 py-1.5 font-medium text-red-700 dark:text-red-400">
                      <AlertCircle
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                      />
                      Model deploy failed
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-3 font-mono text-xs text-muted-foreground tabular-nums">
                Updated {plantStamp(equipment.updatedAt) ?? '—'}
              </p>
            </div>
          )
        })}
      </div>

      {pageCount > 1 && (
        <nav
          aria-label="Equipment pages"
          className="mt-4 flex items-center justify-between gap-3"
        >
          <p className="text-xs text-muted-foreground tabular-nums">
            {(current - 1) * GRID_PAGE_SIZE + 1}–
            {Math.min(rows.length, current * GRID_PAGE_SIZE)} of {rows.length}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={current <= 1}
              onClick={() => setPage(current - 1)}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              Page {current} of {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={current >= pageCount}
              onClick={() => setPage(current + 1)}
            >
              Next
            </Button>
          </div>
        </nav>
      )}
    </div>
  )
})
