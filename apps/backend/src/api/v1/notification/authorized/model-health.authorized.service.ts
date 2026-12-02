import { logEntry } from '@/lib/workspace-log';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { buildHealthTimeline } from '@/lib/model-health-timeline';
import { driftThresholds } from '@/lib/input-range-drift';
import { parseMetrics, statusWord } from '@/lib/notification-digest';
import { playbookFor } from '@/lib/notification-playbook';
import {
  MAX_MAINTENANCE_MS,
  shelveEndsAt,
} from '@/lib/notification-suppression';
import { notificationHeadline } from '@/lib/notification-headline';
import type {
  AddHealthNoteDto,
  PlanMaintenanceDto,
  ShelveModelDto,
} from './dto/model-health.authorized.dto';

type User = Pick<Auth.UserPayload, 'id' | 'role'>;

const SEVERITY_FOR_WORD: Record<string, 'WARNING' | 'CRITICAL'> = {
  alert: 'CRITICAL',
  warning: 'WARNING',
  frozen: 'WARNING',
};
const KIND_FOR_WORD: Record<string, string> = {
  alert: 'MONITORING_ALERT',
  warning: 'MONITORING_WARNING',
  frozen: 'SENSOR_FROZEN',
};

const forbidden = () =>
  new AppException({
    statusCode: 403,
    message:
      'Forbidden: only people who can manage models in this workspace can do this.',
    type: 'ERROR',
  });
const notFound = (what: string) =>
  new AppException({
    statusCode: 404,
    message: `${what} not found`,
    type: 'ERROR',
  });
const conflict = (message: string) =>
  new AppException({ statusCode: 409, message, type: 'ERROR' });
const badRequest = (message: string) =>
  new AppException({ statusCode: 400, message, type: 'ERROR' });

