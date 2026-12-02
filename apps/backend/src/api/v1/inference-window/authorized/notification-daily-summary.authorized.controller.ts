import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { NotificationDailySummaryService } from './notification-daily-summary.service';

/** `authorized/workspaces/:workspaceId/daily-summary/test` — the Daily
 *  summary tab's "Send test". The read side is in `ActivityModule`. */
@Controller('authorized/workspaces/:workspaceId/daily-summary')
@UseGuards(JwtAccessGuard)
export class NotificationDailySummaryAuthorizedController {
  constructor(private readonly service: NotificationDailySummaryService) {}

  @Post('test')
  sendTestController(
    @Param('workspaceId') workspaceId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.sendTest(user, workspaceId);
  }
}
