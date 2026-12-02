'use client'

import { useMemo, useState } from 'react'
import { isAbnormal } from '@/lib/overview-status'
import Link from 'next/link'
import {
  ArrowRight,
  ChevronRight,
  Factory,
  Package,
  Settings2,
} from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Skeleton } from '@/components/ui/skeleton'
import { DeployFailedBadge, StatusTag } from '@/components/asset-status-tag'
import { cn } from '@/lib/utils'
import { buildOverviewTree } from '@/lib/overview-tree'
import type { NodeStatus } from '@/store/status-colors'
import type { CanvasNode } from '@/services/canvas'
import type { AIModel, WorkspacePlant } from '@/types'

interface OverviewAssetTreeProps {
  plants: WorkspacePlant[]
  equipmentList: CanvasNode[]
  models: AIModel[]
  loading: boolean
}

const childIndent = 'ml-4 border-l border-border/40 pl-2'

function getAbnormalIds(tree: ReturnType<typeof buildOverviewTree>): string[] {
  const ids: string[] = []
  for (const plant of tree) {
    if (isAbnormal(plant.status)) ids.push(plant.id)
    for (const node of plant.nodes) {
      if (isAbnormal(node.status)) ids.push(node.id)
    }
  }
  return ids
}

function DisclosureRow({
  id,
  isOpen,
  toggle,
  icon,
  name,
  status,
}: {
  id: string
  isOpen: (id: string) => boolean
  toggle: (id: string) => void
  icon: React.ReactNode
  name: string
  status: NodeStatus
}) {
  return (
    <button
      type="button"
      aria-expanded={isOpen(id)}
      onClick={() => toggle(id)}
      className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChevronRight
        className={cn(
          'h-3 w-3 shrink-0 text-muted-foreground transition-transform',
          isOpen(id) && 'rotate-90',
        )}
      />
      {icon}
      <span
        className="min-w-0 truncate text-xs font-medium text-foreground"
        title={name}
      >
        {name}
      </span>
      <StatusTag status={status} binary />
    </button>
  )
}

function EmptyHint({ label }: { label: string }) {
  return <p className="px-2 py-1 text-xs text-muted-foreground">{label}</p>
}

export function OverviewAssetTree({
  plants,
  equipmentList,
  models,
  loading,
}: OverviewAssetTreeProps) {
  const tree = useMemo(
    () => buildOverviewTree(plants, equipmentList, models),
    [plants, equipmentList, models],
  )

  const [openItems, setOpenItems] = useState<string[]>([])
  const toggle = (id: string) =>
    setOpenItems(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id],
    )

  const abnormalIds = getAbnormalIds(tree)

  const effectiveOpenItems: string[] = [
    ...new Set([...openItems, ...abnormalIds]),
  ]

  const isOpen = (id: string) => effectiveOpenItems.includes(id)

  if (loading) {
    return (
      <div className="space-y-2 px-4 py-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full rounded-md" />
        ))}
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div className="px-2 py-3">
        <div className="mb-1 px-2 text-xs font-medium text-muted-foreground">
          Asset Hierarchy
        </div>
        {tree.length === 0 ? (
          <EmptyHint label="No assets in this plant" />
        ) : (
          tree.map(plant => (
            <div key={plant.id}>
              <DisclosureRow
                id={plant.id}
                isOpen={isOpen}
                toggle={toggle}
                icon={
                  <Factory className="h-3 w-3 shrink-0 text-muted-foreground" />
                }
                name={plant.name}
                status={plant.status}
              />

              {isOpen(plant.id) && (
                <div className={childIndent}>
                  {plant.nodes.length === 0 ? (
                    <EmptyHint label="No equipment" />
                  ) : (
                    plant.nodes.map(node => (
                      <div key={node.id}>
                        <DisclosureRow
                          id={node.id}
                          isOpen={isOpen}
                          toggle={toggle}
                          icon={
                            <Settings2 className="h-3 w-3 shrink-0 text-muted-foreground" />
                          }
                          name={node.name}
                          status={node.status}
                        />

                        {isOpen(node.id) && (
                          <div className={cn(childIndent, 'space-y-px py-0.5')}>
                            {node.models.length === 0 ? (
                              <EmptyHint label="No models" />
                            ) : (
                              node.models.map(model => (
                                <Tooltip key={model.id}>
                                  <TooltipTrigger asChild>
                                    <Link
                                      href={`/models/${model.id}`}
                                      className="group flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pl-6 pr-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                                    >
                                      <Package className="h-3 w-3 shrink-0" />
                                      <span className="min-w-0 flex-1 truncate">
                                        {model.name}
                                      </span>
                                      {model.deployFailed ? (
                                        <DeployFailedBadge />
                                      ) : (
                                        <StatusTag status={model.status} />
                                      )}
                                      <ArrowRight
                                        aria-hidden="true"
                                        className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                                      />
                                    </Link>
                                  </TooltipTrigger>
                                  <TooltipContent side="right">
                                    {model.name}
                                  </TooltipContent>
                                </Tooltip>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </TooltipProvider>
  )
}
