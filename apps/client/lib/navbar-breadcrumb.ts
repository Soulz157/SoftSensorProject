import { workspaceIdFromPath } from '@/lib/sidebar-workspaces'

/**
 * The navbar's light breadcrumb: the current workspace (when the route
 * names one) and the page's section — never an entity the route only knows
 * by id (a model, a plant, a dataset), so it needs no extra fetch. Pure.
 */

export interface Crumb {
  label: string
  /** Absent on the last crumb (the current page). */
  href?: string
}

interface Rule {
  test: RegExp
  crumbs: Crumb[]
}

const MODELS: Crumb = { label: 'Models', href: '/models/views' }

/** First match wins; order specific before general. */
const RULES: Rule[] = [
  { test: /^\/overview/, crumbs: [{ label: 'Overview' }] },
  { test: /^\/alerts/, crumbs: [{ label: 'Alerts' }] },
  { test: /^\/models\/create/, crumbs: [MODELS, { label: 'Create Model' }] },
  { test: /^\/models\/views/, crumbs: [MODELS, { label: 'View Model' }] },
  { test: /^\/models\/evaluation/, crumbs: [MODELS, { label: 'BackFill' }] },
  { test: /^\/models\/[^/]+/, crumbs: [MODELS, { label: 'Model' }] },
  { test: /^\/models/, crumbs: [{ label: 'Models' }] },
  {
    test: /^\/data-sources/,
    crumbs: [{ label: 'Data Studio' }, { label: 'Data Sources' }],
  },
  {
    test: /^\/datasets/,
    crumbs: [{ label: 'Data Studio' }, { label: 'Local Datasets' }],
  },
  { test: /^\/data-studio/, crumbs: [{ label: 'Data Studio' }] },
  { test: /^\/settings/, crumbs: [{ label: 'App Settings' }] },
  { test: /^\/help/, crumbs: [{ label: 'Help & Support' }] },
  { test: /^\/plants\/[^/]+/, crumbs: [{ label: 'Overview' }] },
  { test: /^\/analytics\/[^/]+/, crumbs: [{ label: 'Data Management' }] },
  { test: /^\/workspaces\/[^/]+\/settings/, crumbs: [{ label: 'Settings' }] },
  { test: /^\/workspaces\/[^/]+\/alerts/, crumbs: [{ label: 'Alerts' }] },
  { test: /^\/workspaces\/[^/]+\/members/, crumbs: [{ label: 'Members' }] },
  { test: /^\/workspaces\/[^/]+/, crumbs: [{ label: 'Overview' }] },
  { test: /^\/workspaces/, crumbs: [{ label: 'Workspaces' }] },
  {
    test: /^\/admin\/dashboard/,
    crumbs: [{ label: 'Admin' }, { label: 'Dashboard' }],
  },
  {
    test: /^\/admin\/users/,
    crumbs: [{ label: 'Admin' }, { label: 'User Management' }],
  },
  {
    test: /^\/admin\/activity/,
    crumbs: [{ label: 'Admin' }, { label: 'Activity Log' }],
  },
  {
    test: /^\/admin\/workspaces/,
    crumbs: [{ label: 'Admin' }, { label: 'Workspace Management' }],
  },
  {
    test: /^\/admin\/analytics/,
    crumbs: [{ label: 'Admin' }, { label: 'Data Analytics' }],
  },
  { test: /^\/admin/, crumbs: [{ label: 'Admin' }] },
]

export function navbarCrumbs(
  pathname: string,
  workspaces: readonly { id: string; name: string }[],
): Crumb[] {
  const rule = RULES.find(r => r.test.test(pathname))
  if (!rule) return []
  const crumbs: Crumb[] = rule.crumbs.map(c => ({ ...c }))
  const wsId = workspaceIdFromPath(pathname)
  const ws = wsId ? workspaces.find(w => w.id === wsId) : undefined
  if (ws) crumbs.unshift({ label: ws.name, href: `/plants/${ws.id}` })
  // The last crumb is the current page: never a link.
  const last = crumbs[crumbs.length - 1]
  if (last) delete last.href
  return crumbs
}
