import Link from 'next/link'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import type { UsersSegment } from '@/lib/user-plan-period'

/**
 * Title and the one-line plan summary, the Activity log's header pattern.
 * Every figure is real: "—" until it has loaded, never a guessed number.
 */
export function UsersSummaryHeader({ segments }: { segments: UsersSegment[] }) {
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
            <BreadcrumbPage>Users</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="space-y-1.5">
        <h1 className="text-[clamp(1.5rem,2.5vw,2rem)] leading-tight font-semibold tracking-[-0.02em]">
          User management
        </h1>
        <p className="text-sm text-muted-foreground">
          Change roles, block or remove accounts, and see how long each
          person&apos;s plan has left.
        </p>
        <p
          className="font-mono text-sm tabular-nums"
          data-testid="users-summary"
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
