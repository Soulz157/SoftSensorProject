import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { UserNotificationAuthorizedService } from './user-notification.authorized.service';
import {
  MarkUserNotificationsReadDto,
  UpdateNotificationPreferencesDto,
} from './dto/user-notification.authorized.dto';

@Controller('authorized/me/notifications')
@UseGuards(JwtAccessGuard)
export class UserNotificationAuthorizedController {
  constructor(private readonly service: UserNotificationAuthorizedService) {}

  @Get()
  listController(@Users() user: Auth.UserPayload) {
    return this.service.listService(user);
  }

  @Post('read')
  markReadController(
    @Body() dto: MarkUserNotificationsReadDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.markReadService(user, dto.ids);
  }

  @Get('preferences')
  preferencesController(@Users() user: Auth.UserPayload) {
    return this.service.preferencesService(user);
  }

  @Patch('preferences')
  updatePreferencesController(
    @Body() dto: UpdateNotificationPreferencesDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.updatePreferencesService(
      user,
      dto.subscriptionEmailOptIn,
    );
  }
}
