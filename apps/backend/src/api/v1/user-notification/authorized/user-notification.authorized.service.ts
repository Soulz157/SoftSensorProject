import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';

const LIST_LIMIT = 20;

@Injectable()
export class UserNotificationAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  async listService(user: Auth.UserPayload) {
    const [items, unreadCount] = await Promise.all([
      this.prisma.userNotification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          kind: true,
          severity: true,
          payload: true,
          readAt: true,
          createdAt: true,
        },
      }),
      this.prisma.userNotification.count({
        where: { userId: user.id, readAt: null },
      }),
    ]);

    return {
      statusCode: 200,
      message: 'Notifications fetched',
      type: 'SUCCESS' as const,
      data: {
        unreadCount,
        items: items.map((n) => ({
          id: n.id,
          kind: n.kind,
          severity: n.severity,
          payload: n.payload,
          read: n.readAt !== null,
          createdAt: n.createdAt.toISOString(),
        })),
      },
    };
  }

  /** Only the caller's own unread rows are touched, so an id belonging to
   *  someone else is a silent no-op rather than a way to probe for it. */
  async markReadService(user: Auth.UserPayload, ids: string[] | undefined) {
    const result = await this.prisma.userNotification.updateMany({
      where: {
        userId: user.id,
        readAt: null,
        ...(ids ? { id: { in: ids } } : {}),
      },
      data: { readAt: new Date() },
    });
    return {
      statusCode: 200,
      message: 'Marked read',
      type: 'SUCCESS' as const,
      data: { updated: result.count },
    };
  }

  async preferencesService(user: Auth.UserPayload) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { subscriptionEmailOptIn: true },
    });
    if (!row) {
      throw new AppException({
        statusCode: 404,
        message: 'User not found',
        type: 'ERROR',
      });
    }
    return {
      statusCode: 200,
      message: 'Preferences fetched',
      type: 'SUCCESS' as const,
      data: { subscriptionEmailOptIn: row.subscriptionEmailOptIn },
    };
  }

  async updatePreferencesService(
    user: Auth.UserPayload,
    subscriptionEmailOptIn: boolean,
  ) {
    const row = await this.prisma.user.update({
      where: { id: user.id },
      data: { subscriptionEmailOptIn },
      select: { subscriptionEmailOptIn: true },
    });
    return {
      statusCode: 200,
      message: 'Preferences updated',
      type: 'SUCCESS' as const,
      data: { subscriptionEmailOptIn: row.subscriptionEmailOptIn },
    };
  }
}
