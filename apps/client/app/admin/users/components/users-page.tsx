'use client'

import { useState, useEffect, useRef } from 'react'
import { Search } from 'lucide-react'
import { useUsersSummary } from '@/hooks/admin/use-users-summary'
import { usersSummarySegments } from '@/lib/user-plan-period'
import { UserTable } from './user-table'
import { AdminPageHeader } from '@/components/admin/admin-page-header'

const ROLE_OPTIONS = [
  { value: '', label: 'All Roles' },
  { value: 'USER', label: 'User' },
  { value: 'ADMIN', label: 'Admin' },
]

const STATUS_OPTIONS = [
  { value: '', label: 'Active' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'deleted', label: 'Deleted' },
]

const selectClass =
  'h-9 cursor-pointer rounded-md border border-input bg-background pl-3 pr-9 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring'

export function UsersPageClient() {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const summary = useUsersSummary()

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setDebouncedSearch(search), 300)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [search])

  return (
    <div className="flex flex-1 overflow-auto bg-background p-6 md:p-8">
      <div className="mx-auto w-full max-w-7xl space-y-6">
        <AdminPageHeader
          crumb="Users"
          title="User management"
          description="Change roles, block or remove accounts, and see how long each person's plan has left."
          segments={usersSummarySegments(summary.data)}
          summaryTestId="users-summary"
        />

        <section
          aria-labelledby="users-all"
          className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-3 p-4 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h2 id="users-all" className="text-base font-medium">
                All users
              </h2>
              <p className="text-xs text-muted-foreground">
                Role, account status, and each person&apos;s plan: how long is
                left, or when it ended.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Role filter */}
              <select
                value={role}
                aria-label="Filter by role"
                onChange={e => setRole(e.target.value)}
                className={selectClass}
              >
                {ROLE_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {/* Status filter */}
              <select
                value={status}
                aria-label="Filter by status"
                onChange={e => setStatus(e.target.value)}
                className={selectClass}
              >
                {STATUS_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {/* Search */}
              <div className="relative w-56">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  aria-label="Search users"
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search users…"
                  className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>
          </div>
          <UserTable
            search={debouncedSearch}
            role={role || undefined}
            status={status || undefined}
          />
        </section>
      </div>
    </div>
  )
}
