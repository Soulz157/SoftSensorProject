import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CsvSourceRowsState } from '@/hooks/dataset/use-csv-source-rows'
import { CsvSourceRowsStatus } from '../csv-source-rows-status'

/**
 * Step 2 for a CSV source: what the person sees while the rows are read, when
 * the read fails, and when the file has no rows for the chosen tags.
 */

const show = (state: CsvSourceRowsState, onRetry = vi.fn()) => {
  render(<CsvSourceRowsStatus state={state} onRetry={onRetry} />)
  return onRetry
}

describe('CsvSourceRowsStatus', () => {
  it('says rows are being read, and that a big file takes a while', () => {
    show({ status: 'loading' })

    expect(
      screen.getByText('Reading rows from the CSV file…'),
    ).toBeInTheDocument()
    expect(screen.getByText(/few minutes/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows the server’s reason on failure, with a way to try again', async () => {
    const onRetry = show({
      status: 'error',
      message: 'These tags are not in the file: nope.',
    })

    expect(screen.getByText('Could not read the CSV file')).toBeInTheDocument()
    expect(
      screen.getByText('These tags are not in the file: nope.'),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('says so when the file has no rows for the tags', () => {
    show({
      status: 'done',
      rowCount: 0,
      truncated: false,
      rowLimit: 1000,
      interval: '1m',
    })

    expect(screen.getByText('No rows for these tags')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('asks for tags before anything is read', () => {
    show({ status: 'idle' })

    expect(screen.getByText('Choose tags to read')).toBeInTheDocument()
  })
})
