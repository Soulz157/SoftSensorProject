import { DailySummaryAuthorizedService } from './daily-summary.authorized.service';

const member = { id: 'u1', role: 'USER' } as Auth.UserPayload;
const admin = { id: 'a1', role: 'ADMIN' } as Auth.UserPayload;

const row = (modelId: string, over: Record<string, unknown> = {}) => ({
  modelId,
  model: `Model ${modelId}`,
  worst: 'warning',
  alerts: 1,
  now: 'warning',
  reason: 'r',
  lastAlertAt: '2026-11-10T00:00:00.000Z',
  worstInput: null,
  outOfRangePct: null,
  outOfRangeBand: null,
  sdRatio: null,
  sdBand: null,
  ...over,
});
const data = (name: string, rows: unknown[], watched = 5) => ({
  workspaceName: name,
  windowStart: '',
  windowEnd: '',
  kpi: {
    watched,
    alerted: rows.length,
    stillOpen: 0,
    recovered: 0,
    reachedCritical: 0,
  },
  rows,
  legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
});

/** What the service passes to `dailySummarySnapshot.findMany`. */
interface SnapshotFind {
  where: {
    workspaceId: string | { in: string[] };
    localDate?: { gte: string; lte: string };
  };
  distinct?: string[];
}

/** The `where` of a mock's first call. */
const firstWhere = (fn: jest.Mock): unknown =>
  (fn.mock.calls as [{ where: unknown }][])[0]?.[0].where;

interface Snap {
  workspaceId: string;
  localDate: string;
  data: unknown;
}

/** A Prisma double answering the snapshot reads from `snaps`, by filter. */
function build(
  opts: {
    snaps?: Snap[];
    canRead?: boolean;
    workspaces?: { id: string; name: string }[];
  } = {},
) {
  const snaps = opts.snaps ?? [];
  const inWs = (where: SnapshotFind['where'], s: Snap) =>
    typeof where.workspaceId === 'string'
      ? s.workspaceId === where.workspaceId
      : where.workspaceId.in.includes(s.workspaceId);
  const prisma = {
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.canRead === false ? null : { id: 'ws1' }),
      findMany: jest.fn().mockResolvedValue(
        opts.workspaces ?? [
          { id: 'ws1', name: 'Alpha' },
          { id: 'ws2', name: 'Beta' },
        ],
      ),
    },
    dailySummarySnapshot: {
      findMany: jest.fn(({ where }: SnapshotFind) => {
        let list = snaps.filter((s) => inWs(where, s));
        const range = where.localDate;
        if (range) {
          list = list.filter(
            (s) => s.localDate >= range.gte && s.localDate <= range.lte,
          );
          return Promise.resolve(
            [...list].sort((a, b) => a.localDate.localeCompare(b.localDate)),
          );
        }
        const dates = [...new Set(list.map((s) => s.localDate))]
          .sort()
          .reverse();
        return Promise.resolve(dates.map((localDate) => ({ localDate })));
      }),
    },
  };
  return {
    service: new DailySummaryAuthorizedService(prisma as never),
    prisma,
  };
}

const SNAPS: Snap[] = [
  {
    workspaceId: 'ws1',
    localDate: '2026-11-16',
    data: data('Alpha', [row('a', { alerts: 2 })]),
  },
  {
    workspaceId: 'ws1',
    localDate: '2026-11-17',
    data: data('Alpha', [
      row('a', {
        worst: 'alert',
        now: 'alert',
        lastAlertAt: '2026-11-17T00:00:00.000Z',
      }),
      row('b'),
    ]),
  },
  {
    workspaceId: 'ws1',
    localDate: '2026-10-30',
    data: data('Alpha', [row('c')]),
  },
  { workspaceId: 'ws2', localDate: '2026-11-17', data: data('Beta', []) },
];

