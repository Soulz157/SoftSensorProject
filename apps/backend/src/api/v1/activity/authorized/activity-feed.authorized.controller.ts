import {
  Controller,
  Delete,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { ActivityFeedAuthorizedService } from './activity-feed.authorized.service';

/**
 * `authorized/activity` — the bell's platform activity (plans, workspaces,
 * members, data sources, quotas). Mark read and "Clear all" stay on
 * `authorized/notifications`: one watermark for the whole bell.
 */
@Controller('authorized/activity')
@UseGuards(JwtAccessGuard)
export class ActivityFeedAuthorizedController {
  constructor(private readonly service: ActivityFeedAuthorizedService) {}

  @Get()
  listController(
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.listService(
      user,
      cursor,
      limit ? Number(limit) : undefined,
    );
  }

  @Get('unread-count')
  unreadCountController(@Users() user: Auth.UserPayload) {
    return this.service.unreadCountService(user);
  }

  @Delete(':eventId')
  dismissController(
    @Param('eventId') eventId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.dismissService(user, eventId);
  }
}
