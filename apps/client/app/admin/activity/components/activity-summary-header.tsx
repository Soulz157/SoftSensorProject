import Link from 'next/link'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import type { ActivitySegment } from '@/lib/admin-activity'

/**
 * Title and the one-line 7-day summary, the admin dashboard's header pattern.
 * Every figure is real: "—" until it has loaded, never a guessed number.
 */
export function ActivitySummaryHeader({
  segments,
}: {
  segments: ActivitySegment[]
}) {
  return (
    <div className="space-y-4">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link href="/admin/dashboard">Admin</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Activity log</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="space-y-1.5">
        <h1 className="text-[clamp(1.5rem,2.5vw,2rem)] leading-tight font-semibold tracking-[-0.02em]">
          Activity log
        </h1>
        <p className="text-sm text-muted-foreground">
          Who signed in, which workspaces each person belongs to, and where they
          worked in the last 7 days.
        </p>
        <p
          className="font-mono text-sm tabular-nums"
          data-testid="activity-summary"
        >
          {segments.map((seg, i) => (
            <span key={seg.key}>
              {i > 0 && <span className="text-muted-foreground"> · </span>}
              {seg.value === null ? (
                <>
                  <span aria-hidden>—</span>
                  <span className="sr-only">unknown</span>
                </>
              ) : (
                seg.value
              )}{' '}
              <span className="text-muted-foreground">{seg.label}</span>
            </span>
          ))}
        </p>
      </div>
    </div>
  )
}
