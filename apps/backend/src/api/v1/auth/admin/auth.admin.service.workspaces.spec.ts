import { AuthAdminService } from './auth.admin.service';
import type { PrismaService } from '@softsensor/prisma';

jest.mock('@softsensor/common', () => ({
  AppException: class AppException extends Error {},
}));
jest.mock('@softsensor/prisma', () => ({ PrismaService: class {} }));

/**
 * Admin Activity Log: which workspaces each user belongs to, and which ones
 * they actually worked in over the same 7 days the login count covers.
 * Membership comes from WorkspaceMember; work from WorkspaceLog (who did what
 * in a workspace). Deleted workspaces are never shown.
 */

/** The first call's argument, typed just enough to read its filter. */
interface QueryArgs {
  by?: string[];
  where: Record<string, unknown>;
}
const argsOf = (fn: jest.Mock): QueryArgs =>
  (fn.mock.calls as [QueryArgs][])[0][0];

const T0 = new Date('2026-11-19T08:00:00.000Z');
const ws = (id: string, name: string) => ({
  id,
  name,
  icon: 'gauge',
  color: 'blue',
});

function build(over: {
  users?: { id: string }[];
  members?: unknown[];
  activity?: unknown[];
  extraWorkspaces?: unknown[];
}) {
  const users = (over.users ?? [{ id: 'u1' }]).map((u) => ({
    firstName: 'A',
    lastName: 'B',
    email: `${u.id}@example.com`,
    role: 'USER',
    createdAt: T0,
    ...u,
  }));
  const prisma = {
    user: {
      findMany: jest.fn().mockReturnValue('FIND'),
      count: jest.fn().mockReturnValue('COUNT'),
    },
    authLog: { groupBy: jest.fn().mockResolvedValue([]) },
    workspaceMember: {
      findMany: jest.fn().mockResolvedValue(over.members ?? []),
    },
    workspaceLog: {
      groupBy: jest.fn().mockResolvedValue(over.activity ?? []),
    },
    workspace: {
      findMany: jest.fn().mockResolvedValue(over.extraWorkspaces ?? []),
    },
    $transaction: jest.fn().mockResolvedValue([users, users.length]),
  };
  return {
    prisma,
    service: new AuthAdminService(prisma as unknown as PrismaService),
  };
}

describe('AuthAdminService.listUserStats — workspaces per user', () => {
  it('lists memberships with role, active ones first, with 7-day action counts', async () => {
    const { service } = build({
      members: [
        { userId: 'u1', role: 'VIEWER', workspace: ws('w-a', 'Alpha') },
        { userId: 'u1', role: 'OWNER', workspace: ws('w-b', 'Bravo') },
      ],
      activity: [
        {
          userId: 'u1',
          workspaceId: 'w-a',
          _count: { id: 7 },
          _max: { createdAt: T0 },
        },
      ],
    });

    const res = await service.listUserStats({ page: 1, limit: 10 });

    expect(res.data.items[0].workspaces).toEqual([
      {
        id: 'w-a',
        name: 'Alpha',
        icon: 'gauge',
        color: 'blue',
        role: 'VIEWER',
        actions7d: 7,
        lastActionAt: T0.toISOString(),
      },
      {
        id: 'w-b',
        name: 'Bravo',
        icon: 'gauge',
        color: 'blue',
        role: 'OWNER',
        actions7d: 0,
        lastActionAt: null,
      },
    ]);
  });

  it('keeps work done in a workspace the user is not a member of, with role null', async () => {
    const { service, prisma } = build({
      activity: [
        {
          userId: 'u1',
          workspaceId: 'w-x',
          _count: { id: 2 },
          _max: { createdAt: T0 },
        },
      ],
      extraWorkspaces: [ws('w-x', 'Xray')],
    });

    const res = await service.listUserStats({ page: 1, limit: 10 });

    expect(prisma.workspace.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['w-x'] }, deletedAt: null },
      }),
    );
    expect(res.data.items[0].workspaces).toEqual([
      expect.objectContaining({ id: 'w-x', role: null, actions7d: 2 }),
    ]);
  });

  it('queries only the page’s users, only live workspaces, over the same 7 days', async () => {
    const { service, prisma } = build({ users: [{ id: 'u1' }, { id: 'u2' }] });

    await service.listUserStats({ page: 1, limit: 10 });

    const memberArgs = argsOf(prisma.workspaceMember.findMany);
    expect(memberArgs.where).toEqual({
      userId: { in: ['u1', 'u2'] },
      workspace: { deletedAt: null },
    });
    const logArgs = argsOf(prisma.workspaceLog.groupBy);
    expect(logArgs.by).toEqual(['userId', 'workspaceId']);
    expect(logArgs.where.userId).toEqual({ in: ['u1', 'u2'] });
    expect(logArgs.where.workspace).toEqual({ deletedAt: null });
    const loginSince = argsOf(prisma.authLog.groupBy).where.createdAt;
    expect(logArgs.where.createdAt).toEqual(loginSince);
    // Every workspace was a membership: no extra name lookup.
    expect(prisma.workspace.findMany).not.toHaveBeenCalled();
  });

  it('is an empty list, not missing, for a user in no workspace', async () => {
    const { service } = build({});
    const res = await service.listUserStats({ page: 1, limit: 10 });
    expect(res.data.items[0].workspaces).toEqual([]);
  });

  it('asks nothing more when the page is empty', async () => {
    const { service, prisma } = build({ users: [] });
    await service.listUserStats({ page: 1, limit: 10 });
    expect(prisma.workspaceMember.findMany).not.toHaveBeenCalled();
    expect(prisma.workspaceLog.groupBy).not.toHaveBeenCalled();
  });
});

