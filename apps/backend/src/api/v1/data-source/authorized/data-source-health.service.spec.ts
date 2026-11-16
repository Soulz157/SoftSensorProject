/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { DataSourceHealthService } from './data-source-health.service';
import type { DataSourceConnectService } from './data-source.connect.service';
import type { NotificationOutboxService } from '../../notification/core/notification-outbox.service';

function make() {
  const tx = {
    dataSourceHealthState: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    dataSource: { findMany: jest.fn() },
    // Both sources have a running model unless a test says otherwise.
    inferenceSchedule: {
      findMany: jest.fn().mockResolvedValue([
        { modelId: 'm-1', sourceId: 'src-1' },
        { modelId: 'm-2', sourceId: 'src-2' },
      ]),
    },
    inferenceWindow: { findMany: jest.fn().mockResolvedValue([]) },
    dataSourceHealthState: { updateMany: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  };
  const connect = { probeSourceRow: jest.fn() };
  const outbox = { enqueueDataSourceInTx: jest.fn().mockResolvedValue(1) };
  const svc = new DataSourceHealthService(
    prisma as unknown as PrismaService,
    connect as unknown as DataSourceConnectService,
    outbox as unknown as NotificationOutboxService,
  );
  return { prisma, tx, connect, outbox, svc };
}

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

const source = (over: Record<string, unknown> = {}) => ({
  id: 'src-1',
  name: 'Plant PI',
  type: 'aveva',
  workspaceId: 'ws-1',
  workspace: { name: 'Olefins Unit' },
  probeStatus: 'CONNECTED',
  probeCheckedAt: t0,
  probeOkAt: t0,
  healthState: null,
  ...over,
});

const state = (over: Record<string, unknown> = {}) => ({
  failStreak: 0,
  firstFailedAt: null,
  notifiedDown: false,
  notifiedDownAt: null,
  ...over,
});

describe('DataSourceHealthService.listHealthService', () => {
  it('only shared, probed-type sources the user can see; never credentials', async () => {
    const { prisma, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([source()]);

    const res = await svc.listHealthService('u-1');

    const args = prisma.dataSource.findMany.mock.calls[0][0];
    const flat = JSON.stringify(args.where);
    expect(flat).toContain('"workspaceId":{"not":null}');
    expect(flat).toContain('"type":{"in":["aveva","sql"]}');
    expect(flat).toContain('"createdById":"u-1"'); // dataSourceAccessWhere
    expect(args.select.host).toBeUndefined();
    expect(args.select.username).toBeUndefined();
    expect(args.select.secretCiphertext).toBeUndefined();
    expect(args.select.config).toBeUndefined();
    // The workspace's name and notice state stay inside; the page gets only
    // a verdict.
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

  it('connects but a deployed model keeps failing: FETCH_FAILED', async () => {
    const { prisma, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([source()]);
    prisma.inferenceSchedule.findMany.mockResolvedValue([
      { modelId: 'm-1', sourceId: 'src-1' },
      { modelId: 'm-2', sourceId: 'src-1' },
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

    const res = await svc.listHealthService('u-1');

    expect(res.data[0]).toMatchObject({
      health: 'FETCH_FAILED',
      fetchFailingModels: 1,
    });
  });

  it('never checked reads UNKNOWN', async () => {
    const { prisma, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([
      source({ probeStatus: null, probeCheckedAt: null, probeOkAt: null }),
    ]);

    const res = await svc.listHealthService('u-1');

    expect(res.data[0]).toMatchObject({ health: 'UNKNOWN', checkedAt: null });
  });
});

describe('DataSourceHealthService.probeAll', () => {
  it('probes each shared source one at a time and never overlaps', async () => {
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
      .mockResolvedValue(false);

    const first = svc.probeAll();
    await svc.probeAll(); // a second pass while the first is still running
    await new Promise((r) => setImmediate(r));
    release();
    await first;

    expect(connect.probeSourceRow).toHaveBeenCalledTimes(2);
    // one list to probe, one more for the notices — and no second pass
    expect(prisma.dataSource.findMany).toHaveBeenCalledTimes(2);
  });

  it('one source throwing does not skip the rest', async () => {
    const { prisma, connect, svc } = make();
    prisma.dataSource.findMany.mockResolvedValue([
      source(),
      source({ id: 'src-2' }),
    ]);
    connect.probeSourceRow
      .mockRejectedValueOnce(new Error('db hiccup'))
      .mockResolvedValue(true);

    await svc.probeAll();

    expect(connect.probeSourceRow).toHaveBeenCalledTimes(2);
  });
});

describe('DataSourceHealthService — notices after a probe pass', () => {
  /** The pass lists sources, then lists them again for the verdicts. */
  async function pass(
    rows: Record<string, unknown>[],
    ctx = make(),
  ): Promise<ReturnType<typeof make>> {
    ctx.prisma.dataSource.findMany.mockResolvedValue(rows);
    ctx.connect.probeSourceRow.mockResolvedValue(true);
    await ctx.svc.probeAll();
    return ctx;
  }

  it('two failed probes a probe-interval apart send DOWN, once', async () => {
    const ctx = await pass([
      source({
        probeStatus: 'FAILED',
        probeCheckedAt: later(15),
        healthState: state({ failStreak: 2, firstFailedAt: t0 }),
      }),
    ]);

    expect(ctx.tx.dataSourceHealthState.updateMany).toHaveBeenCalledWith({
      where: { sourceId: 'src-1', notifiedDown: false },
      data: { notifiedDown: true, notifiedDownAt: expect.any(Date) },
    });
    expect(ctx.outbox.enqueueDataSourceInTx).toHaveBeenCalledTimes(1);
    expect(ctx.outbox.enqueueDataSourceInTx.mock.calls[0][1]).toMatchObject({
      notice: 'DOWN',
      sourceId: 'src-1',
      sourceName: 'Plant PI',
      workspaceId: 'ws-1',
      workspaceName: 'Olefins Unit',
      health: 'CONNECTION_FAILED',
    });
  });

  it('a single failed probe sends nothing', async () => {
    const ctx = await pass([
      source({
        probeStatus: 'FAILED',
        probeCheckedAt: later(15),
        healthState: state({ failStreak: 1, firstFailedAt: later(15) }),
      }),
    ]);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.outbox.enqueueDataSourceInTx).not.toHaveBeenCalled();
  });

  it('a second instance that loses the compare-and-swap sends nothing', async () => {
    const ctx = make();
    ctx.tx.dataSourceHealthState.updateMany.mockResolvedValue({ count: 0 });
    await pass(
      [
        source({
          probeStatus: 'FAILED',
          probeCheckedAt: later(15),
          healthState: state({ failStreak: 2, firstFailedAt: t0 }),
        }),
      ],
      ctx,
    );
    expect(ctx.outbox.enqueueDataSourceInTx).not.toHaveBeenCalled();
  });

  it('back online: RECOVERED, on the episode that was announced', async () => {
    const ctx = await pass([
      source({
        probeStatus: 'CONNECTED',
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

  it('a healthy source that was never down says nothing', async () => {
    const ctx = await pass([source()]);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a failing send is logged and does not stop the next source being told', async () => {
    const ctx = make();
    ctx.outbox.enqueueDataSourceInTx
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue(1);
    const failing = (id: string) =>
      source({
        id,
        probeStatus: 'FAILED',
        probeCheckedAt: later(15),
        healthState: state({ failStreak: 2, firstFailedAt: t0 }),
      });

    await pass([failing('src-1'), failing('src-2')], ctx);

    expect(ctx.outbox.enqueueDataSourceInTx).toHaveBeenCalledTimes(2);
    expect(
      ctx.outbox.enqueueDataSourceInTx.mock.calls.map(
        (c: [unknown, { sourceId: string }]) => c[1].sourceId,
      ),
    ).toEqual(['src-1', 'src-2']);
  });
});

describe('DataSourceHealthService — only sources a running model reads from', () => {
  it('probes nothing when no schedule is running, but still tidies up', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    ctx.prisma.dataSource.findMany.mockResolvedValue([source()]);

    await ctx.svc.probeAll();

    expect(ctx.connect.probeSourceRow).not.toHaveBeenCalled();
    // One list only: the verdicts for the tidy-up, not a list to probe.
    expect(ctx.prisma.dataSource.findMany).toHaveBeenCalledTimes(1);
  });

  it('probes only the sources a running schedule names', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([
      { modelId: 'm-1', sourceId: 'src-2' },
    ]);
    ctx.prisma.dataSource.findMany.mockResolvedValue([source({ id: 'src-2' })]);
    ctx.connect.probeSourceRow.mockResolvedValue(true);

    await ctx.svc.probeAll();

    const where = ctx.prisma.dataSource.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"id":{"in":["src-2"]}');
  });

  it('an idle source reads NOT_MONITORED and raises nothing, whatever it last said', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    ctx.prisma.dataSource.findMany.mockResolvedValue([
      source({ probeStatus: 'FAILED' }),
    ]);

    const res = await ctx.svc.listHealthService('u-1');

    expect(res.data[0]).toMatchObject({ health: 'NOT_MONITORED' });
  });

  it('a source whose model stopped is cleared quietly: no message, no "back online"', async () => {
    const ctx = make();
    ctx.prisma.inferenceSchedule.findMany.mockResolvedValue([]);
    ctx.prisma.dataSource.findMany.mockResolvedValue([
      source({
        probeStatus: 'FAILED',
        healthState: state({
          failStreak: 3,
          firstFailedAt: t0,
          notifiedDown: true,
          notifiedDownAt: t0,
        }),
      }),
    ]);

    await ctx.svc.probeAll();

    expect(ctx.prisma.dataSourceHealthState.updateMany).toHaveBeenCalledWith({
      where: { sourceId: 'src-1' },
      data: { failStreak: 0, firstFailedAt: null, notifiedDown: false },
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.outbox.enqueueDataSourceInTx).not.toHaveBeenCalled();
  });

  it('an old failed check no longer paints a monitored source purple', async () => {
    const ctx = make();
    ctx.prisma.dataSource.findMany.mockResolvedValue([
      // Failed three hours before "now": the probe stopped, or the source only
      // just became monitored.
      source({ probeStatus: 'FAILED', probeCheckedAt: later(-160) }),
    ]);

    const res = await ctx.svc.listHealthService('u-1');

    expect(res.data[0]).toMatchObject({ health: 'UNKNOWN' });
  });
});
