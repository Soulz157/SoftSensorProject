import { handlingMocks } from '@/api/v1/notification/core/notification-handling.test-helpers';
import { NotificationEvaluatorService } from './notification-evaluator.service';
import { deriveDeployStatuses } from '@/lib/deploy-status';

jest.mock('@/lib/deploy-status', () => ({
  deriveDeployStatuses: jest.fn().mockResolvedValue({}),
}));

const health = (status: string, reason: string | null) => ({
  status,
  reason,
  frozenColumns: [],
  frozenSince: [],
  thresholds: { warnSd: 1.5, criticalSd: 3 },
  residualSd: {
    status: 'UNKNOWN',
    liveSd: null,
    ratio: null,
    baselineSd: null,
    n: 0,
  },
  driftSummary: { worstColumn: 'FI-1', worstPsi: 0.31, maxOutOfRangePct: 24 },
});

function build(opts: {
  prevStatus: string | null;
  next: ReturnType<typeof health>;
  channels: unknown[];
  handling?: Parameters<typeof handlingMocks>[0];
}) {
  const upsert = jest.fn().mockResolvedValue({});
  const hm = handlingMocks(opts.handling);
  const prisma = {
    inferenceSchedule: {
      findMany: jest.fn().mockResolvedValue([{ modelId: 'm1' }]),
    },
    modelAlertState: {
      findMany: jest
        .fn()
        // selectCandidates, then sendDigests' persisted-state read.
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          {
            modelId: 'm1',
            status: opts.next.status,
            reason: opts.next.reason,
            frozenColumns: [],
            metrics: {
              worstPsiColumn: 'FI-1',
              worstPsi: 0.31,
              maxOutOfRangePct: 24,
              sdRatio: null,
              warnSd: 1.5,
              criticalSd: 3,
            },
            model: { name: 'TS-101' },
          },
        ]),
      findUnique: jest
        .fn()
        .mockResolvedValue(
          opts.prevStatus
            ? { status: opts.prevStatus, reason: null, frozenColumns: [] }
            : null,
        ),
      upsert,
    },
    model: {
      findUnique: jest.fn().mockResolvedValue({
        name: 'TS-101',
        workspace: { id: 'ws-1', name: 'ROC Plant' },
      }),
    },
    notificationChannel: {
      findMany: jest.fn().mockResolvedValue(opts.channels),
    },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        modelAlertState: { upsert },
        model: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ nodes: { planId: 'plant-1' } }),
        },
        ...hm,
      }),
    ),
  };
  const monitoring = {
    getHealthStatus: jest.fn().mockResolvedValue(opts.next),
  };
  const outbox = {
    enqueueInTx: jest.fn().mockResolvedValue(undefined),
    enqueueDigest: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new NotificationEvaluatorService(
    prisma as never,
    monitoring as never,
    outbox as never,
  );
  return { svc, outbox, upsert, hm };
}

const channel = (over: Record<string, unknown>) => ({
  id: 'ch',
  minSeverity: 'WARNING',
  events: ['MONITORING_ALERT', 'MONITORING_WARNING'],
  focusModelIds: ['m1'],
  ...over,
});

describe('NotificationEvaluatorService digest (MODEL-SERVE-031)', () => {
  it('sends one digest per channel that passes its own filters, and none to the rest', async () => {
    const { svc, outbox } = build({
      prevStatus: 'WARN',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [
        channel({ id: 'ok' }),
        channel({ id: 'other-focus', focusModelIds: ['zzz'] }),
        channel({ id: 'not-subscribed', events: ['MODEL_STARTED'] }),
      ],
    });
    await svc.sweep();
    const calls = outbox.enqueueDigest.mock.calls as unknown[][];
    expect(calls.map((c) => (c[0] as { channelId: string }).channelId)).toEqual(
      ['ok'],
    );
    const arg = calls[0][0] as {
      severity: string;
      digest: { total: number; alertCount: number; rows: unknown[] };
    };
    expect(arg.severity).toBe('CRITICAL');
    expect(arg.digest).toMatchObject({ total: 1, alertCount: 1 });
    expect(arg.digest.rows).toHaveLength(1);
  });

  it('applies the channel minSeverity floor', async () => {
    const { svc, outbox } = build({
      prevStatus: 'OK',
      next: health('WARN', 'DRIFT_WARN'),
      channels: [channel({ minSeverity: 'CRITICAL' })],
    });
    await svc.sweep();
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });

  it('keeps the per-model event but skips its per-model delivery', async () => {
    const { svc, outbox } = build({
      prevStatus: 'WARN',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
    });
    await svc.sweep();
    const params = (outbox.enqueueInTx.mock.calls as unknown[][])[0][1] as {
      deliver: boolean;
    };
    expect(params.deliver).toBe(false);
  });

  it('refreshes metrics every pass but sends nothing when status is unchanged', async () => {
    const { svc, outbox, upsert } = build({
      prevStatus: 'ALERT',
      next: health('ALERT', null),
      channels: [channel({})],
    });
    await svc.sweep();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });
});

