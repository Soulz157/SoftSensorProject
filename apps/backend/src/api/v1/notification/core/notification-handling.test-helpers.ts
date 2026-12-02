/**
 * MODEL-HEALTH-V2. Test-only: the delegates `loadHandling`, the feed's
 * handled-state read and the timeline read touch, with "nothing handled"
 * defaults. Spread into a spec's Prisma / transaction mock.
 */
export function handlingMocks(
  over: { ack?: unknown; shelve?: unknown; maintenance?: unknown } = {},
) {
  return {
    modelHealthAck: {
      findFirst: jest.fn().mockResolvedValue(over.ack ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    modelHealthShelve: {
      findFirst: jest.fn().mockResolvedValue(over.shelve ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    modelHealthNote: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    plantMaintenanceWindow: {
      findFirst: jest.fn().mockResolvedValue(over.maintenance ?? null),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}
