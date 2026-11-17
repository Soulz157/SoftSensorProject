import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { DailySummaryAuthorizedService } from './daily-summary.authorized.service';

/** `authorized/workspaces/:workspaceId/daily-summary` — the page the bell's
 *  "Daily summary" row opens. */
@Controller('authorized/workspaces/:workspaceId/daily-summary')
@UseGuards(JwtAccessGuard)
export class DailySummaryAuthorizedController {
  constructor(private readonly service: DailySummaryAuthorizedService) {}

  @Get()
  getController(
    @Param('workspaceId') workspaceId: string,
    @Query('date') date: string | undefined,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.getService(user, workspaceId, date);
  }
}
