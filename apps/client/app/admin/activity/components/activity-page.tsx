'use client'

import { ActivityLogTable } from '@/app/admin/activity/components/activity-log-table'
import { UserStatsTable } from '@/app/admin/activity/components/user-stats-table'
import { useActivitySummary } from '@/hooks/admin/use-activity-summary'
import { activitySummarySegments } from '@/lib/admin-activity'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { WorkspaceActivityCard } from './workspace-activity-card'

/**
 * Admin Activity Log. One job: who is active, and in which workspaces. The
 * header carries the 7-day totals; the people table shows each user's
 * workspaces (role and actions); below it, the busiest workspaces beside the
 * raw sign-in log.
 */
export function ActivityPageClient() {
  const summary = useActivitySummary()

  return (
    <div className="flex flex-1 overflow-auto bg-background p-6 md:p-8">
      <div className="mx-auto w-full max-w-7xl space-y-6">
        <AdminPageHeader
          crumb="Activity log"
          title="Activity log"
          description="Who signed in, which workspaces each person belongs to, and where they worked in the last 7 days."
          segments={activitySummarySegments(summary.data)}
          summaryTestId="activity-summary"
        />

        <section
          aria-labelledby="activity-people"
          className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="space-y-0.5 p-4 pb-3">
            <h2 id="activity-people" className="text-base font-medium">
              People (7 days)
            </h2>
            <p className="text-xs text-muted-foreground">
              Sign-ins, and each person&apos;s workspaces: role, and actions
              where they worked.
            </p>
          </div>
          <UserStatsTable />
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <WorkspaceActivityCard
            summary={summary.data}
            error={summary.error}
            onRetry={summary.refetch}
          />
          <section
            aria-labelledby="activity-signins"
            className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
          >
            <div className="p-4 pb-3">
              <h2 id="activity-signins" className="text-base font-medium">
                Recent sign-ins
              </h2>
            </div>
            <ActivityLogTable />
          </section>
        </div>
      </div>
    </div>
  )
}
