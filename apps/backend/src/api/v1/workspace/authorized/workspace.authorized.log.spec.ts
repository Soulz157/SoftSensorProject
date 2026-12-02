/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { WorkspaceAuthorizedService } from './workspace.authorized.service';

// Permission and quota rules are tested elsewhere; here they simply allow.
jest.mock('@/lib/workspace-permission', () => ({
  ...jest.requireActual('@/lib/workspace-permission'),
  inviteBlocker: () => null,
  roleChangeBlocker: () => null,
}));
jest.mock('@/lib/workspace-limits', () => ({
  ...jest.requireActual('@/lib/workspace-limits'),
  assertWorkspaceCapacity: jest.fn(),
  loadWorkspaceLimits: jest.fn().mockResolvedValue(null),
}));

const BOB = { id: 'u-bob', firstName: 'Bob', lastName: 'Marley' };

function make(opts: { logFails?: boolean } = {}) {
  const logCreate = jest.fn((args: unknown) =>
    opts.logFails
      ? Promise.reject(new Error('log down'))
      : Promise.resolve(args),
  );
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ id: 'u-bob' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'ws-1',
        ownerId: 'u-owner',
        name: 'Olefins',
        color: '#111111',
        icon: 'factory',
        description: null,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    workspaceMember: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue({
        id: 'm-1',
        userId: 'u-bob',
        role: 'VIEWER',
        permissions: [],
        user: BOB,
      }),
      count: jest.fn().mockResolvedValue(2),
      create: jest.fn().mockResolvedValue({ id: 'm-new', user: BOB }),
      update: jest.fn().mockResolvedValue({ id: 'm-1', user: BOB }),
      delete: jest.fn().mockResolvedValue({}),
    },
    workspaceLog: { create: logCreate },
    activityEvent: { createMany: jest.fn() },
  };
  // A log failure inside a transaction must undo the action: model that by
  // letting the transaction reject, and recording what it would have kept.
  prisma.$transaction = jest.fn(async (arg: unknown) => {
    if (typeof arg === 'function')
      return (arg as (t: unknown) => unknown)(prisma);
    return Promise.all(arg as unknown[]);
  });
  const svc = new WorkspaceAuthorizedService(
    prisma as unknown as PrismaService,
  );
  jest
    .spyOn(svc as any, 'resolveMemberManagement')
    .mockResolvedValue({ full: true });
  jest.spyOn(svc as any, 'assertIsOwner').mockResolvedValue(undefined);
  return { prisma, svc, logCreate };
}

const logged = (m: jest.Mock) =>
  m.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);

describe('workspace log — members', () => {
  it('an invite writes MEMBER_INVITED with the person and the role, by the inviter', async () => {
    const { svc, logCreate } = make();
    await svc.inviteMember('ws-1', 'u-owner', {
      email: 'bob@example.test',
      role: 'STAFF',
    });
    expect(logged(logCreate)).toEqual([
      {
        workspaceId: 'ws-1',
        userId: 'u-owner',
        action: 'MEMBER_INVITED',
        details: { target: 'Bob Marley', to: 'STAFF' },
      },
    ]);
  });

  it('never stores the invited address — a name, not an e-mail', async () => {
    const { svc, logCreate } = make();
    await svc.inviteMember('ws-1', 'u-owner', {
      email: 'bob@example.test',
      role: 'STAFF',
    });
    expect(JSON.stringify(logged(logCreate))).not.toMatch(/@/);
  });

  it('a role change records both roles', async () => {
    const { svc, logCreate } = make();
    await svc.updateMemberRole('ws-1', 'm-1', 'u-owner', { role: 'STAFF' });
    expect(logged(logCreate)).toEqual([
      {
        workspaceId: 'ws-1',
        userId: 'u-owner',
        action: 'MEMBER_ROLE_CHANGED',
        details: { target: 'Bob Marley', from: 'VIEWER', to: 'STAFF' },
      },
    ]);
  });

  it('removing someone and leaving are different lines', async () => {
    const removed = make();
    await removed.svc.removeMember('ws-1', 'm-1', 'u-owner');
    expect(logged(removed.logCreate)[0]).toMatchObject({
      action: 'MEMBER_REMOVED',
      userId: 'u-owner',
    });
    const left = make();
    await left.svc.removeMember('ws-1', 'm-1', 'u-bob');
    expect(logged(left.logCreate)[0]).toMatchObject({
      action: 'MEMBER_LEFT',
      userId: 'u-bob',
    });
  });

  it('is written in the SAME transaction: a log that fails fails the action', async () => {
    const { svc, prisma } = make({ logFails: true });
    await expect(
      svc.updateMemberRole('ws-1', 'm-1', 'u-owner', { role: 'STAFF' }),
    ).rejects.toThrow('log down');
    // The role update and the log went through one $transaction call.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.workspaceMember.update).toHaveBeenCalledTimes(1);
  });
});

describe('workspace log — settings', () => {
  const owner = { id: 'u-owner', role: 'USER' } as Auth.UserPayload;

  it('records what changed, before to after', async () => {
    const { svc, logCreate } = make();
    await svc.updateWorkspaceService('ws-1', owner, { name: 'Olefins Unit' });
    expect(logged(logCreate)).toEqual([
      {
        workspaceId: 'ws-1',
        userId: 'u-owner',
        action: 'UPDATED',
        details: {
          changed: [{ field: 'name', from: 'Olefins', to: 'Olefins Unit' }],
        },
      },
    ]);
  });

  it('a save that changes nothing leaves no trace', async () => {
    const { svc, logCreate, prisma } = make();
    await svc.updateWorkspaceService('ws-1', owner, {
      name: 'Olefins',
      color: '#111111',
    });
    expect(logCreate).not.toHaveBeenCalled();
    expect(prisma.workspace.update).toHaveBeenCalledTimes(1);
  });

  it('deleting the workspace is its own DELETED line', async () => {
    const { svc, logCreate, prisma } = make();
    prisma.workspace.findUnique.mockResolvedValue({
      ownerId: 'u-owner',
      deletedAt: null,
    });
    await svc.deleteWorkspace('ws-1', 'u-owner');
    expect(logged(logCreate)[0]).toMatchObject({
      action: 'DELETED',
      userId: 'u-owner',
    });
  });
});
