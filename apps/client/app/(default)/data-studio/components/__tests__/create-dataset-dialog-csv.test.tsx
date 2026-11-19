import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreateDatasetDialog } from '../create-dataset-dialog'

vi.mock('@/hooks/workspace/use-workspaces', () => ({
  useWorkspaces: () => ({ workspaces: [{ id: 'w1', name: 'Plant A' }] }),
}))

vi.mock('@/hooks/use-data-sources', () => ({
  useDataSources: () => ({
    sources: [
      {
        id: 's1',
        name: 'Plant PI',
        type: 'aveva',
        host: 'pi.example',
        status: 'connected',
      },
    ],
  }),
}))

const CSV_TEXT =
  'timestamp,TI-1,FI-2\n2026-01-01 00:00:00,1.5,10\n2026-01-01 01:00:00,2.5,11\n'

/** Opened on a later render so `defaultWorkspaceId` is applied (it seeds on the
 *  closed-to-open transition, not on first mount). */
function renderOpen(onConfirm = vi.fn()) {
  const view = render(
    <CreateDatasetDialog
      open={false}
      onOpenChange={vi.fn()}
      onConfirm={onConfirm}
      defaultWorkspaceId="w1"
    />,
  )
  view.rerender(
    <CreateDatasetDialog
      open
      onOpenChange={vi.fn()}
      onConfirm={onConfirm}
      defaultWorkspaceId="w1"
    />,
  )
  return onConfirm
}

const csvFile = (text = CSV_TEXT) =>
  new File([text], 'readings.csv', { type: 'text/csv' })

const continueButton = () => screen.getByRole('button', { name: /Continue/ })

// A dataset can start from a CSV file with no data source: the file already
// holds the readings, so the dialog must not ask for a source in that mode.
describe('CreateDatasetDialog — start from a CSV file', () => {
  it('keeps the data-source picker by default', () => {
    renderOpen()

    expect(screen.getByText('Select data sources')).toBeInTheDocument()
    expect(document.querySelector('input[type="file"]')).toBeNull()
  })

  it('hides the data-source picker and asks for a file instead', async () => {
    renderOpen()

    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))

    expect(screen.queryByText('Select data sources')).toBeNull()
    expect(document.querySelector('input[type="file"]')).not.toBeNull()
  })

  it('needs a name and a file, never a data source', async () => {
    renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Lab import')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))

    // Name and workspace are set but there is no file yet.
    expect(continueButton()).toBeDisabled()

    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      csvFile(),
    )

    expect(await screen.findByText('readings.csv')).toBeInTheDocument()
    expect(screen.getByText(/2 columns · 2 rows/)).toBeInTheDocument()
    expect(continueButton()).toBeEnabled()
  })

  it('hands the parsed file on with no sources', async () => {
    const onConfirm = renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Lab import')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))
    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      csvFile(),
    )
    await screen.findByText('readings.csv')

    await userEvent.click(continueButton())

    expect(onConfirm).toHaveBeenCalledTimes(1)
    const [name, , workspaceId, sources, csv] = onConfirm.mock.calls[0]!
    expect(name).toBe('Lab import')
    expect(workspaceId).toBe('w1')
    expect(sources).toEqual([])
    expect(csv.fileName).toBe('readings.csv')
    expect(csv.dataset.tags).toEqual(['TI-1', 'FI-2'])
    expect(csv.dataset.rows).toHaveLength(2)
  })

  it('refuses a file with no data rows and keeps Continue off', async () => {
    renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Empty')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))

    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      csvFile('timestamp,TI-1\n'),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'header but no data rows',
    )
    expect(continueButton()).toBeDisabled()
  })

  it('still passes the chosen data sources, and no csv, in the default mode', async () => {
    const onConfirm = renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Live')

    await userEvent.click(continueButton())

    expect(onConfirm).toHaveBeenCalledTimes(1)
    const [, , , sources, csv] = onConfirm.mock.calls[0]!
    expect(sources).toEqual([])
    expect(csv).toBeUndefined()
  })
})
