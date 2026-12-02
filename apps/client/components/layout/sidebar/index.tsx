'use client'

import { cn } from '@/lib/utils'
import { SidebarHeader } from './components/sidebar-header'
import { SidebarSearch } from './components/sidebar-search'
import { SidebarWorkspaces } from './components/sidebar-workspace'
import { SidebarHelp } from './components/sidebar-help'
import { SidebarNav } from './components/sidebar-nav'
import { getUserNavItems, adminNavItems } from './config'
import { SidebarProps } from './types'
import { useSidebar } from '@/hooks/layout/use-sidebar'

/**
 * Top to bottom: brand (64px, in line with the navbar), Search (opens the
 * ⌘K palette), the main menu, the admin menu, then the Workspaces section;
 * "Help & FAQ" is pinned at the bottom. The account menu lives in the navbar.
 */
export function Sidebar({
  isOpen,
  onClose,
  isCollapsed,
  onToggleCollapse,
  onCreateWorkspace,
}: SidebarProps) {
  const logic = useSidebar()
  const userNavItems = getUserNavItems(logic.alertCount)

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm lg:hidden"
          onClick={onClose}
        />
      )}

      <aside
        aria-label="Sidebar"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-all duration-300 ease-in-out lg:static',
          isOpen ? 'translate-x-0' : '-translate-x-full',
          'lg:translate-x-0',
          isCollapsed ? 'lg:w-16' : 'lg:w-72',
          'w-72',
        )}
      >
        <SidebarHeader
          isCollapsed={isCollapsed}
          onToggleCollapse={onToggleCollapse}
          onClose={onClose}
        />

        <div
          className={cn(
            // `[&>*]:shrink-0`: a flex child may shrink below its own height, so
            // once a few nav dropdowns are open the Search button (h-11) and the
            // nav groups got squeezed instead of this area scrolling.
            'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-4 [&>*]:shrink-0',
            isCollapsed ? 'px-2' : 'px-3',
          )}
        >
          <SidebarSearch isCollapsed={isCollapsed} />

          <SidebarNav
            items={userNavItems}
            isCollapsed={isCollapsed}
            logic={logic}
            onClose={onClose}
          />

          {logic.isAdmin && (
            <SidebarNav
              title="Admin Panel"
              items={adminNavItems}
              isCollapsed={isCollapsed}
              logic={logic}
              onClose={onClose}
            />
          )}

          <SidebarWorkspaces
            isCollapsed={isCollapsed}
            onCreateWorkspace={onCreateWorkspace}
            logic={logic}
            onClose={onClose}
          />
        </div>

        <SidebarHelp
          isCollapsed={isCollapsed}
          pathname={logic.pathname}
          onClose={onClose}
        />
      </aside>
    </>
  )
}
