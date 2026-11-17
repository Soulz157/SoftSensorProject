import { DailySummaryAuthorizedService } from './daily-summary.authorized.service';

const member = { id: 'u1', role: 'USER' } as Auth.UserPayload;
const admin = { id: 'a1', role: 'ADMIN' } as Auth.UserPayload;

function build(opts: { workspace?: boolean; dates?: string[] } = {}) {
  const dates = opts.dates ?? ['2026-11-11', '2026-11-10'];
  const prisma = {
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.workspace === false ? null : { id: 'ws1' }),
    },
    dailySummarySnapshot: {
      findMany: jest
        .fn()
        .mockResolvedValue(dates.map((localDate) => ({ localDate }))),
      findUnique: jest.fn(
        (args: { where: { workspaceId_localDate: { localDate: string } } }) =>
          Promise.resolve(
            dates.includes(args.where.workspaceId_localDate.localDate)
              ? {
                  localDate: args.where.workspaceId_localDate.localDate,
                  data: { kpi: { alerted: 2 } },
                }
              : null,
          ),
      ),
    },
  };
  return {
    service: new DailySummaryAuthorizedService(prisma as never),
    prisma,
  };
}

describe('DailySummaryAuthorizedService', () => {
  it('returns the latest day when no date is asked for, plus every date for the stepper', async () => {
    const { service } = build();
    const res = await service.getService(member, 'ws1', undefined);
    expect(res.data).toEqual({
      dates: ['2026-11-11', '2026-11-10'],
      date: '2026-11-11',
      summary: { kpi: { alerted: 2 } },
    });
  });

  it('returns the asked-for day', async () => {
    const { service } = build();
    const res = await service.getService(member, 'ws1', '2026-11-10');
    expect(res.data.date).toBe('2026-11-10');
  });

  it('a day with no snapshot is summary null, not an error', async () => {
    const { service } = build();
    const res = await service.getService(member, 'ws1', '2026-01-01');
    expect(res.data).toMatchObject({ date: '2026-01-01', summary: null });
  });

  it('a workspace with no summaries yet is empty, not an error', async () => {
    const { service } = build({ dates: [] });
    const res = await service.getService(member, 'ws1', undefined);
    expect(res.data).toEqual({ dates: [], date: null, summary: null });
  });

  it('a non-member gets 404, never a hint the workspace exists', async () => {
    const { service, prisma } = build({ workspace: false });
    await expect(
      service.getService(member, 'ws1', undefined),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(prisma.dailySummarySnapshot.findMany).not.toHaveBeenCalled();
  });

  it('members are checked by ownership or membership; an admin by neither', async () => {
    const a = build();
    await a.service.getService(member, 'ws1', undefined);
    expect(a.prisma.workspace.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'ws1',
        deletedAt: null,
        OR: [{ ownerId: 'u1' }, { members: { some: { userId: 'u1' } } }],
      },
      select: { id: true },
    });
    const b = build();
    await b.service.getService(admin, 'ws1', undefined);
    expect(b.prisma.workspace.findFirst).toHaveBeenCalledWith({
      where: { id: 'ws1', deletedAt: null },
      select: { id: true },
    });
  });

  it('rejects a malformed date before touching the database', async () => {
    const { service, prisma } = build();
    await expect(
      service.getService(member, 'ws1', '11-11-2026'),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.workspace.findFirst).not.toHaveBeenCalled();
  });
});

describe('DailySummaryAuthorizedService.listService (global Alerts page)', () => {
  const kpi = (stillOpen: number, alerted: number) => ({
    watched: 5,
    alerted,
    stillOpen,
    recovered: 0,
    reachedCritical: 0,
  });
  function buildList(opts: { workspaces?: { id: string }[] } = {}) {
    const prisma = {
      workspace: {
        findMany: jest
          .fn()
          .mockResolvedValue(opts.workspaces ?? [{ id: 'w1' }, { id: 'w2' }]),
      },
      dailySummarySnapshot: {
        findMany: jest.fn((args: { distinct?: string[] }) =>
          Promise.resolve(
            args.distinct
              ? [{ localDate: '2026-11-17' }, { localDate: '2026-11-16' }]
              : [
                  {
                    workspaceId: 'w2',
                    workspace: { name: 'Beta' },
                    data: { kpi: kpi(0, 1) },
                  },
                  {
                    workspaceId: 'w1',
                    workspace: { name: 'Alpha' },
                    data: { kpi: kpi(2, 3) },
                  },
                ],
          ),
        ),
      },
    };
    return {
      service: new DailySummaryAuthorizedService(prisma as never),
      prisma,
    };
  }

  it('one day across the reader’s workspaces, still-open problems first', async () => {
    const { service } = buildList();
    const res = await service.listService(member, undefined);
    expect(res.data.dates).toEqual(['2026-11-17', '2026-11-16']);
    expect(res.data.date).toBe('2026-11-17');
    expect(res.data.summaries.map((s) => s.workspaceName)).toEqual([
      'Alpha',
      'Beta',
    ]);
  });

  it('reads only the reader’s own workspaces; an admin every live one', async () => {
    const a = buildList();
    await a.service.listService(member, undefined);
    expect(a.prisma.workspace.findMany).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [{ ownerId: 'u1' }, { members: { some: { userId: 'u1' } } }],
      },
      select: { id: true },
    });
    const b = buildList();
    await b.service.listService(admin, undefined);
    expect(b.prisma.workspace.findMany).toHaveBeenCalledWith({
      where: { deletedAt: null },
      select: { id: true },
    });
  });

  it('asks for the given day only within those workspaces', async () => {
    const { service, prisma } = buildList();
    await service.listService(member, '2026-11-16');
    const calls = prisma.dailySummarySnapshot.findMany.mock
      .calls as unknown[][];
    const dayCall = calls.find(
      (c) => !(c[0] as { distinct?: unknown }).distinct,
    )?.[0] as { where: unknown };
    expect(dayCall.where).toEqual({
      workspaceId: { in: ['w1', 'w2'] },
      localDate: '2026-11-16',
    });
  });

  it('no workspaces: empty, and no snapshot read', async () => {
    const { service, prisma } = buildList({ workspaces: [] });
    const res = await service.listService(member, undefined);
    expect(res.data).toEqual({ dates: [], date: null, summaries: [] });
    expect(prisma.dailySummarySnapshot.findMany).not.toHaveBeenCalled();
  });

  it('rejects a malformed date', async () => {
    const { service } = buildList();
    await expect(service.listService(member, 'nope')).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
