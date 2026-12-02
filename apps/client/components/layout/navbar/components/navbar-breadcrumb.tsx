'use client'

import { Fragment, useMemo } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import { navbarCrumbs } from '@/lib/navbar-breadcrumb'

/**
 * Where you are, in the navbar's left slot: the workspace the route names
 * (when it names one) and the page's section. Deliberately light — no
 * model / plant / dataset names, which the route knows only by id.
 */
export function NavbarBreadcrumb() {
  const pathname = usePathname()
  const { workspaces } = useWorkspaces()
  const crumbs = useMemo(
    () => navbarCrumbs(pathname, workspaces),
    [pathname, workspaces],
  )
  if (crumbs.length === 0) return null

  return (
    <Breadcrumb className="hidden min-w-0 sm:block">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((c, i) => (
          <Fragment key={`${c.label}-${i}`}>
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem className="min-w-0">
              {c.href ? (
                <BreadcrumbLink asChild>
                  <Link href={c.href} className="truncate">
                    {c.label}
                  </Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="truncate font-medium">
                  {c.label}
                </BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
