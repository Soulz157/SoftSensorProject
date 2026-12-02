'use client'

import { useState, useEffect, useRef } from 'react'
import { Search } from 'lucide-react'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { useAdminWorkspaceSummary } from '@/hooks/admin/use-admin-workspace-summary'
import { adminSummarySegments } from '@/lib/admin-dashboard'
import { WorkspaceTable } from './workspace-table'

export function WorkspacesPageClient() {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const summary = useAdminWorkspaceSummary()
  // The platform summary has no user count; that figure belongs to Users.
  const segments = adminSummarySegments({
    total: summary.data?.total ?? null,
    attention: summary.data?.attentionTotal ?? null,
    models: summary.data?.models ?? null,
    users: null,
  }).filter(seg => seg.key !== 'users')

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setDebouncedSearch(search), 300)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [search])

  return (
    <div className="flex flex-1 overflow-auto bg-background p-6 md:p-8">
      <div className="mx-auto w-full max-w-7xl space-y-6">
        <AdminPageHeader
          crumb="Workspaces"
          title="Workspace management"
          description="Every workspace on the platform: who owns it, what is in it, and how its equipment is doing."
          segments={segments}
          summaryTestId="workspaces-summary"
        />

        <section
          aria-labelledby="workspaces-all"
          className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-3 p-4 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h2 id="workspaces-all" className="text-base font-medium">
                All workspaces
              </h2>
              <p className="text-xs text-muted-foreground">
                Owner, equipment status and counts for each workspace.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                aria-label="Search workspaces"
                onChange={e => setSearch(e.target.value)}
                placeholder="Search workspaces…"
                className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>
          <WorkspaceTable search={debouncedSearch} />
        </section>
      </div>
    </div>
  )
}
