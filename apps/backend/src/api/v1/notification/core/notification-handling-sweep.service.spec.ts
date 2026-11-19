import { NotificationHandlingSweepService } from './notification-handling-sweep.service';

const now = new Date('2026-11-16T12:00:00.000Z');
const endsAt = new Date('2026-11-16T11:00:00.000Z');

function build(opts: { claimed?: number; word?: string; reason?: string }) {
  const prisma = {
    modelHealthShelve: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 's-1',
          modelId: 'm-1',
          scope: 'CATEGORY',
          category: 'lab-mismatch',
          endsAt,
        },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: opts.claimed ?? 1 }),
    },
    plantMaintenanceWindow: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    model: { findMany: jest.fn().mockResolvedValue([]) },
    modelAlertState: {
      findUnique: jest.fn().mockResolvedValue({
        status: 'ALERT',
        reason: opts.reason ?? 'RESIDUAL_SD_CRITICAL',
        metrics: { statusWord: opts.word ?? 'alert' },
        model: { name: 'Quality B', workspace: { id: 'ws-1', name: 'W' } },
      }),
    },
  };
  const outbox = { enqueueDiscrete: jest.fn().mockResolvedValue(undefined) };
  return {
    prisma,
    outbox,
    svc: new NotificationHandlingSweepService(prisma as never, outbox as never),
  };
}

describe('NotificationHandlingSweepService (MODEL-HEALTH-V2)', () => {
  it('ends an expired shelve and alerts once when the problem is still there', async () => {
    const { svc, prisma, outbox } = build({});
    await svc.tick(now);
    expect(prisma.modelHealthShelve.updateMany).toHaveBeenCalledWith({
      where: { id: 's-1', endedAt: null },
      data: { endedAt: endsAt, endReason: 'expired' },
    });
    const [params] = outbox.enqueueDiscrete.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(params).toMatchObject({
      event: 'SHELVE_ENDED',
      channelEvent: 'MONITORING_ALERT',
      severity: 'CRITICAL',
      title: 'Quality B: Shelve ended, still critical',
      eventKeySeed: 'shelve:s-1',
    });
  });

  it('says nothing when the model has recovered', async () => {
    const { svc, outbox } = build({ word: 'normal' });
    await svc.tick(now);
    expect(outbox.enqueueDiscrete).not.toHaveBeenCalled();
  });

  it('says nothing about a different problem than the one shelved', async () => {
    const { svc, outbox } = build({ reason: 'SENSOR_FROZEN', word: 'frozen' });
    await svc.tick(now);
    expect(outbox.enqueueDiscrete).not.toHaveBeenCalled();
  });

  it('a second instance that lost the claim sends nothing', async () => {
    const { svc, outbox } = build({ claimed: 0 });
    await svc.tick(now);
    expect(outbox.enqueueDiscrete).not.toHaveBeenCalled();
  });
});
