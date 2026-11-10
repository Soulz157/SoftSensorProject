import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { env } from '@/config/env.config';
import {
  MailAuthorizedService,
  type SubscriptionExpiryEmail,
} from '@/api/v1/mail/authorized/mail.authorized.service';
import {
  SUBSCRIPTION_EXPIRED,
  type ExpiryPayload,
} from './subscription-expiry.logic';

const DRAIN_BATCH = 50;
const MAX_ERROR_LENGTH = 500;

interface PendingRow {
  id: string;
  kind: string;
  payload: unknown;
  createdAt: Date;
  emailAttempts: number;
  user: { email: string; subscriptionEmailOptIn: boolean };
}

/** Rebuilds the email from the stored payload, tolerating a malformed one:
 *  a notice must still go out, just with generic wording. */
export function noticeFrom(row: {
  kind: string;
  payload: unknown;
  createdAt: Date;
}): SubscriptionExpiryEmail {
  const p = (row.payload ?? {}) as Partial<ExpiryPayload>;
  const end = new Date(
    typeof p.endDate === 'string' ? p.endDate : row.createdAt,
  );
  return {
    planName: typeof p.planName === 'string' ? p.planName : 'Subscription',
    endDate: Number.isNaN(end.getTime()) ? row.createdAt : end,
    daysLeft: typeof p.daysLeft === 'number' ? p.daysLeft : 0,
    expired: row.kind === SUBSCRIPTION_EXPIRED,
  };
}

/**
 * Sends the optional email for a UserNotification. Same shape as
 * `NotificationDeliveryService`: PENDING → SENDING is a compare-and-swap, so
 * one instance sends a given row; a failure goes back to PENDING and is retried
 * on the next sweep, up to `NOTIFY_DELIVERY_MAX_ATTEMPTS`, then FAILED.
 *
 * It does not run its own timer — the expiry sweep calls `drain()` — so there
 * is one cadence to reason about.
 */
@Injectable()
export class UserNotificationEmailService implements OnModuleInit {
  private readonly log = new Logger(UserNotificationEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailAuthorizedService,
  ) {}

  /** A row a previous process claimed (SENDING) and never resolved would
   *  otherwise be stuck forever. */
  async onModuleInit() {
    await this.prisma.userNotification.updateMany({
      where: { emailStatus: 'SENDING' },
      data: { emailStatus: 'PENDING' },
    });
  }

  async drain(): Promise<void> {
    const rows = await this.prisma.userNotification.findMany({
      where: { emailStatus: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: DRAIN_BATCH,
      select: {
        id: true,
        kind: true,
        payload: true,
        createdAt: true,
        emailAttempts: true,
        user: { select: { email: true, subscriptionEmailOptIn: true } },
      },
    });
    for (const row of rows) {
      try {
        await this.attempt(row);
      } catch (err) {
        this.log.warn(
          `email for notification ${row.id} failed unexpectedly: ${(err as Error).message}`,
        );
      }
    }
  }

  async attempt(row: PendingRow): Promise<void> {
    // The user may have switched email off after the notice was created.
    if (!row.user.subscriptionEmailOptIn) {
      await this.prisma.userNotification.updateMany({
        where: { id: row.id, emailStatus: 'PENDING' },
        data: { emailStatus: null },
      });
      return;
    }

    const claimed = await this.prisma.userNotification.updateMany({
      where: { id: row.id, emailStatus: 'PENDING' },
      data: { emailStatus: 'SENDING' },
    });
    if (claimed.count === 0) return; // another instance has it.

    try {
      await this.mail.sendSubscriptionExpiryEmail(
        row.user.email,
        noticeFrom(row),
      );
      await this.prisma.userNotification.update({
        where: { id: row.id },
        data: { emailStatus: 'SENT', emailLastError: null },
      });
    } catch (err) {
      const attempts = row.emailAttempts + 1;
      const emailLastError = ((err as Error).message ?? 'send failed').slice(
        0,
        MAX_ERROR_LENGTH,
      );
      await this.prisma.userNotification.update({
        where: { id: row.id },
        data: {
          emailStatus:
            attempts >= env.NOTIFY_DELIVERY_MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
          emailAttempts: attempts,
          emailLastError,
        },
      });
    }
  }
}
