import { Module } from '@nestjs/common';
import { NotificationCoreModule } from './core/notification-core.module';
import { NotificationChannelAuthorizedController } from './authorized/notification-channel.authorized.controller';
import { NotificationChannelAuthorizedService } from './authorized/notification-channel.authorized.service';
import { NotificationFeedAuthorizedController } from './authorized/notification-feed.authorized.controller';
import { NotificationFeedAuthorizedService } from './authorized/notification-feed.authorized.service';
import { NotificationTimelineAuthorizedController } from './authorized/notification-timeline.authorized.controller';
import { NotificationTimelineAuthorizedService } from './authorized/notification-timeline.authorized.service';
import { ModelHealthAuthorizedController } from './authorized/model-health.authorized.controller';
import { ModelHealthAuthorizedService } from './authorized/model-health.authorized.service';
import { ModelEvaluationModule } from '../model-evaluation/model-evaluation.module';

/**
 * MODEL-SERVE-022-T04/T07. The public API module — registered in
 * `app.module.ts` like every other feature module. `NotificationCoreModule`
 * gives it `NotificationDeliveryService` (for "send test notification")
 * without re-registering the sweep a second time (Nest instantiates a
 * given provider class once regardless of how many modules import the
 * module that provides it) — the retention sweep it also now carries
 * (T02 addendum) needs nothing from this module directly.
 */
@Module({
  imports: [NotificationCoreModule, ModelEvaluationModule],
  controllers: [
    NotificationChannelAuthorizedController,
    NotificationFeedAuthorizedController,
    NotificationTimelineAuthorizedController,
    ModelHealthAuthorizedController,
  ],
  providers: [
    NotificationChannelAuthorizedService,
    NotificationFeedAuthorizedService,
    NotificationTimelineAuthorizedService,
    ModelHealthAuthorizedService,
  ],
})
export class NotificationModule {}
