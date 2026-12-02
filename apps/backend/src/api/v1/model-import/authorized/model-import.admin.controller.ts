import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { RolesGuard } from '@/guards/roles.guard';
import { Roles } from '@/common/decorators/roles.decorator';
import { Users } from '@/common/decorators/user.decorator';
import { ModelImportApprovalAuthorizedService } from './model-import-approval.authorized.service';
import { ListImportsQueryDto } from './dto/model-import.authorized.dto';

/**
 * MODEL-IMPORT-004. ADMIN-only: an uploaded model is code the platform will
 * load, so only a platform administrator may let it run. Thin by design
 * (CLAUDE.md §5) — the rule and the audit trail live in the service.
 */
@ApiBearerAuth()
@ApiTags('Model Import Admin')
@Controller('authorized/model-imports/admin')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('ADMIN')
export class ModelImportAdminController {
  constructor(private readonly service: ModelImportApprovalAuthorizedService) {}

  @Get()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Uploaded model files awaiting a decision (ADMIN)',
    description:
      '`status=pending` (default) lists files that passed the sandbox check and ' +
      'are not yet approved; `approved` and `all` are also available.',
  })
  async listController(
    @Users() user: Auth.UserPayload,
    @Query() query: ListImportsQueryDto,
  ) {
    return this.service.listService(user, query.status);
  }

  @Post('/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Allow an uploaded model file to run (ADMIN)',
    description:
      'Only a file that passed the sandbox check. Until approved, the model ' +
      'cannot be served, scheduled, batch-scored or evaluated live.',
  })
  async approveController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.service.approveService(user, id);
  }

  @Post('/:id/revoke')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Withdraw the approval of an uploaded model (ADMIN)',
  })
  async revokeController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.service.revokeService(user, id);
  }
}
