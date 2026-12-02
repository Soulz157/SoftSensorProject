import { SubscriptionExpiryService } from './subscription-expiry.service';
import { DAY_MS } from './subscription-expiry.logic';

const NOW = new Date('2026-11-10T00:00:00.000Z');

function sub(
  daysFromNow: number,
  over: { optIn?: boolean; id?: string; plan?: string } = {},
) {
  return {
    id: over.id ?? 'sub-1',
    userId: 'user-1',
    endDate: new Date(NOW.getTime() + daysFromNow * DAY_MS),
    plan: { name: over.plan ?? 'PRO' },
    user: { subscriptionEmailOptIn: over.optIn ?? true },
  };
}

function build(subs: ReturnType<typeof sub>[], flipCount = 1) {
  const tx = {
    subscription: {
      updateMany: jest.fn().mockResolvedValue({ count: flipCount }),
    },
    userNotification: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    subscription: { findMany: jest.fn().mockResolvedValue(subs) },
    userNotification: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  };
  const email = { drain: jest.fn().mockResolvedValue(undefined) };
  const service = new SubscriptionExpiryService(
    prisma as never,
    email as never,
  );
  return { prisma, tx, email, service };
}

type CreateManyArg = {
  data: Array<{
    userId: string;
    kind: string;
    severity: string;
    dedupeKey: string;
    emailStatus: string | null;
    payload: { daysLeft: number; planName: string };
  }>;
  skipDuplicates: boolean;
};
const created = (fn: jest.Mock) =>
  (fn.mock.calls as unknown[][]).map((c) => c[0] as CreateManyArg);

describe('SubscriptionExpiryService.sweep', () => {
  it('only reads live, paid, non-deleted subscriptions within 30 days', async () => {
    const { prisma, service } = build([]);
    await service.sweep(NOW);
    const arg = (
      prisma.subscription.findMany.mock.calls as unknown[][]
    )[0][0] as {
      where: {
        status: { in: string[] };
        plan: { name: { not: string } };
        user: { deletedAt: null };
        endDate: { lte: Date };
      };
    };
    expect(arg.where.status.in).toEqual(['ACTIVE', 'TRIALING']);
    expect(arg.where.plan.name.not).toBe('FREE');
    expect(arg.where.user.deletedAt).toBeNull();
    expect(arg.where.endDate.lte).toEqual(
      new Date(NOW.getTime() + 30 * DAY_MS),
    );
  });

  it.each([
    [20, 'T-30', 'INFO'],
    [6.5, 'T-7', 'WARNING'],
    [0.5, 'T-1', 'WARNING'],
  ])(
    'raises the %s-day notice with the right key and severity',
    async (days, keyPart, severity) => {
      const { prisma, service } = build([sub(days)]);
      await service.sweep(NOW);
      const [call] = created(prisma.userNotification.createMany);
      expect(call.data[0]).toMatchObject({
        userId: 'user-1',
        kind: 'SUBSCRIPTION_EXPIRING',
        severity,
        dedupeKey: `sub:sub-1:${keyPart}`,
      });
      expect(call.skipDuplicates).toBe(true);
    },
  );

  it('does nothing for a plan further out than 30 days', async () => {
    const { prisma, service } = build([sub(45)]);
    await service.sweep(NOW);
    expect(prisma.userNotification.createMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('queues the email when the user has not opted out, and not when they have', async () => {
    const on = build([sub(6.5, { optIn: true })]);
    await on.service.sweep(NOW);
    expect(
      created(on.prisma.userNotification.createMany)[0].data[0].emailStatus,
    ).toBe('PENDING');

    const off = build([sub(6.5, { optIn: false })]);
    await off.service.sweep(NOW);
    expect(
      created(off.prisma.userNotification.createMany)[0].data[0].emailStatus,
    ).toBeNull();
  });

  it('expires a plan past its end date and announces it once, in one transaction', async () => {
    const { prisma, tx, service } = build([sub(-1)]);
    await service.sweep(NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const flip = (
      tx.subscription.updateMany.mock.calls as unknown[][]
    )[0][0] as {
      where: { id: string; status: { in: string[] } };
      data: { status: string };
    };
    expect(flip.data.status).toBe('EXPIRED');
    expect(flip.where.status.in).toEqual(['ACTIVE', 'TRIALING']);
    const [call] = created(tx.userNotification.createMany);
    expect(call.data[0]).toMatchObject({
      kind: 'SUBSCRIPTION_EXPIRED',
      severity: 'CRITICAL',
      dedupeKey: 'sub:sub-1:EXPIRED',
    });
    expect(call.data[0].payload.daysLeft).toBe(0);
    // Not announced outside the transaction.
    expect(prisma.userNotification.createMany).not.toHaveBeenCalled();
  });

  it('expires at the exact end date', async () => {
    const { tx, service } = build([sub(0)]);
    await service.sweep(NOW);
    expect(tx.subscription.updateMany).toHaveBeenCalledTimes(1);
  });

  it('announces nothing when another instance already flipped it', async () => {
    const { tx, service } = build([sub(-1)], 0);
    await service.sweep(NOW);
    expect(tx.userNotification.createMany).not.toHaveBeenCalled();
  });

  it('keeps going when one subscription fails, and still drains email', async () => {
    const { prisma, email, service } = build([
      sub(6.5, { id: 'bad' }),
      sub(6.5, { id: 'good' }),
    ]);
    prisma.userNotification.createMany
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValueOnce({ count: 1 });
    await service.sweep(NOW);
    const keys = created(prisma.userNotification.createMany).map(
      (c) => c.data[0].dedupeKey,
    );
    expect(keys).toEqual(['sub:bad:T-7', 'sub:good:T-7']);
    expect(email.drain).toHaveBeenCalledTimes(1);
  });

  it('does not overlap itself', async () => {
    const { prisma, service } = build([]);
    let release: () => void = () => undefined;
    prisma.subscription.findMany.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve([]);
      }),
    );
    const first = service.sweep(NOW);
    await service.sweep(NOW); // returns immediately: a pass is running.
    expect(prisma.subscription.findMany).toHaveBeenCalledTimes(1);
    release();
    await first;
  });
});
