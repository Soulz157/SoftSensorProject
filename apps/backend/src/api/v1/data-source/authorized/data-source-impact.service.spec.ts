import { DataSourceImpactService } from './data-source-impact.service';

const member = { id: 'u1', role: 'USER' } as Auth.UserPayload;
const admin = { id: 'a1', role: 'ADMIN' } as Auth.UserPayload;
const NOW = Date.parse('2026-11-17T08:00:00Z');

const sched = (id: string, ws: string, fetchConfig: unknown) => ({
  fetchConfig,
  model: {
    id,
    name: `M-${id}`,
    workspaceId: ws,
    workspace: { name: `W-${ws}` },
  },
});

function build(
  opts: {
    source?: { id: string; name: string; type: string } | null;
    runningRead?: boolean;
    schedules?: ReturnType<typeof sched>[];
    trained?: unknown[];
    piTags?: unknown[];
  } = {},
) {
  const source =
    opts.source === undefined
      ? { id: 's1', name: 'Plant PI', type: 'aveva' }
      : opts.source;
  const prisma = {
    workspace: {
      findMany: jest.fn().mockResolvedValue([{ id: 'w1' }]),
    },
    dataSource: {
      findFirst: jest.fn().mockResolvedValue(source),
      findUnique: jest.fn().mockResolvedValue(source),
    },
    inferenceSchedule: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.runningRead ? { id: 'x' } : null),
      findMany: jest.fn().mockResolvedValue(opts.schedules ?? []),
    },
    model: { findMany: jest.fn().mockResolvedValue(opts.trained ?? []) },
    modelAlertState: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const connect = {
    tagsCurrentTrusted: jest
      .fn()
      .mockResolvedValue({ data: { tags: opts.piTags ?? [] } }),
  };
  return {
    service: new DataSourceImpactService(prisma as never, connect as never),
    prisma,
    connect,
  };
}

describe('DataSourceImpactService.getImpactService', () => {
  it('returns the source with its tags and models', async () => {
    const { service } = build({
      schedules: [sched('a', 'w1', { baseTags: ['T1', 'T2'] })],
      trained: [
        {
          id: 'c',
          name: 'M-c',
          workspaceId: 'w1',
          workspace: { name: 'W-w1' },
          dataset: { pipelineConfig: { baseTags: ['T1'] }, tags: [] },
        },
      ],
    });
    const res = await service.getImpactService(member, 's1');
    expect(res.data.source).toEqual({
      id: 's1',
      name: 'Plant PI',
      type: 'aveva',
    });
    expect(res.data.tags.map((t) => t.tag)).toEqual(['T1', 'T2']);
    expect(res.data.totals).toEqual({
      tags: 2,
      runningModels: 1,
      trainedOnModels: 1,
    });
  });

  it('counts a model in another workspace without naming it', async () => {
    const { service } = build({
      schedules: [
        sched('a', 'w1', { baseTags: ['T1'] }),
        sched('x', 'w9', { baseTags: ['T1'] }),
      ],
    });
    const res = await service.getImpactService(member, 's1');
    expect(res.data.tags[0].hiddenRunning).toBe(1);
    expect(JSON.stringify(res.data)).not.toMatch(/M-x|W-w9/);
  });

  it('an admin sees every name and skips the workspace lookup', async () => {
    const { service, prisma } = build({
      schedules: [sched('x', 'w9', { baseTags: ['T1'] })],
    });
    const res = await service.getImpactService(admin, 's1');
    expect(res.data.tags[0].running.map((m) => m.id)).toEqual(['x']);
    expect(prisma.workspace.findMany).not.toHaveBeenCalled();
  });

  it('an outsider gets 404, and nothing else is read', async () => {
    const { service, prisma } = build({ source: null });
    await expect(service.getImpactService(member, 's1')).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(prisma.model.findMany).not.toHaveBeenCalled();
  });

  it('a member of a workspace whose running model reads the source may open it', async () => {
    const { service, prisma } = build({ runningRead: true });
    prisma.dataSource.findFirst.mockResolvedValue(null); // not creator/shared
    prisma.dataSource.findUnique.mockResolvedValue({
      id: 's1',
      name: 'Plant PI',
      type: 'aveva',
    });
    const res = await service.getImpactService(member, 's1');
    expect(res.data.source.id).toBe('s1');
  });
});

