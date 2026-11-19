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

const inAppSchedules = [
  {
    modelId: 'm1',
    model: {
      name: 'TS-101',
      workspaceId: 'ws1',
      workspace: { name: 'Plant A' },
    },
  },
  {
    modelId: 'm2',
    model: {
      name: 'TS-102',
      workspaceId: 'ws1',
      workspace: { name: 'Plant A' },
    },
  },
];

function build(
  opts: {
    alreadySent?: boolean;
    channels?: (typeof channel)[];
    snapshotDone?: boolean;
    workspace?: unknown;
    created?: number;
    events?: {
      modelId: string;
      kind: string;
      reason: string | null;
      createdAt: Date;
    }[];
  } = {},
) {
  const prisma = {
    workspace: {
      findFirst: jest.fn().mockResolvedValue(opts.workspace ?? null),
    },
    dailySummarySnapshot: {
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest
        .fn()
        .mockResolvedValue(opts.snapshotDone ? [{ workspaceId: 'ws1' }] : []),
      createMany: jest.fn().mockResolvedValue({ count: opts.created ?? 1 }),
    },
    activityEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    notificationChannel: {
      findMany: jest.fn().mockResolvedValue(opts.channels ?? [channel]),
    },
    notificationDelivery: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          opts.alreadySent ? [{ eventKey: 'daily:ch1:2026-11-11' }] : [],
        ),
    },
    inferenceSchedule: {
      // The channel path asks by focus models, the in-app path by
      // `enabled` + live workspace: answer each in its own shape.
      findMany: jest.fn((args: { where: { modelId?: unknown } }) =>
        Promise.resolve(
          args.where.modelId
            ? [{ modelId: 'm1', model: { name: 'TS-101' } }]
            : inAppSchedules,
        ),
      ),
    },
    notificationEvent: {
      findMany: jest.fn().mockResolvedValue(opts.events ?? []),
    },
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

  describe('in-app summary', () => {
    const at = new Date('2026-11-11T01:15:00Z'); // 08:15 Bangkok
    const alertEvent = {
      modelId: 'm1',
      kind: 'MONITORING_ALERT',
      reason: 'Input drift',
      createdAt: new Date('2026-11-10T20:00:00Z'),
    };

    it('writes a snapshot even with NO channel at all — the case it is for', async () => {
      const { service, prisma, outbox } = build({ channels: [] });
      await service.tick(at);
      expect(outbox.enqueueDaily).not.toHaveBeenCalled();
      const data = (
        firstArg(prisma.dailySummarySnapshot.createMany).data as Record<
          string,
          unknown
        >[]
      )[0];
      expect(data).toMatchObject({
        workspaceId: 'ws1',
        localDate: '2026-11-11',
        data: { workspaceName: 'Plant A', kpi: { watched: 2 } },
      });
    });

    it('a quiet day leaves a snapshot but NO bell row', async () => {
      const { service, prisma } = build();
      await service.tick(at);
      expect(prisma.dailySummarySnapshot.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.activityEvent.createMany).not.toHaveBeenCalled();
    });

    it('a day with an alert writes the bell row, once per workspace per day', async () => {
      const { service, prisma } = build({ events: [alertEvent] });
      await service.tick(at);
      const rows = firstArg(prisma.activityEvent.createMany).data as Record<
        string,
        unknown
      >[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        kind: 'DAILY_SUMMARY',
        audience: 'WORKSPACE',
        workspaceId: 'ws1',
        managersOnly: false,
        dedupeKey: 'daily:ws1:2026-11-11',
        payload: {
          workspaceName: 'Plant A',
          localDate: '2026-11-11',
          watched: 2,
          alerted: 1,
        },
      });
    });

    it('counts every model in the workspace, not a channel’s focus list', async () => {
      const { service, prisma } = build({ channels: [] });
      await service.tick(at);
      const where = firstArg(prisma.notificationEvent.findMany).where as {
        modelId: { in: string[] };
      };
      expect(where.modelId.in).toEqual(['m1', 'm2']);
    });

    it('skips a workspace whose snapshot already exists today', async () => {
      const { service, prisma } = build({ snapshotDone: true });
      await service.tick(at);
      expect(prisma.dailySummarySnapshot.createMany).not.toHaveBeenCalled();
      expect(prisma.activityEvent.createMany).not.toHaveBeenCalled();
    });

    it('loses the create race quietly: no snapshot written means no bell row either', async () => {
      const { service, prisma } = build({ created: 0, events: [alertEvent] });
      await service.tick(at);
      expect(prisma.activityEvent.createMany).not.toHaveBeenCalled();
    });

    it('only live workspaces with an enabled schedule are asked for', async () => {
      const { service, prisma } = build();
      await service.tick(at);
      const call = (
        prisma.inferenceSchedule.findMany.mock.calls as unknown[][]
      ).find((c) => !(c[0] as { where: { modelId?: unknown } }).where.modelId);
      expect((call?.[0] as { where: unknown }).where).toEqual({
        enabled: true,
        model: { workspace: { deletedAt: null } },
      });
    });

    it('a failing channel sweep does not stop the in-app one', async () => {
      const { service, prisma } = build();
      prisma.notificationChannel.findMany.mockRejectedValue(new Error('db'));
      await service.tick(at);
      expect(prisma.dailySummarySnapshot.createMany).toHaveBeenCalledTimes(1);
    });

    it('does nothing in-app before 08:00 either', async () => {
      const { service, prisma } = build();
      await service.tick(new Date('2026-11-11T00:30:00Z'));
      expect(prisma.inferenceSchedule.findMany).not.toHaveBeenCalled();
      expect(prisma.dailySummarySnapshot.createMany).not.toHaveBeenCalled();
    });
  });

  describe('sendTest', () => {
    const now = new Date('2026-11-11T07:15:00Z'); // 14:15 Bangkok
    const owner = { id: 'u1', role: 'USER' } as Auth.UserPayload;
    const admin = { id: 'a1', role: 'ADMIN' } as Auth.UserPayload;
    const ws = (role: 'OWNER' | 'STAFF' | 'VIEWER' | null, ownerId = 'x') => ({
      name: 'Plant A',
      ownerId,
      members: role ? [{ role }] : [],
    });

    it('writes today’s snapshot and a "Test" bell row even on a quiet day', async () => {
      const { service, prisma } = build({ workspace: ws(null, 'u1') });
      const res = await service.sendTest(owner, 'ws1', now);
      expect(res.data).toEqual({ date: '2026-11-11', alerted: 0 });
      expect(firstArg(prisma.dailySummarySnapshot.upsert)).toMatchObject({
        where: {
          workspaceId_localDate: {
            workspaceId: 'ws1',
            localDate: '2026-11-11',
          },
        },
      });
      const rows = firstArg(prisma.activityEvent.createMany).data as Record<
        string,
        unknown
      >[];
      expect(rows[0]).toMatchObject({
        kind: 'DAILY_SUMMARY',
        workspaceId: 'ws1',
        actorId: null,
        payload: { test: true, localDate: '2026-11-11', alerted: 0 },
      });
    });

    it('can be sent again: each test row has its own key', async () => {
      const { service, prisma } = build({ workspace: ws('STAFF') });
      await service.sendTest(owner, 'ws1', now);
      await service.sendTest(owner, 'ws1', new Date(now.getTime() + 1000));
      const keys = (
        prisma.activityEvent.createMany.mock.calls as unknown[][]
      ).map(
        (c) => (c[0] as { data: { dedupeKey: string }[] }).data[0].dedupeKey,
      );
      expect(new Set(keys).size).toBe(2);
    });

    it('a Viewer is refused (403), an outsider gets 404', async () => {
      const a = build({ workspace: ws('VIEWER') });
      await expect(a.service.sendTest(owner, 'ws1', now)).rejects.toMatchObject(
        {
          statusCode: 403,
        },
      );
      const b = build({ workspace: null });
      await expect(b.service.sendTest(owner, 'ws1', now)).rejects.toMatchObject(
        {
          statusCode: 404,
        },
      );
      expect(a.prisma.dailySummarySnapshot.upsert).not.toHaveBeenCalled();
    });

    it('an admin who is not a member may send', async () => {
      const { service } = build({ workspace: ws(null) });
      await expect(service.sendTest(admin, 'ws1', now)).resolves.toBeDefined();
    });

    it('a workspace with no running model is 409, nothing written', async () => {
      const { service, prisma } = build({ workspace: ws(null, 'u1') });
      prisma.inferenceSchedule.findMany.mockResolvedValue([]);
      await expect(service.sendTest(owner, 'ws1', now)).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(prisma.dailySummarySnapshot.upsert).not.toHaveBeenCalled();
      expect(prisma.activityEvent.createMany).not.toHaveBeenCalled();
    });
  });
});
