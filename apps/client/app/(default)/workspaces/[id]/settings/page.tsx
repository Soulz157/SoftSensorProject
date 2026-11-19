'use client'

import { use, useState } from 'react'
import Link from 'next/link'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Skeleton } from '@/components/ui/skeleton'

import { SettingsSidebar } from './components/settings-sidebar'
import { WorkspaceInfo } from './components/workspace-info'
import { WorkspaceMembers } from './components/workspace-member'
import { NotificationChannels } from './components/notification-channels'
import { useWorkspace } from '@/hooks/workspace/use-workspace-by'
import { useSession } from 'next-auth/react'
import { useWorkspaceMembers } from '@/hooks/workspace/use-workspace-members'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import { isNotificationsDenied } from '@/lib/workspace-access'
import { isActivityLogDenied } from '@/lib/workspace-log'
import { WorkspaceActivityLog } from '@/components/workspace/workspace-activity-log'

export type SettingsTab = 'info' | 'members' | 'notifications' | 'activity'

export default function WorkspaceSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)
  const [activeTab, setActiveTab] = useState<SettingsTab>('info')
  const { workspace, loading: wsLoading } = useWorkspace(id)
  // A VIEWER without NOTIFICATIONS_VIEW would only get a 403 there, so the
  // tab is not offered at all (hidden only when that is KNOWN).
  const { data: session } = useSession()
  const { workspaces } = useWorkspaces()
  const { currentMember, loading: membersLoading } = useWorkspaceMembers(
    id,
    session?.user?.id,
  )
  const notificationsDenied = isNotificationsDenied({
    member: currentMember,
    membersLoading,
    isWorkspaceCreator:
      !!session?.user?.id &&
      workspaces.find(w => w.id === id)?.ownerId === session.user.id,
    isAdmin: session?.user?.role === 'ADMIN',
  })
  // The log names who changed whose role: owners, staff and admins only. Same
  // "hidden only when KNOWN" rule — the server stays the authority.
  const activityDenied = isActivityLogDenied({
    member: currentMember,
    membersLoading,
    isWorkspaceCreator:
      !!session?.user?.id &&
      workspaces.find(w => w.id === id)?.ownerId === session.user.id,
    isAdmin: session?.user?.role === 'ADMIN',
  })
  const tab: SettingsTab =
    (activeTab === 'notifications' && notificationsDenied) ||
    (activeTab === 'activity' && activityDenied)
      ? 'info'
      : activeTab

  if (wsLoading) {
    return (
      <div className="flex-1 overflow-auto bg-background p-6 md:p-8 min-h-0 w-full">
        <div className="mx-auto max-w-8xl space-y-8">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-100 w-full" />
        </div>
      </div>
    )
  }

  if (!workspace) {
    return (
      <div className="flex-1 overflow-auto bg-background p-6 md:p-8 min-h-0 w-full">
        <div className="mx-auto max-w-8xl space-y-8">
          <p className="text-sm text-muted-foreground">
            Workspace not found or you do not have access.
          </p>
          <Link href="/workspaces">
            <button
              className=" 
px-4 py-2 rounded-md bg-primary text-white hover:bg-primary/90"
            >
              Back to Workspaces
            </button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-auto bg-background p-6 md:p-8 min-h-0 w-full">
      <div className="mx-auto max-w-8xl space-y-8">
        {/* Breadcrumb */}
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href="/workspaces">Workspaces</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href={`/plants?ws=${workspace.id}`}>
                  {wsLoading ? (
                    <Skeleton className="inline-block h-4 w-24" />
                  ) : (
                    (workspace?.name ?? 'Workspace')
                  )}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Settings</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        {/* Header */}
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Workspace Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your workspace details and team members.
          </p>
        </div>

        {/* Layout: Sidebar + Content */}
        <div className="flex flex-col gap-8 md:flex-row ">
          {/* Sidebar Component */}
          <SettingsSidebar
            activeTab={tab}
            onTabChange={setActiveTab}
            workspaceId={id}
            showNotifications={!notificationsDenied}
            showActivityLog={!activityDenied}
          />

          <div className="flex-1">
            {tab === 'info' && (
              <WorkspaceInfo workspace={workspace} loading={wsLoading} />
            )}
            {tab === 'members' && <WorkspaceMembers workspaceId={id} />}
            {tab === 'notifications' && (
              <NotificationChannels workspaceId={id} />
            )}
            {tab === 'activity' && <WorkspaceActivityLog workspaceId={id} />}
          </div>
        </div>
      </div>
    </div>
  )
}
