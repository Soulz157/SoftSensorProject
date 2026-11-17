'use client'

import { useSetAtom } from 'jotai'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { globalSearchOpenAtom } from '@/store/workspace'
import { SIDEBAR_ROW, SIDEBAR_ROW_IDLE } from './sidebar-nav'

/**
 * Opens the app-wide search palette (the navbar renders it, since it owns
 * the search sources). ⌘K works from anywhere either way.
 */
export function SidebarSearch({ isCollapsed }: { isCollapsed: boolean }) {
  const setOpen = useSetAtom(globalSearchOpenAtom)

  if (isCollapsed) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Search (⌘K)"
        aria-label="Search"
        className={cn(
          SIDEBAR_ROW,
          SIDEBAR_ROW_IDLE,
          'shrink-0 cursor-pointer justify-center p-3',
        )}
      >
        <Search className="h-4 w-4" />
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label="Search workspaces, models and equipment"
      className={cn(
        'flex h-11 w-full shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-sidebar-border bg-card px-3.5 text-sm text-muted-foreground',
        'transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      )}
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className="flex-1 truncate text-left">Search</span>
      <kbd className="rounded-md border border-sidebar-border bg-background px-1.5 py-0.5 text-[10px] font-medium">
        ⌘K
      </kbd>
    </button>
  )
}
