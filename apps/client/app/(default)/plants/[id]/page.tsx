'use client'

import React, { use, useEffect, useRef } from 'react'
import { BINARY_STATUS_META, countBinary } from '@/lib/overview-status'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Plus,
  Building2,
  Grid2X2,
  Map,
  Database,
  MoreHorizontal,
} from 'lucide-react'
import Link from 'next/link'
import { IsometricMap } from './components/isometric-map'
import { EquipmentGridView } from './components/equipment-grid-view'
import { EquipmentDetailPanel } from './components/equipment-detail-panel'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AddPlanDialog } from './components/plant-dialog'
import { AddEquipmentDialog } from './components/add-equipment-dialog'
import { cn } from '@/lib/utils'
import { usePlantsController } from '@/hooks/plants/use-plant-controller'
import { PlantMaintenanceButton } from './components/plant-maintenance-button'

interface PlantsPageProps {
  params: Promise<{
    id: string
  }>
  searchParams: Promise<{
    nodeId?: string
    planId?: string
  }>
}

export default function PlantsPage({ params, searchParams }: PlantsPageProps) {
  const { id } = use(params)
  const { nodeId: equipmentId, planId } = use(searchParams)

  const { state, data, setters, handlers } = usePlantsController(
    id,
    equipmentId ?? null,
    planId ?? null,
  )

  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (state.isPanelOpen) panelRef.current?.focus()
  }, [state.isPanelOpen])

  useEffect(() => {
    if (!state.isPanelOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handlers.handleClosePanel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [state.isPanelOpen, handlers])

  if (data.loading) {
    return (
      <div
        className="flex h-full flex-col overflow-hidden bg-background"
        aria-busy="true"
        aria-label="Loading plants"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-5 w-56" />
          </div>
          <Skeleton className="h-8 w-64" />
        </div>
        <div className="grid flex-1 grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-36 rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  if (data.error) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-red-700 dark:text-red-400">
        {data.error}
      </div>
    )
  }

  // Binary count through the one rule (alert / warning / abnormal model).
  const abnormalEquipmentCount = countBinary(
    data.visibleGridEquipmentList,
    data.abnormalModelEquipmentIds,
  ).abnormal

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted-foreground">
            <span>{state.viewMode === 'plants' ? 'Plants' : 'Equipment'}</span>
            {abnormalEquipmentCount > 0 && (
              <span
                className={cn(
                  'inline-flex items-center gap-1',
                  BINARY_STATUS_META.abnormal.text,
                )}
              >
                <AlertCircle aria-hidden="true" className="size-3.5" />
                {abnormalEquipmentCount} Abnormal
              </span>
            )}
            {data.deployFailedCount > 0 && (
              <span
                className={cn(
                  'inline-flex items-center gap-1',
                  BINARY_STATUS_META.abnormal.text,
                )}
              >
                <AlertCircle aria-hidden="true" className="size-3.5" />
                {data.deployFailedCount} Model deploy failed
              </span>
            )}
          </div>
          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
          >
            <Building2
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-primary"
            />

            {/* Optimizatin 4: เอา Callback มาผูกแทน Arrow Function */}
            <button
              type="button"
              onClick={handlers.handleResetToPlantsView}
              className="max-w-40 cursor-pointer truncate rounded-sm font-semibold text-foreground outline-none transition-colors hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {data.selectedWorkspace?.name ?? 'No Workspace'}
            </button>

            {data.breadcrumbPlant && (
              <>
                <ChevronRight
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-muted-foreground"
                />
                <button
                  type="button"
                  onClick={handlers.handleResetToEquipmentView}
                  className="max-w-36 cursor-pointer truncate rounded-sm font-semibold text-foreground outline-none transition-colors hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {data.breadcrumbPlant.name}
                </button>
              </>
            )}

            {data.selectedEquipment && (
              <>
                <ChevronRight
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-muted-foreground"
                />
                <span className="flex items-center gap-2">
                  <span
                    aria-current="page"
                    className="max-w-36 truncate font-semibold text-foreground"
                  >
                    {data.selectedEquipment.data.name}
                  </span>
                </span>
              </>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {state.viewMode === 'equipment' && data.selectedPlan && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlers.handleBack}
            >
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              All Plants
            </Button>
          )}
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={state.displayMode}
            onValueChange={mode => {
              // A single-type group reports '' when the active item is pressed
              // again: a view can't be switched off, so ignore it.
              if (mode === 'map' || mode === 'grid')
                setters.setDisplayMode(mode)
            }}
            aria-label="Plant view"
          >
            {(['map', 'grid'] as const).map(mode => {
              const Icon = mode === 'map' ? Map : Grid2X2
              return (
                <ToggleGroupItem
                  key={mode}
                  value={mode}
                  className="cursor-pointer gap-1.5 px-2.5 text-xs capitalize"
                >
                  <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                  {mode}
                </ToggleGroupItem>
              )
            })}
          </ToggleGroup>
          {/* Laws of UX: the toolbar is two groups split by a divider
              (Proximity / Common Region). Left changes how THIS page is
              viewed; right leaves for, or adds to, the workspace. Data
              Management uses the sidebar's label and icon (Jakob's Law).
              The single primary action sits last, where the eye ends
              (Serial Position Effect). */}
          <div
            aria-hidden="true"
            className="mx-1 hidden h-5 w-px bg-border lg:block"
          />
          <Button
            size="sm"
            variant="ghost"
            className="hidden gap-1.5 lg:inline-flex"
            asChild
          >
            <Link href={`/analytics/${state.activeWorkspaceId || id}`}>
              <Database className="h-4 w-4" />
              Data Management
            </Link>
          </Button>
          {state.viewMode === 'equipment' && data.selectedPlan && (
            <PlantMaintenanceButton
              plantId={data.selectedPlan.id}
              plantName={data.selectedPlan.name}
            />
          )}
          <Button
            size="sm"
            variant="outline"
            className="hidden gap-1.5 lg:inline-flex"
            onClick={handlers.handleOpenAddPlan}
          >
            <Plus className="h-4 w-4" />
            Create Plant
          </Button>
          {/* On a narrow window the two secondary actions fold into one
              menu, so the primary action never wraps off the row. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                className="lg:hidden"
                aria-label="More actions"
              >
                <MoreHorizontal aria-hidden="true" className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href={`/analytics/${state.activeWorkspaceId || id}`}>
                  <Database aria-hidden="true" className="size-4" />
                  Data Management
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={handlers.handleOpenAddPlan}
              >
                <Plus aria-hidden="true" className="size-4" />
                Create Plant
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {state.viewMode === 'equipment' && state.selectedPlanId && (
            <Button
              size="sm"
              className="gap-1.5"
              onClick={handlers.handleOpenAddEquipment}
            >
              <Plus className="h-4 w-4" />
              Add Equipment
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <main className="flex-1 overflow-hidden">
          {state.displayMode === 'map' ? (
            <IsometricMap
              zones={
                state.viewMode === 'plants'
                  ? data.plants
                  : data.selectedPlan
                    ? [data.selectedPlan]
                    : []
              }
              equipmentList={data.filteredEquipmentList}
              workspaceEquipmentList={data.workspaceEquipmentList}
              zoneEquipmentKey="planId"
              selectedZoneId={state.selectedPlanId}
              selectedEquipmentId={state.selectedEquipmentId}
              onZoneSelect={handlers.handleZoneSelect}
              onZoneDoubleClick={handlers.handleDrillDown}
              onEquipmentClick={handlers.handleEquipmentClick}
              viewMode={state.viewMode}
              abnormalModelEquipmentIds={data.abnormalModelEquipmentIds}
            />
          ) : (
            <EquipmentGridView
              equipmentList={data.visibleGridEquipmentList}
              selectedEquipmentId={state.selectedEquipmentId}
              onEquipmentClick={handlers.handleEquipmentClick}
              failedEquipmentIds={data.failedEquipmentIds}
              abnormalModelEquipmentIds={data.abnormalModelEquipmentIds}
            />
          )}
        </main>

        {state.isPanelOpen &&
          (data.selectedEquipment || data.breadcrumbPlant) && (
            <>
              <div
                className="fixed inset-0 z-10 bg-black/30 sm:hidden"
                onClick={handlers.handleClosePanel}
                aria-hidden="true"
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={
                  data.selectedEquipment
                    ? `${data.selectedEquipment.data.name} — equipment details`
                    : `${data.breadcrumbPlant?.name} — plant details`
                }
                tabIndex={-1}
                className="fixed inset-x-0 bottom-0 z-20 h-[65svh] overflow-hidden rounded-t-2xl outline-none sm:relative sm:inset-auto sm:z-auto sm:h-full sm:rounded-none"
              >
                <EquipmentDetailPanel
                  viewMode={state.inspectorMode}
                  equipment={data.selectedEquipment}
                  plan={data.breadcrumbPlant}
                  planEquipmentList={data.filteredEquipmentList.filter(
                    n => n.planId === state.selectedPlanId,
                  )}
                  workspaceId={state.activeWorkspaceId}
                  abnormalModelEquipmentIds={data.abnormalModelEquipmentIds}
                  modelStatusById={data.modelStatusById}
                  onDrillDown={handlers.handleDrillDown}
                  onEditClick={equipment =>
                    handlers.handleOpenEditEquipment(equipment.id)
                  }
                  onDeleteClick={equipment =>
                    handlers.handleDeleteEquipment(equipment.id)
                  }
                  onClose={handlers.handleClosePanel}
                />
              </div>
            </>
          )}
      </div>

      <AddPlanDialog
        open={state.isAddPlanOpen}
        onClose={handlers.handleCloseAddPlan}
        workspaceName={data.selectedWorkspace?.name || 'Workspace'}
        onAddPlan={handlers.handleCreatePlan}
      />

      <AddEquipmentDialog
        open={state.isAddEquipmentOpen}
        plantName={data.selectedPlan?.name ?? ''}
        onClose={handlers.handleCloseAddEquipment}
        onSubmit={handlers.handleAddEquipment}
      />

      {/* MODEL-SERVE-025-D02. The same form in edit mode (name, type,
          status) — the canvas page it used to live on is gone. */}
      <AddEquipmentDialog
        open={state.editingEquipmentId !== null}
        plantName={data.breadcrumbPlant?.name ?? ''}
        equipment={
          data.workspaceEquipmentList.find(
            n => n.id === state.editingEquipmentId,
          ) ?? null
        }
        onClose={handlers.handleCloseEditEquipment}
        onSubmit={handlers.handleEditEquipment}
      />
    </div>
  )
}
