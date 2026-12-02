import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { ModelHealthAuthorizedService } from './model-health.authorized.service';
import {
  AddHealthNoteDto,
  PlanMaintenanceDto,
  ShelveModelDto,
} from './dto/model-health.authorized.dto';

/** MODEL-HEALTH-V2. How the team handles a model's alerts. */
@Controller('authorized/notifications')
@UseGuards(JwtAccessGuard)
export class ModelHealthAuthorizedController {
  constructor(private readonly service: ModelHealthAuthorizedService) {}

  @Post('models/:modelId/ack')
  acknowledgeController(
    @Param('modelId') modelId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.acknowledgeService(modelId, user);
  }

  @Post('models/:modelId/notes')
  addNoteController(
    @Param('modelId') modelId: string,
    @Body() dto: AddHealthNoteDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.addNoteService(modelId, user, dto);
  }

  @Post('models/:modelId/shelve')
  shelveController(
    @Param('modelId') modelId: string,
    @Body() dto: ShelveModelDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.shelveService(modelId, user, dto);
  }

  @Delete('models/:modelId/shelve')
  unshelveController(
    @Param('modelId') modelId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.unshelveService(modelId, user);
  }

  @Get('plants/:plantId/maintenance')
  listMaintenanceController(
    @Param('plantId') plantId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.listMaintenanceService(plantId, user);
  }

  @Post('plants/:plantId/maintenance')
  planMaintenanceController(
    @Param('plantId') plantId: string,
    @Body() dto: PlanMaintenanceDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.planMaintenanceService(plantId, user, dto);
  }

  @Delete('plants/:plantId/maintenance/:windowId')
  endMaintenanceController(
    @Param('plantId') plantId: string,
    @Param('windowId') windowId: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.service.endMaintenanceService(plantId, windowId, user);
  }
}
