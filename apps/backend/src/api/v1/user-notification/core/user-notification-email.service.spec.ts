import {
  UserNotificationEmailService,
  noticeFrom,
} from './user-notification-email.service';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'n-1',
  kind: 'SUBSCRIPTION_EXPIRING',
  payload: {
    subscriptionId: 'sub-1',
    planName: 'PRO',
    endDate: '2026-11-17T00:00:00.000Z',
    daysLeft: 7,
  },
  createdAt: new Date('2026-11-10T00:00:00.000Z'),
  emailAttempts: 0,
  user: { email: 'a@b.co', subscriptionEmailOptIn: true },
  ...over,
});

function build(claim = 1) {
  const prisma = {
    userNotification: {
      updateMany: jest.fn().mockResolvedValue({ count: claim }),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const mail = { sendSubscriptionExpiryEmail: jest.fn() };
  mail.sendSubscriptionExpiryEmail.mockResolvedValue(undefined);
  const service = new UserNotificationEmailService(
    prisma as never,
    mail as never,
  );
  return { prisma, mail, service };
}

const lastUpdate = (fn: jest.Mock) =>
  (fn.mock.calls as unknown[][]).at(-1)![0] as {
    data: Record<string, unknown>;
  };

describe('UserNotificationEmailService.attempt', () => {
  it('sends and marks SENT', async () => {
    const { prisma, mail, service } = build();
    await service.attempt(row());
    expect(mail.sendSubscriptionExpiryEmail).toHaveBeenCalledWith(
      'a@b.co',
      expect.objectContaining({
        planName: 'PRO',
        daysLeft: 7,
        expired: false,
      }),
    );
    expect(lastUpdate(prisma.userNotification.update).data).toMatchObject({
      emailStatus: 'SENT',
    });
  });

  it('does not send when another instance already claimed the row', async () => {
    const { mail, service } = build(0);
    await service.attempt(row());
    expect(mail.sendSubscriptionExpiryEmail).not.toHaveBeenCalled();
  });

  it('drops the email, without sending, when the user opted out after the notice was made', async () => {
    const { prisma, mail, service } = build();
    await service.attempt(
      row({ user: { email: 'a@b.co', subscriptionEmailOptIn: false } }),
    );
    expect(mail.sendSubscriptionExpiryEmail).not.toHaveBeenCalled();
    expect(lastUpdate(prisma.userNotification.updateMany).data).toEqual({
      emailStatus: null,
    });
  });

  it('puts a failed send back to PENDING with the attempt counted', async () => {
    const { prisma, mail, service } = build();
    mail.sendSubscriptionExpiryEmail.mockRejectedValue(new Error('smtp down'));
    await service.attempt(row({ emailAttempts: 1 }));
    expect(lastUpdate(prisma.userNotification.update).data).toMatchObject({
      emailStatus: 'PENDING',
      emailAttempts: 2,
      emailLastError: 'smtp down',
    });
  });

  it('gives up with FAILED once the attempt limit is reached', async () => {
    const { prisma, mail, service } = build();
    mail.sendSubscriptionExpiryEmail.mockRejectedValue(new Error('smtp down'));
    await service.attempt(row({ emailAttempts: 4 }));
    expect(lastUpdate(prisma.userNotification.update).data).toMatchObject({
      emailStatus: 'FAILED',
      emailAttempts: 5,
    });
  });
});

describe('UserNotificationEmailService.drain', () => {
  it('carries on past a row that throws unexpectedly', async () => {
    const { prisma, mail, service } = build();
    prisma.userNotification.findMany.mockResolvedValue([
      row({ id: 'n-1' }),
      row({ id: 'n-2' }),
    ]);
    prisma.userNotification.updateMany
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValue({ count: 1 });
    await service.drain();
    expect(mail.sendSubscriptionExpiryEmail).toHaveBeenCalledTimes(1);
  });
});

describe('noticeFrom', () => {
  it('marks an expired notice and keeps the stored plan and date', () => {
    const n = noticeFrom(
      row({
        kind: 'SUBSCRIPTION_EXPIRED',
        payload: {
          planName: 'PRO',
          endDate: '2026-11-09T00:00:00.000Z',
          daysLeft: 0,
        },
      }),
    );
    expect(n.expired).toBe(true);
    expect(n.endDate.toISOString()).toBe('2026-11-09T00:00:00.000Z');
  });

  it('still produces a usable notice from a malformed payload', () => {
    const n = noticeFrom(row({ payload: { endDate: 'not a date' } }));
    expect(n.planName).toBe('Subscription');
    expect(Number.isNaN(n.endDate.getTime())).toBe(false);
    expect(n.daysLeft).toBe(0);
  });
});
