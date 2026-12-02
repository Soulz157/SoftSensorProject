import {
  Activity,
  BarChart3,
  Box,
  Building2,
  CirclePlus,
  // CheckCircle2,
  // ClipboardCheck,
  Database,
  Eye,
  Factory,
  FileCheck2,
  Gauge,
  LayoutDashboard,
  Settings,
  Table,
  TextSearch,
  TriangleAlert,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NavItem } from './types'

export const getUserNavItems = (alertCount: number): NavItem[] => [
  {
    id: 'overview',
    name: 'Overview',
    icon: <Factory className="h-4 w-4" />,
    href: '/overview',
  },
  {
    id: 'alerts',
    name: 'Alerts',
    icon: (
      <TriangleAlert
        className={cn('h-4 w-4', alertCount > 0 && 'animate-pulse')}
      />
    ),
    href: '/alerts',
    badge: alertCount > 0 ? alertCount : undefined,
  },
  {
    id: 'models',
    name: 'Models',
    icon: <Box className="h-4 w-4" />,
    children: [
      {
        id: 'models-create',
        name: 'Create Model',
        icon: <CirclePlus className="h-4 w-4" />,
        href: '/models/create',
      },
      {
        id: 'models-view',
        name: 'View Model',
        icon: <Eye className="h-4 w-4" />,
        href: '/models/views',
      },
      // {
      //   id: 'models-deployed',
      //   name: 'Check Deployed',
      //   icon: <CheckCircle2 className="h-4 w-4" />,
      //   href: '/models/deployed',
      // },
      // {
      //   id: 'models-quality',
      //   name: 'Data Quality Check',
      //   icon: <ClipboardCheck className="h-4 w-4" />,
      //   href: '/models/quality',
      // },
      {
        id: 'models-evaluation',
        name: 'BackFill',
        icon: <Gauge className="h-4 w-4" />,
        href: '/models/evaluation',
      },
    ],
  },
  {
    id: 'data-studio',
    name: 'Data Studio',
    icon: <Database className="h-4 w-4" />,
    children: [
      {
        id: 'data-sources',
        name: 'Data Sources',
        icon: <TextSearch className="h-4 w-4" />,
        href: '/data-sources',
      },
      {
        id: 'datasets',
        name: 'Local Datasets',
        icon: <Table className="h-4 w-4" />,
        href: '/datasets',
      },
    ],
  },
  {
    id: 'settings',
    name: 'App Settings',
    icon: <Settings className="h-4 w-4" />,
    href: '/settings',
  },
]

export const adminNavItems: NavItem[] = [
  {
    id: 'admin-dashboard',
    name: 'Admin Dashboard',
    icon: <LayoutDashboard className="h-4 w-4" />,
    href: '/admin/dashboard',
  },
  {
    id: 'admin-users',
    name: 'User Management',
    icon: <Users className="h-4 w-4" />,
    href: '/admin/users',
  },
  {
    id: 'admin-activity',
    name: 'Activity Log',
    icon: <Activity className="h-4 w-4" />,
    href: '/admin/activity',
  },
  {
    id: 'admin-workspaces',
    name: 'Workspace Management',
    icon: <Building2 className="h-4 w-4" />,
    href: '/admin/workspaces',
  },
  {
    // MODEL-IMPORT-005. Uploaded model files wait here for an administrator's
    // decision before they may run.
    id: 'admin-model-imports',
    name: 'Uploaded Models',
    icon: <FileCheck2 className="h-4 w-4" />,
    href: '/admin/model-imports',
  },
  {
    // All-workspaces analytics is admin-only; each workspace keeps its own
    // view under the workspace section's "Data Management" link.
    id: 'admin-analytics',
    name: 'Data Analytics',
    icon: <BarChart3 className="h-4 w-4" />,
    href: '/admin/analytics',
  },
]
