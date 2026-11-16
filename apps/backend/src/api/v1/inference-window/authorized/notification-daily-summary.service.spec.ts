import { NotificationDailySummaryService } from './notification-daily-summary.service';

jest.mock('@/config/env.config', () => ({
  env: {
    NOTIFY_DAILY_SUMMARY_HOUR: 8,
    INPUT_DRIFT_OUT_OF_RANGE_WARN_PCT: 5,
    INPUT_DRIFT_OUT_OF_RANGE_CRITICAL_PCT: 20,
    CLIENT_APP_URL: 'http://localhost:3000',
  },
}));

/** The first argument of a mock's first call, typed for assertions. */
const firstArg = (fn: jest.Mock): Record<string, unknown> =>
  (fn.mock.calls as unknown[][])[0][0] as Record<string, unknown>;

const channel = {
  id: 'ch1',
  workspaceId: 'ws1',
  focusModelIds: ['m1'],
  workspace: { name: 'Plant A' },
};

function build(opts: { alreadySent?: boolean } = {}) {
  const prisma = {
    notificationChannel: { findMany: jest.fn().mockResolvedValue([channel]) },
    notificationDelivery: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          opts.alreadySent ? [{ eventKey: 'daily:ch1:2026-11-11' }] : [],
        ),
    },
    inferenceSchedule: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ modelId: 'm1', model: { name: 'TS-101' } }]),
    },
    notificationEvent: { findMany: jest.fn().mockResolvedValue([]) },
    modelAlertState: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const outbox = { enqueueDaily: jest.fn().mockResolvedValue(undefined) };
  const service = new NotificationDailySummaryService(
    prisma as never,
    outbox as never,
  );
  return { service, prisma, outbox };
}

describe('NotificationDailySummaryService.tick', () => {
  it('does nothing before 08:00 plant time', async () => {
    const { service, prisma, outbox } = build();
    await service.tick(new Date('2026-11-11T00:30:00Z')); // 07:30 Bangkok
    expect(prisma.notificationChannel.findMany).not.toHaveBeenCalled();
    expect(outbox.enqueueDaily).not.toHaveBeenCalled();
  });

  it('enqueues one summary per subscribed channel, keyed by the plant-local date', async () => {
    const { service, prisma, outbox } = build();
    await service.tick(new Date('2026-11-11T01:15:00Z')); // 08:15 Bangkok
    const where = firstArg(prisma.notificationChannel.findMany).where;
    expect(where).toEqual({
      enabled: true,
      events: { has: 'DAILY_SUMMARY' },
    });
    expect(outbox.enqueueDaily).toHaveBeenCalledTimes(1);
    expect(firstArg(outbox.enqueueDaily)).toMatchObject({
      channelId: 'ch1',
      workspaceId: 'ws1',
      localDate: '2026-11-11',
      daily: { kpi: { watched: 1, alerted: 0 } },
    });
  });

  it('skips a channel already sent today', async () => {
    const { service, outbox } = build({ alreadySent: true });
    await service.tick(new Date('2026-11-11T05:00:00Z'));
    expect(outbox.enqueueDaily).not.toHaveBeenCalled();
  });

  it('uses the Bangkok date, not the UTC one, just after local midnight', async () => {
    const { service, outbox } = build();
    // 2026-11-11 17:30 UTC = 2026-11-12 00:30 Bangkok: before 08:00, so nothing.
    await service.tick(new Date('2026-11-11T17:30:00Z'));
    expect(outbox.enqueueDaily).not.toHaveBeenCalled();
    // 2026-11-12 02:00 UTC = 09:00 Bangkok on the 12th.
    await service.tick(new Date('2026-11-12T02:00:00Z'));
    expect(firstArg(outbox.enqueueDaily).localDate).toBe('2026-11-12');
  });
});