describe('NotificationEvaluatorService rule B / silences (MODEL-HEALTH-V2)', () => {
  // A running model, so status words read alert / warning, not offline.
  beforeEach(() => runningDeploy(true));
  afterEach(() => runningDeploy(false));

  it('an acknowledged alert at the same level is not sent again', async () => {
    const { svc, outbox } = build({
      prevStatus: 'WARN',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
      handling: { ack: { severity: 'CRITICAL', reason: 'DRIFT_CRITICAL' } },
    });
    await svc.sweep();
    expect(outbox.enqueueInTx).toHaveBeenCalled();
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });

  it('an acknowledged alert that gets worse is sent', async () => {
    const { svc, outbox } = build({
      prevStatus: 'WARN',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
      handling: { ack: { severity: 'WARNING', reason: 'DRIFT_WARN' } },
    });
    await svc.sweep();
    expect(outbox.enqueueDigest).toHaveBeenCalledTimes(1);
  });

  it('plant maintenance sends nothing but keeps the event', async () => {
    const { svc, outbox } = build({
      prevStatus: 'OK',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
      handling: { maintenance: { endsAt: new Date(Date.now() + 3_600_000) } },
    });
    await svc.sweep();
    expect(outbox.enqueueInTx).toHaveBeenCalled();
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });
});

describe('NotificationEvaluatorService ack lifetime (MODEL-HEALTH-V2)', () => {
  beforeEach(() => runningDeploy(true));
  afterEach(() => runningDeploy(false));

  it('an old acknowledgement never silences a NEW episode', async () => {
    const { svc, outbox, hm } = build({
      prevStatus: 'OK',
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
      handling: { ack: { severity: 'CRITICAL', reason: 'DRIFT_CRITICAL' } },
    });
    await svc.sweep();
    expect(hm.modelHealthAck.updateMany).toHaveBeenCalled();
    expect(outbox.enqueueDigest).toHaveBeenCalledTimes(1);
  });

  it('a silent exit (stopped mid-alert) closes the acknowledgement', async () => {
    const { svc, outbox, hm } = build({
      prevStatus: 'ALERT',
      next: health('OFF', null),
      channels: [channel({})],
      handling: { ack: { severity: 'CRITICAL', reason: 'DRIFT_CRITICAL' } },
    });
    await svc.sweep();
    expect(hm.modelHealthAck.updateMany).toHaveBeenCalled();
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });
});

describe('NotificationEvaluatorService first evaluation (MODEL-HEALTH-TIMELINE)', () => {
  beforeEach(() => runningDeploy(true));
  afterEach(() => runningDeploy(false));

  it('records the opening event of a baseline that is already a problem, but sends nothing', async () => {
    const { svc, outbox, hm } = build({
      prevStatus: null,
      next: health('ALERT', 'DRIFT_CRITICAL'),
      channels: [channel({})],
    });
    await svc.sweep();
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
    const params = (outbox.enqueueInTx.mock.calls as unknown[][])[0][1] as {
      event: string;
      severity: string;
      fromStatus: string | null;
      toStatus: string;
      deliver: boolean;
    };
    expect(params).toMatchObject({
      event: 'MONITORING_ALERT',
      severity: 'CRITICAL',
      fromStatus: null,
      toStatus: 'alert',
      deliver: false,
    });
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
    expect(hm.modelHealthAck.updateMany).not.toHaveBeenCalled();
  });

  it('records nothing for a baseline that is healthy', async () => {
    const { svc, outbox } = build({
      prevStatus: null,
      next: health('OK', null),
      channels: [channel({})],
    });
    await svc.sweep();
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    expect(outbox.enqueueDigest).not.toHaveBeenCalled();
  });
});

function runningDeploy(on: boolean) {
  (deriveDeployStatuses as jest.Mock).mockResolvedValue(
    on ? { m1: { status: 'running' } } : {},
  );
}
