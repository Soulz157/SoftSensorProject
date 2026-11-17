/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import { activityWhere, noteIfAtLimit, recordActivity } from './activity';
import { ACTIVITY } from './activity-events';

jest.mock('./workspace-limits', () => ({
  loadWorkspaceLimits: jest.fn(),
}));
import { loadWorkspaceLimits } from './workspace-limits';

describe('recordActivity', () => {
  it('hides every event from its own actor, plus anyone named', async () => {
    const prisma = { activityEvent: { createMany: jest.fn() } };
    await recordActivity(prisma as never, [
      {
        kind: ACTIVITY.MEMBER_JOINED,
        audience: 'WORKSPACE',
        workspaceId: 'ws-1',
        managersOnly: true,
        actorId: 'u-actor',
        hiddenFrom: ['u-new', 'u-actor'],
        payload: { workspaceName: 'Olefins Unit' },
      },
    ]);
    const [row] = prisma.activityEvent.createMany.mock.calls[0][0].data;
    expect(row).toMatchObject({
      kind: 'MEMBER_JOINED',
      audience: 'WORKSPACE',
      workspaceId: 'ws-1',
      managersOnly: true,
      actorId: 'u-actor',
      hiddenFrom: ['u-actor', 'u-new'],
      userId: null,
      dedupeKey: null,
    });
    expect(
      prisma.activityEvent.createMany.mock.calls[0][0].skipDuplicates,
    ).toBe(true);
  });

  it('a system event (no actor) is hidden from nobody', async () => {
    const prisma = { activityEvent: { createMany: jest.fn() } };
    await recordActivity(prisma as never, [
      { kind: ACTIVITY.USER_REGISTERED, audience: 'ADMIN', payload: {} },
    ]);
    expect(
      prisma.activityEvent.createMany.mock.calls[0][0].data[0].hiddenFrom,
    ).toEqual([]);
  });

  it('never throws: a failed write cannot fail the action it reports', async () => {
    const prisma = {
      activityEvent: {
        createMany: jest.fn().mockRejectedValue(new Error('table missing')),
      },
    };
    await expect(
      recordActivity(prisma as never, [
        { kind: ACTIVITY.PLAN_ASSIGNED, audience: 'ACCOUNT', payload: {} },
      ]),
    ).resolves.toBeUndefined();
  });

  it('writes nothing for nothing', async () => {
    const prisma = { activityEvent: { createMany: jest.fn() } };
    await recordActivity(prisma as never, []);
    expect(prisma.activityEvent.createMany).not.toHaveBeenCalled();
  });
});

describe('activityWhere', () => {
  const flat = (w: unknown) => JSON.stringify(w);

  it('a member reads their own, their workspaces’, and managers-only only as a manager', () => {
    const text = flat(activityWhere({ id: 'u-1', role: 'USER' }));
    expect(text).toContain('{"audience":"ACCOUNT","userId":"u-1"}');
    // all-members rows: owner or any member
    expect(text).toContain(
      '{"audience":"WORKSPACE","managersOnly":false,"workspace":{"OR":[{"ownerId":"u-1"},{"members":{"some":{"userId":"u-1"}}}]}}',
    );
    // managers-only rows: owner or a non-VIEWER member
    expect(text).toContain('"role":{"not":"VIEWER"}');
    expect(text).not.toContain('"audience":"ADMIN"');
  });

  it('an admin also reads ADMIN rows', () => {
    expect(flat(activityWhere({ id: 'a-1', role: 'ADMIN' }))).toContain(
      '{"audience":"ADMIN"}',
    );
  });

  it('never my own action, never one I dismissed — and system events still pass', () => {
    const text = flat(activityWhere({ id: 'u-1', role: 'USER' }));
    // An array test, not `actorId <> me` (which would drop NULL actors).
    expect(text).toContain('{"NOT":{"hiddenFrom":{"has":"u-1"}}}');
    expect(text).not.toContain('"actorId"');
    expect(text).toContain('{"dismissals":{"none":{"userId":"u-1"}}}');
  });
});

describe('noteIfAtLimit', () => {
  function make(limit: number | null, count: number) {
    jest.mocked(loadWorkspaceLimits).mockResolvedValue({
      resolved: {
        models: { limit, source: 'plan' },
        members: { limit, source: 'plan' },
      },
    } as never);
    return {
      model: { count: jest.fn().mockResolvedValue(count) },
      workspaceMember: { count: jest.fn().mockResolvedValue(count) },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ name: 'Olefins Unit' }),
      },
      activityEvent: { createMany: jest.fn() },
    };
  }

  it('the add that fills the last slot tells the managers and the admins, once per cap', async () => {
    const prisma = make(5, 5);
    await noteIfAtLimit(
      prisma as unknown as PrismaService,
      'ws-1',
      'members',
      'u-1',
    );
    const rows = prisma.activityEvent.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      kind: 'WORKSPACE_AT_LIMIT',
      audience: 'WORKSPACE',
      managersOnly: true,
      workspaceId: 'ws-1',
      dedupeKey: 'limit:ws-1:members:5:managers',
      payload: {
        workspaceName: 'Olefins Unit',
        limitKind: 'members',
        limit: 5,
      },
    });
    expect(rows[1]).toMatchObject({
      audience: 'ADMIN',
      dedupeKey: 'limit:ws-1:members:5:admin',
    });
  });

  it('room left, or no cap at all: nothing', async () => {
    const room = make(5, 4);
    await noteIfAtLimit(room as unknown as PrismaService, 'ws-1', 'models');
    expect(room.activityEvent.createMany).not.toHaveBeenCalled();

    const uncapped = make(null, 999);
    await noteIfAtLimit(uncapped as unknown as PrismaService, 'ws-1', 'models');
    expect(uncapped.model.count).not.toHaveBeenCalled();
  });

  it('never throws (it runs after a Save has committed)', async () => {
    jest.mocked(loadWorkspaceLimits).mockRejectedValue(new Error('db down'));
    await expect(
      noteIfAtLimit({} as PrismaService, 'ws-1', 'models'),
    ).resolves.toBeUndefined();
  });
});
