'use client'

import { useMemo, useRef, useState } from 'react'
import { Maximize, Minus, Moon, Plus, Sun } from 'lucide-react'
import { EquipmentMachine } from './equipment-machine'
import { ZoneHoverCard } from './zone-hover-card'
import { calculateIsometricLayout } from '@/lib/isomatric'
import type { ZoneItem } from '@/lib/isomatric'
import type { CanvasNode } from '@/services/canvas'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { useTheme } from 'next-themes'
import {
  BINARY_STATUS_META,
  countBinary,
  isEquipmentAbnormal,
  deriveBinaryStatus,
} from '@/lib/overview-status'

const VIEWPORT_W = 700
const VIEWPORT_H = 420
const CX = VIEWPORT_W / 2
const CY = VIEWPORT_H / 2 - 20
const FLOOR_EDGE_LAYERS = 10
const MIN_ZOOM = 0.6
const MAX_ZOOM = 2.5
const ZOOM_STEP = 1.25

interface IsometricMapProps {
  zones: ZoneItem[]
  equipmentList: CanvasNode[]
  workspaceEquipmentList?: CanvasNode[]
  zoneEquipmentKey: 'planId' | 'workspaceId'
  selectedZoneId: string | null
  selectedEquipmentId: string | null
  onEquipmentClick: (equipmentId: string) => void
  onZoneSelect?: (zoneId: string) => void
  onZoneDoubleClick?: (zoneId: string) => void
  viewMode?: 'plants' | 'equipment'
  /** MODEL-SERVE-024-D02. Equipment with an abnormal model on it. */
  abnormalModelEquipmentIds?: ReadonlySet<string>
}

