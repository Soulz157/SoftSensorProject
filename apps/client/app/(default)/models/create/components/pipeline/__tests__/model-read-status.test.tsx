import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ModelReadStatus } from '../model-read-status'

/** Reading an uploaded model's inputs: animated while it runs, then the
 *  result or the reason. */
describe('ModelReadStatus', () => {
  afterEach(() => vi.useRealTimers())

  it('shows the read in progress, with the seconds it has taken', () => {
    vi.useFakeTimers()
    const { container } = render(
      <ModelReadStatus
        inspecting
        knowledge={{ kind: 'unknown' }}
        error={null}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      "Reading the model's inputs in an isolated container",
    )
    expect(screen.getByText('0s')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByText('3s')).toBeInTheDocument()
    // The sweeping bar only moves when the reader allows motion.
    expect(
      container.querySelector(
        '[class*="motion-safe:animate-[indeterminate-sweep"]',
      ),
    ).not.toBeNull()
  })

  it('says how many inputs were read', () => {
    render(
      <ModelReadStatus
        inspecting={false}
        knowledge={{ kind: 'names', names: ['A.PV', 'B.PV', 'C.PV'] }}
        error={null}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      '3 inputs read from the model',
    )
  })

  it('asks for the training order when the model records only a count', () => {
    render(
      <ModelReadStatus
        inspecting={false}
        knowledge={{ kind: 'count', count: 12 }}
        error={null}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'give them in its training order',
    )
  })

  it('states why the inputs could not be read', () => {
    render(
      <ModelReadStatus
        inspecting={false}
        knowledge={{ kind: 'unknown' }}
        error="Reading it took too long."
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Could not read the model',
    )
    expect(screen.getByRole('status')).toHaveTextContent('took too long')
  })

  it('shows nothing before a read has anything to say', () => {
    const { container } = render(
      <ModelReadStatus
        inspecting={false}
        knowledge={{ kind: 'unknown' }}
        error={null}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
