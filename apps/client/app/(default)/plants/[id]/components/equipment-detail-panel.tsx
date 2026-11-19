'use client'

import Link from 'next/link'
import {
  BINARY_STATUS_META,
  countBinary,
  deriveBinaryStatus,
  isEquipmentAbnormal,
  type BinaryStatus,
} from '@/lib/overview-status'
import { plantStamp } from '@/lib/daily-summary'
import { DeployFailedBadge, StatusTag } from '@/components/asset-status-tag'
import type { NodeStatus } from '@/store/status-colors'
import type { ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Pencil,
  Siren,
  Trash2,
  X,
} from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import type { CanvasNode } from '@/services/canvas'
import type { WorkspacePlant } from '@/types'

const MAX_PREVIEW = 5

// Binary status (MODEL-SERVE-024-D02) from the one token set: dot, word and
// chip all come from BINARY_STATUS_META, so the panel, the Grid and the map
// cannot disagree about one piece of equipment.
const STATUS_CHIP: Record<BinaryStatus, string> = {
  normal: 'border border-green-500/30 bg-green-500/15',
  abnormal: 'border border-red-500/30 bg-red-500/15',
}

const STATUS_ICON = {
  normal: CheckCircle2,
  abnormal: Siren,
} satisfies Record<BinaryStatus, typeof CheckCircle2>

interface EquipmentDetailPanelProps {
  viewMode: 'plants' | 'equipment'
  equipment: CanvasNode | null
  plan: WorkspacePlant | null
  planEquipmentList?: CanvasNode[]
  /** Equipment carrying an abnormal model: part of the one Abnormal rule. */
  abnormalModelEquipmentIds?: ReadonlySet<string>
  /** Each model's reading, computed as the Overview's Asset Hierarchy does
   *  (`normalizeModelStatus`, `isDeployFailed`). */
  modelStatusById?: ReadonlyMap<
    string,
    { status: NodeStatus; deployFailed: boolean }
  >
  workspaceId: string | null
  onDrillDown?: (planId: string) => void
  onEditClick?: (equipment: CanvasNode) => void
  /** Called after the user confirms. MODEL-SERVE-025-D02. */
  onDeleteClick?: (equipment: CanvasNode) => void
  onClose: () => void
}

/** Plant time (Bangkok), like every other timestamp in the app. */
function formatDate(value: string) {
  const stamp = plantStamp(value)
  return stamp ? `${stamp} (plant time)` : 'Unknown'
}

function PrimaryPanelButton({
  children,
  onClick,
}: {
  children: ReactNode
  onClick: () => void
}) {
  return (
    <Button type="button" onClick={onClick} className="w-full">
      {children}
    </Button>
  )
}

function PanelHeader({
  title,
  onClose,
}: {
  title: ReactNode
  onClose: () => void
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">{title}</div>
      <button
        type="button"
        onClick={onClose}
        className="shrink-0 cursor-pointer rounded-md p-1 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label="Close panel"
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  )
}

