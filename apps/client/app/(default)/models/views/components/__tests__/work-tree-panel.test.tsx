import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { TooltipProvider } from '@/components/ui/tooltip'
import { workspacesAtom } from '@/store/workspace'

vi.mock('@/hooks/model/use-model-hierarchy', () => ({
  useModelHierarchy: () => ({
    plantsByWorkspaceId: { w1: [{ id: 'p1', name: 'Reformer' }] },
    equipmentListByWorkspaceId: {
      w1: [
        {
          id: 'n1',
          planId: 'p1',
          data: { name: 'Pump A', status: 'alarm' },
          models: [],
        },
        {
          id: 'n2',
          planId: 'p1',
          data: { name: 'Pump B', status: 'normal' },
          models: [],
        },
      ],
    },
    loading: false,
    error: null,
  }),
}))

import { WorkTreePanel } from '../work-tree-panel'

function renderTree() {
  const store = createStore()
  store.set(workspacesAtom, [{ id: 'w1', name: 'ROC' }] as never)
  render(
    <Provider store={store}>
      <TooltipProvider>
        <WorkTreePanel
          selectedScope={{ level: 'node', id: 'n1' }}
          onSelectScope={() => {}}
        />
      </TooltipProvider>
    </Provider>,
  )
}

describe('WorkTreePanel (Asset Overview) — design system', () => {
  it('shows equipment status as a dot AND its word, never colour alone', () => {
    renderTree()
    expect(screen.getByText('Abnormal')).toBeInTheDocument()
    expect(screen.getByText('Normal')).toBeInTheDocument()
  })

  it('the heading is a Label, not uppercase', () => {
    renderTree()
    const heading = screen.getByText('Asset Overview')
    expect(heading.className).not.toMatch(/uppercase/)
    expect(heading.className).toMatch(/text-xs/)
  })

  it('count badges use the one badge size (h-5 px-2 text-xs)', () => {
    renderTree()
    const badge = screen.getByText('2')
    expect(badge.className).toMatch(/h-5/)
    expect(badge.className).toMatch(/text-xs/)
    expect(badge.className).not.toMatch(/text-\[9px\]/)
  })

  it('expand / select controls are focusable with the system ring and a name', () => {
    renderTree()
    const expandAll = screen.getByRole('button', {
      name: /expand all|collapse all/i,
    })
    expect(expandAll).toBeInTheDocument()
    const chevrons = screen.getAllByRole('button', {
      name: /^(expand|collapse)$/i,
    })
    for (const c of chevrons) {
      expect(c.className).toMatch(/focus-visible:ring-3/)
      expect(c.className).toMatch(/size-6/)
    }
    fireEvent.click(expandAll)
  })

  it('empty hints are readable, not faded to half opacity', () => {
    renderTree()
    for (const el of screen.queryAllByText(/^No /)) {
      expect(el.className).not.toMatch(/muted-foreground\/50/)
    }
  })

  it('folds to a rail and back; the panel keeps one accessible name', () => {
    renderTree()
    expect(
      screen.getByRole('navigation', { name: 'Asset Overview' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Asset Overview' }))
    expect(screen.queryByText('Reformer')).toBeNull()
    // A scope is selected, so the rail says the list is filtered.
    expect(
      screen.getByText('A scope is filtering the list'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show Asset Overview' }))
    expect(screen.getByText('Asset Overview')).toBeInTheDocument()
  })
})
