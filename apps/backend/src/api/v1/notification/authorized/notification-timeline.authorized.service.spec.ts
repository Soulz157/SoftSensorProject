import { handlingMocks } from '../core/notification-handling.test-helpers';
import { NotificationTimelineAuthorizedService } from './notification-timeline.authorized.service';

const user = {
  id: 'user-1',
  role: 'USER' as const,
  email: 'u@example.com',
  firstName: 'A',
  lastName: 'B',
  company: undefined,
};

const at = (iso: string) => new Date(iso);

function build(overrides: {
  events?: unknown[];
  state?: unknown;
  assertRead?: jest.Mock;
}) {
  const prisma = {
    model: {
      findUnique: jest.fn().mockResolvedValue({
        name: 'Quality B',
        workspaceId: 'ws-1',
        nodes: null,
      }),
    },
    ...handlingMocks(),
    notificationEvent: {
      findMany: jest.fn().mockResolvedValue(overrides.events ?? []),
    },
    modelAlertState: {
      findUnique: jest.fn().mockResolvedValue(overrides.state ?? null),
    },
  };
  const access = {
    assertRead:
      overrides.assertRead ?? jest.fn().mockResolvedValue({ id: 'm-1' }),
  };
  return {
    prisma,
    access,
    service: new NotificationTimelineAuthorizedService(
      prisma as never,
      access as never,
      { canManage: jest.fn().mockResolvedValue(false) } as never,
    ),
  };
}

describe('NotificationTimelineAuthorizedService', () => {
  it('checks monitoring read access before reading anything', async () => {
    const denied = jest.fn().mockRejectedValue(new Error('403'));
    const { service, prisma } = build({ assertRead: denied });
    await expect(service.getModelTimelineService('m-1', user)).rejects.toThrow(
      '403',
    );
    expect(prisma.notificationEvent.findMany).not.toHaveBeenCalled();
  });

  it('reads only this model, newest first', async () => {
    const { service, prisma } = build({});
    await service.getModelTimelineService('m-1', user);
    const [args] = prisma.notificationEvent.findMany.mock.calls[0] as [
      { where: unknown; orderBy: unknown },
    ];
    expect(args.where).toEqual({ modelId: 'm-1' });
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('builds episodes with headline and stored evidence', async () => {
    const evidence = {
      worstColumn: 'Flow-10',
      maxOutOfRangePct: 1,
      sdRatio: 2.5,
      warnSd: 2,
      criticalSd: 3,
      frozenColumns: [],
    };
    const { service } = build({
      events: [
        {
          id: 'e2',
          kind: 'MONITORING_RECOVERED',
          severity: 'INFO',
          fromStatus: 'warning',
          toStatus: 'normal',
          reason: null,
          createdAt: at('2026-11-03T05:00:00Z'),
          payload: {},
        },
        {
          id: 'e1',
          kind: 'MONITORING_WARNING',
          severity: 'WARNING',
          fromStatus: 'normal',
          toStatus: 'warning',
          reason: 'RESIDUAL_SD_WARN',
          createdAt: at('2026-11-03T01:00:00Z'),
          payload: { title: 'old', evidence },
        },
      ],
    });
    const res = await service.getModelTimelineService('m-1', user);
    expect(res.data.entries).toHaveLength(1);
    const [e] = res.data.entries;
    expect(e.headline).toBe('Quality B needs attention');
    expect(e.open).toBe(false);
    expect(e.evidence?.sdRatio).toBe(2.5);
    expect(e.diagnosis?.diagnosis).toBe('model-degraded');
    expect(res.data.truncated).toBe(false);
  });

  it('the now card says what is wrong and what to do', async () => {
    const { service } = build({
      state: {
        status: 'WARN',
        reason: 'DRIFT_WARN',
        frozenColumns: [],
        metrics: {
          worstColumn: 'Analyzer-4',
          maxOutOfRangePct: 12,
          sdRatio: 1,
          warnSd: 2,
          criticalSd: 3,
          statusWord: 'warning',
          statusSince: '2026-11-03T00:00:00.000Z',
        },
        updatedAt: at('2026-11-04T00:00:00Z'),
      },
    });
    const { now } = (await service.getModelTimelineService('m-1', user)).data;
    expect(now?.statusWord).toBe('warning');
    expect(now?.since).toBe('2026-11-03T00:00:00.000Z');
    expect(now?.playbook?.category).toBe('operating-range');
    expect(now?.playbook?.action).toBeTruthy();
    expect(now?.diagnosis?.diagnosis).toBe('extrapolating');
  });

  it('a healthy model has a now card with no playbook', async () => {
    const { service } = build({
      state: {
        status: 'OK',
        reason: null,
        frozenColumns: [],
        metrics: { statusWord: 'normal' },
        updatedAt: at('2026-11-04T00:00:00Z'),
      },
    });
    const { now } = (await service.getModelTimelineService('m-1', user)).data;
    expect(now?.statusWord).toBeNull();
    expect(now?.playbook).toBeNull();
  });

  it('a model with no inference window gets no "healthy" verdict from stale numbers', async () => {
    // The real ModelAlertState row shape: ALERT/STALE, an old sdRatio.
    const { service } = build({
      state: {
        status: 'ALERT',
        reason: 'STALE',
        frozenColumns: [],
        metrics: {
          warnSd: 2,
          sdRatio: 0.7063369283846666,
          criticalSd: 3,
          statusWord: 'alert',
          statusSince: '2026-11-10T04:14:56.602Z',
          worstColumn: null,
          maxOutOfRangePct: null,
        },
        updatedAt: at('2026-11-10T05:00:00Z'),
      },
    });
    const { now } = (await service.getModelTimelineService('m-1', user)).data;
    expect(now?.playbook?.category).toBe('not-running');
    expect(now?.diagnosis).toBeNull();
  });

  it('closes an open episode once the live state is no longer a problem', async () => {
    const { service } = build({
      events: [
        {
          id: 'e1',
          kind: 'MONITORING_ALERT',
          severity: 'CRITICAL',
          fromStatus: 'normal',
          toStatus: 'alert',
          reason: 'STALE',
          createdAt: at('2026-11-10T04:14:00Z'),
          payload: {},
        },
      ],
      state: {
        status: 'OFF',
        reason: null,
        frozenColumns: [],
        metrics: { statusWord: 'offline' },
        updatedAt: at('2026-11-10T05:00:00Z'),
      },
    });
    const { entries } = (await service.getModelTimelineService('m-1', user))
      .data;
    expect(entries[0]?.open).toBe(false);
  });

  it('an offline model reads as not running, with no diagnosis', async () => {
    const { service } = build({
      state: {
        status: 'OFF',
        reason: null,
        frozenColumns: [],
        metrics: {
          statusWord: 'offline',
          sdRatio: 5,
          warnSd: 2,
          criticalSd: 3,
        },
        updatedAt: at('2026-11-04T00:00:00Z'),
      },
    });
    const { now } = (await service.getModelTimelineService('m-1', user)).data;
    expect(now?.playbook?.category).toBe('not-running');
    expect(now?.diagnosis).toBeNull();
  });
});
