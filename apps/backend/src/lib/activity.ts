import { Logger } from '@nestjs/common';
import type { PrismaService, PrismaTypes } from '@softsensor/prisma';
import { ACTIVITY, personName, type ActivityInput } from './activity-events';
import { loadWorkspaceLimits, type LimitKind } from './workspace-limits';

const log = new Logger('Activity');

type ActivityWriter = Pick<PrismaService, 'activityEvent'>;

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Write the bell's platform activity. BEST-EFFORT and called AFTER the
 * action it reports has committed: it never throws, so a failed write can
 * neither undo nor fail what the user did (the same rule
 * `NotificationOutboxService.enqueueDiscrete` follows). `dedupeKey` +
 * `skipDuplicates` make a retried write a no-op.
 */
export async function recordActivity(
  prisma: ActivityWriter,
  events: ActivityInput[],
): Promise<void> {
  if (events.length === 0) return;
  try {
    await prisma.activityEvent.createMany({
      data: events.map((e) => ({
        kind: e.kind,
        audience: e.audience,
        userId: e.userId ?? null,
        workspaceId: e.workspaceId ?? null,
        managersOnly: e.managersOnly ?? false,
        actorId: e.actorId ?? null,
        // The actor never sees their own action.
        hiddenFrom: [
          ...new Set([
            ...(e.actorId ? [e.actorId] : []),
            ...(e.hiddenFrom ?? []),
          ]),
        ],
        payload: e.payload as PrismaTypes.InputJsonValue,
        dedupeKey: e.dedupeKey ?? null,
      })),
      skipDuplicates: true,
    });
  } catch (err) {
    log.warn(
      `activity write failed (${events.map((e) => e.kind).join(', ')}): ${message(err)}`,
    );
  }
}

/**
 * `recordActivity`, with the events built by `build` — whose lookups (names)
 * may fail too. Never throws; same best-effort rule.
 */
export async function recordActivityWith(
  prisma: ActivityWriter,
  build: () => Promise<ActivityInput[]>,
): Promise<void> {
  try {
    await recordActivity(prisma, await build());
  } catch (err) {
    log.warn(`activity build failed: ${message(err)}`);
  }
}

/** A workspace's name and people's names for a payload, in two reads. */
export async function activityNames(
  prisma: PrismaService,
  workspaceId: string | null,
  userIds: string[],
): Promise<{ workspaceName?: string; person: (id: string) => string }> {
  type Person = {
    id: string;
    firstName: string | null;
    lastName: string | null;
  };
  const wsRead: Promise<{ name: string } | null> = workspaceId
    ? prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { name: true },
      })
    : Promise.resolve(null);
  const usersRead: Promise<Person[]> = userIds.length
    ? prisma.user.findMany({
        where: { id: { in: [...new Set(userIds)] } },
        select: { id: true, firstName: true, lastName: true },
      })
    : Promise.resolve([]);
  const [ws, users] = await Promise.all([wsRead, usersRead]);
  const byId = new Map<string, Person>(users.map((u) => [u.id, u]));
  return {
    workspaceName: ws?.name,
    person: (id) => personName(byId.get(id) ?? null),
  };
}

/**
 * What a reader may see, decided at read time like the model events:
 *  - ACCOUNT rows addressed to them;
 *  - WORKSPACE rows of a workspace they own or belong to — managers-only
 *    rows only when they are its owner or a non-VIEWER member (the same
 *    owner-or-not-VIEWER line `canReadWithGrant` draws). A soft-deleted
 *    workspace keeps its members, so "deleted" still reaches them;
 *  - ADMIN rows when they are an admin;
 * never an event about their own action, and never one they dismissed.
 */
export function activityWhere(user: {
  id: string;
  role: string;
}): PrismaTypes.ActivityEventWhereInput {
  const audiences: PrismaTypes.ActivityEventWhereInput[] = [
    { audience: 'ACCOUNT', userId: user.id },
    {
      audience: 'WORKSPACE',
      managersOnly: false,
      workspace: {
        OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }],
      },
    },
    {
      audience: 'WORKSPACE',
      managersOnly: true,
      workspace: {
        OR: [
          { ownerId: user.id },
          {
            members: {
              some: { userId: user.id, role: { not: 'VIEWER' } },
            },
          },
        ],
      },
    },
  ];
  if (user.role === 'ADMIN') audiences.push({ audience: 'ADMIN' });
  return {
    AND: [
      { OR: audiences },
      // Not about my own action, nor one addressed to me another way.
      // `hiddenFrom` is an array that is never NULL, so NOT is exact (a
      // `actorId <> me` test would silently drop system events, NULL actor).
      { NOT: { hiddenFrom: { has: user.id } } },
      { dismissals: { none: { userId: user.id } } },
    ],
  };
}

/**
 * After an add has COMMITTED (a model, a member): if the workspace is now
 * full, tell its managers and the admins once per cap value. Outside the
 * add's transaction on purpose — the model's Save is the persistence
 * boundary and must never fail over a notice. Never throws.
 */
export async function noteIfAtLimit(
  prisma: PrismaService,
  workspaceId: string,
  kind: LimitKind,
  actorId: string | null = null,
): Promise<void> {
  try {
    const loaded = await loadWorkspaceLimits(prisma, workspaceId);
    const limit = loaded?.resolved[kind].limit ?? null;
    if (limit === null) return;
    const current =
      kind === 'models'
        ? await prisma.model.count({ where: { workspaceId } })
        : await prisma.workspaceMember.count({ where: { workspaceId } });
    if (current < limit) return;
    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { name: true },
    });
    const payload = {
      workspaceName: ws?.name,
      limitKind: kind,
      limit,
    };
    const key = `limit:${workspaceId}:${kind}:${limit}`;
    await recordActivity(prisma, [
      {
        kind: ACTIVITY.WORKSPACE_AT_LIMIT,
        audience: 'WORKSPACE',
        workspaceId,
        managersOnly: true,
        actorId,
        payload,
        dedupeKey: `${key}:managers`,
      },
      {
        kind: ACTIVITY.WORKSPACE_AT_LIMIT,
        audience: 'ADMIN',
        workspaceId,
        actorId,
        payload,
        dedupeKey: `${key}:admin`,
      },
    ]);
  } catch (err) {
    log.warn(`limit check failed for ${workspaceId}: ${message(err)}`);
  }
}
