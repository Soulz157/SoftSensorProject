import { Module } from '@nestjs/common';
import { ActivityFeedAuthorizedController } from './authorized/activity-feed.authorized.controller';
import { ActivityFeedAuthorizedService } from './authorized/activity-feed.authorized.service';
import { DailySummaryAuthorizedController } from './authorized/daily-summary.authorized.controller';
import { DailySummaryListAuthorizedController } from './authorized/daily-summary-list.authorized.controller';
import { DailySummaryAuthorizedService } from './authorized/daily-summary.authorized.service';

/** The bell's platform activity feed, and the in-app Daily Summary it links
 *  to. Writes go through `lib/activity.ts` (a plain function, best-effort),
 *  so no other module imports this one. */
@Module({
  controllers: [
    ActivityFeedAuthorizedController,
    DailySummaryAuthorizedController,
    DailySummaryListAuthorizedController,
  ],
  providers: [ActivityFeedAuthorizedService, DailySummaryAuthorizedService],
})
export class ActivityModule {}
