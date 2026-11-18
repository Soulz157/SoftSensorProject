import Link from 'next/link'
import { cn } from '@/lib/utils'

/**
 * "Live | Summary" on both Alerts pages. Links, not client state: the bell's
 * Daily summary row lands on `?tab=summary&period=day&anchor=…`, and any
 * period and filter can be shared or reloaded.
 */
export function AlertsViewTabs({
  liveHref,
  summaryHref,
  isSummary,
}: {
  liveHref: string
  summaryHref: string
  isSummary: boolean
}) {
  const tabs = [
    { id: 'live', label: 'Live', href: liveHref, active: !isSummary },
    { id: 'summary', label: 'Summary', href: summaryHref, active: isSummary },
  ]
  return (
    <nav
      aria-label="Alerts views"
      className="flex gap-2 border-b border-border"
    >
      {tabs.map(t => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.active ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-medium',
            t.active
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}