describe('DataSourceImpactService.checkService', () => {
  const schedules = [
    sched('a', 'w1', { baseTags: ['T1', 'T2', 'T3'], intervalTime: '5m' }),
  ];
  const pi = [
    {
      tag_name: 'T1',
      value: 10,
      timestamp: '2026-11-17T07:59:00Z',
      isGood: true,
    },
    {
      tag_name: 'T2',
      value: 0,
      timestamp: '2026-11-17T06:30:00Z',
      isGood: true,
    },
    {
      tag_name: 'T3',
      value: null,
      timestamp: '2026-11-17T07:59:00Z',
      isGood: false,
    },
  ];

  it('reads only the server’s own tag list and grades each tag', async () => {
    const { service, connect } = build({ schedules, piTags: pi });
    const res = await service.checkService(member, 's1', NOW);
    expect(connect.tagsCurrentTrusted).toHaveBeenCalledWith('s1', {
      tagList: ['T1', 'T2', 'T3'],
    });
    const by = Object.fromEntries(res.data.tags.map((t) => [t.tag, t]));
    expect(by.T1).toMatchObject({ status: 'Good', stale: false });
    expect(by.T3.status).toBe('Bad');
  });

  it('a Good tag with no update for over an hour is stale (a stuck sensor)', async () => {
    const { service } = build({ schedules, piTags: pi });
    const res = await service.checkService(member, 's1', NOW);
    // 3 x 5m is only 15m, but PI's snapshot time can sit on a steady tag, so
    // the threshold never drops below 60m.
    expect(res.data.staleAfterMinutes).toBe(60);
    expect(res.data.tags.find((t) => t.tag === 'T2')).toMatchObject({
      status: 'Good',
      stale: true,
    });
  });

  it('a steady tag a few minutes old is NOT stale, even on a 1 minute schedule', async () => {
    const { service } = build({
      schedules: [sched('a', 'w1', { baseTags: ['T1'], intervalTime: '1m' })],
      piTags: [
        {
          tag_name: 'T1',
          value: 5,
          timestamp: '2026-11-17T07:48:00Z',
          isGood: true,
        },
      ],
    });
    const res = await service.checkService(member, 's1', NOW);
    expect(res.data.tags[0].stale).toBe(false);
  });

  it('a slow schedule widens the threshold past the floor', async () => {
    const { service } = build({
      schedules: [sched('a', 'w1', { baseTags: ['T1'], intervalTime: '30m' })],
      piTags: [],
    });
    const res = await service.checkService(member, 's1', NOW);
    expect(res.data.staleAfterMinutes).toBe(90);
  });

  it('a tag PI did not return is UNKNOWN, not Good', async () => {
    const { service } = build({ schedules, piTags: [] });
    const res = await service.checkService(member, 's1', NOW);
    expect(res.data.tags.every((t) => t.status === 'UNKNOWN')).toBe(true);
  });

  it('falls back to a 60 minute stale threshold with no running schedule', async () => {
    const { service } = build({
      trained: [
        {
          id: 'c',
          name: 'M-c',
          workspaceId: 'w1',
          workspace: { name: 'W' },
          dataset: { pipelineConfig: { baseTags: ['T1'] }, tags: [] },
        },
      ],
      piTags: [],
    });
    const res = await service.checkService(member, 's1', NOW);
    expect(res.data.staleAfterMinutes).toBe(60);
  });

  it('refuses a non-PI source, without calling PI', async () => {
    const { service, connect } = build({
      source: { id: 's1', name: 'Lab SQL', type: 'sql' },
      schedules,
    });
    await expect(service.checkService(member, 's1', NOW)).rejects.toMatchObject(
      {
        statusCode: 400,
      },
    );
    expect(connect.tagsCurrentTrusted).not.toHaveBeenCalled();
  });

  it('a second check within 30 s is refused, a later one is allowed', async () => {
    const { service, connect } = build({ schedules, piTags: pi });
    await service.checkService(member, 's1', NOW);
    await expect(
      service.checkService(member, 's1', NOW + 10_000),
    ).rejects.toMatchObject({
      statusCode: 429,
    });
    await service.checkService(member, 's1', NOW + 31_000);
    expect(connect.tagsCurrentTrusted).toHaveBeenCalledTimes(2);
  });

  it('a source nothing uses answers with no tags and does not call PI', async () => {
    const { service, connect } = build();
    const res = await service.checkService(member, 's1', NOW);
    expect(res.data.tags).toEqual([]);
    expect(connect.tagsCurrentTrusted).not.toHaveBeenCalled();
  });

  it('an outsider gets 404 and PI is never called', async () => {
    const { service, connect } = build({ source: null });
    await expect(service.checkService(member, 's1', NOW)).rejects.toMatchObject(
      {
        statusCode: 404,
      },
    );
    expect(connect.tagsCurrentTrusted).not.toHaveBeenCalled();
  });
});

