'use client'
import { useMemo, useState } from 'react'
import { BINARY_STATUS_META, isAbnormal } from '@/lib/overview-status'
import { useAtomValue } from 'jotai'
import {
  Building2,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Factory,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useModelHierarchy } from '@/hooks/model/use-model-hierarchy'
import {
  workspaceColors,
  workspaceIcons,
  workspacesAtom,
} from '@/store/workspace'

export type TreeScope = {
  level: 'workspace' | 'plant' | 'node' | 'model'
  id: string
}

interface WorkTreePanelProps {
  selectedScope: TreeScope | null
  onSelectScope: (scope: TreeScope) => void
}

type TreeModel = { id: string; name: string }
type TreeNode = {
  id: string
  name: string
  status: string
  models: TreeModel[]
}
type TreePlant = { id: string; name: string; nodes: TreeNode[] }
type TreeWorkspace = {
  id: string
  name: string
  icon?: string
  color?: string
  plants: TreePlant[]
}

function findPathToOpen(
  selectedScope: TreeScope | null,
  tree: TreeWorkspace[],
): string[] {
  if (!selectedScope) return []
  for (const ws of tree) {
    for (const plant of ws.plants) {
      for (const node of plant.nodes) {
        const hit =
          (selectedScope.level === 'plant' && selectedScope.id === plant.id) ||
          (selectedScope.level === 'node' && selectedScope.id === node.id) ||
          (selectedScope.level === 'model' &&
            node.models.some(m => m.id === selectedScope.id))
        if (hit) return [ws.id, plant.id, node.id]
      }
    }
  }
  return []
}

function CountBadge({ n }: { n: number }) {
  if (n === 0) return null
  return (
    <Badge
      variant="outline"
      className="h-5 shrink-0 px-2 text-xs font-medium text-muted-foreground"
    >
      {n}
    </Badge>
  )
}

/** Equipment status as a dot AND its word — never colour alone (DESIGN.md
 *  "Status badge"). The same binary words the Overview's Asset Hierarchy
 *  uses (`BINARY_STATUS_META`). */
function NodeStatusTag({ status }: { status: string }) {
  const meta = BINARY_STATUS_META[isAbnormal(status) ? 'abnormal' : 'normal']
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span
        aria-hidden="true"
        className={cn('size-1.5 shrink-0 rounded-full', meta.dot)}
      />
      <span className={cn('text-xs font-medium', meta.text)}>{meta.label}</span>
    </span>
  )
}

function EmptyHint({ label }: { label: string }) {
  return <p className="px-2 py-1 text-xs text-muted-foreground">{label}</p>
}

const childIndent = 'ml-4 border-l border-border/40 pl-2'

/** A tree row's name: truncated to fit the panel, full name in a tooltip on
 *  hover. A short delay keeps the tooltip from flashing while the pointer
 *  travels down the tree. */
function TreeLabel({ name, className }: { name: string; className?: string }) {
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild>
        <span className={cn('min-w-0 flex-1 truncate text-xs', className)}>
          {name}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" className="break-all">
        {name}
      </TooltipContent>
    </Tooltip>
  )
}

// A row with a chevron that toggles expansion and a body that selects the scope.
// Chevron click is isolated so expanding never changes the active filter.
function ScopeRow({
  id,
  level,
  selected,
  hasChildren,
  isOpen,
  toggle,
  onSelect,
  children,
}: {
  id: string
  level: TreeScope['level']
  selected: boolean
  hasChildren: boolean
  isOpen: (id: string) => boolean
  toggle: (id: string) => void
  onSelect: (scope: TreeScope) => void
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex w-full items-center gap-1.5 rounded-md px-2 py-1',
        selected
          ? 'bg-primary/10 text-primary ring-1 ring-primary/30'
          : 'hover:bg-accent',
      )}
    >
      {hasChildren ? (
        <button
          type="button"
          aria-label={isOpen(id) ? 'Collapse' : 'Expand'}
          aria-expanded={isOpen(id)}
          onClick={() => toggle(id)}
          className="-ml-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronRight
            className={cn(
              'h-3 w-3 text-muted-foreground transition-transform',
              isOpen(id) && 'rotate-90',
            )}
          />
        </button>
      ) : (
        <span className="-ml-1 size-6 shrink-0" />
      )}
      <button
        type="button"
        onClick={() => onSelect({ level, id })}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {children}
      </button>
    </div>
  )
}

