import type { PrismaService, PrismaTypes } from '@softsensor/prisma';
import type { Handling } from '@/lib/notification-suppression';

/** Either the service or a transaction client — both expose the same
 *  delegates these helpers read and write. */
type Db = PrismaService | PrismaTypes.TransactionClient;

/**
 * MODEL-HEALTH-V2. How the team is handling a model right now: its open
 * acknowledgement, its active shelve, and an active maintenance window on
 * the plant it is deployed on. Read by every sender before it notifies.
 */
export async function loadHandling(
  db: Db,
  modelId: string,
  now: Date,
): Promise<Handling> {
  const [ack, shelve, model] = await Promise.all([
    db.modelHealthAck.findFirst({
      where: { modelId, closedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { severity: true, reason: true },
    }),
    db.modelHealthShelve.findFirst({
      where: { modelId, endedAt: null, endsAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { scope: true, category: true, endsAt: true },
    }),
    db.model.findUnique({
      where: { id: modelId },
      select: { nodes: { select: { planId: true } } },
    }),
  ]);
  const plantId = model?.nodes?.planId ?? null;
  const maintenance = plantId
    ? await db.plantMaintenanceWindow.findFirst({
        where: activeWindowWhere(plantId, now),
        orderBy: { endsAt: 'desc' },
        select: { endsAt: true },
      })
    : null;
  return { ack, shelve, maintenance };
}

export function activeWindowWhere(
  plantId: string,
  now: Date,
): PrismaTypes.PlantMaintenanceWindowWhereInput {
  return {
    plantId,
    endedAt: null,
    startsAt: { lte: now },
    endsAt: { gt: now },
  };
}

/** The episode an acknowledgement was about is over — the model left its
 *  problem (recovered, stopped, restarted) or a new episode opened. A shelve
 *  is NOT ended here: it is time-boxed and runs to its own end, so a
 *  flapping problem stays silent for the time the team chose. */
export async function closeAcks(
  db: Db,
  modelId: string,
  now: Date,
): Promise<void> {
  await db.modelHealthAck.updateMany({
    where: { modelId, closedAt: null },
    data: { closedAt: now },
  });
}

/** A worse alert (or a new kind of problem) was just sent to channels:
 *  that is now the level the acknowledgement stands for. */
export async function raiseAckLevel(
  db: Db,
  modelId: string,
  severity: 'INFO' | 'WARNING' | 'CRITICAL',
  reason: string | null,
): Promise<void> {
  await db.modelHealthAck.updateMany({
    where: { modelId, closedAt: null },
    data: { severity, reason },
  });
}
