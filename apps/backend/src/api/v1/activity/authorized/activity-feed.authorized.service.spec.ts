/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { ActivityFeedAuthorizedService } from './activity-feed.authorized.service';

const member = { id: 'u-1', role: 'USER' } as Auth.UserPayload;

function make(marker: { lastReadAt: Date; clearedAt: Date | null } | null) {
  const prisma = {
    notificationReadMarker: {
      findUnique: jest.fn().mockResolvedValue(marker),
    },
    activityEvent: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
    },
    activityDismissal: { upsert: jest.fn() },
  };
  const svc = new ActivityFeedAuthorizedService(
    prisma as unknown as PrismaService,
  );
  return { prisma, svc };
}

const event = (over: Record<string, unknown> = {}) => ({
  id: 'ev-1',
  kind: 'ADDED_TO_WORKSPACE',
  audience: 'ACCOUNT',
  workspaceId: 'ws-1',
  payload: {
    workspaceName: 'Olefins Unit',
    actorName: 'Ada Lovelace',
    role: 'STAFF',
  },
  createdAt: new Date('2026-11-16T03:00:00.000Z'),
  ...over,
});

describe('ActivityFeedAuthorizedService.listService', () => {
  it('words each row server-side, links it, and marks what is new', async () => {
    const { prisma, svc } = make({
      lastReadAt: new Date('2026-11-16T02:00:00.000Z'),
      clearedAt: null,
    });
    prisma.activityEvent.findMany.mockResolvedValue([
      event(),
      event({
        id: 'ev-0',
        kind: 'REMOVED_FROM_WORKSPACE',
        createdAt: new Date('2026-11-16T01:00:00.000Z'),
      }),
    ]);

    const res = await svc.listService(member, undefined, undefined);

    expect(res.data.items).toEqual([
      {
        id: 'ev-1',
        kind: 'ADDED_TO_WORKSPACE',
        audience: 'ACCOUNT',
        headline: 'Ada Lovelace added you to “Olefins Unit” as Staff',
        href: '/plants/ws-1',
        workspaceName: 'Olefins Unit',
        createdAt: '2026-11-16T03:00:00.000Z',
        unread: true,
      },
      expect.objectContaining({
        id: 'ev-0',
        headline: 'You were removed from “Olefins Unit”',
        href: null,
        unread: false,
      }),
    ]);
  });

  it('uses the reader’s visibility rule and hides what they cleared', async () => {
    const cleared = new Date('2026-11-16T00:30:00.000Z');
    const { prisma, svc } = make({ lastReadAt: cleared, clearedAt: cleared });

    await svc.listService(member, undefined, 10);

    const args = prisma.activityEvent.findMany.mock.calls[0][0];
    const where = JSON.stringify(args.where);
    expect(where).toContain('"userId":"u-1"');
    expect(where).toContain('{"NOT":{"hiddenFrom":{"has":"u-1"}}}');
    expect(args.where.createdAt).toEqual({ gt: cleared });
    expect(args.take).toBe(10);
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('a bad cursor is a 400, a full page has a next cursor', async () => {
    const { prisma, svc } = make(null);
    await expect(svc.listService(member, 'nope', undefined)).rejects.toThrow(
      'Invalid cursor',
    );

    prisma.activityEvent.findMany.mockResolvedValue([event()]);
    const res = await svc.listService(member, undefined, 1);
    expect(res.data.nextCursor).toBe('2026-11-16T03:00:00.000Z');
  });
});

describe('ActivityFeedAuthorizedService.unreadCountService', () => {
  it('counts after the later of "read" and "cleared" — one watermark with the model events', async () => {
    const { prisma, svc } = make({
      lastReadAt: new Date('2026-11-16T01:00:00.000Z'),
      clearedAt: new Date('2026-11-16T02:00:00.000Z'),
    });
    prisma.activityEvent.count.mockResolvedValue(3);

    const res = await svc.unreadCountService(member);

    expect(res.data.count).toBe(3);
    expect(prisma.activityEvent.count.mock.calls[0][0].where.createdAt).toEqual(
      { gt: new Date('2026-11-16T02:00:00.000Z') },
    );
  });
});

describe('ActivityFeedAuthorizedService.dismissService', () => {
  it('hides an event the reader can see, for them only', async () => {
    const { prisma, svc } = make(null);
    prisma.activityEvent.findFirst.mockResolvedValue({ id: 'ev-1' });

    await svc.dismissService(member, 'ev-1');

    expect(prisma.activityDismissal.upsert).toHaveBeenCalledWith({
      where: { userId_eventId: { userId: 'u-1', eventId: 'ev-1' } },
      create: { userId: 'u-1', eventId: 'ev-1' },
      update: {},
    });
  });

  it('one they cannot see is a 404, never a confirmation it exists', async () => {
    const { prisma, svc } = make(null);
    prisma.activityEvent.findFirst.mockResolvedValue(null);
    await expect(svc.dismissService(member, 'ev-x')).rejects.toThrow(
      'Activity not found',
    );
    expect(prisma.activityDismissal.upsert).not.toHaveBeenCalled();
  });
});
