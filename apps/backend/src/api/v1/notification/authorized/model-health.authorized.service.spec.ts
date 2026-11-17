import { ModelHealthAuthorizedService } from './model-health.authorized.service';

const user = { id: 'u-1', role: 'USER' as const };

function build(opts: {
  owner?: boolean;
  memberRole?: 'OWNER' | 'STAFF' | 'VIEWER' | null;
  word?: string;
}) {
  const prisma = {
    model: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'm-1',
        name: 'Quality B',
        workspaceId: 'ws-1',
      }),
    },
    workspacePlant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'p-1', workspaceId: 'ws-1' }),
    },
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.owner ? { id: 'ws-1' } : null),
    },
    workspaceMember: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.memberRole ? { role: opts.memberRole } : null),
    },
    modelAlertState: {
      findUnique: jest.fn().mockResolvedValue({
        status: opts.word === 'normal' ? 'OK' : 'ALERT',
        reason: opts.word === 'normal' ? null : 'RESIDUAL_SD_CRITICAL',
        metrics: { statusWord: opts.word ?? 'alert' },
      }),
    },
    notificationEvent: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'ev-open',
          kind: 'MONITORING_ALERT',
          severity: 'CRITICAL',
          fromStatus: 'normal',
          toStatus: 'alert',
          reason: 'RESIDUAL_SD_CRITICAL',
          createdAt: new Date('2026-11-13T01:00:00Z'),
        },
      ]),
      findFirst: jest.fn().mockResolvedValue({ id: 'ev-open' }),
    },
    modelHealthAck: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ id: 'ack-1' }),
    },
    // The trail's row is written in the same transaction as each action.
    workspaceLog: { create: jest.fn().mockResolvedValue({}) },
    modelHealthNote: { create: jest.fn().mockResolvedValue({ id: 'n-1' }) },
    modelHealthShelve: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({ id: 's-1' }),
    },
    plantMaintenanceWindow: {
      create: jest.fn().mockResolvedValue({ id: 'w-1' }),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => Promise<unknown>)(prisma)
      : Promise.all(arg as unknown[]),
  );
  return {
    prisma,
    service: new ModelHealthAuthorizedService(prisma as never),
  };
}

const firstArg = (m: jest.Mock) =>
  (m.mock.calls[0] as [Record<string, unknown>])[0];

describe('ModelHealthAuthorizedService', () => {
  describe('who may act', () => {
    it.each([
      ['workspace owner', { owner: true }, true],
      ['STAFF member', { memberRole: 'STAFF' as const }, true],
      ['OWNER member', { memberRole: 'OWNER' as const }, true],
      ['VIEWER member', { memberRole: 'VIEWER' as const }, false],
      ['non-member', {}, false],
    ])('%s → %s', async (_label, opts, allowed) => {
      const { service } = build(opts);
      expect(await service.canManage('ws-1', user)).toBe(allowed);
    });

    it('a VIEWER cannot acknowledge (403)', async () => {
      const { service, prisma } = build({ memberRole: 'VIEWER' });
      await expect(
        service.acknowledgeService('m-1', user),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prisma.modelHealthAck.upsert).not.toHaveBeenCalled();
    });
  });

  it('acknowledges the open episode at its current level', async () => {
    const { service, prisma } = build({ memberRole: 'STAFF' });
    await service.acknowledgeService('m-1', user);
    const args = firstArg(prisma.modelHealthAck.upsert);
    expect(args.where).toEqual({ episodeEventId: 'ev-open' });
    expect(args.create).toMatchObject({
      severity: 'CRITICAL',
      reason: 'RESIDUAL_SD_CRITICAL',
      userId: 'u-1',
    });
  });

  it('nothing to acknowledge when the model is normal (409)', async () => {
    const { service } = build({ memberRole: 'STAFF', word: 'normal' });
    await expect(service.acknowledgeService('m-1', user)).rejects.toMatchObject(
      { statusCode: 409 },
    );
  });

  it('a shelve replaces the active one and keeps only its category', async () => {
    const { service, prisma } = build({ memberRole: 'STAFF' });
    await service.shelveService('m-1', user, {
      duration: '12h',
      reason: 'Lab results delayed',
      scope: 'CATEGORY',
    });
    expect(prisma.modelHealthShelve.updateMany).toHaveBeenCalled();
    expect(firstArg(prisma.modelHealthShelve.create).data).toMatchObject({
      scope: 'CATEGORY',
      category: 'lab-mismatch',
      reason: 'Lab results delayed',
    });
  });

  it('notes go on the open episode by default', async () => {
    const { service, prisma } = build({ memberRole: 'OWNER' });
    await service.addNoteService('m-1', user, { body: 'Lab sample valid.' });
    expect(firstArg(prisma.modelHealthNote.create).data).toMatchObject({
      episodeEventId: 'ev-open',
    });
  });

  describe('plant maintenance', () => {
    const day = 86_400_000;
    const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

    it('is planned with an end in the future', async () => {
      const { service, prisma } = build({ owner: true });
      await service.planMaintenanceService('p-1', user, {
        endsAt: iso(2 * day),
        reason: 'Turnaround',
      });
      expect(prisma.plantMaintenanceWindow.create).toHaveBeenCalled();
    });

    it.each([
      ['an end before the start', { startsAt: iso(2 * day), endsAt: iso(day) }],
      ['an end in the past', { endsAt: iso(-day) }],
      [
        'a start more than 30 days ahead',
        { startsAt: iso(31 * day), endsAt: iso(32 * day) },
      ],
      ['longer than 30 days', { endsAt: iso(31 * day) }],
    ])('refuses %s (400)', async (_label, window) => {
      const { service } = build({ owner: true });
      await expect(
        service.planMaintenanceService('p-1', user, { ...window, reason: 'x' }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
});