export function WorkTreePanel({
  selectedScope,
  onSelectScope,
}: WorkTreePanelProps) {
  const workspaces = useAtomValue(workspacesAtom)
  const { plantsByWorkspaceId, equipmentListByWorkspaceId, loading, error } =
    useModelHierarchy()

  const [openItems, setOpenItems] = useState<string[]>([])
  // Folded to a rail so the model table gets the width; the selected scope
  // keeps filtering while it is folded.
  const [collapsed, setCollapsed] = useState(false)

  const tree = useMemo<TreeWorkspace[]>(
    () =>
      workspaces.map(ws => ({
        id: ws.id,
        name: ws.name,
        icon: ws.icon,
        color: ws.color,
        plants: (plantsByWorkspaceId[ws.id] ?? []).map(plant => ({
          id: plant.id,
          name: plant.name,
          nodes: (equipmentListByWorkspaceId[ws.id] ?? [])
            .filter(n => n.planId === plant.id)
            .map(n => ({
              id: n.id,
              name: n.data.name,
              status: n.data.status ?? 'normal',
              models: n.models.map(m => ({ id: m.id, name: m.name })),
            })),
        })),
      })),
    [workspaces, plantsByWorkspaceId, equipmentListByWorkspaceId],
  )

  const pathToOpen = findPathToOpen(selectedScope, tree)

  const effectiveOpenItems: string[] =
    pathToOpen.length === 0
      ? openItems
      : [...new Set([...openItems, ...pathToOpen])]

  const allIds = useMemo(
    () => [
      ...tree.map(ws => ws.id),
      ...tree.flatMap(ws => ws.plants.map(p => p.id)),
      ...tree.flatMap(ws => ws.plants.flatMap(p => p.nodes.map(n => n.id))),
    ],
    [tree],
  )

  const allExpanded =
    allIds.length > 0 && allIds.every(id => openItems.includes(id))
  const handleToggleAll = () => setOpenItems(allExpanded ? [] : allIds)

  const isOpen = (id: string) => effectiveOpenItems.includes(id)
  const toggle = (id: string) =>
    setOpenItems(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id],
    )
  const isSel = (level: TreeScope['level'], id: string) =>
    selectedScope?.level === level && selectedScope.id === id

  if (collapsed) {
    return (
      <nav
        aria-label="Asset Overview"
        className="flex h-full w-10 shrink-0 flex-col items-center border-r border-border bg-card py-2"
      >
        <Button
          variant="ghost"
          size="icon"
          className="size-7 cursor-pointer text-muted-foreground hover:text-foreground"
          onClick={() => setCollapsed(false)}
          aria-label="Show Asset Overview"
          title="Show Asset Overview"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </Button>
        {selectedScope && (
          <span
            className="mt-2 size-1.5 rounded-full bg-primary"
            title="A scope is filtering the list"
          >
            <span className="sr-only">A scope is filtering the list</span>
          </span>
        )}
      </nav>
    )
  }

  return (
    <nav
      aria-label="Asset Overview"
      className="flex h-full w-72 shrink-0 min-h-0 flex-col border-r border-border bg-card"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border/50 px-3 py-2.5">
        <p className="text-xs font-medium text-muted-foreground">
          Asset Overview
        </p>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-6 cursor-pointer text-muted-foreground hover:text-foreground"
            onClick={handleToggleAll}
            aria-label={allExpanded ? 'Collapse all' : 'Expand all'}
            title={allExpanded ? 'Collapse all' : 'Expand all'}
          >
            {allExpanded ? (
              <ChevronsDownUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronsUpDown className="h-3.5 w-3.5" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 cursor-pointer text-muted-foreground hover:text-foreground"
            onClick={() => setCollapsed(true)}
            aria-label="Hide Asset Overview"
            title="Hide Asset Overview"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Radix wraps the viewport content in a `display: table` div that
          grows to its widest child, which defeats every `truncate` below —
          long model names pushed past the 15rem panel. Forcing it to block
          (same fix as dataset-tag-sidebar.tsx) lets names ellipsize. */}
      <ScrollArea className="flex-1 min-h-0 overflow-hidden [&_[data-radix-scroll-area-viewport]>div]:!block">
        {loading ? (
          <div className="space-y-2 px-3 py-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full rounded-md" />
            ))}
          </div>
        ) : error ? (
          <div className="px-3 py-4 text-xs text-red-700 dark:text-red-400">
            {error}
          </div>
        ) : tree.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Building2 className="h-7 w-7 text-muted-foreground/40" />
            <p className="text-xs text-muted-foreground">No workspaces</p>
          </div>
        ) : (
          <div className="px-1 py-1">
            {tree.map(ws => {
              const WsIcon =
                workspaceIcons.find(i => i.id === ws.icon)?.icon ?? Building2
              const colorBg =
                workspaceColors.find(c => c.id === ws.color)?.bg ?? 'bg-muted'

              return (
                <div key={ws.id}>
                  <ScopeRow
                    id={ws.id}
                    level="workspace"
                    selected={isSel('workspace', ws.id)}
                    hasChildren={ws.plants.length > 0}
                    isOpen={isOpen}
                    toggle={toggle}
                    onSelect={onSelectScope}
                  >
                    <span
                      className={cn('h-2 w-2 shrink-0 rounded-full', colorBg)}
                    />
                    <WsIcon className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <TreeLabel name={ws.name} className="font-medium" />
                    <CountBadge n={ws.plants.length} />
                  </ScopeRow>

                  {isOpen(ws.id) && (
                    <div className={childIndent}>
                      {ws.plants.length === 0 ? (
                        <EmptyHint label="No plants" />
                      ) : (
                        ws.plants.map(plant => (
                          <div key={plant.id}>
                            <ScopeRow
                              id={plant.id}
                              level="plant"
                              selected={isSel('plant', plant.id)}
                              hasChildren={plant.nodes.length > 0}
                              isOpen={isOpen}
                              toggle={toggle}
                              onSelect={onSelectScope}
                            >
                              <Factory className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <TreeLabel
                                name={plant.name}
                                className="font-medium"
                              />
                              <CountBadge n={plant.nodes.length} />
                            </ScopeRow>

                            {isOpen(plant.id) && (
                              <div className={childIndent}>
                                {plant.nodes.length === 0 ? (
                                  <EmptyHint label="No equipment" />
                                ) : (
                                  plant.nodes.map(node => (
                                    <div key={node.id}>
                                      <ScopeRow
                                        id={node.id}
                                        level="node"
                                        selected={isSel('node', node.id)}
                                        hasChildren={node.models.length > 0}
                                        isOpen={isOpen}
                                        toggle={toggle}
                                        onSelect={onSelectScope}
                                      >
                                        <Settings2 className="h-3 w-3 shrink-0 text-muted-foreground" />
                                        <TreeLabel
                                          name={node.name}
                                          className="font-medium"
                                        />
                                        <NodeStatusTag status={node.status} />
                                        <CountBadge n={node.models.length} />
                                      </ScopeRow>

                                      {isOpen(node.id) && (
                                        <div
                                          className={cn(
                                            childIndent,
                                            'space-y-px py-0.5',
                                          )}
                                        >
                                          {node.models.length === 0 ? (
                                            <EmptyHint label="No models" />
                                          ) : (
                                            node.models.map(model => (
                                              <ScopeRow
                                                key={model.id}
                                                id={model.id}
                                                level="model"
                                                selected={isSel(
                                                  'model',
                                                  model.id,
                                                )}
                                                hasChildren={false}
                                                isOpen={isOpen}
                                                toggle={toggle}
                                                onSelect={onSelectScope}
                                              >
                                                <Package className="h-3 w-3 shrink-0 text-muted-foreground" />
                                                <TreeLabel name={model.name} />
                                              </ScopeRow>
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
                  )}
                </div>
              )
            })}
          </div>
        )}
      </ScrollArea>
    </nav>
  )
}
