import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronDown, ShieldAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { SidebarLogic } from '@/hooks/layout/use-sidebar'
import { NavItem } from '../types'

/** Row shapes shared by every sidebar list (nav and workspaces): a soft
 *  hover, and the selected row raised as a card with a primary-tinted
 *  icon. */
export const SIDEBAR_ROW =
  'flex w-full items-center rounded-xl text-sm transition-colors'
export const SIDEBAR_ROW_IDLE =
  'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground'
export const SIDEBAR_ROW_ACTIVE =
  'bg-card font-semibold text-sidebar-foreground shadow-sm ring-1 ring-sidebar-border [&>svg:first-child]:text-primary'
const CHILD_ROW = 'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm'
const CHILD_ACTIVE = 'bg-sidebar-accent font-semibold text-sidebar-foreground'

function CollapsedNavDropdown({
  icon,
  name,
  items,
  isActiveNav,
  onClose,
  active,
}: {
  icon: ReactNode
  name: string
  items: NavItem[]
  isActiveNav: (href: string) => boolean
  onClose: () => void
  active: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={name}
          aria-label={name}
          className={cn(
            SIDEBAR_ROW,
            'cursor-pointer justify-center p-3',
            active ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
          )}
        >
          {icon}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={8}
        className="min-w-44"
      >
        <DropdownMenuLabel>{name}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.map(child => (
          <DropdownMenuItem key={child.id} asChild>
            <Link
              href={child.href!}
              onClick={onClose}
              className={cn(
                'flex cursor-pointer items-center gap-2.5',
                child.href &&
                  isActiveNav(child.href) &&
                  'bg-sidebar-accent text-sidebar-accent-foreground',
              )}
            >
              {child.icon}
              <span className="truncate">{child.name}</span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface SidebarNavProps {
  items: NavItem[]
  isCollapsed: boolean
  logic: SidebarLogic
  onClose: () => void
  title?: string
}

export function SidebarNav({
  items,
  isCollapsed,
  logic,
  onClose,
  title,
}: SidebarNavProps) {
  const { openMenus, toggleMenu, isAnyChildActive, isActiveNav, pathname } =
    logic

  const renderChildren = (children: NavItem[]) => (
    <div className="mb-1 ml-[23px] mt-1 space-y-1 border-l border-sidebar-border pl-3">
      {children.map(child => {
        const active = child.href ? isActiveNav(child.href) : false
        return (
          <Link
            key={child.id}
            href={child.href!}
            onClick={onClose}
            aria-current={active ? 'page' : undefined}
            className={cn(CHILD_ROW, active ? CHILD_ACTIVE : SIDEBAR_ROW_IDLE)}
          >
            {child.icon}
            <span className="truncate">{child.name}</span>
          </Link>
        )
      })}
    </div>
  )

  const renderItem = (item: NavItem) => {
    const isDropdown = !!item.children?.length
    const menuOpen = openMenus[item.id] ?? false

    if (isDropdown) {
      const childActive = isAnyChildActive(item.children!)

      if (isCollapsed) {
        return (
          <CollapsedNavDropdown
            key={item.id}
            icon={item.icon}
            name={item.name}
            items={item.children!}
            isActiveNav={isActiveNav}
            onClose={onClose}
            active={childActive}
          />
        )
      }

      return (
        <div key={item.id}>
          <button
            type="button"
            onClick={() => toggleMenu(item.id)}
            aria-expanded={menuOpen}
            className={cn(
              SIDEBAR_ROW,
              'h-11 cursor-pointer gap-3 px-3.5',
              childActive ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
            )}
          >
            {item.icon}
            <span className="flex-1 truncate text-left">{item.name}</span>
            <ChevronDown
              className={cn(
                'h-4 w-4 shrink-0 transition-transform duration-200',
                menuOpen && 'rotate-180',
              )}
            />
          </button>
          {menuOpen && renderChildren(item.children!)}
        </div>
      )
    }

    const isActive = item.href ? isActiveNav(item.href) : false
    const isAlerting = item.id === 'alerts' && (item.badge ?? 0) > 0
    return (
      <Link
        key={item.id}
        href={item.href!}
        onClick={onClose}
        title={isCollapsed ? item.name : undefined}
        aria-label={isCollapsed ? item.name : undefined}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          SIDEBAR_ROW,
          'relative',
          isCollapsed ? 'justify-center p-3' : 'h-11 gap-3 px-3.5',
          isActive ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
        )}
      >
        {item.icon}
        {isCollapsed ? (
          isAlerting && (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-sidebar" />
          )
        ) : (
          <>
            <span className="truncate">{item.name}</span>
            {item.badge !== undefined && (
              <span
                className={cn(
                  'ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
                  isAlerting
                    ? 'bg-red-600 text-white'
                    : 'bg-primary/10 text-primary dark:bg-primary/20',
                )}
              >
                {item.badge}
              </span>
            )}
          </>
        )}
      </Link>
    )
  }

  if (title) {
    const adminActive = pathname.startsWith('/admin')
    if (isCollapsed) {
      return (
        <CollapsedNavDropdown
          icon={<ShieldAlert className="h-4 w-4 shrink-0" />}
          name={title}
          items={items}
          isActiveNav={isActiveNav}
          onClose={onClose}
          active={adminActive}
        />
      )
    }

    return (
      <div>
        <button
          type="button"
          onClick={() => toggleMenu('admin')}
          aria-expanded={openMenus.admin ?? false}
          className={cn(
            SIDEBAR_ROW,
            'h-11 cursor-pointer gap-3 px-3.5',
            adminActive ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
          )}
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-left">{title}</span>
          <ChevronDown
            className={cn(
              'h-4 w-4 shrink-0 transition-transform duration-200',
              openMenus.admin && 'rotate-180',
            )}
          />
        </button>
        {openMenus.admin && renderChildren(items)}
      </div>
    )
  }

  return (
    <nav aria-label="Main" className="space-y-1">
      {items.map(item => renderItem(item))}
    </nav>
  )
}
