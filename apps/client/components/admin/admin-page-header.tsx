import { Fragment, type ReactNode } from 'react'
import Link from 'next/link'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { ATTENTION_TEXT } from '@/components/workspace/workspace-parts'
import { cn } from '@/lib/utils'

/** One figure in a page's one-line summary. */
export interface AdminSummarySegment {
  key: string
  /** The figure as shown ("12"), or `null` while unknown. */
  value: string | null
  /** What it counts ("workspaces", "need attention"). */
  label: string
  /** The one figure that carries the attention colour (something to act on). */
  attention?: boolean
}

/**
 * The header every admin page shares: path back to the dashboard, title,
 * one line of what the page is for, and a mono line of real totals.
 *
 * Every figure is real: "—" (read as "unknown") until it has loaded, never a
 * guessed number. Only a figure marked `attention` takes the attention colour;
 * the rest stay neutral so one thing on the line can stand out.
 */
export function AdminPageHeader({
  crumb,
  trail = [],
  title,
  description,
  segments,
  summaryTestId,
  action,
}: {
  /** Current page, last in the path ("Users"). */
  crumb: string
  /** Steps between Admin and the current page; one without `href` is a label. */
  trail?: { label: string; href?: string }[]
  title: string
  description: string
  segments: AdminSummarySegment[]
  summaryTestId?: string
  /** Optional control beside the title (e.g. Create). */
  action?: ReactNode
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
          {trail.map(step => (
            <Fragment key={step.label}>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                {step.href ? (
                  <BreadcrumbLink asChild>
                    <Link href={step.href}>{step.label}</Link>
                  </BreadcrumbLink>
                ) : (
                  // No href: a place we are inside of, not somewhere to go.
                  <span className="text-muted-foreground">{step.label}</span>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{crumb}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="space-y-1.5">
          <h1 className="text-[clamp(1.5rem,2.5vw,2rem)] leading-tight font-semibold tracking-[-0.02em]">
            {title}
          </h1>
          <p className="text-sm text-muted-foreground">{description}</p>
          {segments.length > 0 && (
            <p
              className="font-mono text-sm tabular-nums"
              data-testid={summaryTestId}
            >
              {segments.map((seg, i) => (
                <span key={seg.key}>
                  {i > 0 && <span className="text-muted-foreground"> · </span>}
                  <span className={cn(seg.attention && ATTENTION_TEXT)}>
                    {seg.value === null ? (
                      <>
                        <span aria-hidden>—</span>
                        <span className="sr-only">unknown</span>
                      </>
                    ) : (
                      seg.value
                    )}{' '}
                    <span
                      className={cn(!seg.attention && 'text-muted-foreground')}
                    >
                      {seg.label}
                    </span>
                  </span>
                </span>
              ))}
            </p>
          )}
        </div>
        {action}
      </div>
    </div>
  )
}
