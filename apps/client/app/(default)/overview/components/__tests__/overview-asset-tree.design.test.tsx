import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/link', () => ({
  default: ({
    children,
    ...p
  }: {
    children: React.ReactNode
    href: string
  }) => <a {...p}>{children}</a>,
}))
vi.mock('@/lib/overview-tree', () => ({
  buildOverviewTree: () => [
    {
      id: 'p1',
      name: 'Reformer',
      status: 'alarm',
      nodes: [
        {
          id: 'n1',
          name: 'Pump A',
          status: 'alarm',
          models: [
            {
              id: 'm1',
              name: 's611water',
              status: 'normal',
              deployFailed: true,
            },
          ],
        },
      ],
    },
  ],
}))

import { OverviewAssetTree } from '../overview-asset-tree'

describe('OverviewAssetTree (Asset Hierarchy) — design system', () => {
  it('Deploy Failed is an alert: red, at the one badge size', () => {
    render(
      <OverviewAssetTree
        plants={[]}
        equipmentList={[]}
        models={[]}
        loading={false}
      />,
    )
    const badge = screen.getByText('Deploy Failed')
    expect(badge.className).toMatch(/text-red-700/)
    expect(badge.className).toMatch(/bg-red-500\/15/)
    expect(badge.className).not.toMatch(/amber/)
    expect(badge.className).toMatch(/h-5/)
    expect(badge.className).toMatch(/text-xs/)
  })

  it('rows read at the Label size (text-xs), not 10–11px', () => {
    const { container } = render(
      <OverviewAssetTree
        plants={[]}
        equipmentList={[]}
        models={[]}
        loading={false}
      />,
    )
    expect(container.innerHTML).not.toMatch(/text-\[1[01]px\]/)
    expect(container.innerHTML).not.toMatch(/muted-foreground\/50/)
  })

  it('shows the whole model name (CSS ellipsis only, no 10-character cut)', () => {
    render(
      <OverviewAssetTree
        plants={[]}
        equipmentList={[]}
        models={[]}
        loading={false}
      />,
    )
    expect(screen.getAllByText('s611water').length).toBeGreaterThan(0)
    expect(screen.queryByText(/…$/)).toBeNull()
  })
})
