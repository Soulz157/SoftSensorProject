import { Injectable } from '@nestjs/common';
import { PrismaService, type PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { env } from '@/config/env.config';
import { activityWhere } from '@/lib/activity';
import {
  activityHeadline,
  activityHref,
  type ActivityAudience,
  type ActivityPayload,
} from '@/lib/activity-events';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;

export interface ActivityFeedItem {
  id: string;
  kind: string;
  audience: ActivityAudience;
  headline: string;
  href: string | null;
  workspaceName: string | null;
  createdAt: string;
  unread: boolean;
}

/**
 * The bell's platform activity, read side. Who sees what is `activityWhere`
 * (decided at read time). Read state and "Clear all" are the SAME
 * `NotificationReadMarker` the model events use, so the bell has one
 * watermark: marking read or clearing through `authorized/notifications`
 * covers both lists.
 */
@Injectable()
export class ActivityFeedAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private readMarker(userId: string) {
    return this.prisma.notificationReadMarker.findUnique({
      where: { userId },
      select: { lastReadAt: true, clearedAt: true },
    });
  }

  private takeFrom(limit: number | undefined): number {
    const n =
      limit !== undefined && Number.isFinite(limit) ? limit : DEFAULT_LIMIT;
    return Math.min(Math.max(Math.trunc(n), 1), MAX_LIMIT);
  }

  private cursorFrom(cursor: string | undefined): Date | undefined {
    if (cursor === undefined) return undefined;
    const at = new Date(cursor);
    if (Number.isNaN(at.getTime())) {
      throw new AppException({
        statusCode: 400,
        message: 'Invalid cursor',
        type: 'ERROR',
      });
    }
    return at;
  }

  async listService(
    user: Auth.UserPayload,
    cursor: string | undefined,
    limit: number | undefined,
  ) {
    const take = this.takeFrom(limit);
    const before = this.cursorFrom(cursor);
    const marker = await this.readMarker(user.id);
    const createdAt: PrismaTypes.DateTimeFilter = {
      ...(marker?.clearedAt ? { gt: marker.clearedAt } : {}),
      ...(before ? { lt: before } : {}),
    };
    const events = await this.prisma.activityEvent.findMany({
      where: {
        ...activityWhere(user),
        ...(Object.keys(createdAt).length ? { createdAt } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true,
        kind: true,
        audience: true,
        workspaceId: true,
        payload: true,
        createdAt: true,
      },
    });
    const lastReadAt = marker?.lastReadAt ?? new Date(0);

    const items: ActivityFeedItem[] = events.map((e) => {
      const payload = (e.payload ?? {}) as ActivityPayload;
      return {
        id: e.id,
        kind: e.kind,
        audience: e.audience,
        headline: activityHeadline(e.kind, payload),
        href: activityHref(e.kind, e.audience, e.workspaceId, payload),
        workspaceName: payload.workspaceName ?? null,
        createdAt: e.createdAt.toISOString(),
        unread: e.createdAt > lastReadAt,
      };
    });
    return {
      statusCode: 200,
      message: 'Activity fetched',
      type: 'SUCCESS' as const,
      data: {
        items,
        nextCursor:
          events.length === take
            ? events[events.length - 1].createdAt.toISOString()
            : null,
      },
    };
  }

  async unreadCountService(user: Auth.UserPayload) {
    const marker = await this.readMarker(user.id);
    const since = [marker?.lastReadAt, marker?.clearedAt].reduce<Date>(
      (a, b) => (b && b > a ? b : a),
      new Date(0),
    );
    const count = await this.prisma.activityEvent.count({
      where: { ...activityWhere(user), createdAt: { gt: since } },
    });
    return {
      statusCode: 200,
      message: 'Unread count fetched',
      type: 'SUCCESS' as const,
      data: { count, pollIntervalMs: env.NOTIFY_EVAL_INTERVAL_MS },
    };
  }

  /** Hide one event for this user. Only an event they can see: anything
   *  else is a 404, never a confirmation it exists. */
  async dismissService(user: Auth.UserPayload, eventId: string) {
    const visible = await this.prisma.activityEvent.findFirst({
      where: { id: eventId, ...activityWhere(user) },
      select: { id: true },
    });
    if (!visible) {
      throw new AppException({
        statusCode: 404,
        message: 'Activity not found',
        type: 'ERROR',
      });
    }
    await this.prisma.activityDismissal.upsert({
      where: { userId_eventId: { userId: user.id, eventId } },
      create: { userId: user.id, eventId },
      update: {},
    });
    return {
      statusCode: 200,
      message: 'Dismissed',
      type: 'SUCCESS' as const,
    };
  }
}
