import { UserNotificationAuthorizedService } from './user-notification.authorized.service';

const user = { id: 'user-1' } as Auth.UserPayload;

function build() {
  const prisma = {
    userNotification: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  return {
    prisma,
    service: new UserNotificationAuthorizedService(prisma as never),
  };
}

describe('UserNotificationAuthorizedService', () => {
  it('lists only the caller’s notices, newest first, with their unread count', async () => {
    const { prisma, service } = build();
    prisma.userNotification.findMany.mockResolvedValue([
      {
        id: 'n-1',
        kind: 'SUBSCRIPTION_EXPIRING',
        severity: 'WARNING',
        payload: { planName: 'PRO' },
        readAt: null,
        createdAt: new Date('2026-11-10T00:00:00.000Z'),
      },
      {
        id: 'n-2',
        kind: 'SUBSCRIPTION_EXPIRED',
        severity: 'CRITICAL',
        payload: {},
        readAt: new Date('2026-11-11T00:00:00.000Z'),
        createdAt: new Date('2026-11-09T00:00:00.000Z'),
      },
    ]);
    prisma.userNotification.count.mockResolvedValue(1);

    const res = await service.listService(user);

    const find = (
      prisma.userNotification.findMany.mock.calls as unknown[][]
    )[0][0] as {
      where: { userId: string };
      orderBy: { createdAt: string };
    };
    expect(find.where).toEqual({ userId: 'user-1' });
    expect(find.orderBy).toEqual({ createdAt: 'desc' });
    expect(
      (prisma.userNotification.count.mock.calls as unknown[][])[0][0],
    ).toEqual({ where: { userId: 'user-1', readAt: null } });
    expect(res.data.unreadCount).toBe(1);
    expect(res.data.items.map((i) => [i.id, i.read])).toEqual([
      ['n-1', false],
      ['n-2', true],
    ]);
  });

  it('marks everything unread as read when no ids are given', async () => {
    const { prisma, service } = build();
    await service.markReadService(user, undefined);
    const arg = (
      prisma.userNotification.updateMany.mock.calls as unknown[][]
    )[0][0] as { where: Record<string, unknown> };
    expect(arg.where).toEqual({ userId: 'user-1', readAt: null });
  });

  it('limits mark-read to the caller’s own rows even for another user’s id', async () => {
    const { prisma, service } = build();
    await service.markReadService(user, ['n-other']);
    const arg = (
      prisma.userNotification.updateMany.mock.calls as unknown[][]
    )[0][0] as { where: Record<string, unknown> };
    expect(arg.where).toEqual({
      userId: 'user-1',
      readAt: null,
      id: { in: ['n-other'] },
    });
  });

  it('reads and updates the email preference for the caller only', async () => {
    const { prisma, service } = build();
    prisma.user.findUnique.mockResolvedValue({ subscriptionEmailOptIn: true });
    prisma.user.update.mockResolvedValue({ subscriptionEmailOptIn: false });

    const got = await service.preferencesService(user);
    expect(got.data.subscriptionEmailOptIn).toBe(true);
    expect(
      (prisma.user.findUnique.mock.calls as unknown[][])[0][0],
    ).toMatchObject({ where: { id: 'user-1' } });

    const set = await service.updatePreferencesService(user, false);
    expect(set.data.subscriptionEmailOptIn).toBe(false);
    expect((prisma.user.update.mock.calls as unknown[][])[0][0]).toMatchObject({
      where: { id: 'user-1' },
      data: { subscriptionEmailOptIn: false },
    });
  });

  it('answers 404 when the user row is gone', async () => {
    const { prisma, service } = build();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.preferencesService(user)).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