describe('DailySummaryAuthorizedService.getService (a workspace’s Summary)', () => {
  it('a day, as before: the snapshot itself, plus the same figures as rows', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.getService(member, 'ws1', { date: '2026-11-17' });
    expect(res.data).toMatchObject({
      period: 'day',
      date: '2026-11-17',
      dates: ['2026-11-17', '2026-11-16', '2026-10-30'],
      kpi: { alerted: 2, stillOpen: 2 },
    });
    expect(res.data.summary).toBeTruthy();
    expect(res.data.rows.map((r) => r.modelId)).toEqual(['a', 'b']);
  });

  it('no anchor on a day opens the latest day with data', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.getService(member, 'ws1', {});
    expect(res.data.range.from).toBe('2026-11-17');
  });

  it('a week merges its days per model, with a trend per day', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.getService(member, 'ws1', {
      period: 'week',
      anchor: '2026-11-17',
    });
    expect(res.data.range).toMatchObject({
      from: '2026-11-16',
      to: '2026-11-22',
    });
    const a = res.data.rows.find((r) => r.modelId === 'a')!;
    expect(a).toMatchObject({ alerts: 3, daysAlerted: 2, worst: 'alert' });
    expect(a.trend).toEqual([2, 1, 0, 0, 0, 0, 0]);
    expect(res.data.chart).toHaveLength(7);
    expect(res.data.summary).toBeNull();
  });

  it('a month reads only its own dates from the database', async () => {
    const { service, prisma } = build({ snaps: SNAPS });
    await service.getService(member, 'ws1', {
      period: 'month',
      anchor: '2026-11-05',
    });
    const rangeCall = prisma.dailySummarySnapshot.findMany.mock.calls
      .map(([arg]) => arg)
      .find((arg) => arg.where.localDate);
    expect(rangeCall?.where).toEqual({
      workspaceId: 'ws1',
      localDate: { gte: '2026-11-01', lte: '2026-11-30' },
    });
  });

  it('filters by status, name and chosen models; offers every model seen for the filter', async () => {
    const { service } = build({ snaps: SNAPS });
    const q = { period: 'week' as const, anchor: '2026-11-17' };
    const critical = await service.getService(member, 'ws1', {
      ...q,
      status: 'critical',
    });
    expect(critical.data.rows.map((r) => r.modelId)).toEqual(['a']);
    const picked = await service.getService(member, 'ws1', {
      ...q,
      modelIds: ['b'],
    });
    expect(picked.data.rows.map((r) => r.modelId)).toEqual(['b']);
    expect(picked.data.models.map((m) => m.id)).toEqual(['a', 'b']);
    const named = await service.getService(member, 'ws1', {
      ...q,
      q: 'model b',
    });
    expect(named.data.totalRows).toBe(1);
  });

  it('a stranger gets 404 and no snapshot is read; a bad date is 400 first', async () => {
    const out = build({ canRead: false });
    await expect(
      out.service.getService(member, 'ws1', {}),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(out.prisma.dailySummarySnapshot.findMany).not.toHaveBeenCalled();
    const bad = build();
    await expect(
      bad.service.getService(member, 'ws1', { date: '2026-02-31' }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(bad.prisma.workspace.findFirst).not.toHaveBeenCalled();
  });

  it('members are checked by ownership or membership; an admin by neither', async () => {
    const a = build();
    await a.service.getService(member, 'ws1', {});
    expect(firstWhere(a.prisma.workspace.findFirst)).toEqual({
      id: 'ws1',
      deletedAt: null,
      OR: [{ ownerId: 'u1' }, { members: { some: { userId: 'u1' } } }],
    });
    const b = build();
    await b.service.getService(admin, 'ws1', {});
    expect(firstWhere(b.prisma.workspace.findFirst)).toEqual({
      id: 'ws1',
      deletedAt: null,
    });
  });
});

describe('DailySummaryAuthorizedService.listService (the global page)', () => {
  it('sums the workspaces; lists the ones that alerted (still-open first) and the quiet ones apart', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.listService(member, {
      period: 'week',
      anchor: '2026-11-17',
    });
    expect(res.data.kpi.alerted).toBe(2);
    expect(res.data.workspaces.map((w) => w.workspaceName)).toEqual(['Alpha']);
    expect(res.data.quiet.map((w) => w.workspaceName)).toEqual(['Beta']);
    expect(res.data.workspaceOptions.map((w) => w.name)).toEqual([
      'Alpha',
      'Beta',
    ]);
  });

  it('only the workspaces picked in the filter', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.listService(member, {
      period: 'week',
      anchor: '2026-11-17',
      workspaceIds: ['ws2'],
    });
    expect(res.data.workspaces).toEqual([]);
    expect(res.data.quiet.map((w) => w.workspaceId)).toEqual(['ws2']);
  });

  it('a day keeps the old per-workspace snapshots', async () => {
    const { service } = build({ snaps: SNAPS });
    const res = await service.listService(member, { date: '2026-11-17' });
    expect(res.data.summaries.map((s) => s.workspaceName)).toEqual([
      'Alpha',
      'Beta',
    ]);
  });

  it('reads only the reader’s own workspaces; an admin every live one', async () => {
    const a = build();
    await a.service.listService(member, {});
    expect(firstWhere(a.prisma.workspace.findMany)).toEqual({
      deletedAt: null,
      OR: [{ ownerId: 'u1' }, { members: { some: { userId: 'u1' } } }],
    });
    const b = build();
    await b.service.listService(admin, {});
    expect(firstWhere(b.prisma.workspace.findMany)).toEqual({
      deletedAt: null,
    });
  });

  it('no workspaces: empty, and no snapshot read', async () => {
    const { service, prisma } = build({ workspaces: [] });
    const res = await service.listService(member, {});
    expect(res.data.workspaces).toEqual([]);
    expect(prisma.dailySummarySnapshot.findMany).not.toHaveBeenCalled();
  });

  it('a workspace with many alerting models shows ten and says how many more', async () => {
    const many = Array.from({ length: 13 }, (_, i) => row(`m${i}`));
    const { service } = build({
      snaps: [
        {
          workspaceId: 'ws1',
          localDate: '2026-11-17',
          data: data('Alpha', many),
        },
      ],
    });
    const res = await service.listService(member, { date: '2026-11-17' });
    expect(res.data.workspaces[0]).toMatchObject({
      totalRows: 13,
      moreRows: 3,
    });
    expect(res.data.workspaces[0].rows).toHaveLength(10);
  });
});
