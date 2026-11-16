'use client'
import { useEffect, useMemo, useState } from 'react'
import { useTheme } from 'next-themes'
import { Sun, Moon, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  calculateIsometricLayout,
  computeLayoutBoundingBox,
} from '@/lib/isomatric'
import type { ZoneItem } from '@/lib/isomatric'
import { PlantTower, PlantNameBadge, DEFAULT_SQUASH } from './tower'
import { OverviewHoverCard } from './overview-hover-card'
import type { CanvasNode } from '@/services/canvas'
import type { Workspace } from '@/types'
import {
  type NodeStatus,
  type BinaryStatus,
  type EquipmentAlertChip,
  BINARY_STATUS_META,
  countBinary,
  deriveStatus,
  equipmentAlertChip,
} from '@/lib/overview-status'
import { useMapViewport } from '@/hooks/canvas/use-map-viewport'
import { placeTooltip } from '@/lib/tooltip-placement'
import { failedDeploys } from '@/lib/model-status'
import { useModels } from '@/hooks/workspace/use-models'
import { useDataSourceHealth } from '@/hooks/use-data-source-health'
import {
  DATA_ISSUE_META,
  dataIssueCountByWorkspace,
  sourcesByWorkspace,
} from '@/lib/data-source-health'

const VIEWPORT_W = 700
const VIEWPORT_H = 420
const CX = VIEWPORT_W / 2
const CY = VIEWPORT_H / 2 - 20

const FLOOR_EDGE_LAYERS = 10
const ZONE_SPREAD = 1
const FLOOR_SCALE = 0.69

function pathSquash(d: string | undefined): number | null {
  if (!d) return null
  const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number)
  if (!nums || nums.length < 8) return null
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = nums[i]!,
      y = nums[i + 1]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const w = maxX - minX
  return w > 0 ? (maxY - minY) / w : null
}

interface PlantsMapProps {
  workspaces: Workspace[]
  equipmentListByWorkspace: Record<string, CanvasNode[]>
  selectedWorkspaceId: string | null
  onWorkspaceClick: (id: string) => void
  onWorkspaceDoubleClick: (id: string) => void
  highlightedIds?: Set<string>
  failedDeploysByWorkspace?: Record<string, number>
  abnormalEquipmentIds?: Set<string>
}

