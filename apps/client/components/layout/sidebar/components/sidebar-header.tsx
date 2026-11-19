// components/layout/sidebar/sidebar-header.tsx
import Link from 'next/link'
import { PanelLeftClose, PanelLeft, X } from 'lucide-react'
import { BrandMark } from '@/components/brand/brand-mark'
import { cn } from '@/lib/utils'

interface SidebarHeaderProps {
  isCollapsed: boolean
  onToggleCollapse: () => void
  onClose: () => void
}

export function SidebarHeader({
  isCollapsed,
  onToggleCollapse,
  onClose,
}: SidebarHeaderProps) {
  return (
    <>
      <div
        className={cn(
          // 64px: the navbar's height, so the two bottom borders line up.
          'flex h-16 shrink-0 items-center border-b border-sidebar-border transition-all',
          isCollapsed ? 'justify-center px-2' : 'justify-between px-4',
        )}
      >
        <Link
          href="/"
          className={cn(
            'flex items-center gap-3',
            isCollapsed && 'lg:justify-center',
          )}
        >
          <BrandMark wordmark={false} size={28} surface="var(--sidebar)" />
          <span
            className={cn(
              'text-lg font-semibold tracking-tight transition-opacity',
              isCollapsed ? 'lg:hidden' : 'lg:block',
            )}
          >
            SoftSensor
          </span>
        </Link>

        {/* Desktop: collapse */}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          className={cn(
            'hidden cursor-pointer lg:flex h-8 w-8 items-center justify-center rounded-md text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors',
            isCollapsed && 'lg:hidden',
          )}
          title="Collapse sidebar"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>

        {/* Mobile: close */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sidebar"
          className="flex h-8 w-8 items-center justify-center rounded-md text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Expand button when collapsed */}
      {isCollapsed && (
        <div className="hidden lg:flex justify-center py-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            className="cursor-pointer flex h-8 w-8 items-center justify-center rounded-md text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
            title="Expand sidebar"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  )
}
