'use client'

import { useState, useEffect } from 'react'
import { useAtom } from 'jotai'
import { useRouter, usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Navbar } from '@/components/layout/navbar'
import { Sidebar } from '@/components/layout/sidebar'
import { sidebarCollapsedAtom } from '@/store/workspace'
import { CreateWorkspaceDialog } from '../create-workspace'

interface AppLayoutProps {
  children?: React.ReactNode
}

export function AppLayout({ children }: AppLayoutProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useAtom(sidebarCollapsedAtom)
  const { status } = useSession()

  useEffect(() => {
    if (sessionStorage.getItem('came-from-404')) {
      sessionStorage.removeItem('came-from-404')
      router.refresh()
    }
  }, [pathname, router])

  // A signed-out visitor on `/` gets the full-screen landing page — the
  // sidebar, search and system-health badge mean nothing without an account.
  // While the session is still loading `/` shows its full-screen skeleton, so
  // the shell never flashes for a guest.
  if (pathname === '/' && status !== 'authenticated') {
    return <>{children}</>
  }

  return (
    <div className="flex h-screen bg-background">
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        isCollapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(prev => !prev)}
        onCreateWorkspace={() => setCreateDialogOpen(true)}
      />
      {/* min-w-0: a flex item will not shrink below its content's width by
          default, so one long unbreakable string on a page squeezed the
          sidebar instead of wrapping or scrolling inside the page. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Navbar onMenuClick={() => setSidebarOpen(true)} />
        {/* relative: absolutely positioned children (e.g. `sr-only` file
            inputs) otherwise take the viewport as containing block, escape
            this scroll box and make the whole document scroll, carrying the
            sidebar away with it. */}
        <main className="relative flex-1 overflow-y-auto">{children}</main>
      </div>

      <CreateWorkspaceDialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
      />
    </div>
  )
}
