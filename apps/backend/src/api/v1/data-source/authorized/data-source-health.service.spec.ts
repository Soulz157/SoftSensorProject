/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { DataSourceHealthService } from './data-source-health.service';
import type { DataSourceConnectService } from './data-source.connect.service';
import type { NotificationOutboxService } from '../../notification/core/notification-outbox.service';

const t0 = new Date('2026-11-16T00:00:00.000Z');
const later = (min: number) => new Date(t0.getTime() + min * 60_000);

// Only `Date` is frozen (20 minutes after t0), so the fixtures' check times
// are fresh; timers and promises stay real.
beforeEach(() => {
  jest.useFakeTimers({
    now: later(20),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'hrtime',
      'performance',
    ],
  });
});
afterEach(() => jest.useRealTimers());

const WS1 = { id: 'ws-1', name: 'Olefins Unit', deletedAt: null };
const WS2 = { id: 'ws-2', name: 'Aromatics', deletedAt: null };

/** An enabled schedule: model `modelId` in workspace `ws` reads `sourceId`. */
const schedule = (modelId: string, sourceId: string, ws = WS1) => ({
  modelId,
  sourceId,
  model: { workspace: ws },
});

const source = (over: Record<string, unknown> = {}) => ({
  id: 'src-1',
  name: 'Plant PI',
  type: 'aveva',
  workspaceId: 'ws-1',
  workspace: { name: 'Olefins Unit', deletedAt: null },
  probeStatus: 'CONNECTED',
  probeCheckedAt: t0,
  probeOkAt: t0,
  healthState: null,
  ...over,
});

/** A creator-private source: shared to no workspace. */
const privateSource = (over: Record<string, unknown> = {}) =>
  source({ workspaceId: null, workspace: null, name: 'My PI', ...over });

const state = (over: Record<string, unknown> = {}) => ({
  failStreak: 0,
  firstFailedAt: null,
  notifiedDown: false,
  notifiedDownAt: null,
  ...over,
});

const member = { id: 'u-1', role: 'USER' } as Auth.UserPayload;
const admin = { id: 'a-1', role: 'ADMIN' } as Auth.UserPayload;

function make() {
  const tx = {
    dataSourceHealthState: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    dataSource: { findMany: jest.fn().mockResolvedValue([source()]) },
    // Both fixtures' sources have a running model unless a test says otherwise.
    inferenceSchedule: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          schedule('m-1', 'src-1'),
          schedule('m-2', 'src-2'),
        ]),
    },
    inferenceWindow: { findMany: jest.fn().mockResolvedValue([]) },
    // The member belongs to ws-1 only.
    workspace: { findMany: jest.fn().mockResolvedValue([{ id: 'ws-1' }]) },
    dataSourceHealthState: { updateMany: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  };
  const connect = { probeSourceRow: jest.fn().mockResolvedValue(true) };
  const outbox = { enqueueDataSourceInTx: jest.fn().mockResolvedValue(1) };
  const svc = new DataSourceHealthService(
    prisma as unknown as PrismaService,
    connect as unknown as DataSourceConnectService,
    outbox as unknown as NotificationOutboxService,
  );
  return { prisma, tx, connect, outbox, svc };
}