export function personName(
  u: { firstName: string | null; lastName: string | null } | null,
): string {
  const name = [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();
  return name || 'A teammate';
}

/**
 * MODEL-HEALTH-V2. Acknowledge, note, shelve and plant-maintenance writes.
 * Who may write is the model-edit rule (`model.authorized.service`'s
 * `assertCanEdit`): the workspace owner, or a member who is not a VIEWER.
 */
@Injectable()
export class ModelHealthAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  async canManage(workspaceId: string, user: User): Promise<boolean> {
    const owned = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: user.id, deletedAt: null },
      select: { id: true },
    });
    if (owned) return true;
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId: user.id },
      select: { role: true },
    });
    return member !== null && member.role !== 'VIEWER';
  }

  private async manageableModel(modelId: string, user: User) {
    const model = await this.prisma.model.findUnique({
      where: { id: modelId },
      select: { id: true, name: true, workspaceId: true },
    });
    if (!model) throw notFound('Model');
    if (!(await this.canManage(model.workspaceId, user))) throw forbidden();
    return model;
  }

  private async manageablePlant(plantId: string, user: User) {
    const plant = await this.prisma.workspacePlant.findUnique({
      where: { id: plantId },
      select: { id: true, workspaceId: true },
    });
    if (!plant) throw notFound('Plant');
    if (!(await this.canManage(plant.workspaceId, user))) throw forbidden();
    return plant;
  }

  /** The model's current problem and the episode it belongs to, or null
   *  when it is normal, offline or has no recorded episode. */
  private async openProblem(modelId: string, modelName: string) {
    const state = await this.prisma.modelAlertState.findUnique({
      where: { modelId_axis: { modelId, axis: 'MONITORING' } },
      select: { status: true, reason: true, metrics: true },
    });
    if (!state) return null;
    const word = statusWord(
      state.status,
      parseMetrics(state.metrics)?.statusWord ?? null,
    );
    if (!word || word === 'offline') return null;
    const events = await this.prisma.notificationEvent.findMany({
      where: { modelId },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: {
        id: true,
        kind: true,
        severity: true,
        fromStatus: true,
        toStatus: true,
        reason: true,
        createdAt: true,
      },
    });
    const rows = buildHealthTimeline(
      events.map((e) => ({
        ...e,
        headline: notificationHeadline({ kind: e.kind, modelName }).headline,
        hint: null,
        evidence: null,
      })),
      driftThresholds(),
    );
    const open = rows.find((r) => r.type === 'episode' && r.open);
    const episodeId = open?.episodeIds[open.episodeIds.length - 1];
    if (!episodeId) return null;
    const kind = KIND_FOR_WORD[word] ?? 'MONITORING_ALERT';
    return {
      episodeId,
      severity: SEVERITY_FOR_WORD[word] ?? 'WARNING',
      reason: state.reason,
      category: playbookFor({ kind, reason: state.reason, toStatus: word })
        .category,
    };
  }

  async acknowledgeService(modelId: string, user: User) {
    const model = await this.manageableModel(modelId, user);
    const problem = await this.openProblem(model.id, model.name);
    if (!problem) throw conflict('There is no open alert to acknowledge.');
    // Already acknowledged: the first person keeps it — and only that first
    // acknowledgement is an action worth a line in the trail.
    const already = await this.prisma.modelHealthAck.findUnique({
      where: { episodeEventId: problem.episodeId },
      select: { id: true },
    });
    const [ack] = await this.prisma.$transaction([
      this.prisma.modelHealthAck.upsert({
        where: { episodeEventId: problem.episodeId },
        create: {
          modelId,
          episodeEventId: problem.episodeId,
          userId: user.id,
          severity: problem.severity,
          reason: problem.reason,
        },
        update: {},
        select: { id: true, createdAt: true, episodeEventId: true },
      }),
      ...(already
        ? []
        : [
            logEntry(this.prisma, {
              workspaceId: model.workspaceId,
              userId: user.id,
              action: 'ALERT_ACKNOWLEDGED' as const,
              details: { subject: model.name },
            }),
          ]),
    ]);
    return {
      statusCode: 201,
      message: 'Alert acknowledged',
      type: 'SUCCESS' as const,
      data: ack,
    };
  }

  async addNoteService(modelId: string, user: User, dto: AddHealthNoteDto) {
    const model = await this.manageableModel(modelId, user);
    let episodeId = dto.episodeId ?? null;
    if (episodeId) {
      const ev = await this.prisma.notificationEvent.findFirst({
        where: { id: episodeId, modelId },
        select: { id: true },
      });
      if (!ev) throw notFound('Episode');
    } else {
      episodeId =
        (await this.openProblem(model.id, model.name))?.episodeId ?? null;
      if (!episodeId) {
        throw badRequest('There is no open alert; pick the episode to note.');
      }
    }
    // The note's TEXT stays on the note; the trail only says one was written.
    const [note] = await this.prisma.$transaction([
      this.prisma.modelHealthNote.create({
        data: {
          modelId,
          episodeEventId: episodeId,
          userId: user.id,
          body: dto.body,
        },
        select: { id: true, createdAt: true, episodeEventId: true },
      }),
      logEntry(this.prisma, {
        workspaceId: model.workspaceId,
        userId: user.id,
        action: 'ALERT_NOTE_ADDED',
        details: { subject: model.name },
      }),
    ]);
    return {
      statusCode: 201,
      message: 'Note added',
      type: 'SUCCESS' as const,
      data: note,
    };
  }

  async shelveService(modelId: string, user: User, dto: ShelveModelDto) {
    const model = await this.manageableModel(modelId, user);
    const problem = await this.openProblem(model.id, model.name);
    if (!problem) throw conflict('There is no open alert to shelve.');
    const now = new Date();
    const endsAt = shelveEndsAt(now, dto.duration);
    if (!endsAt) throw badRequest('Unknown shelve duration.');
    const shelve = await this.prisma.$transaction(async (tx) => {
      // One active shelve per model: a new one replaces it.
      await tx.modelHealthShelve.updateMany({
        where: { modelId, endedAt: null },
        data: { endedAt: now, endReason: 'replaced' },
      });
      const created = await tx.modelHealthShelve.create({
        data: {
          modelId,
          userId: user.id,
          reason: dto.reason,
          scope: dto.scope,
          category: dto.scope === 'CATEGORY' ? problem.category : null,
          endsAt,
        },
        select: { id: true, endsAt: true, scope: true, category: true },
      });
      await logEntry(tx, {
        workspaceId: model.workspaceId,
        userId: user.id,
        action: 'ALERT_SHELVED',
        details: {
          subject: model.name,
          detail: `until ${endsAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        },
      });
      return created;
    });
    return {
      statusCode: 201,
      message: 'Alert shelved',
      type: 'SUCCESS' as const,
      data: shelve,
    };
  }

  async unshelveService(modelId: string, user: User) {
    const model = await this.manageableModel(modelId, user);
    const res = await this.prisma.$transaction(async (tx) => {
      const lifted = await tx.modelHealthShelve.updateMany({
        where: { modelId, endedAt: null },
        data: { endedAt: new Date(), endReason: 'lifted' },
      });
      // Nothing was shelved: no row, no log (the throw rolls this back).
      if (lifted.count === 0) throw conflict('This model is not shelved.');
      await logEntry(tx, {
        workspaceId: model.workspaceId,
        userId: user.id,
        action: 'ALERT_UNSHELVED',
        details: { subject: model.name },
      });
      return lifted;
    });
    return {
      statusCode: 200,
      message: 'Shelve lifted',
      type: 'SUCCESS' as const,
      data: { lifted: res.count },
    };
  }

  async planMaintenanceService(
    plantId: string,
    user: User,
    dto: PlanMaintenanceDto,
  ) {
    await this.manageablePlant(plantId, user);
    const now = new Date();
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : now;
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) {
      throw badRequest('The end must be after the start.');
    }
    if (endsAt <= now) throw badRequest('The end must be in the future.');
    if (startsAt.getTime() - now.getTime() > MAX_MAINTENANCE_MS) {
      throw badRequest('Maintenance can be planned at most 30 days ahead.');
    }
    if (endsAt.getTime() - startsAt.getTime() > MAX_MAINTENANCE_MS) {
      throw badRequest('A maintenance window can last at most 30 days.');
    }
    const window = await this.prisma.plantMaintenanceWindow.create({
      data: { plantId, userId: user.id, reason: dto.reason, startsAt, endsAt },
      select: { id: true, startsAt: true, endsAt: true, reason: true },
    });
    return {
      statusCode: 201,
      message: 'Maintenance planned',
      type: 'SUCCESS' as const,
      data: window,
    };
  }

  async endMaintenanceService(plantId: string, windowId: string, user: User) {
    await this.manageablePlant(plantId, user);
    const res = await this.prisma.plantMaintenanceWindow.updateMany({
      where: { id: windowId, plantId, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (res.count === 0) throw notFound('Maintenance window');
    return {
      statusCode: 200,
      message: 'Maintenance ended',
      type: 'SUCCESS' as const,
      data: { ended: res.count },
    };
  }

  /** Active and upcoming windows of a plant, for anyone who can see it. */
  async listMaintenanceService(plantId: string, user: User) {
    const plant = await this.prisma.workspacePlant.findUnique({
      where: { id: plantId },
      select: { workspaceId: true },
    });
    if (!plant) throw notFound('Plant');
    if (user.role !== 'ADMIN') {
      const visible = await this.prisma.workspace.findFirst({
        where: {
          id: plant.workspaceId,
          deletedAt: null,
          OR: [
            { ownerId: user.id },
            { members: { some: { userId: user.id } } },
          ],
        },
        select: { id: true },
      });
      if (!visible) throw forbidden();
    }
    const windows = await this.prisma.plantMaintenanceWindow.findMany({
      where: { plantId, endedAt: null, endsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      select: {
        id: true,
        reason: true,
        startsAt: true,
        endsAt: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    return {
      statusCode: 200,
      message: 'Maintenance windows fetched',
      type: 'SUCCESS' as const,
      data: {
        canManage: await this.canManage(plant.workspaceId, user),
        windows: windows.map((w) => ({
          id: w.id,
          reason: w.reason,
          startsAt: w.startsAt.toISOString(),
          endsAt: w.endsAt.toISOString(),
          by: personName(w.user),
        })),
      },
    };
  }
}
