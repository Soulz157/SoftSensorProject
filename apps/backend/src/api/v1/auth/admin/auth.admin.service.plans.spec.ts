import { AuthAdminService } from './auth.admin.service';
import type { PrismaService } from '@softsensor/prisma';

jest.mock('@softsensor/common', () => ({
  AppException: class AppException extends Error {},
}));
jest.mock('@softsensor/prisma', () => ({ PrismaService: class {} }));

/**
 * Admin User Management: each user's plan PERIOD (start, end, status) so the
 * page can say how long is left or when it ended, and the platform totals for
 * its header. Expiry rules are the sweep's own (subscription-expiry.logic):
 * FREE never expires a user's access; a live plan whose end has passed is
 * expired even before the sweep has flipped its status.
 */

const NOW = new Date('2026-11-19T00:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

beforeAll(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterAll(() => {
  jest.useRealTimers();
});

const sub = (
  status: 'ACTIVE' | 'TRIALING' | 'EXPIRED',
  plan: string,
  start: Date,
  end: Date,
) => ({
  status,
  startDate: start,
  endDate: end,
  plan: { id: plan, name: plan },
});

describe('AuthAdminService.listUsers — plan period', () => {
  function build(subscriptionsPerUser: unknown[][]) {
    const items = subscriptionsPerUser.map((subscriptions, i) => ({
      id: `u${i}`,
      email: `u${i}@example.com`,
      firstName: 'A',
      lastName: 'B',
      company: null,
      role: 'USER',
      createdAt: NOW,
      blockedAt: null,
      deletedAt: null,
      _count: { workspaces: 1 },
      subscriptions,
    }));
    const prisma = {
      user: {
        findMany: jest.fn().mockReturnValue('FIND'),
        count: jest.fn().mockReturnValue('COUNT'),
      },
      $transaction: jest.fn().mockResolvedValue([items, items.length]),
    };
    return {
      prisma,
      service: new AuthAdminService(prisma as unknown as PrismaService),
    };
  }

  it('asks for live AND expired plans with their dates, newest first', async () => {
    const { prisma, service } = build([[]]);
    await service.listUsers({ page: 1, limit: 10 });
    const select = (
      prisma.user.findMany.mock.calls as [
        { select: { subscriptions: Record<string, unknown> } },
      ][]
    )[0][0].select.subscriptions;
    expect(select).toMatchObject({
      where: { status: { in: ['ACTIVE', 'TRIALING', 'EXPIRED'] } },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(select.select)).toContain('endDate');
    expect(JSON.stringify(select.select)).toContain('startDate');
  });

  it('shows the live plan with its period', async () => {
    const live = sub('ACTIVE', 'PRO', day(-10), day(20));
    const { service } = build([[live]]);
    const res = await service.listUsers({ page: 1, limit: 10 });
    expect(res.data.items[0].subscriptions).toEqual([live]);
  });

  it('prefers a live plan over a newer-listed expired one', async () => {
    const expired = sub('EXPIRED', 'PRO', day(-90), day(-30));
    const live = sub('ACTIVE', 'FREE', day(-30), day(335));
    const { service } = build([[expired, live]]);
    const res = await service.listUsers({ page: 1, limit: 10 });
    expect(res.data.items[0].subscriptions).toEqual([live]);
  });

  it('falls back to the latest expired plan, so "expired when" is still known', async () => {
    const newest = sub('EXPIRED', 'PRO', day(-60), day(-5));
    const older = sub('EXPIRED', 'PRO', day(-120), day(-65));
    const { service } = build([[newest, older]]);
    const res = await service.listUsers({ page: 1, limit: 10 });
    expect(res.data.items[0].subscriptions).toEqual([newest]);
  });

  it('is an empty list for a user who never had a plan', async () => {
    const { service } = build([[]]);
    const res = await service.listUsers({ page: 1, limit: 10 });
    expect(res.data.items[0].subscriptions).toEqual([]);
  });
});

describe('AuthAdminService.usersSummary — plan totals', () => {
  function summary(users: number, subs: unknown[]) {
    const prisma = {
      user: { count: jest.fn().mockResolvedValue(users) },
      subscription: { findMany: jest.fn().mockResolvedValue(subs) },
    };
    return {
      prisma,
      service: new AuthAdminService(prisma as unknown as PrismaService),
    };
  }
  const row = (
    userId: string,
    status: 'ACTIVE' | 'TRIALING' | 'EXPIRED',
    end: Date,
  ) => ({ userId, status, endDate: end });

  it('counts paid plans running, ending within 30 days, and expired — one per person', async () => {
    const { service } = summary(10, [
      row('a', 'ACTIVE', day(200)), // running
      row('b', 'ACTIVE', day(12)), // running, ending soon
      row('c', 'TRIALING', day(30)), // 30 days left is "soon"
      row('d', 'EXPIRED', day(-3)), // expired
      row('e', 'EXPIRED', day(-90)), // expired long ago ...
      row('e', 'ACTIVE', day(40)), // ... but renewed: running, not expired
      row('f', 'ACTIVE', day(-1)), // live row past its end: expired
    ]);
    const res = await service.usersSummary();
    expect(res.data).toEqual({
      totalUsers: 10,
      paidRunning: 4,
      endingSoon: 2,
      expired: 2,
    });
  });

  it('leaves out FREE and deleted accounts in the query itself', async () => {
    const { prisma, service } = summary(0, []);
    await service.usersSummary();
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { deletedAt: null },
    });
    const where = (
      prisma.subscription.findMany.mock.calls as [
        { where: Record<string, unknown> },
      ][]
    )[0][0].where;
    expect(where).toMatchObject({
      status: { in: ['ACTIVE', 'TRIALING', 'EXPIRED'] },
      plan: { name: { not: 'FREE' } },
      user: { deletedAt: null },
    });
  });

  it('is all zeros with no paid plan', async () => {
    const { service } = summary(3, []);
    const res = await service.usersSummary();
    expect(res.data).toEqual({
      totalUsers: 3,
      paidRunning: 0,
      endingSoon: 0,
      expired: 0,
    });
  });
});
