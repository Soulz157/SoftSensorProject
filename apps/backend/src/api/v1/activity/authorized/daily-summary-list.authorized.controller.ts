import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { DailySummaryAuthorizedService } from './daily-summary.authorized.service';

/** `authorized/daily-summary` — the global Alerts page's Daily summary: one
 *  day across every workspace the reader can see. */
@Controller('authorized/daily-summary')
@UseGuards(JwtAccessGuard)
export class DailySummaryListAuthorizedController {
  constructor(private readonly service: DailySummaryAuthorizedService) {}

  @Get()
  listController(
    @Query('date') date: string | undefined,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.listService(user, date);
  }
}