describe('AuthAdminService.activitySummary — platform totals (7 days)', () => {
  function summary(over: {
    loginUsers?: unknown[];
    logins?: number;
    activity?: unknown[];
    workspaces?: unknown[];
  }) {
    const prisma = {
      authLog: {
        groupBy: jest.fn().mockResolvedValue(over.loginUsers ?? []),
        count: jest.fn().mockResolvedValue(over.logins ?? 0),
      },
      workspaceLog: {
        groupBy: jest.fn().mockResolvedValue(over.activity ?? []),
      },
      workspace: {
        findMany: jest.fn().mockResolvedValue(over.workspaces ?? []),
      },
    };
    return {
      prisma,
      service: new AuthAdminService(prisma as unknown as PrismaService),
    };
  }

  it('totals sign-ins and ranks workspaces by actions, with distinct active users', async () => {
    const later = new Date('2026-11-19T09:00:00.000Z');
    const { service } = summary({
      loginUsers: [{ userId: 'u1' }, { userId: 'u2' }],
      logins: 9,
      activity: [
        {
          workspaceId: 'w-a',
          userId: 'u1',
          _count: { id: 3 },
          _max: { createdAt: T0 },
        },
        {
          workspaceId: 'w-a',
          userId: 'u2',
          _count: { id: 1 },
          _max: { createdAt: later },
        },
        {
          workspaceId: 'w-b',
          userId: 'u1',
          _count: { id: 10 },
          _max: { createdAt: T0 },
        },
      ],
      workspaces: [ws('w-a', 'Alpha'), ws('w-b', 'Bravo')],
    });

    const res = await service.activitySummary();

    expect(res.data).toEqual({
      signedInUsers7d: 2,
      logins7d: 9,
      activeUsers7d: 2,
      activeWorkspaces7d: 2,
      actions7d: 14,
      workspaces: [
        {
          id: 'w-b',
          name: 'Bravo',
          icon: 'gauge',
          color: 'blue',
          activeUsers: 1,
          actions7d: 10,
          lastActionAt: T0.toISOString(),
        },
        {
          id: 'w-a',
          name: 'Alpha',
          icon: 'gauge',
          color: 'blue',
          activeUsers: 2,
          actions7d: 4,
          lastActionAt: later.toISOString(),
        },
      ],
    });
  });

  it('never counts deleted users or deleted workspaces', async () => {
    const { service, prisma } = summary({});
    await service.activitySummary();
    expect(argsOf(prisma.authLog.groupBy).where.user).toEqual({
      deletedAt: null,
    });
    expect(argsOf(prisma.authLog.count).where.user).toEqual({
      deletedAt: null,
    });
    expect(argsOf(prisma.workspaceLog.groupBy).where.workspace).toEqual({
      deletedAt: null,
    });
  });

  it('is all zeros with no activity, and looks up no workspace', async () => {
    const { service, prisma } = summary({});
    const res = await service.activitySummary();
    expect(res.data).toMatchObject({
      signedInUsers7d: 0,
      activeWorkspaces7d: 0,
      actions7d: 0,
      workspaces: [],
    });
    expect(prisma.workspace.findMany).not.toHaveBeenCalled();
  });
});
