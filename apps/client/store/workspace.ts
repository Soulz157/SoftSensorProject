import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import type { AIModel, Workspace, WorkspacePlant } from '@/types'
import type { DataSourceHealthRow } from '@/lib/data-source-health'
import {
  Activity,
  Box,
  Building2,
  Cpu,
  Gauge,
  Globe,
  Shield,
  Thermometer,
} from 'lucide-react'

export const workspacesAtom = atomWithStorage<Workspace[]>('workspaces', [])

/**
 * Bumped once per SUCCESSFUL workspace create, wherever it happened (the
 * sidebar's dialog, a page's own dialog, onboarding). Views that fetch
 * workspace data on their own (the admin dashboard) list it as a dependency
 * and reload — a cancelled or failed create bumps nothing.
 */
export const workspacesRevisionAtom = atom(0)

export const workspacesLoadingAtom = atom(true)

// Bumped by deploy-state mutations to invalidate cross-workspace model fetches
// (`useAllModels`) so the sidebar dot + Alerts badge auto-update live.
export const modelsRefreshAtom = atom(0)

// Shared cross-workspace models cache. Backs `useAllModels` so its multiple
// mounts (page + sidebar + alert-count) read one fetched result instead of each
// firing its own per-workspace fan-out.
export const allModelsAtom = atom<
  (AIModel & { workspaceName: string })[] | null
>(null)
export const allModelsFetchingAtom = atom(true)
export const allModelsErrorAtom = atom<string | null>(null)

export const workspacePlantsAtom = atom<WorkspacePlant[]>([])

export const clearWorkspacePlantsAtom = atom(null, (_get, set) => {
  set(workspacePlantsAtom, [])
})

export const sidebarCollapsedAtom = atomWithStorage('sidebar-collapsed', true)

export const workspaceIcons = [
  { id: 'building', label: 'Building', icon: Building2 },
  { id: 'box', label: 'Box', icon: Box },
  { id: 'cpu', label: 'CPU', icon: Cpu },
  { id: 'gauge', label: 'Gauge', icon: Gauge },
  { id: 'thermometer', label: 'Thermometer', icon: Thermometer },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'globe', label: 'Globe', icon: Globe },
  { id: 'shield', label: 'Shield', icon: Shield },
]

export const workspaceColors = [
  { id: 'blue', bg: 'bg-blue-500' },
  { id: 'violet', bg: 'bg-violet-500' },
  { id: 'emerald', bg: 'bg-emerald-500' },
  { id: 'amber', bg: 'bg-amber-500' },
  { id: 'rose', bg: 'bg-rose-500' },
  { id: 'cyan', bg: 'bg-cyan-500' },
]

/** The app-wide search palette (⌘K). Opened from the sidebar's Search
 *  button or the navbar's mobile icon; rendered once by the navbar, which
 *  owns its search sources. */
export const globalSearchOpenAtom = atom(false)

/** Data source health for the Overview map and the sidebar dots, shared so
 *  both read one fetch (`useDataSourceHealth`). Null until first loaded. */
export const dataSourceHealthAtom = atom<DataSourceHealthRow[] | null>(null)
