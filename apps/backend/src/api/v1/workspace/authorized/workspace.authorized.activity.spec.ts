/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { WorkspaceAuthorizedService } from './workspace.authorized.service';

// Permission and quota rules are tested elsewhere; here they simply allow.
jest.mock('@/lib/workspace-permission', () => ({
  ...jest.requireActual('@/lib/workspace-permission'),
  inviteBlocker: () => null,
}));
jest.mock('@/lib/workspace-limits', () => ({
  ...jest.requireActual('@/lib/workspace-limits'),
  assertWorkspaceCapacity: jest.fn(),
  loadWorkspaceLimits: jest.fn().mockResolvedValue(null),
}));

const NAMES: Record<string, { firstName: string; lastName: string }> = {
  'u-owner': { firstName: 'Ada', lastName: 'Lovelace' },
  'u-new': { firstName: 'Grace', lastName: 'Hopper' },
};

function make() {
  const tx = {
    workspaceMember: {
      create: jest.fn().mockResolvedValue({ id: 'm-new', userId: 'u-new' }),
    },
    workspaceLog: { create: jest.fn() },
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ id: 'u-new' }),
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in.map((id) => ({ id, ...(NAMES[id] ?? {}) })),
        ),
      ),
    },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Olefins Unit' }),
    },
    workspaceMember: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn(),
      count: jest.fn().mockResolvedValue(2),
      delete: jest.fn(),
    },
    activityEvent: { createMany: jest.fn() },
    workspaceLog: { create: jest.fn() },
    $transaction: jest.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    ),
  };
  const svc = new WorkspaceAuthorizedService(
    prisma as unknown as PrismaService,
  );
  // Membership checks are their own concern; let them pass.
  jest
    .spyOn(svc as any, 'resolveMemberManagement')
    .mockResolvedValue({ full: true });
  jest.spyOn(svc as any, 'assertIsOwner').mockResolvedValue(undefined);
  return { prisma, svc };
}

const written = (prisma: ReturnType<typeof make>['prisma']) =>
  prisma.activityEvent.createMany.mock.calls.flatMap(
    (c: [{ data: Record<string, unknown>[] }]) => c[0].data,
  );

describe('workspace activity — invite', () => {
  it('tells the new member, and the managers — but not the new member twice', async () => {
    const { prisma, svc } = make();

    await svc.inviteMember('ws-1', 'u-owner', {
      email: 'grace@example.test',
      role: 'STAFF',
    } as never);

    const rows = written(prisma);
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'ADDED_TO_WORKSPACE',
        audience: 'ACCOUNT',
        userId: 'u-new',
        workspaceId: 'ws-1',
        actorId: 'u-owner',
        hiddenFrom: ['u-owner'],
        payload: {
          workspaceName: 'Olefins Unit',
          actorName: 'Ada Lovelace',
          role: 'STAFF',
        },
      }),
      expect.objectContaining({
        kind: 'MEMBER_JOINED',
        audience: 'WORKSPACE',
        managersOnly: true,
        hiddenFrom: ['u-owner', 'u-new'],
        payload: expect.objectContaining({ targetName: 'Grace Hopper' }),
      }),
    ]);
    // Names only: the invite went by e-mail, the bell never carries it.
    expect(JSON.stringify(rows)).not.toContain('@example.test');
  });

  it('a failed activity write never fails the invite', async () => {
    const { prisma, svc } = make();
    prisma.activityEvent.createMany.mockRejectedValue(
      new Error('table missing'),
    );

    const res = await svc.inviteMember('ws-1', 'u-owner', {
      email: 'grace@example.test',
      role: 'STAFF',
    } as never);

    expect(res.statusCode).toBe(201);
  });
});

describe('workspace activity — remove and leave', () => {
  it('a removed member hears it directly (they are no longer one), the managers too', async () => {
    const { prisma, svc } = make();
    prisma.workspaceMember.findFirst.mockResolvedValue({
      id: 'm-new',
      userId: 'u-new',
      role: 'STAFF',
    });

    await svc.removeMember('ws-1', 'm-new', 'u-owner');

    expect(written(prisma)).toEqual([
      expect.objectContaining({
        kind: 'REMOVED_FROM_WORKSPACE',
        audience: 'ACCOUNT',
        userId: 'u-new',
      }),
      expect.objectContaining({
        kind: 'MEMBER_REMOVED',
        audience: 'WORKSPACE',
        managersOnly: true,
        hiddenFrom: ['u-owner', 'u-new'],
      }),
    ]);
  });

  it('a member who leaves tells only the managers', async () => {
    const { prisma, svc } = make();
    prisma.workspaceMember.findFirst.mockResolvedValue({
      id: 'm-new',
      userId: 'u-new',
      role: 'STAFF',
    });

    await svc.removeMember('ws-1', 'm-new', 'u-new');

    expect(written(prisma)).toEqual([
      expect.objectContaining({
        kind: 'MEMBER_LEFT',
        audience: 'WORKSPACE',
        payload: expect.objectContaining({ targetName: 'Grace Hopper' }),
      }),
    ]);
  });
});