export function IsometricMap({
  zones,
  equipmentList,
  workspaceEquipmentList,
  zoneEquipmentKey,
  selectedZoneId,
  selectedEquipmentId,
  onEquipmentClick,
  onZoneSelect,
  onZoneDoubleClick,
  viewMode,
  abnormalModelEquipmentIds,
}: IsometricMapProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme !== 'light'
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [isDragging, setIsDragging] = useState(false)
  const dragStart = useRef({ x: 0, y: 0 })
  const [hoveredZoneId, setHoveredZoneId] = useState<string | null>(null)

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true)
    dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return
    setPan({
      x: e.clientX - dragStart.current.x,
      y: e.clientY - dragStart.current.y,
    })
  }

  const handleMouseUp = () => setIsDragging(false)

  const zoomBy = (factor: number) =>
    setZoom(z => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor)))
  /** Back to the whole plant: no pan, no zoom. */
  const fitView = () => {
    setPan({ x: 0, y: 0 })
    setZoom(1)
  }
  const isFit = zoom === 1 && pan.x === 0 && pan.y === 0

  const layoutData = useMemo(() => {
    const map = new Map<string, CanvasNode[]>()
    for (const equipment of equipmentList) {
      const key = equipment[zoneEquipmentKey]
      const arr = map.get(key) ?? []
      arr.push(equipment)
      map.set(key, arr)
    }
    return calculateIsometricLayout(zones, map, CX, CY)
  }, [zones, equipmentList, zoneEquipmentKey])

  const equipmentEquipmentList = workspaceEquipmentList ?? equipmentList
  const totalEquipment = equipmentEquipmentList.length
  const statusCounts = countBinary(
    equipmentEquipmentList,
    abnormalModelEquipmentIds,
  )
  const overallBinary = deriveBinaryStatus(
    equipmentEquipmentList,
    abnormalModelEquipmentIds,
  )
  const abnormalCount = statusCounts.abnormal
  const healthMeta = BINARY_STATUS_META[overallBinary]

  const palette = isDark
    ? {
        bg: 'radial-gradient(ellipse at 50% 40%, #0e1520 0%, #080a0f 80%)',
        shadowFill: '#000000',
        labelFill: '#ffffff',
        labelStroke: '#0e1520',
      }
    : {
        bg: 'radial-gradient(ellipse at 50% 40%, #f0f4f8 0%, #dce8f0 80%)',
        shadowFill: '#64748b',
        labelFill: '#1e293b',
        labelStroke: '#f0f4f8',
      }

  return (
    <TooltipProvider>
      <div className="relative h-full w-full">
        {/* HUD Status Box — a card like any other (ring, no border/shadow),
            status as dot AND word from BINARY_STATUS_META. */}
        <div className="absolute top-3 left-3 z-10 rounded-xl bg-card px-3 py-2.5 text-card-foreground ring-1 ring-foreground/10">
          <div className="mb-2 text-xs font-medium text-muted-foreground">
            System Status
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', healthMeta.dot)}
              />
              <span className={cn('font-semibold', healthMeta.text)}>
                {healthMeta.label}
              </span>
            </div>
            <div className="text-muted-foreground">
              <span className="font-semibold text-foreground tabular-nums">
                {totalEquipment}
              </span>{' '}
              Equipment
            </div>
            <div className="text-muted-foreground">
              <span
                className={cn(
                  'font-semibold tabular-nums',
                  abnormalCount > 0
                    ? BINARY_STATUS_META.abnormal.text
                    : 'text-foreground',
                )}
              >
                {abnormalCount}
              </span>{' '}
              Abnormal
            </div>
          </div>
        </div>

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
              'flex h-10 w-10 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-ring/50',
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
              'flex h-10 w-10 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-ring/50',
              isDark
                ? 'bg-white/20 text-white shadow-sm'
                : 'text-white/60 hover:text-white/90',
            )}
          >
            <Moon className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Legend (the dot on a machine is the only status mark) and what a
            click / double-click does — both were invisible before. */}
        {zones.length > 0 && (
          <div className="absolute bottom-3 left-3 z-10 space-y-1.5 rounded-md bg-card px-2.5 py-2 text-xs text-muted-foreground ring-1 ring-foreground/10">
            <ul className="flex items-center gap-3" aria-label="Status legend">
              {(['normal', 'abnormal'] as const).map(key => (
                <li key={key} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 rounded-full',
                      BINARY_STATUS_META[key].dot,
                    )}
                  />
                  {BINARY_STATUS_META[key].label}
                </li>
              ))}
            </ul>
            <p>
              {viewMode === 'plants'
                ? 'Click a plant to inspect · double-click to open it · drag to pan'
                : 'Click equipment to inspect · drag to pan'}
            </p>
          </div>
        )}

        {/* Zoom + fit */}
        <div
          role="group"
          aria-label="Map zoom"
          className="absolute right-3 bottom-3 z-10 flex flex-col gap-1 rounded-lg bg-card p-1 ring-1 ring-foreground/10"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <Plus aria-hidden="true" className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => zoomBy(1 / ZOOM_STEP)}
          >
            <Minus aria-hidden="true" className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Fit view"
            title="Fit view"
            disabled={isFit}
            onClick={fitView}
          >
            <Maximize aria-hidden="true" className="size-4" />
          </Button>
        </div>

        <svg
          width="100%"
          height="100%"
          viewBox={` 0 0 ${VIEWPORT_W} ${VIEWPORT_H}`}
          className={`h-full w-full ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{ background: palette.bg }}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
        >
          <g
            transform={`translate(${pan.x}, ${pan.y}) translate(${CX}, ${CY}) scale(${zoom}) translate(${-CX}, ${-CY})`}
          >
            {layoutData.map(
              ({ zone, mappedEquipmentList, floorPath, labelX, labelY }) => {
                const isSelected = selectedZoneId === zone.id
                const isHovered = hoveredZoneId === zone.id

                const zoneCounts = countBinary(
                  mappedEquipmentList.map(m => m.node),
                  abnormalModelEquipmentIds,
                )
                const zoneAbnormal = zoneCounts.abnormal

                const zoneMeta =
                  BINARY_STATUS_META[zoneAbnormal > 0 ? 'abnormal' : 'normal']
                const zoneStatusText =
                  zoneAbnormal > 0
                    ? `${zoneAbnormal} ${zoneMeta.label}`
                    : zoneMeta.label
                const zoneStatusColor = zoneMeta.color

                return (
                  <g key={zone.id}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <g
                          tabIndex={0}
                          role="button"
                          aria-pressed={isSelected}
                          aria-label={`${zone.name}, ${
                            zoneAbnormal > 0
                              ? `${zoneAbnormal} abnormal`
                              : 'normal'
                          }. Press Enter to inspect.`}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onZoneSelect?.(zone.id)
                            }
                          }}
                          className="cursor-pointer outline-none transition-all duration-300 [&:focus-visible>g>path:last-of-type]:stroke-primary [&:focus-visible>g>path:last-of-type]:stroke-[3px]"
                          onMouseEnter={() =>
                            !isDragging && setHoveredZoneId(zone.id)
                          }
                          onMouseLeave={() => setHoveredZoneId(null)}
                          onClick={() => !isDragging && onZoneSelect?.(zone.id)}
                          onDoubleClick={e => {
                            e.preventDefault()
                            if (!isDragging) onZoneDoubleClick?.(zone.id)
                          }}
                        >
                          <g
                            style={{
                              transform: `translateY(${isHovered ? -3 : 0}px)`,
                              transition: 'transform 0.3s ease',
                            }}
                          >
                            <path
                              d={floorPath}
                              fill={palette.shadowFill}
                              style={{
                                filter: isHovered ? 'blur(15px)' : 'blur(8px)',
                                transform: `translateY(${FLOOR_EDGE_LAYERS + (isHovered ? 15 : 5)}px)`,
                                opacity: isHovered ? 0.4 : 0.6,
                                transition: 'all 0.5s ease-out',
                              }}
                            />

                            {Array.from({ length: FLOOR_EDGE_LAYERS }).map(
                              (_, i) => (
                                <path
                                  key={`edge-${i}`}
                                  d={floorPath}
                                  strokeWidth={0.5}
                                  transform={`translate(0,${i + 1})`}
                                  className={cn(
                                    'transition-colors duration-200',
                                    'fill-zinc-200 stroke-zinc-300',
                                    'dark:fill-zinc-900 dark:stroke-zinc-700',
                                    (isSelected || isHovered) &&
                                      'fill-zinc-300 dark:fill-zinc-800',
                                  )}
                                />
                              ),
                            )}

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
                            />
                          </g>
                        </g>
                      </TooltipTrigger>
                      <TooltipContent
                        side="top"
                        className="border-border bg-card p-3 text-foreground"
                      >
                        <ZoneHoverCard
                          name={zone.name}
                          counts={zoneCounts}
                          deviceCount={mappedEquipmentList.length}
                        />
                      </TooltipContent>
                    </Tooltip>

                    {mappedEquipmentList.map(
                      ({ node: equipment, isoX, isoY }) => (
                        <EquipmentMachine
                          key={equipment.id}
                          type={equipment.data.type}
                          icon={equipment.data.icon}
                          // Binary display through THE one rule
                          // (MODEL-SERVE-024-D02): only an alerting node is red
                          // + pulse; warning/offline read normal. SVGs unchanged.
                          status={
                            isEquipmentAbnormal(
                              equipment,
                              abnormalModelEquipmentIds,
                            )
                              ? 'alarm'
                              : 'normal'
                          }
                          label={equipment.data.name}
                          isoX={isoX}
                          isoY={isoY}
                          selected={selectedEquipmentId === equipment.id}
                          onClick={() =>
                            !isDragging && onEquipmentClick(equipment.id)
                          }
                          isViewMode={viewMode === 'equipment'}
                        />
                      ),
                    )}

                    {viewMode === 'plants' && (
                      <g style={{ pointerEvents: 'none' }}>
                        <text
                          x={labelX}
                          y={labelY - 100}
                          textAnchor="middle"
                          fontSize={13}
                          fontWeight={600}
                          // Selected / hovered reads in Signal Blue — the one
                          // active-state colour — not a per-plant status hue.
                          style={
                            isSelected || isHovered
                              ? { fill: 'var(--primary)' }
                              : undefined
                          }
                          fill={palette.labelFill}
                          stroke={palette.labelStroke}
                          strokeWidth="4"
                          paintOrder="stroke fill"
                          fontFamily="ui-sans-serif, system-ui, sans-serif"
                        >
                          {zone.name}
                        </text>

                        <g transform={`translate(${labelX}, ${labelY + 5})`}>
                          <rect
                            x="-46"
                            y="-102"
                            width="92"
                            height="20"
                            rx="10"
                            fill={`${zoneStatusColor}20`}
                            stroke={zoneStatusColor}
                            strokeWidth="1"
                          />
                          <circle
                            cx="-34"
                            cy="-92"
                            r="3.5"
                            fill={zoneStatusColor}
                          />
                          <text
                            x="6"
                            y="-88"
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={600}
                            fill={zoneStatusColor}
                          >
                            {zoneStatusText}
                          </text>
                        </g>
                      </g>
                    )}
                  </g>
                )
              },
            )}
          </g>
        </svg>
      </div>
    </TooltipProvider>
  )
}