describe('listHealthService — which workspaces a source shows in', () => {
  it('a shared source shows in its workspace; never credentials', async () => {
    const { prisma, svc } = make();

    const res = await svc.listHealthService(member);

    const args = prisma.dataSource.findMany.mock.calls[0][0];
    const flat = JSON.stringify(args.where);
    expect(flat).toContain('"type":{"in":["aveva","sql"]}');
    expect(args.select.host).toBeUndefined();
    expect(args.select.username).toBeUndefined();
    expect(args.select.secretCiphertext).toBeUndefined();
    expect(args.select.config).toBeUndefined();
    expect(res.data).toEqual([
      {
        id: 'src-1',
        name: 'Plant PI',
        type: 'aveva',
        workspaceId: 'ws-1',
        health: 'CONNECTED',
        checkedAt: '2026-11-16T00:00:00.000Z',
        lastOkAt: '2026-11-16T00:00:00.000Z',
        fetchFailingModels: 0,
      },
    ]);
  });

  it('a PRIVATE source a running model reads from shows, by name, in that model’s workspace', async () => {
    const { prisma, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([privateSource()]);

    const res = await svc.listHealthService(member);

    // The query reaches private sources through the running schedules.
    expect(
      JSON.stringify(prisma.dataSource.findMany.mock.calls[0][0].where),
    ).toContain('"id":{"in":["src-1","src-2"]}');
    expect(res.data).toEqual([
      expect.objectContaining({
        id: 'src-1',
        name: 'My PI',
        workspaceId: 'ws-1',
        health: 'CONNECTED',
      }),
    ]);
  });

  it('a private source nothing runs on belongs to no workspace and is not listed', async () => {
    const { prisma, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    prisma.dataSource.findMany.mockResolvedValue([privateSource()]);

    const res = await svc.listHealthService(admin);

    expect(res.data).toEqual([]);
  });

  it('shared to ws-1 but read by a model in ws-2: one row in each', async () => {
    const { prisma, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([
      schedule('m-9', 'src-1', WS2),
    ]);

    const asAdmin = await svc.listHealthService(admin);
    expect(asAdmin.data.map((r) => r.workspaceId).sort()).toEqual([
      'ws-1',
      'ws-2',
    ]);
    expect(prisma.workspace.findMany).not.toHaveBeenCalled(); // admin sees all

    const asMember = await svc.listHealthService(member);
    expect(asMember.data.map((r) => r.workspaceId)).toEqual(['ws-1']);
  });

  it('a member sees nothing of a workspace they are not in', async () => {
    const { prisma, svc } = make();
    prisma.workspace.findMany.mockResolvedValue([]);
    const res = await svc.listHealthService(member);
    expect(res.data).toEqual([]);
    const where = prisma.workspace.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"ownerId":"u-1"');
    expect(JSON.stringify(where)).toContain('"userId":"u-1"');
  });

  it('a deleted workspace is never a home for a source', async () => {
    const { prisma, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([
      schedule('m-1', 'src-1', { ...WS2, deletedAt: t0 as never }),
    ]);
    prisma.dataSource.findMany.mockResolvedValue([privateSource()]);
    const res = await svc.listHealthService(admin);
    expect(res.data).toEqual([]);
  });
});

describe('listHealthService — the verdict', () => {
  it('connects but a deployed model keeps failing: FETCH_FAILED', async () => {
    const { prisma, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([
      schedule('m-1', 'src-1'),
      schedule('m-2', 'src-1'),
    ]);
    prisma.inferenceWindow.findMany
      .mockResolvedValueOnce(
        Array.from({ length: 3 }, () => ({
          status: 'FAILED',
          failureReason: 'Materialize failed: PI timed out',
          inputKey: null,
        })),
      )
      .mockResolvedValueOnce([
        { status: 'SUCCEEDED', failureReason: null, inputKey: 'k' },
      ]);

    const res = await svc.listHealthService(member);

    expect(res.data[0]).toMatchObject({
      health: 'FETCH_FAILED',
      fetchFailingModels: 1,
    });
  });

  it('never checked reads UNKNOWN; an old failed check too', async () => {
    const { prisma, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([
      source({ probeStatus: null, probeCheckedAt: null, probeOkAt: null }),
    ]);
    expect((await svc.listHealthService(member)).data[0]).toMatchObject({
      health: 'UNKNOWN',
      checkedAt: null,
    });

    prisma.dataSource.findMany.mockResolvedValue([
      source({ probeStatus: 'FAILED', probeCheckedAt: later(-160) }),
    ]);
    expect((await svc.listHealthService(member)).data[0]).toMatchObject({
      health: 'UNKNOWN',
    });
  });

  it('a shared source nothing runs on reads NOT_MONITORED, whatever it last said', async () => {
    const { prisma, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    prisma.dataSource.findMany.mockResolvedValue([
      source({ probeStatus: 'FAILED' }),
    ]);
    expect((await svc.listHealthService(member)).data[0]).toMatchObject({
      health: 'NOT_MONITORED',
    });
  });
});

describe('probeAll', () => {
  it('probes the sources running models read from — private ones too', async () => {
    const { prisma, connect, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([privateSource()]);

    await svc.probeAll();

    const where = prisma.dataSource.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      id: { in: ['src-1', 'src-2'] },
      type: { in: ['aveva', 'sql'] },
    });
    expect(connect.probeSourceRow).toHaveBeenCalledTimes(1);
  });

  it('probes nothing when no schedule is running, but still tidies up', async () => {
    const { prisma, connect, svc } = make();
    prisma.inferenceSchedule.findMany.mockResolvedValue([]);

    await svc.probeAll();

    expect(connect.probeSourceRow).not.toHaveBeenCalled();
    // One list only: the verdicts for the tidy-up, not a list to probe.
    expect(prisma.dataSource.findMany).toHaveBeenCalledTimes(1);
  });

  it('never overlaps, and one source throwing does not skip the rest', async () => {
    const { prisma, connect, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([
      source(),
      source({ id: 'src-2' }),
    ]);
    let release: () => void = () => {};
    connect.probeSourceRow
      .mockImplementationOnce(
        () => new Promise<boolean>((r) => (release = () => r(true))),
      )
      .mockRejectedValueOnce(new Error('db hiccup'));

    const first = svc.probeAll();
    await svc.probeAll(); // a second pass while the first is still running
    await new Promise((r) => setImmediate(r));
    release();
    await first;

    expect(connect.probeSourceRow).toHaveBeenCalledTimes(2);
  });
});

describe('notices after a probe pass', () => {
  async function pass(rows: Record<string, unknown>[], ctx = make()) {
    ctx.prisma.dataSource.findMany.mockResolvedValue(rows);
    await ctx.svc.probeAll();
    return ctx;
  }
  const failing = (over: Record<string, unknown> = {}) =>
    source({
      probeStatus: 'FAILED',
      probeCheckedAt: later(15),
      healthState: state({ failStreak: 2, firstFailedAt: t0 }),
      ...over,
    });

  it('DOWN goes to every workspace the source belongs to, once', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([
      schedule('m-1', 'src-1', WS1),
      schedule('m-9', 'src-1', WS2),
    ]);
    await pass([failing()], ctx);

    expect(ctx.tx.dataSourceHealthState.updateMany).toHaveBeenCalledWith({
      where: { sourceId: 'src-1', notifiedDown: false },
      data: { notifiedDown: true, notifiedDownAt: expect.any(Date) },
    });
    expect(ctx.outbox.enqueueDataSourceInTx).toHaveBeenCalledTimes(1);
    expect(ctx.outbox.enqueueDataSourceInTx.mock.calls[0][1]).toMatchObject({
      notice: 'DOWN',
      sourceId: 'src-1',
      sourceName: 'Plant PI',
      health: 'CONNECTION_FAILED',
      workspaces: [
        { id: 'ws-1', name: 'Olefins Unit' },
        { id: 'ws-2', name: 'Aromatics' },
      ],
    });
  });

  it('a private source that goes down is announced in the running model’s workspace', async () => {
    const ctx = await pass([failing({ workspaceId: null, workspace: null })]);
    expect(
      ctx.outbox.enqueueDataSourceInTx.mock.calls[0][1].workspaces,
    ).toEqual([{ id: 'ws-1', name: 'Olefins Unit' }]);
  });

  it('a single failed probe sends nothing', async () => {
    const ctx = await pass([
      failing({
        healthState: state({ failStreak: 1, firstFailedAt: later(15) }),
      }),
    ]);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a second instance that loses the compare-and-swap sends nothing', async () => {
    const ctx = make();
    ctx.tx.dataSourceHealthState.updateMany.mockResolvedValue({ count: 0 });
    await pass([failing()], ctx);
    expect(ctx.outbox.enqueueDataSourceInTx).not.toHaveBeenCalled();
  });

  it('back online: RECOVERED, on the episode that was announced', async () => {
    const ctx = await pass([
      source({
        probeCheckedAt: later(30),
        healthState: state({ notifiedDown: true, notifiedDownAt: later(15) }),
      }),
    ]);
    expect(ctx.tx.dataSourceHealthState.updateMany).toHaveBeenCalledWith({
      where: { sourceId: 'src-1', notifiedDown: true },
      data: { notifiedDown: false },
    });
    expect(ctx.outbox.enqueueDataSourceInTx.mock.calls[0][1]).toMatchObject({
      notice: 'RECOVERED',
      health: 'CONNECTED',
      episodeAt: later(15),
    });
  });

  it('a source whose model stopped is cleared quietly: no message', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    await pass(
      [
        source({
          probeStatus: 'FAILED',
          healthState: state({
            failStreak: 3,
            firstFailedAt: t0,
            notifiedDown: true,
            notifiedDownAt: t0,
          }),
        }),
      ],
      ctx,
    );
    expect(ctx.prisma.dataSourceHealthState.updateMany).toHaveBeenCalledWith({
      where: { sourceId: 'src-1' },
      data: { failStreak: 0, firstFailedAt: null, notifiedDown: false },
    });
    expect(ctx.outbox.enqueueDataSourceInTx).not.toHaveBeenCalled();
  });

  it('a healthy source that was never down says nothing', async () => {
    const ctx = await pass([source()]);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a failing send is logged and does not stop the next source being told', async () => {
    const ctx = make();
    ctx.outbox.enqueueDataSourceInTx
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue(1);
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([
      schedule('m-1', 'src-1'),
      schedule('m-2', 'src-2'),
    ]);
    await pass([failing(), failing({ id: 'src-2' })], ctx);

    expect(
      ctx.outbox.enqueueDataSourceInTx.mock.calls.map(
        (c: [unknown, { sourceId: string }]) => c[1].sourceId,
      ),
    ).toEqual(['src-1', 'src-2']);
  });
});
