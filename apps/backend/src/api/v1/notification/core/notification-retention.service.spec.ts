/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- jest mocks are `any` by design */
import { NotificationRetentionService } from './notification-retention.service';

const mockEnv = {
  NOTIFY_EVENT_RETENTION_DAYS: 90,
  NOTIFY_RETENTION_SWEEP_INTERVAL_MS: 0,
  WORKSPACE_LOG_RETENTION_DAYS: 365,
  DAILY_SUMMARY_RETENTION_DAYS: 400,
};
jest.mock('@/config/env.config', () => ({
  get env() {
    return mockEnv;
  },
}));

const DAY = 24 * 60 * 60 * 1000;

function build() {
  const del = () => jest.fn().mockResolvedValue({ count: 0 });
  const prisma = {
    notificationEvent: { deleteMany: del() },
    activityEvent: { deleteMany: del() },
    dailySummarySnapshot: { deleteMany: del() },
    workspaceLog: { deleteMany: del() },
  };
  return {
    prisma,
    service: new NotificationRetentionService(prisma as never),
  };
}

const cutoffDays = (fn: jest.Mock) => {
  const lt = (fn.mock.calls[0][0] as { where: { createdAt: { lt: Date } } })
    .where.createdAt.lt;
  return Math.round((Date.now() - lt.getTime()) / DAY);
};

describe('NotificationRetentionService.sweep', () => {
  beforeEach(() => {
    mockEnv.NOTIFY_EVENT_RETENTION_DAYS = 90;
    mockEnv.WORKSPACE_LOG_RETENTION_DAYS = 365;
    mockEnv.DAILY_SUMMARY_RETENTION_DAYS = 400;
  });

  it('keeps notification history 90 days, the who-did-what log a year, summaries 400 days', async () => {
    const { service, prisma } = build();
    await service.sweep();
    expect(cutoffDays(prisma.notificationEvent.deleteMany)).toBe(90);
    expect(cutoffDays(prisma.activityEvent.deleteMany)).toBe(90);
    // The Summary tab reads a year back: its snapshots get 400 days.
    expect(cutoffDays(prisma.dailySummarySnapshot.deleteMany)).toBe(400);
    expect(cutoffDays(prisma.workspaceLog.deleteMany)).toBe(365);
  });

  it('switching notification retention off does not skip the log sweep (and vice versa)', async () => {
    const a = build();
    mockEnv.NOTIFY_EVENT_RETENTION_DAYS = 0;
    await a.service.sweep();
    expect(a.prisma.notificationEvent.deleteMany).not.toHaveBeenCalled();
    expect(a.prisma.workspaceLog.deleteMany).toHaveBeenCalledTimes(1);

    const b = build();
    mockEnv.NOTIFY_EVENT_RETENTION_DAYS = 90;
    mockEnv.WORKSPACE_LOG_RETENTION_DAYS = 0;
    await b.service.sweep();
    expect(b.prisma.notificationEvent.deleteMany).toHaveBeenCalledTimes(1);
    // 0 means "do not delete", never "delete everything older than now".
    expect(b.prisma.workspaceLog.deleteMany).not.toHaveBeenCalled();
  });

  it('a failing notification sweep does not stop the log sweep', async () => {
    const { service, prisma } = build();
    prisma.notificationEvent.deleteMany.mockRejectedValue(new Error('db'));
    await service.sweep();
    expect(prisma.workspaceLog.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('summary retention 0 keeps snapshots forever, and does not stop the other sweeps', async () => {
    const { service, prisma } = build();
    mockEnv.DAILY_SUMMARY_RETENTION_DAYS = 0;
    await service.sweep();
    expect(prisma.dailySummarySnapshot.deleteMany).not.toHaveBeenCalled();
    expect(prisma.notificationEvent.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.workspaceLog.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('turning notification retention off does not stop the summary sweep', async () => {
    const { service, prisma } = build();
    mockEnv.NOTIFY_EVENT_RETENTION_DAYS = 0;
    await service.sweep();
    expect(prisma.dailySummarySnapshot.deleteMany).toHaveBeenCalledTimes(1);
  });
});
