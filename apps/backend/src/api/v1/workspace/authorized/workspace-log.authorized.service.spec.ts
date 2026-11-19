import { WorkspaceLogAuthorizedService } from './workspace-log.authorized.service';

const owner = { id: 'u-owner', role: 'USER' } as Auth.UserPayload;
const admin = { id: 'u-admin', role: 'ADMIN' } as Auth.UserPayload;
const Q = { page: 1, limit: 20 };

const row = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  action: 'MEMBER_ROLE_CHANGED',
  details: { target: 'Bob Marley', from: 'VIEWER', to: 'STAFF' },
  createdAt: new Date('2026-11-17T01:00:00Z'),
  user: { id: 'u-ada', firstName: 'Ada', lastName: 'Lovelace' },
  ...over,
});

function build(
  opts: {
    allowed?: boolean;
    viewer?: boolean;
    rows?: unknown[];
    total?: number;
  } = {},
) {
  const prisma = {
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.allowed === false ? null : { id: 'ws1' }),
    },
    workspaceMember: {
      findUnique: jest
        .fn()
        .mockResolvedValue(opts.viewer ? { id: 'm-viewer' } : null),
    },
    workspaceLog: {
      findMany: jest.fn((args: { distinct?: string[] }) =>
        Promise.resolve(
          args.distinct
            ? [
                {
                  user: { id: 'u-ada', firstName: 'Ada', lastName: 'Lovelace' },
                },
              ]
            : (opts.rows ?? [row()]),
        ),
      ),
      count: jest.fn().mockResolvedValue(opts.total ?? 1),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  };
  return {
    service: new WorkspaceLogAuthorizedService(prisma as never),
    prisma,
  };
}

describe('WorkspaceLogAuthorizedService.listService', () => {
  it('words each row from its stored details, with who and when', async () => {
    const { service } = build();
    const res = await service.listService('ws1', owner, Q);
    expect(res.data.items[0]).toMatchObject({
      id: 'l1',
      action: 'MEMBER_ROLE_CHANGED',
      category: 'MEMBERS',
      sentence: 'Ada Lovelace changed Bob Marley’s role from Viewer to Staff',
      actor: { id: 'u-ada', name: 'Ada Lovelace' },
      createdAt: '2026-11-17T01:00:00.000Z',
    });
    expect(res.data.total).toBe(1);
  });

  it('never returns an e-mail address, nor details it was not meant to show', async () => {
    const { service, prisma } = build({
      rows: [
        row({
          details: {
            target: 'Bob',
            from: 'VIEWER',
            to: 'STAFF',
            email: 'bob@example.test',
            secret: 'x',
          },
          user: {
            id: 'u-ada',
            firstName: 'Ada',
            lastName: 'Lovelace',
            email: 'ada@example.test',
          },
        }),
      ],
    });
    const res = await service.listService('ws1', owner, Q);
    expect(JSON.stringify(res.data)).not.toMatch(/@|secret/);
    // And the read never asks for an e-mail in the first place.
    const select = (
      prisma.workspaceLog.findMany.mock.calls[0][0] as {
        select: { user: { select: Record<string, boolean> } };
      }
    ).select;
    expect(select.user.select).not.toHaveProperty('email');
  });

  it('lists the people who have acted, for the "who" filter', async () => {
    const { service } = build();
    const res = await service.listService('ws1', owner, Q);
    expect(res.data.actors).toEqual([{ id: 'u-ada', name: 'Ada Lovelace' }]);
  });

  it('filters by person, category and plant-local day range (inclusive)', async () => {
    const { service, prisma } = build();
    await service.listService('ws1', owner, {
      ...Q,
      userId: 'u-ada',
      category: 'MEMBERS',
      from: '2026-11-10',
      to: '2026-11-11',
    });
    const where = (
      prisma.workspaceLog.findMany.mock.calls[0][0] as {
        where: Record<string, unknown>;
      }
    ).where as {
      workspaceId: string;
      userId: string;
      action: { in: string[] };
      createdAt: { gte: Date; lte: Date };
    };
    expect(where.workspaceId).toBe('ws1');
    expect(where.userId).toBe('u-ada');
    expect(where.action.in).toEqual(
      expect.arrayContaining(['MEMBER_INVITED', 'MEMBER_ROLE_CHANGED']),
    );
    expect(where.action.in).not.toContain('DATASET_CREATED');
    // Bangkok midnight of the 10th, to the last millisecond of the 11th.
    expect(where.createdAt.gte.toISOString()).toBe('2026-11-09T17:00:00.000Z');
    expect(where.createdAt.lte.toISOString()).toBe('2026-11-11T16:59:59.999Z');
  });

  it('pages, newest first', async () => {
    const { service, prisma } = build({ total: 45 });
    const res = await service.listService('ws1', owner, { page: 3, limit: 10 });
    const args = prisma.workspaceLog.findMany.mock.calls[0][0] as {
      skip: number;
      take: number;
      orderBy: unknown;
    };
    expect(args).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: { createdAt: 'desc' },
    });
    expect(res.data).toMatchObject({ total: 45, page: 3, limit: 10 });
  });

  it('owners and non-Viewer members read; the lookup excludes Viewers', async () => {
    const { service, prisma } = build();
    await service.listService('ws1', owner, Q);
    expect(prisma.workspace.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'ws1',
        deletedAt: null,
        OR: [
          { ownerId: 'u-owner' },
          { members: { some: { userId: 'u-owner', role: { not: 'VIEWER' } } } },
        ],
      },
      select: { id: true },
    });
  });

  it('an admin reads any workspace without a membership lookup', async () => {
    const { service, prisma } = build({ allowed: false });
    await expect(service.listService('ws1', admin, Q)).resolves.toBeDefined();
    expect(prisma.workspace.findFirst).not.toHaveBeenCalled();
  });

  it('a Viewer is told no (403), a stranger is told nothing exists (404)', async () => {
    const viewer = build({ allowed: false, viewer: true });
    await expect(
      viewer.service.listService('ws1', owner, Q),
    ).rejects.toMatchObject({ statusCode: 403 });
    const stranger = build({ allowed: false });
    await expect(
      stranger.service.listService('ws1', owner, Q),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(stranger.prisma.workspaceLog.findMany).not.toHaveBeenCalled();
  });

  it('a row from an older build still reads (a bare-string detail, a node delete)', async () => {
    const { service } = build({
      rows: [
        row({ action: 'UPDATED', details: 'Workspace updated by Ada' }),
        row({ id: 'l2', action: 'DELETED', details: { nodeId: 'n1' } }),
      ],
    });
    const res = await service.listService('ws1', owner, Q);
    expect(res.data.items.map((i) => i.sentence)).toEqual([
      'Ada Lovelace updated the workspace settings',
      'Ada Lovelace removed an item from the canvas',
    ]);
  });
});