export function EquipmentDetailPanel({
  viewMode,
  equipment,
  plan,
  planEquipmentList,
  abnormalModelEquipmentIds,
  modelStatusById,
  workspaceId,
  onDrillDown,
  onEditClick,
  onDeleteClick,
  onClose,
}: EquipmentDetailPanelProps) {
  if (viewMode === 'plants') {
    if (!plan) return null

    // Binary through the one rule. With the plant's equipment in hand the
    // reading is derived from it (so an abnormal model counts); without it
    // we fall back to the plant's own status.
    const planBinary: BinaryStatus = planEquipmentList
      ? deriveBinaryStatus(planEquipmentList, abnormalModelEquipmentIds)
      : plan.status === 'alarm' || plan.status === 'warning'
        ? 'abnormal'
        : 'normal'
    const planAbnormal = planEquipmentList
      ? countBinary(planEquipmentList, abnormalModelEquipmentIds).abnormal
      : (plan.alarmCount ?? 0)
    const planMeta = BINARY_STATUS_META[planBinary]

    return (
      <div className="flex h-full w-full flex-col border-t border-border bg-card sm:w-75 sm:shrink-0 sm:border-l sm:border-t-0">
        <div className="shrink-0 border-b border-border bg-muted/20 px-4 py-4">
          <PanelHeader
            onClose={onClose}
            title={
              <>
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  Plant details
                </div>
                <div className="truncate text-base font-semibold text-foreground">
                  {plan.name}
                </div>
              </>
            }
          />
          <span
            className={cn(
              'mt-3 inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium',
              STATUS_CHIP[planBinary],
              planMeta.text,
            )}
          >
            <span
              aria-hidden="true"
              className={cn('size-1.5 rounded-full', planMeta.dot)}
            />
            {planMeta.label}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="border-b border-border/50 px-4 py-4">
            <div className="mb-3 text-xs font-medium text-muted-foreground">
              Equipment Summary
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Total Equipment</p>
                <p className="text-lg font-semibold text-foreground tabular-nums">
                  {planEquipmentList?.length ?? plan.nodeCount ?? 0}
                </p>
              </div>
              <div className="rounded-md bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Abnormal</p>
                <p
                  className={cn(
                    'text-lg font-semibold tabular-nums',
                    planAbnormal > 0
                      ? BINARY_STATUS_META.abnormal.text
                      : 'text-foreground',
                  )}
                >
                  {planAbnormal}
                </p>
              </div>
            </div>
          </div>

          {planEquipmentList && planEquipmentList.length > 0 && workspaceId && (
            <div className="border-b border-border/50 px-4 py-4">
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                Equipment
              </div>
              <div className="space-y-0.5">
                {[...planEquipmentList]
                  // Abnormal equipment first (the one binary rule).
                  .sort(
                    (a, b) =>
                      Number(
                        isEquipmentAbnormal(b, abnormalModelEquipmentIds),
                      ) -
                      Number(isEquipmentAbnormal(a, abnormalModelEquipmentIds)),
                  )
                  .slice(0, MAX_PREVIEW)
                  .map(n => {
                    const binary: BinaryStatus = isEquipmentAbnormal(
                      n,
                      abnormalModelEquipmentIds,
                    )
                      ? 'abnormal'
                      : 'normal'
                    const meta = BINARY_STATUS_META[binary]
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => onDrillDown?.(plan.id)}
                        className="group flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            meta.dot,
                            binary === 'abnormal' &&
                              'ring-4 ring-red-500/20 motion-safe:animate-pulse',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-foreground">
                            {n.data.name}
                          </p>
                          <p className="text-xs capitalize text-muted-foreground">
                            {n.data.type}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 text-xs font-semibold',
                            meta.text,
                          )}
                        >
                          {meta.label}
                        </span>
                        <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                      </button>
                    )
                  })}
              </div>
              {planEquipmentList.length > MAX_PREVIEW && (
                <button
                  type="button"
                  onClick={() => onDrillDown?.(plan.id)}
                  className="mt-2 flex cursor-pointer items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  View all {planEquipmentList.length} equipment
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {plan.description && (
            <div className="border-b border-border/50 px-4 py-4">
              <div className="mb-1 text-xs font-medium text-muted-foreground">
                Description
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {plan.description}
              </p>
            </div>
          )}
        </div>

        <div className="shrink-0 space-y-2 border-t border-border bg-card px-4 py-4">
          <PrimaryPanelButton onClick={() => onDrillDown?.(plan.id)}>
            View Equipment
          </PrimaryPanelButton>
        </div>
      </div>
    )
  }

  if (!equipment) return null

  const ownBinary: BinaryStatus = isEquipmentAbnormal(equipment)
    ? 'abnormal'
    : 'normal'
  const binary: BinaryStatus = isEquipmentAbnormal(
    equipment,
    abnormalModelEquipmentIds,
  )
    ? 'abnormal'
    : 'normal'
  const statusMeta = BINARY_STATUS_META[binary]
  const StatusIcon = STATUS_ICON[binary]

  return (
    <div className="flex h-full w-full flex-col border-t border-border bg-card sm:w-75 sm:shrink-0 sm:border-l sm:border-t-0">
      <div className="relative shrink-0 border-b border-border bg-muted/20 px-4 py-4">
        <PanelHeader
          onClose={onClose}
          title={
            <>
              <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Cpu aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                Equipment details
              </div>
              <div className="truncate text-base font-semibold text-foreground">
                {equipment.data.name}
              </div>
              <div className="text-xs capitalize text-muted-foreground">
                {equipment.data.type} Node
              </div>
            </>
          }
        />

        <div className="mt-4 rounded-lg bg-muted/30 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Real-time status
            </span>
            <span
              className={cn(
                'inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium',
                STATUS_CHIP[binary],
                statusMeta.text,
              )}
            >
              <StatusIcon aria-hidden="true" className="size-3.5" />
              {statusMeta.label}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                'size-2 rounded-full',
                statusMeta.dot,
                binary === 'abnormal' && 'motion-safe:animate-pulse',
              )}
            />
            {binary === 'abnormal' && ownBinary === 'normal'
              ? 'A model on this equipment is abnormal'
              : 'From live equipment data'}
          </div>
          {ownBinary === 'abnormal' && workspaceId && (
            <Link
              href={`/workspaces/${workspaceId}/alerts?nodeId=${encodeURIComponent(equipment.id)}`}
              className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              View alerts for this equipment
              <ArrowRight aria-hidden="true" className="size-3" />
            </Link>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-border/50 px-4 py-4">
          <div className="mb-3 text-xs font-medium text-muted-foreground">
            Metrics
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Models</p>
              <p className="text-lg font-semibold tabular-nums text-foreground">
                {equipment.models.length}
              </p>
            </div>
            <div className="rounded-md bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Equipment Type</p>
              <p className="truncate text-sm font-semibold capitalize text-foreground">
                {equipment.data.type}
              </p>
            </div>
          </div>
        </div>

        <div className="border-b border-border/50 px-4 py-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Activity aria-hidden="true" className="h-3.5 w-3.5" />
            Models
          </div>
          {equipment.models.length === 0 ? (
            <p className="rounded-md bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              No models assigned
            </p>
          ) : (
            <div className="space-y-1">
              {equipment.models.map(model => {
                const reading = modelStatusById?.get(model.id)
                // Without the list payload (it has not loaded, or the model
                // is not in it) a failed deploy is still known from the node's
                // own copy; anything else is simply not claimed.
                const deployFailed =
                  reading?.deployFailed ?? model.data?.deployStatus === 'error'
                return (
                  <Link
                    key={model.id}
                    href={`/models/${model.id}`}
                    className="group flex items-center gap-2 rounded-md bg-muted/30 px-3 py-2 outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                      {model.name}
                    </span>
                    {deployFailed ? (
                      <DeployFailedBadge />
                    ) : reading ? (
                      <StatusTag status={reading.status} />
                    ) : (
                      <span
                        className="ml-auto text-xs text-muted-foreground"
                        title="Status not available"
                      >
                        —
                      </span>
                    )}
                    <ArrowRight
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                    />
                  </Link>
                )
              })}
            </div>
          )}
        </div>

        <div className="px-4 py-4">
          <div className="mb-1 text-xs font-medium text-muted-foreground">
            Last Updated
          </div>
          <div className="font-mono text-xs text-muted-foreground tabular-nums">
            {formatDate(equipment.updatedAt)}
          </div>
        </div>
      </div>

      {/* MODEL-SERVE-025-D02. Edit and Delete live here now that the
          workspace canvas is gone. (The "Acknowledge Alarm" button that sat
          here had no handler and was removed.) */}
      {(onEditClick || onDeleteClick) && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-4">
          <div className="flex gap-2">
            {onEditClick && (
              <Button
                className="flex-1 gap-1.5"
                size="sm"
                onClick={() => onEditClick(equipment)}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            )}
            {onDeleteClick && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-1.5">
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      Delete &ldquo;{equipment.data.name}&rdquo;?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      This equipment is removed from its plant. Models placed on
                      it lose that placement. This cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => onDeleteClick(equipment)}
                      className={buttonVariants({ variant: 'destructive' })}
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
