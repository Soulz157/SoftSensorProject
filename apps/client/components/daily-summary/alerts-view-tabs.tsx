import Link from 'next/link'
import { cn } from '@/lib/utils'

/**
 * "Live | Daily summary" on both Alerts pages. Links, not client state: the
 * bell's Daily summary row lands on `?tab=daily&date=…`, and a day can be
 * shared or reloaded.
 */
export function AlertsViewTabs({
  liveHref,
  dailyHref,
  isDaily,
}: {
  liveHref: string
  dailyHref: string
  isDaily: boolean
}) {
  const tabs = [
    { id: 'live', label: 'Live', href: liveHref, active: !isDaily },
    { id: 'daily', label: 'Daily summary', href: dailyHref, active: isDaily },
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
