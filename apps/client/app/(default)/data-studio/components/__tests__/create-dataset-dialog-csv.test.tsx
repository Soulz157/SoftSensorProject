import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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

const h = vi.hoisted(() => ({ createCsv: vi.fn() }))
vi.mock('@/services/data-sources', () => ({
  dataSourceService: { createCsv: h.createCsv },
}))

const STORED = {
  id: 'csv-new',
  name: 'readings',
  type: 'csv',
  host: '',
  username: '',
  dbName: '',
  status: 'connected',
  config: { columns: ['TI-1', 'FI-2'], fileName: 'readings.csv' },
}

beforeEach(() => {
  h.createCsv.mockReset()
  h.createCsv.mockResolvedValue({ data: STORED })
})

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
    expect(continueButton()).toBeEnabled()
    // Nothing leaves the tab until the person confirms.
    expect(h.createCsv).not.toHaveBeenCalled()
  })

  // CSV -> GOLD: the later steps run on server artifacts, so the file is
  // stored as a CSV source and the wizard opens on THAT source.
  it('stores the file as a CSV source in the chosen workspace and opens the wizard on it', async () => {
    const onConfirm = renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Lab import')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))
    const file = csvFile()
    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      file,
    )
    await screen.findByText('readings.csv')

    await userEvent.click(continueButton())

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(h.createCsv).toHaveBeenCalledWith({
      name: 'readings',
      workspaceId: 'w1',
      file,
    })
    const [name, , workspaceId, sources, csv] = onConfirm.mock.calls[0]!
    expect(name).toBe('Lab import')
    expect(workspaceId).toBe('w1')
    expect(sources).toEqual([STORED])
    // No browser-parsed copy: the server's file is the only one.
    expect(csv).toBeUndefined()
  })

  it('shows the server reason and stays open when the upload is refused', async () => {
    h.createCsv.mockRejectedValue(
      new Error('The header has duplicate names: TI-1.'),
    )
    const onConfirm = renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Dup')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))
    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      csvFile(),
    )
    await screen.findByText('readings.csv')

    await userEvent.click(continueButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'duplicate names',
    )
    expect(onConfirm).not.toHaveBeenCalled()
    expect(continueButton()).toBeEnabled()
  })

  it('accepts a file far over the old 50 MB browser cap', async () => {
    renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Big')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))
    const big = csvFile()
    Object.defineProperty(big, 'size', { value: 2 * 1024 * 1024 * 1024 })

    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      big,
    )

    expect(await screen.findByText('readings.csv')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(continueButton()).toBeEnabled()
  })

  it('refuses a file over the 10 GB source limit before uploading', async () => {
    renderOpen()
    await userEvent.type(screen.getByLabelText(/Dataset name/), 'Huge')
    await userEvent.click(screen.getByRole('button', { name: 'CSV file' }))
    const huge = csvFile()
    Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 * 1024 })

    await userEvent.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      huge,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('10 GB')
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