export function PlantsMap({
  workspaces,
  equipmentListByWorkspace,
  selectedWorkspaceId,
  onWorkspaceClick,
  onWorkspaceDoubleClick,
  highlightedIds,
  failedDeploysByWorkspace,
  abnormalEquipmentIds,
}: PlantsMapProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme !== 'light'

  const zones: ZoneItem[] = useMemo(
    () => workspaces.map(ws => ({ id: ws.id, name: ws.name, color: ws.color })),
    [workspaces],
  )

  const layoutData = useMemo(() => {
    const emptyMap = new Map<string, CanvasNode[]>()
    return calculateIsometricLayout(zones, emptyMap, CX, CY)
  }, [zones])

  const floorSquash = useMemo(
    () => pathSquash(layoutData[0]?.floorPath) ?? DEFAULT_SQUASH,
    [layoutData],
  )
  const spread = useMemo(
    () =>
      layoutData.map(d => ({
        ...d,
        dx: (d.labelX - CX) * (ZONE_SPREAD - 1),
        dy: (d.labelY - CY) * (ZONE_SPREAD - 1),
      })),
    [layoutData],
  )

  const vb = useMemo(
    () =>
      computeLayoutBoundingBox(layoutData, 160 * ZONE_SPREAD, 60 * ZONE_SPREAD),
    [layoutData],
  )
  const vbCX = vb.x + vb.w / 2
  const vbCY = vb.y + vb.h / 2

  const {
    isDragging,
    hoveredId,
    setHoveredId,
    hoverPos,
    containerRef,
    svgRef,
    groupTransform,
    handleTowerLeave,
    zoomIn,
    zoomOut,
    resetView,
    svgHandlers,
  } = useMapViewport(vbCX, vbCY)

  const palette = isDark
    ? { bg: 'radial-gradient(ellipse at 50% 40%, #0e1520 0%, #080a0f 80%)' }
    : { bg: 'radial-gradient(ellipse at 50% 40%, #f0f4f8 0%, #dce8f0 80%)' }

  const { data: hoveredModelsRaw } = useModels(hoveredId ?? '')

  // Data source health: its own axis, purple on the tower and the badge.
  const healthRows = useDataSourceHealth()
  const dataIssues = useMemo(
    () => dataIssueCountByWorkspace(healthRows ?? []),
    [healthRows],
  )
  const sourcesByWs = useMemo(
    () => sourcesByWorkspace(healthRows ?? []),
    [healthRows],
  )
  const hoveredFailedCount = failedDeploys(hoveredModelsRaw ?? []).length

  const totalAbnormal = abnormalEquipmentIds?.size ?? 0

  // MODEL-SERVE-033. The badge's "2/8", by the same rule that turns the plant
  // red (`isEquipmentAbnormal`, as page.tsx reconciles workspace status).
  const chipByWorkspace = useMemo(() => {
    const out: Record<string, EquipmentAlertChip | null> = {}
    for (const ws of workspaces) {
      out[ws.id] = equipmentAlertChip(
        countBinary(
          equipmentListByWorkspace[ws.id] ?? [],
          abnormalEquipmentIds,
        ),
      )
    }
    return out
  }, [workspaces, equipmentListByWorkspace, abnormalEquipmentIds])
  // MODEL-SERVE-024-D02: Abnormal only for an alerting node or an abnormal
  // model (`abnormalNodeIds`). Offline equipment no longer turns it red.
  const overallBinary: BinaryStatus = totalAbnormal > 0 ? 'abnormal' : 'normal'
  // Purple wins here as it does on the towers: with a workspace's data not
  // arriving, "Normal" would be a claim nobody can back.
  const dataIssueWorkspaces = Object.keys(dataIssues).length
  const overallLabel =
    dataIssueWorkspaces > 0
      ? DATA_ISSUE_META.label
      : BINARY_STATUS_META[overallBinary].label
  const overallColor =
    dataIssueWorkspaces > 0
      ? DATA_ISSUE_META.color
      : BINARY_STATUS_META[overallBinary].color
  const overallTextColor = isDark
    ? overallColor
    : dataIssueWorkspaces > 0
      ? '#7e22ce'
      : overallBinary === 'abnormal'
        ? '#dc2626'
        : '#15803d'
  const abnormalText = isDark ? '#f87171' : '#dc2626'
  // const failedText = isDark ? '#fbbf24' : '#b45309'

  const hoveredWs = hoveredId ? workspaces.find(w => w.id === hoveredId) : null
  const hoveredEquipmentList = useMemo(
    () => (hoveredId ? (equipmentListByWorkspace[hoveredId] ?? []) : []),
    [hoveredId, equipmentListByWorkspace],
  )

  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () =>
      setContainerSize({ w: el.offsetWidth, h: el.offsetHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [containerRef])

  // Wide enough to read the data sources AND the model errors at a glance;
  // on a narrow map it shrinks to fit rather than running off the edge. Its
  // height depends on what it lists, so the card reports it (`onHeight`) and
  // the placement uses the real one.
  const TOOLTIP_MAX_W = 380
  const TOOLTIP_EDGE = 8
  const TOOLTIP_W = Math.min(
    TOOLTIP_MAX_W,
    Math.max(240, containerSize.w - TOOLTIP_EDGE * 2),
  )
  const [tooltipH, setTooltipH] = useState(420)
  const tooltipStyle = useMemo(() => {
    if (!hoverPos || !containerSize.w) return { display: 'none' as const }
    return placeTooltip({
      x: hoverPos.x,
      y: hoverPos.y,
      cw: containerSize.w,
      ch: containerSize.h,
      w: TOOLTIP_W,
      h: tooltipH,
      edge: TOOLTIP_EDGE,
    })
  }, [hoverPos, containerSize, TOOLTIP_W, tooltipH])

  const zoomBtnCls = cn(
    'flex h-8 w-8 items-center justify-center rounded-lg text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
    isDark
      ? 'bg-black/40 border border-white/10 text-white/70 hover:bg-white/10 hover:text-white'
      : 'bg-white/80 border border-black/10 text-foreground hover:bg-white',
  )

  return (
    <div ref={containerRef} className="relative h-full w-full">
      {/* System status HUD */}
      <div
        className={cn(
          'absolute top-17 left-3 z-10 rounded-xl border px-3 py-2.5',
          isDark
            ? 'bg-zinc-900 border-white/10 text-white'
            : 'bg-white border-black/10 text-foreground',
        )}
      >
        <div className="mb-2 px-2 text-[10px] font-medium opacity-60">
          System Status
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: overallColor }}
            />
            <span
              className="text-[11px] font-semibold"
              style={{ color: overallTextColor }}
            >
              {overallLabel.toUpperCase()}
            </span>
          </div>
          <div
            className={cn(
              'text-[13px]',
              isDark ? 'text-white/55' : 'text-muted-foreground',
            )}
          >
            <span
              className="font-semibold tabular-nums"
              style={{ color: isDark ? '#fff' : '#111' }}
            >
              {workspaces.length}
            </span>{' '}
            Online
          </div>
          <div
            className={cn(
              'text-[13px]',
              isDark ? 'text-white/55' : 'text-muted-foreground',
            )}
          >
            <span
              className="font-semibold tabular-nums"
              style={{
                color:
                  totalAbnormal > 0 ? abnormalText : isDark ? '#fff' : '#111',
              }}
            >
              {totalAbnormal}
            </span>{' '}
            Abnormal
          </div>
          {dataIssueWorkspaces > 0 && (
            <div
              className={cn(
                'text-[13px]',
                isDark ? 'text-white/55' : 'text-muted-foreground',
              )}
            >
              <span
                className="font-semibold tabular-nums"
                style={{ color: isDark ? '#c084fc' : '#7e22ce' }}
              >
                {dataIssueWorkspaces}
              </span>{' '}
              Data issue{dataIssueWorkspaces === 1 ? '' : 's'}
            </div>
          )}
          {/* <div
            className={cn(
              'text-[13px]',
              isDark ? 'text-white/55' : 'text-muted-foreground',
            )}
          >
            <span
              className="font-semibold tabular-nums"
              style={{
                color:
                  totalFailedDeploys > 0
                    ? failedText
                    : isDark
                      ? '#fff'
                      : '#111',
              }}
            >
              {totalFailedDeploys}
            </span>{' '}
            Model deploys failed
          </div> */}
        </div>
      </div>

      {/* Theme toggle */}
      <div
        role="group"
        aria-label="Map theme"
        className="absolute right-3 top-3 z-10 flex items-center rounded-full bg-black/55 p-0.5"
      >
        <button
          type="button"
          aria-label="Light map"
          aria-pressed={!isDark}
          onClick={() => setTheme('light')}
          className={cn(
            'flex h-10 w-10 items-center justify-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-ring/50',
            !isDark
              ? 'bg-white/90 text-gray-900 shadow-sm'
              : 'text-white/60 hover:text-white/90',
          )}
        >
          <Sun className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Dark map"
          aria-pressed={isDark}
          onClick={() => setTheme('dark')}
          className={cn(
            'flex h-10 w-10 items-center justify-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-ring/50',
            isDark
              ? 'bg-white/20 text-white shadow-sm'
              : 'text-white/60 hover:text-white/90',
          )}
        >
          <Moon className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Zoom controls */}
      <div className="absolute bottom-4 right-3 z-10 flex flex-col gap-1">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={zoomIn}
          className={zoomBtnCls}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Reset zoom and pan"
          onClick={resetView}
          className={zoomBtnCls}
        >
          <RotateCcw className="h-3 w-3" />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={zoomOut}
          className={zoomBtnCls}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Hover status card */}
      {hoveredWs && hoverPos && !isDragging && (
        <OverviewHoverCard
          workspace={hoveredWs}
          equipmentList={hoveredEquipmentList}
          models={hoveredModelsRaw ?? []}
          failedCount={hoveredFailedCount}
          dataSources={healthRows ? (sourcesByWs[hoveredWs.id] ?? []) : null}
          isDark={isDark}
          width={TOOLTIP_W}
          style={tooltipStyle}
          onHeight={setTooltipH}
        />
      )}

      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        role="application"
        aria-label={`Plants overview map — ${workspaces.length} plant${workspaces.length === 1 ? '' : 's'}`}
        className={`h-full w-full ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        style={{ background: palette.bg, touchAction: 'none' }}
        {...svgHandlers}
      >
        <g transform={groupTransform}>
          {spread.map(({ zone, floorPath, labelX, labelY, dx, dy }) => {
            const ws = workspaces.find(w => w.id === zone.id)
            if (!ws) return null
            const equipmentList = equipmentListByWorkspace[ws.id] ?? []
            const equipmentStatus =
              (ws.status as NodeStatus | undefined) ??
              deriveStatus(equipmentList)
            // MODEL-SERVE-024-D02: an abnormal model (failed deploy or
            // monitoring ALERT) makes the workspace Abnormal, i.e. 'alarm'.
            const failedCount = failedDeploysByWorkspace?.[ws.id] ?? 0
            const status: NodeStatus =
              failedCount > 0 ? 'alarm' : equipmentStatus
            const isSelected = selectedWorkspaceId === ws.id
            const isHovered = hoveredId === ws.id
            const isFiltered =
              highlightedIds !== undefined && !highlightedIds.has(ws.id)

            return (
              <g
                key={ws.id}
                transform={`translate(${dx}, ${dy})`}
                style={{
                  opacity: isFiltered ? 0.12 : 1,
                  transition: 'opacity 0.25s ease',
                  pointerEvents: isFiltered ? 'none' : 'auto',
                }}
              >
                <g
                  transform={`translate(${labelX}, ${labelY}) scale(${FLOOR_SCALE}) translate(${-labelX}, ${-labelY})`}
                >
                  {Array.from({ length: FLOOR_EDGE_LAYERS }).map((_, i) => (
                    <path
                      key={`edge-${i}`}
                      d={floorPath}
                      className={cn(
                        'transition-colors duration-200',
                        'fill-zinc-200 stroke-zinc-300',
                        'dark:fill-zinc-900 dark:stroke-zinc-700',
                        (isSelected || isHovered) &&
                          'fill-zinc-300 dark:fill-zinc-800',
                      )}
                      strokeWidth={0.5}
                      transform={`translate(0,${i + 1})`}
                    />
                  ))}

                  {/* Floor top face */}
                  <path
                    d={floorPath}
                    strokeWidth={isSelected || isHovered ? 2 : 1.2}
                    strokeDasharray={isSelected ? undefined : '8,5'}
                    className={cn(
                      'cursor-pointer transition-colors duration-200',
                      'fill-zinc-100 stroke-zinc-300 hover:fill-zinc-200',
                      'dark:fill-zinc-800 dark:stroke-zinc-600 dark:hover:fill-zinc-700',
                      isSelected &&
                        'fill-zinc-200 stroke-zinc-500 dark:fill-zinc-700 dark:stroke-zinc-400',
                    )}
                    onMouseEnter={() => !isDragging && setHoveredId(ws.id)}
                    onMouseLeave={handleTowerLeave}
                    onClick={() => !isDragging && onWorkspaceClick(ws.id)}
                    onDoubleClick={() =>
                      !isDragging && onWorkspaceDoubleClick(ws.id)
                    }
                  />
                </g>

                {/* Tower */}
                <PlantTower
                  cx={labelX}
                  cy={labelY - 10}
                  squash={floorSquash}
                  equipmentCount={ws.nodeCount ?? equipmentList.length}
                  status={status}
                  dataIssue={(dataIssues[ws.id] ?? 0) > 0}
                  chip={chipByWorkspace[ws.id] ?? null}
                  workspaceColor={ws.color ?? 'blue'}
                  name={ws.name}
                  selected={isSelected}
                  onMouseEnter={() => !isDragging && setHoveredId(ws.id)}
                  onMouseLeave={handleTowerLeave}
                  onClick={() => !isDragging && onWorkspaceClick(ws.id)}
                  onDoubleClick={() =>
                    !isDragging && onWorkspaceDoubleClick(ws.id)
                  }
                />
              </g>
            )
          })}
          {/* Badge layer — บนสุดเสมอ */}
          {spread.map(({ zone, labelX, labelY, dx, dy }) => {
            const ws = workspaces.find(w => w.id === zone.id)
            if (!ws) return null
            const equipmentList = equipmentListByWorkspace[ws.id] ?? []
            const equipmentStatus =
              (ws.status as NodeStatus | undefined) ??
              deriveStatus(equipmentList)
            // MODEL-SERVE-024-D02: an abnormal model (failed deploy or
            // monitoring ALERT) makes the workspace Abnormal, i.e. 'alarm'.
            const failedCount = failedDeploysByWorkspace?.[ws.id] ?? 0
            const status: NodeStatus =
              failedCount > 0 ? 'alarm' : equipmentStatus
            const isFiltered =
              highlightedIds !== undefined && !highlightedIds.has(ws.id)

            return (
              <g
                key={`badge-${ws.id}`}
                transform={`translate(${dx}, ${dy})`}
                style={{
                  opacity: isFiltered ? 0.12 : 1,
                  transition: 'opacity 0.25s ease',
                  pointerEvents: 'none',
                }}
              >
                <PlantNameBadge
                  cx={labelX}
                  cy={labelY - 30}
                  status={status}
                  dataIssue={(dataIssues[ws.id] ?? 0) > 0}
                  chip={chipByWorkspace[ws.id] ?? null}
                  name={ws.name}
                  isDark={isDark}
                  squash={floorSquash}
                />
              </g>
            )
          })}
        </g>
      </svg>
    </div>
  )
}
