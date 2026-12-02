import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { NotificationTimelineAuthorizedService } from './notification-timeline.authorized.service';

/** MODEL-HEALTH-TIMELINE. A model's notification history as episodes. */
@Controller('authorized/notifications/models')
@UseGuards(JwtAccessGuard)
export class NotificationTimelineAuthorizedController {
  constructor(
    private readonly service: NotificationTimelineAuthorizedService,
  ) {}

  @Get(':modelId/timeline')
  timelineController(
    @Param('modelId') modelId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.getModelTimelineService(modelId, user);
  }
}
