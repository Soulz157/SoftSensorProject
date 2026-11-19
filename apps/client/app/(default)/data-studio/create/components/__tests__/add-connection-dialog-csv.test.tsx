import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import { AddConnectionDialog } from '../add-connection-dialog'

const h = vi.hoisted(() => ({
  createCsv: vi.fn(),
  replaceCsv: vi.fn(),
  update: vi.fn(),
  warning: vi.fn(),
}))

vi.mock('@/hooks/workspace/use-workspaces', () => ({
  useWorkspaces: () => ({ workspaces: [] }),
}))

vi.mock('@/services/data-sources', () => ({
  dataSourceService: {
    create: vi.fn(),
    update: h.update,
    testAdHoc: vi.fn(),
    createCsv: h.createCsv,
    replaceCsv: h.replaceCsv,
  },
}))

vi.mock('sonner', () => ({ toast: { warning: h.warning } }))

const saved = (config: SavedDataSource['config'] = null): SavedDataSource => ({
  id: 'src-1',
  name: 'Lab import',
  type: 'csv',
  host: '',
  username: '',
  dbName: '',
  config,
  status: 'connected',
  lastUsed: '2026-11-19',
  createdBy: 'me',
})

const csvFile = (name = 'readings.csv') =>
  new File(['timestamp,TI-1\n2026-01-01 00:00:00,1\n'], name, {
    type: 'text/csv',
  })

const fileInput = () =>
  document.querySelector('input[type="file"]') as HTMLInputElement

beforeEach(() => {
  h.createCsv.mockReset()
  h.replaceCsv.mockReset()
  h.update.mockReset()
  h.warning.mockReset()
})

