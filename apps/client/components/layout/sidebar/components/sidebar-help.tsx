import Link from 'next/link'
import { HelpCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  SIDEBAR_ROW,
  SIDEBAR_ROW_ACTIVE,
  SIDEBAR_ROW_IDLE,
} from './sidebar-nav'

/** Where the link goes: the Help page, opened on its FAQ. */
export const HELP_HREF = '/help?section=faq'

/**
 * "Help & FAQ", pinned under the scrolling menu so it is always one click
 * away however long the workspace list gets. Help has no other entry in the
 * app (the account menu is Settings and Log out), so this is the way in.
 */
export function SidebarHelp({
  isCollapsed,
  pathname,
  onClose,
}: {
  isCollapsed: boolean
  pathname: string
  onClose: () => void
}) {
  const active = pathname.startsWith('/help')
  return (
    <div
      className={cn(
        'shrink-0 border-t border-sidebar-border py-3',
        isCollapsed ? 'px-2' : 'px-3',
      )}
    >
      <Link
        href={HELP_HREF}
        onClick={onClose}
        title={isCollapsed ? 'Help & FAQ' : undefined}
        aria-label={isCollapsed ? 'Help & FAQ' : undefined}
        aria-current={active ? 'page' : undefined}
        className={cn(
          SIDEBAR_ROW,
          isCollapsed ? 'justify-center p-3' : 'h-11 gap-3 px-3.5',
          active ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
        )}
      >
        <HelpCircle className="h-4 w-4 shrink-0" />
        {!isCollapsed && <span className="truncate">Help & FAQ</span>}
      </Link>
    </div>
  )
}
