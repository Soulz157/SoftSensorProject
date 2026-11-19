import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  HealthHandling,
  HealthTimeline,
  HealthTimelineEntry,
} from '@/lib/model-health-timeline'
import { ModelHealthSection } from '../model-health-section'

const h = vi.hoisted(() => ({
  timeline: null as unknown,
  reload: vi.fn(),
  acknowledge: vi.fn(),
  shelve: vi.fn(),
  addHealthNote: vi.fn(),
}))

vi.mock('@/hooks/model/use-model-health-timeline', () => ({
  useModelHealthTimeline: () => ({
    timeline: h.timeline,
    loading: false,
    error: null,
    reload: h.reload,
  }),
}))

vi.mock('@/services/notification', () => ({
  notificationFeedService: {
    acknowledge: h.acknowledge,
    shelve: h.shelve,
    unshelve: vi.fn(),
    addHealthNote: h.addHealthNote,
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const episode: HealthTimelineEntry = {
  id: 'ep-1',
  type: 'episode',
  kind: 'MONITORING_ALERT',
  category: 'lab-mismatch',
  severity: 'CRITICAL',
  startedAt: '2026-11-03T01:00:00.000Z',
  lastAt: '2026-11-03T05:00:00.000Z',
  open: true,
  occurrences: 1,
  headline: 'Quality B is critical',
  hint: null,
  statusPath: ['normal', 'warning', 'alert'],
  reasons: ['RESIDUAL_SD_CRITICAL'],
  playbook: {
    category: 'lab-mismatch',
    trust: 'unreliable',
    action: 'Check the latest lab sample is valid first.',
    owner: 'Model owner',
  },
  evidence: {
    worstColumn: 'Flow-10',
    maxOutOfRangePct: 1,
    sdRatio: 3.4,
    warnSd: 2,
    criticalSd: 3,
    frozenColumns: [],
  },
  diagnosis: {
    diagnosis: 'model-degraded',
    summary: 'Inputs are within the training range, but the residual is high.',
    outOfRangeBand: 'ok',
    residualBand: 'crit',
  },
  episodeIds: ['ep-1'],
  ack: null,
  notes: [],
  shelves: [],
}

const activity: HealthTimelineEntry = {
  ...episode,
  id: 'act-1',
  type: 'event',
  kind: 'MODEL_STARTED',
  category: 'activity',
  severity: 'INFO',
  open: false,
  headline: 'Quality B is now running',
  statusPath: [],
  reasons: [],
  playbook: { category: 'activity', trust: 'ok', action: null, owner: null },
  evidence: null,
  diagnosis: null,
  episodeIds: [],
}

const NONE: HealthHandling = { ack: null, shelve: null, maintenance: null }

function timeline(over: Partial<HealthTimeline> = {}): HealthTimeline {
  return {
    now: {
      statusWord: 'alert',
      since: '2026-11-03T01:00:00.000Z',
      reason: 'RESIDUAL_SD_CRITICAL',
      playbook: episode.playbook,
      evidence: episode.evidence,
      diagnosis: episode.diagnosis,
      checkedAt: '2026-11-05T01:00:00.000Z',
    },
    entries: [activity, episode],
    truncated: false,
    canManage: true,
    openEpisodeId: 'ep-1',
    handling: NONE,
    ...over,
  }
}

const renderIt = () =>
  render(
    <ModelHealthSection
      modelId="m-1"
      modelName="Quality B"
      onShowOnChart={() => {}}
    />,
  )

describe('ModelHealthSection', () => {
  beforeEach(() => {
    h.acknowledge.mockReset().mockResolvedValue({})
    h.shelve.mockReset().mockResolvedValue({})
    h.addHealthNote.mockReset().mockResolvedValue({})
    h.reload.mockReset()
  })

  it('says what is wrong now, whether to trust the value, and what to do', () => {
    h.timeline = timeline()
    renderIt()
    const card = screen.getByRole('status')
    expect(card.textContent).toContain('Not matching lab')
    expect(card.textContent).toContain('for 2 d')
    expect(card.textContent).toContain('Model has drifted')
    expect(card.textContent).toContain('Do not rely on the value')
    expect(card.textContent).toContain('usually Model owner')
    expect(card.textContent).toContain('Unacknowledged')
  })

  it('lists problems by default and activity on request', async () => {
    h.timeline = timeline()
    renderIt()
    expect(screen.getByText('Quality B is critical')).toBeTruthy()
    expect(screen.queryByText('Quality B is now running')).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: 'Activity' }))
    expect(screen.getByText('Quality B is now running')).toBeTruthy()
  })

  it('shows two rows, then the rest behind Show more', async () => {
    const more = [1, 2, 3].map(i => ({
      ...episode,
      id: `ep-${i + 1}`,
      open: false,
      headline: `Older alert ${i}`,
      episodeIds: [`ep-${i + 1}`],
    }))
    h.timeline = timeline({ entries: [episode, ...more] })
    renderIt()
    expect(screen.queryByText('Older alert 2')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Show more (2)' }))
    expect(screen.getByText('Older alert 3')).toBeTruthy()
  })

  it('acknowledges and refreshes', async () => {
    h.timeline = timeline()
    renderIt()
    await userEvent.click(screen.getByRole('button', { name: /Acknowledge/ }))
    expect(h.acknowledge).toHaveBeenCalledWith('m-1')
    expect(h.reload).toHaveBeenCalled()
  })

  it('an acknowledged alert names the owner and offers Shelve only', () => {
    h.timeline = timeline({
      handling: {
        ...NONE,
        ack: { by: 'N. Engineer', at: '2026-11-04T08:00:00.000Z' },
      },
    })
    renderIt()
    const card = screen.getByRole('status')
    expect(card.textContent).toContain('Acknowledged by N. Engineer')
    expect(screen.queryByRole('button', { name: /^Acknowledge$/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Shelve/ })).toBeTruthy()
  })

  it('someone who cannot manage the model sees no actions', () => {
    h.timeline = timeline({ canManage: false })
    renderIt()
    expect(screen.queryByRole('button', { name: /Acknowledge/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Shelve/ })).toBeNull()
    expect(
      screen.getByText(/Only people who can manage this model/),
    ).toBeTruthy()
  })

  it('plant maintenance shows the banner and hides the actions', () => {
    h.timeline = timeline({
      handling: {
        ...NONE,
        maintenance: {
          by: 'N. Engineer',
          until: '2026-11-25T06:00:00.000Z',
          reason: 'Turnaround',
        },
      },
    })
    renderIt()
    expect(screen.getByText(/Plant planned shutdown/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Acknowledge/ })).toBeNull()
  })

  it('shelving needs a reason, then sends the chosen duration and scope', async () => {
    h.timeline = timeline()
    renderIt()
    await userEvent.click(screen.getByRole('button', { name: /Shelve…/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Shelve' }))
    expect(screen.getByText(/Add a reason/)).toBeTruthy()
    expect(h.shelve).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '24 h' }))
    await userEvent.type(
      screen.getByLabelText('Reason (required)'),
      'Lab results delayed',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Shelve' }))
    expect(h.shelve).toHaveBeenCalledWith('m-1', {
      duration: '24h',
      reason: 'Lab results delayed',
      scope: 'CATEGORY',
    })
  })

  it('adds a note to the episode it is written on', async () => {
    h.timeline = timeline()
    renderIt()
    await userEvent.click(screen.getByText('Quality B is critical'))
    await userEvent.type(
      screen.getByLabelText(/What we did/),
      'Lab sample was valid.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }))
    expect(h.addHealthNote).toHaveBeenCalledWith(
      'm-1',
      'Lab sample was valid.',
      'ep-1',
    )
  })

  it('a healthy model reads as working normally', () => {
    h.timeline = timeline({
      now: {
        statusWord: null,
        since: null,
        reason: null,
        playbook: null,
        evidence: null,
        diagnosis: null,
        checkedAt: '2026-11-05T01:00:00.000Z',
      },
      entries: [],
    })
    renderIt()
    expect(screen.getByText('Working normally')).toBeTruthy()
    expect(
      screen.getByText('No problems recorded for this model.'),
    ).toBeTruthy()
  })
})

describe('ModelHealthSection — nothing to act on', () => {
  it('hides Acknowledge and Shelve when no open episode was recorded', () => {
    h.timeline = timeline({ openEpisodeId: null })
    renderIt()
    expect(screen.queryByRole('button', { name: /Acknowledge/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Shelve/ })).toBeNull()
  })
})
