import { recordActivity } from '@/lib/activity';
import { ACTIVITY, personName } from '@/lib/activity-events';
import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { env } from '@/config/env.config';
import { UserNotificationEmailService } from './user-notification-email.service';
import {
  DAY_MS,
  EXPIRY_THRESHOLDS_DAYS,
  FREE_PLAN_NAME,
  SUBSCRIPTION_EXPIRED,
  SUBSCRIPTION_EXPIRING,
  dedupeKeyFor,
  daysLeftOf,
  severityFor,
  thresholdFor,
  type ExpiryPayload,
} from './subscription-expiry.logic';

/** Rows handled per sweep, earliest `endDate` first; the rest wait for the
 *  next sweep. Bounds one pass without ever skipping a subscription. */
const SWEEP_BATCH = 500;

const LIVE_STATUSES = ['ACTIVE', 'TRIALING'] as const;

/**
 * Raises the in-app notice at 30, 7 and 1 days before a paid plan ends, and
 * when it ends flips the subscription to EXPIRED (the quota then falls back to
 * FREE through `workspace-limits`). The FREE plan is never touched.
 *
 * Idempotent and safe across instances: a notice is keyed by
 * `sub:<id>:T-<days>` / `sub:<id>:EXPIRED` under a unique index with
 * `skipDuplicates`, and the status flip is a compare-and-swap whose notice is
 * created in the same transaction, so a flip is announced exactly once.
 *
 * Same scheduling shape as `NotificationRetentionService`.
 */
@Injectable()
export class SubscriptionExpiryService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly log = new Logger(SubscriptionExpiryService.name);
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: UserNotificationEmailService,
  ) {}

  onModuleInit() {
    if (env.SUBSCRIPTION_SWEEP_INTERVAL_MS <= 0) {
      this.log.log('subscription expiry sweep disabled (interval <= 0)');
      return;
    }
    this.timer = setInterval(
      () => void this.sweep(),
      env.SUBSCRIPTION_SWEEP_INTERVAL_MS,
    ).unref();
    this.log.log(
      `subscription expiry sweep scheduled every ${env.SUBSCRIPTION_SWEEP_INTERVAL_MS}ms`,
    );
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(now: Date = new Date()): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const widest = Math.max(...EXPIRY_THRESHOLDS_DAYS);
      const subscriptions = await this.prisma.subscription.findMany({
        where: {
          status: { in: [...LIVE_STATUSES] },
          endDate: { lte: new Date(now.getTime() + widest * DAY_MS) },
          plan: { name: { not: FREE_PLAN_NAME } },
          user: { deletedAt: null },
        },
        orderBy: { endDate: 'asc' },
        take: SWEEP_BATCH,
        select: {
          id: true,
          userId: true,
          endDate: true,
          plan: { select: { name: true } },
          user: {
            select: {
              subscriptionEmailOptIn: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });

      for (const subscription of subscriptions) {
        try {
          await this.handle(subscription, now);
        } catch (err) {
          this.log.warn(
            `subscription ${subscription.id} not processed: ${(err as Error).message}`,
          );
        }
      }
      await this.email.drain();
    } catch (err) {
      this.log.warn(
        `subscription expiry sweep failed: ${(err as Error).message}`,
      );
    } finally {
      this.sweeping = false;
    }
  }

  private async handle(
    subscription: {
      id: string;
      userId: string;
      endDate: Date;
      plan: { name: string };
      user: {
        subscriptionEmailOptIn: boolean;
        firstName?: string | null;
        lastName?: string | null;
      };
    },
    now: Date,
  ): Promise<void> {
    const daysLeft = daysLeftOf(subscription.endDate, now);
    const emailStatus = subscription.user.subscriptionEmailOptIn
      ? ('PENDING' as const)
      : null;
    const payload: ExpiryPayload = {
      subscriptionId: subscription.id,
      planName: subscription.plan.name,
      endDate: subscription.endDate.toISOString(),
      daysLeft: Math.max(daysLeft, 0),
    };

    const forAdmins = (
      kind: string,
      key: string,
    ): Parameters<typeof recordActivity>[1] => [
      {
        kind: kind as typeof ACTIVITY.USER_PLAN_EXPIRED,
        audience: 'ADMIN',
        payload: {
          targetName: personName(subscription.user, 'A user'),
          planName: subscription.plan.name,
          daysLeft: payload.daysLeft,
        },
        dedupeKey: key,
      },
    ];

    if (daysLeft <= 0) {
      let expiredNow = false;
      await this.prisma.$transaction(async (tx) => {
        const flipped = await tx.subscription.updateMany({
          where: { id: subscription.id, status: { in: [...LIVE_STATUSES] } },
          data: { status: 'EXPIRED' },
        });
        if (flipped.count === 0) return; // another instance already did.
        expiredNow = true;
        await tx.userNotification.createMany({
          data: [
            {
              userId: subscription.userId,
              kind: SUBSCRIPTION_EXPIRED,
              severity: 'CRITICAL',
              payload,
              dedupeKey: dedupeKeyFor(subscription.id, 'EXPIRED'),
              emailStatus,
            },
          ],
          skipDuplicates: true,
        });
      });
      // After the commit, best-effort: the admins' copy.
      if (expiredNow) {
        await recordActivity(
          this.prisma,
          forAdmins(
            ACTIVITY.USER_PLAN_EXPIRED,
            `admin:${dedupeKeyFor(subscription.id, 'EXPIRED')}`,
          ),
        );
      }
      return;
    }

    const threshold = thresholdFor(daysLeft);
    if (threshold === null) return;
    await this.prisma.userNotification.createMany({
      data: [
        {
          userId: subscription.userId,
          kind: SUBSCRIPTION_EXPIRING,
          severity: severityFor(threshold),
          payload,
          dedupeKey: dedupeKeyFor(subscription.id, threshold),
          emailStatus,
        },
      ],
      skipDuplicates: true,
    });
    await recordActivity(
      this.prisma,
      forAdmins(
        ACTIVITY.USER_PLAN_EXPIRING,
        `admin:${dedupeKeyFor(subscription.id, threshold)}`,
      ),
    );
  }
}
