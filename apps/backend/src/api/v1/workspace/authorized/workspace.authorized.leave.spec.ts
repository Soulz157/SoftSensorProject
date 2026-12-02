/* eslint-disable @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { WorkspaceAuthorizedService } from './workspace.authorized.service';

/**
 * Leave workspace. `Workspace.ownerId` grants owner access by itself, so the
 * primary owner leaving hands it to another Owner in the same transaction;
 * without another Owner they cannot leave.
 */

function make(opts: { heir: { userId: string } | null; role?: string }) {
  const prisma: Record<string, any> = {
    user: { findMany: jest.fn().mockResolvedValue([]) },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'ws-1',
        ownerId: 'u-owner',
        name: 'Olefins',
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    workspaceMember: {
      findFirst: jest
        .fn()
        // 1st: the member being removed; 2nd: the heir lookup.
        .mockResolvedValueOnce({
          id: 'm-owner',
          userId: 'u-owner',
          role: opts.role ?? 'OWNER',
          user: { firstName: 'Ann', lastName: 'Lee' },
        })
        .mockResolvedValueOnce(opts.heir),
      count: jest.fn().mockResolvedValue(2),
      delete: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workspaceLog: { create: jest.fn((a: unknown) => Promise.resolve(a)) },
    activityEvent: { createMany: jest.fn() },
  };
  prisma.$transaction = jest.fn((arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => unknown)(prisma),
  );
  const svc = new WorkspaceAuthorizedService(
    prisma as unknown as PrismaService,
  );
  return { svc, prisma };
}

describe('leaving a workspace', () => {
  it('the primary owner hands the workspace to another Owner as they leave', async () => {
    const { svc, prisma } = make({ heir: { userId: 'u-second' } });
    await svc.removeMember('ws-1', 'm-owner', 'u-owner');
    expect(prisma.workspace.update).toHaveBeenCalledWith({
      where: { id: 'ws-1' },
      data: { ownerId: 'u-second' },
    });
    expect(prisma.workspaceMember.delete).toHaveBeenCalledWith({
      where: { id: 'm-owner' },
    });
  });

  it('refuses the primary owner when no other Owner exists', async () => {
    const { svc, prisma } = make({ heir: null, role: 'STAFF' });
    await expect(
      svc.removeMember('ws-1', 'm-owner', 'u-owner'),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.workspaceMember.delete).not.toHaveBeenCalled();
  });
});