// A CSV connection IS its file: chosen here, stored and read by the server on
// save, so the source has real tags and data. (Before CSV-B1 the dialog took a
// file and threw it away, which left every CSV source with nothing in it.)
describe('AddConnectionDialog — a CSV source with its file', () => {
  async function openCsvForm(onSave = vi.fn(), onOpenChange = vi.fn()) {
    render(
      <AddConnectionDialog open onOpenChange={onOpenChange} onSave={onSave} />,
    )
    await userEvent.click(screen.getByRole('button', { name: /CSV Upload/ }))
    return { onSave, onOpenChange }
  }

  it('offers CSV, swaps the host fields for a file picker, and hides Test', async () => {
    await openCsvForm()

    expect(fileInput()).not.toBeNull()
    expect(screen.getByLabelText(/Time column/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Host')).toBeNull()
    expect(screen.queryByLabelText('Password')).toBeNull()
    expect(screen.queryByRole('button', { name: /Test Connection/ })).toBeNull()
  })

  it('cannot be saved until it has a name and a file', async () => {
    await openCsvForm()
    const save = screen.getByRole('button', { name: /Save & Connect/ })

    await userEvent.type(screen.getByLabelText('Connection name'), 'Lab import')
    expect(save).toBeDisabled()

    await userEvent.upload(fileInput(), csvFile())
    expect(save).toBeEnabled()
  })

  it('sends the file to the server, then hands the saved source on and closes', async () => {
    const source = saved({ columns: ['TI-1'], rowCount: 1 })
    h.createCsv.mockResolvedValue({ data: source })
    const { onSave, onOpenChange } = await openCsvForm()
    await userEvent.type(screen.getByLabelText('Connection name'), 'Lab import')
    const file = csvFile()
    await userEvent.upload(fileInput(), file)

    await userEvent.click(
      screen.getByRole('button', { name: /Save & Connect/ }),
    )

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(source))
    expect(h.createCsv).toHaveBeenCalledWith({
      name: 'Lab import',
      workspaceId: null,
      timestampColumn: undefined,
      file,
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('passes a chosen time column on', async () => {
    h.createCsv.mockResolvedValue({ data: saved() })
    await openCsvForm()
    await userEvent.type(screen.getByLabelText('Connection name'), 'x')
    await userEvent.type(screen.getByLabelText(/Time column/), 'logged')
    await userEvent.upload(fileInput(), csvFile())

    await userEvent.click(
      screen.getByRole('button', { name: /Save & Connect/ }),
    )

    await waitFor(() => expect(h.createCsv).toHaveBeenCalled())
    expect(h.createCsv.mock.calls[0]![0]).toMatchObject({
      timestampColumn: 'logged',
    })
  })

  it('shows the server’s reason when it refuses the file, and stays open', async () => {
    h.createCsv.mockRejectedValue(
      new Error('The file has a header but no data rows.'),
    )
    const { onSave, onOpenChange } = await openCsvForm()
    await userEvent.type(screen.getByLabelText('Connection name'), 'x')
    await userEvent.upload(fileInput(), csvFile())

    await userEvent.click(
      screen.getByRole('button', { name: /Save & Connect/ }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file has a header but no data rows.',
    )
    expect(onSave).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('accepts a large file (the server streams it) but refuses one over 10 GB', async () => {
    await openCsvForm()
    await userEvent.type(screen.getByLabelText('Connection name'), 'x')
    const save = screen.getByRole('button', { name: /Save & Connect/ })

    const big = csvFile()
    Object.defineProperty(big, 'size', { value: 2 * 1024 * 1024 * 1024 })
    await userEvent.upload(fileInput(), big)
    expect(save).toBeEnabled()

    const huge = csvFile('huge.csv')
    Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 * 1024 })
    await userEvent.upload(fileInput(), huge)

    expect(await screen.findByRole('alert')).toHaveTextContent('over 10 GB')
    expect(save).toBeDisabled()
    expect(h.createCsv).not.toHaveBeenCalled()
  })

  it('tells the person what the server noticed in the file', async () => {
    h.createCsv.mockResolvedValue({
      data: saved({
        columns: ['TI-1'],
        warnings: ['1 column(s) hold no numbers.'],
      }),
    })
    await openCsvForm()
    await userEvent.type(screen.getByLabelText('Connection name'), 'x')
    await userEvent.upload(fileInput(), csvFile())

    await userEvent.click(
      screen.getByRole('button', { name: /Save & Connect/ }),
    )

    await waitFor(() =>
      expect(h.warning).toHaveBeenCalledWith('1 column(s) hold no numbers.'),
    )
  })
})

describe('AddConnectionDialog — editing a CSV source', () => {
  const withFile = saved({
    fileName: 'readings.csv',
    columns: ['TI-1', 'FI-2', 'PI-3'],
    rowCount: 1200,
    from: '2026-01-01T00:00:00',
    to: '2026-03-01T00:00:00',
  })

  function openEdit(source: SavedDataSource, onSave = vi.fn()) {
    render(
      <AddConnectionDialog
        open
        onOpenChange={vi.fn()}
        onSave={onSave}
        sourceId={source.id}
        initialData={{
          name: source.name,
          type: 'csv',
          host: '',
          username: '',
          dbName: '',
          config: source.config,
        }}
      />,
    )
    return onSave
  }

  it('shows what the source holds today', () => {
    openEdit(withFile)

    expect(screen.getByText('readings.csv')).toBeInTheDocument()
    expect(screen.getByText(/3 columns · 1,200 rows/)).toBeInTheDocument()
    expect(screen.getByText(/2026-01-01 to 2026-03-01/)).toBeInTheDocument()
  })

  it('says so when a connection saved before files were kept has none', () => {
    openEdit(saved({}))

    expect(
      screen.getByText('This CSV connection has no file yet'),
    ).toBeInTheDocument()
  })

  it('renames without a new file and leaves the stored one alone', async () => {
    h.update.mockResolvedValue({ data: withFile })
    openEdit(withFile)

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Replace' }),
    )

    await waitFor(() => expect(h.update).toHaveBeenCalled())
    expect(h.update).toHaveBeenCalledWith('src-1', {
      name: 'Lab import',
      workspaceId: null,
    })
    expect(h.replaceCsv).not.toHaveBeenCalled()
  })

  it('replaces the file when a new one is chosen', async () => {
    const replaced = saved({ columns: ['TI-1'] })
    h.update.mockResolvedValue({ data: withFile })
    h.replaceCsv.mockResolvedValue({ data: replaced })
    const onSave = openEdit(withFile)
    const file = csvFile('new.csv')
    await userEvent.upload(fileInput(), file)

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Replace' }),
    )

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(replaced))
    expect(h.replaceCsv).toHaveBeenCalledWith('src-1', {
      file,
      timestampColumn: undefined,
    })
  })

  it('cannot turn a CSV source into another kind', () => {
    openEdit(withFile)

    expect(screen.getByRole('button', { name: /PI \/ AVEVA/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /CSV Upload/ })).toBeEnabled()
  })
})
