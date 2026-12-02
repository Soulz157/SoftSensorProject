import type { CanvasNode } from '@/services/canvas'
import type { ModelWithWorkspace } from '@/hooks/use-all-models'
import type { Workspace, WorkspacePlant } from '@/types'

export type SearchKind = 'workspace' | 'plant' | 'equipment' | 'model'

export const SEARCH_KIND_ORDER: readonly SearchKind[] = [
  'workspace',
  'plant',
  'equipment',
  'model',
]

export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  workspace: 'Workspaces',
  plant: 'Plants',
  equipment: 'Equipment',
  model: 'Models',
}

export interface SearchItem {
  /** Unique across kinds — usable as a React key / cmdk value. */
  key: string
  kind: SearchKind
  label: string
  sublabel: string
  href: string
  /** Equipment only — drives the row icon. */
  equipmentType?: CanvasNode['data']['type']
}

export interface SearchSources {
  workspaces: Pick<Workspace, 'id' | 'name' | 'description'>[]
  plantsByWorkspaceId: Record<
    string,
    Pick<WorkspacePlant, 'id' | 'workspaceId' | 'name'>[]
  >
  equipmentListByWorkspaceId: Record<
    string,
    Pick<CanvasNode, 'id' | 'workspaceId' | 'planId' | 'data'>[]
  >
  models: Pick<
    ModelWithWorkspace,
    'id' | 'name' | 'workspaceId' | 'workspaceName'
  >[]
}

export type GroupedSearchResults = Partial<Record<SearchKind, SearchItem[]>>

/** Flattens the already-loaded hierarchy into one searchable list. */
export function buildSearchIndex(sources: SearchSources): SearchItem[] {
  const items: SearchItem[] = []
  const workspaceName = new Map(sources.workspaces.map(w => [w.id, w.name]))

  for (const ws of sources.workspaces) {
    items.push({
      key: `workspace:${ws.id}`,
      kind: 'workspace',
      label: ws.name,
      sublabel: ws.description ?? '',
      // `/workspaces/[id]` redirects here; link straight to the target.
      href: `/plants/${ws.id}`,
    })
  }

  const plantName = new Map<string, string>()
  for (const [wsId, plants] of Object.entries(sources.plantsByWorkspaceId)) {
    for (const plant of plants) {
      plantName.set(plant.id, plant.name)
      items.push({
        key: `plant:${plant.id}`,
        kind: 'plant',
        label: plant.name,
        sublabel: workspaceName.get(wsId) ?? '',
        href: `/plants/${wsId}?planId=${plant.id}`,
      })
    }
  }

  for (const [wsId, nodes] of Object.entries(
    sources.equipmentListByWorkspaceId,
  )) {
    for (const node of nodes) {
      const location = [plantName.get(node.planId), workspaceName.get(wsId)]
        .filter((part): part is string => Boolean(part))
        .join(' · ')
      items.push({
        key: `equipment:${node.id}`,
        kind: 'equipment',
        label: node.data.name,
        sublabel: location,
        href: `/plants/${wsId}?nodeId=${node.id}`,
        equipmentType: node.data.type,
      })
    }
  }

  for (const model of sources.models) {
    items.push({
      key: `model:${model.id}`,
      kind: 'model',
      label: model.name,
      sublabel: model.workspaceName,
      href: `/models/${model.id}`,
    })
  }

  return items
}

function tokenize(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}

/** Lower is better; `null` = no match. Every token must match somewhere. */
function score(item: SearchItem, tokens: string[]): number | null {
  const label = item.label.toLowerCase()
  const sublabel = item.sublabel.toLowerCase()
  let total = 0
  for (const token of tokens) {
    if (label.startsWith(token)) total += 0
    else if (label.includes(token)) total += 1
    else if (sublabel.includes(token)) total += 2
    else return null
  }
  return total
}

/**
 * Filters + ranks the index and groups the hits by kind (capped per group).
 * An empty query returns the workspaces only, as a quick-jump list.
 */
export function searchIndex(
  items: SearchItem[],
  query: string,
  perGroupLimit = 6,
): GroupedSearchResults {
  const tokens = tokenize(query)

  if (tokens.length === 0) {
    const workspaces = items
      .filter(item => item.kind === 'workspace')
      .slice(0, perGroupLimit)
    return workspaces.length > 0 ? { workspace: workspaces } : {}
  }

  const scored: { item: SearchItem; rank: number }[] = []
  for (const item of items) {
    const rank = score(item, tokens)
    if (rank !== null) scored.push({ item, rank })
  }
  // Array#sort is stable, so equal ranks keep their index order.
  scored.sort((a, b) => a.rank - b.rank)

  const grouped: GroupedSearchResults = {}
  for (const { item } of scored) {
    const group = grouped[item.kind] ?? []
    if (group.length < perGroupLimit) group.push(item)
    grouped[item.kind] = group
  }
  return grouped
}

export function hasSearchResults(results: GroupedSearchResults): boolean {
  return SEARCH_KIND_ORDER.some(kind => (results[kind]?.length ?? 0) > 0)
}
