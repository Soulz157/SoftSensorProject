import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ModelImportsPageClient } from '../model-imports-page'
import { modelImportAdminService } from '@/services/model-import-admin'
import type { UploadedModelRow } from '@/services/model-import-admin'

/**
 * MODEL-IMPORT-005. The admin screen decides whether an uploaded file may run.
 * Approving is one click on a row that shows who uploaded what; withdrawing an
 * approval stops a live model, so it asks first.
 */

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated' }),
}))
vi.mock('@/services/model-import-admin', () => ({
  modelImportAdminService: {
    list: vi.fn(),
    approve: vi.fn(),
    revoke: vi.fn(),
  },
}))

const svc = vi.mocked(modelImportAdminService)

const WAITING: UploadedModelRow = {
  id: 'imp-1',
  fileName: 'boiler.joblib',
  sizeBytes: 2048,
  checksum: 'abcdef0123456789'.repeat(4),
  status: 'VALID',
  validation: { modelClass: 'Pipeline', rowsScored: 1200 },
  uploadedBy: 'Ada Lovelace',
  uploadedAt: '2026-11-24T08:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
  draft: {
    id: 'd-1',
    name: 'Boiler',
    workspace: { id: 'w-1', name: 'Plant A' },
  },
}
const APPROVED: UploadedModelRow = {
  ...WAITING,
  id: 'imp-2',
  fileName: 'kiln.pkl',
  approvedBy: 'Grace Hopper',
  approvedAt: '2026-11-24T09:00:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  svc.list.mockResolvedValue({ data: [WAITING] } as never)
  svc.approve.mockResolvedValue({ data: {} } as never)
  svc.revoke.mockResolvedValue({ data: {} } as never)
})

describe('ModelImportsPageClient', () => {
  it('asks for what is waiting by default and shows who uploaded what', async () => {
    render(<ModelImportsPageClient />)

    expect(await screen.findByText('boiler.joblib')).toBeInTheDocument()
    expect(svc.list).toHaveBeenCalledWith('pending')
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.getByText('Plant A')).toBeInTheDocument()
    expect(screen.getByText('Pipeline · 1,200 rows scored')).toBeInTheDocument()
    expect(screen.getByText(/abcdef012345/)).toBeInTheDocument()
  })

  it('approves a waiting file and then re-reads the list', async () => {
    render(<ModelImportsPageClient />)
    await screen.findByText('boiler.joblib')
    svc.list.mockResolvedValue({ data: [] } as never)

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))

    expect(svc.approve).toHaveBeenCalledWith('imp-1')
    await waitFor(() => expect(svc.list).toHaveBeenCalledTimes(2))
    expect(
      await screen.findByText('No uploaded model is waiting for a decision.'),
    ).toBeInTheDocument()
  })

  it('shows the server reason when a decision is refused, and leaves the row', async () => {
    svc.approve.mockRejectedValue(
      new Error('Only a file that passed the sandbox check can be approved.'),
    )
    render(<ModelImportsPageClient />)
    await screen.findByText('boiler.joblib')

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only a file that passed the sandbox check can be approved.',
    )
    expect(screen.getByText('boiler.joblib')).toBeInTheDocument()
  })

  it('asks before withdrawing an approval, and does nothing if kept', async () => {
    svc.list.mockResolvedValue({ data: [APPROVED] } as never)
    render(<ModelImportsPageClient />)
    await screen.findByText('kiln.pkl')

    await userEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/will stop being served/)
    expect(svc.revoke).not.toHaveBeenCalled()

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Keep approval' }),
    )
    expect(svc.revoke).not.toHaveBeenCalled()
  })

  it('withdraws once confirmed', async () => {
    svc.list.mockResolvedValue({ data: [APPROVED] } as never)
    render(<ModelImportsPageClient />)
    await screen.findByText('kiln.pkl')

    await userEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw approval' }),
    )

    expect(svc.revoke).toHaveBeenCalledWith('imp-2')
  })

  it('shows who approved an approved file', async () => {
    svc.list.mockResolvedValue({ data: [APPROVED] } as never)
    render(<ModelImportsPageClient />)

    expect(await screen.findByText(/Grace Hopper/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('offers no decision on a file the check refused', async () => {
    svc.list.mockResolvedValue({
      data: [
        {
          ...WAITING,
          status: 'INVALID',
          validation: { reason: 'This is not a Pipeline.' },
        },
      ],
    } as never)
    render(<ModelImportsPageClient />)

    expect(
      await screen.findByText('This is not a Pipeline.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Refused by check')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('switching the tab asks the server for that view', async () => {
    render(<ModelImportsPageClient />)
    await screen.findByText('boiler.joblib')

    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }))

    await waitFor(() => expect(svc.list).toHaveBeenCalledWith('approved'))
  })

  it('says so, with a retry, when the list cannot be loaded', async () => {
    svc.list.mockRejectedValueOnce(new Error('Forbidden'))
    render(<ModelImportsPageClient />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden')

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('boiler.joblib')).toBeInTheDocument()
  })
})