describe('DataSourceImpactService — frozen under a live source override', () => {
  it('matches monitoring’s training column to the mapped PI tag', async () => {
    const { service, prisma } = build({
      schedules: [
        sched('a', 'w1', {
          liveSourceOverride: true,
          columnTagMap: { 'Flow-10': 'PI.FIC318' },
          baseTags: ['PI.FIC318', 'PI.LI602'],
        }),
      ],
    });
    prisma.modelAlertState.findMany.mockResolvedValue([
      { modelId: 'a', frozenColumns: ['Flow-10'] },
    ]);
    const res = await service.getImpactService(member, 's1');
    const t = (tag: string) => res.data.tags.find((x) => x.tag === tag);
    expect(t('PI.FIC318')?.frozenIn.map((m) => m.id)).toEqual(['a']);
    expect(t('PI.LI602')?.frozenIn).toEqual([]);
  });

  it('without an override the column is the tag, as before', async () => {
    const { service, prisma } = build({
      schedules: [sched('a', 'w1', { baseTags: ['T1'] })],
    });
    prisma.modelAlertState.findMany.mockResolvedValue([
      { modelId: 'a', frozenColumns: ['T1'] },
    ]);
    const res = await service.getImpactService(member, 's1');
    expect(res.data.tags[0].frozenIn).toHaveLength(1);
  });
});

describe('DataSourceImpactService — someone let in only through a running model', () => {
  const limited = () => {
    const b = build({
      runningRead: true,
      schedules: [
        sched('mine', 'w1', { baseTags: ['T1'], intervalTime: '1m' }),
        sched('theirs', 'w9', { baseTags: ['T1', 'SECRET'] }),
      ],
      piTags: [],
    });
    b.prisma.dataSource.findFirst.mockResolvedValue(null);
    return b;
  };

  it('sees only the tags a model of their own uses', async () => {
    const { service } = limited();
    const res = await service.getImpactService(member, 's1');
    expect(res.data.tags.map((t) => t.tag)).toEqual(['T1']);
    expect(res.data.totals.tags).toBe(1);
    expect(JSON.stringify(res.data)).not.toMatch(/SECRET|theirs|W-w9/);
  });

  it('cannot read live values for tags only other workspaces use', async () => {
    const { service, connect } = limited();
    await service.checkService(member, 's1', NOW);
    expect(connect.tagsCurrentTrusted).toHaveBeenCalledWith('s1', {
      tagList: ['T1'],
    });
  });

  it('a creator or admin keeps the full list', async () => {
    const full = build({
      schedules: [
        sched('mine', 'w1', { baseTags: ['T1'] }),
        sched('theirs', 'w9', { baseTags: ['SECRET'] }),
      ],
    });
    const res = await full.service.getImpactService(member, 's1');
    expect(res.data.tags.map((t) => t.tag).sort()).toEqual(['SECRET', 'T1']);
    const adm = build({
      schedules: [sched('theirs', 'w9', { baseTags: ['SECRET'] })],
    });
    const a = await adm.service.getImpactService(admin, 's1');
    expect(a.data.tags).toHaveLength(1);
  });
});

describe('DataSourceImpactService — a failed check', () => {
  it('does not lock the next attempt out', async () => {
    const { service, connect } = build({
      schedules: [sched('a', 'w1', { baseTags: ['T1'] })],
    });
    connect.tagsCurrentTrusted.mockRejectedValueOnce(new Error('PI down'));
    await expect(service.checkService(member, 's1', NOW)).rejects.toThrow(
      'PI down',
    );
    connect.tagsCurrentTrusted.mockResolvedValueOnce({ data: { tags: [] } });
    await expect(
      service.checkService(member, 's1', NOW + 1000),
    ).resolves.toBeDefined();
  });
});
