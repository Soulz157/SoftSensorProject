import { Module } from '@nestjs/common';
import { ActivityFeedAuthorizedController } from './authorized/activity-feed.authorized.controller';
import { ActivityFeedAuthorizedService } from './authorized/activity-feed.authorized.service';

/** The bell's platform activity feed. Writes go through `lib/activity.ts`
 *  (a plain function, best-effort), so no other module imports this one. */
@Module({
  controllers: [ActivityFeedAuthorizedController],
  providers: [ActivityFeedAuthorizedService],
})
export class ActivityModule {}
