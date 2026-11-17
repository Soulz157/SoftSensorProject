import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { WorkspaceAuthorizedService } from './workspace.authorized.service';
import {
  GetLogsQueryDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
} from './dto/workspace.authorized.dto';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { UpdateWorkspaceRequestDto } from '../admin/dto/workspace.admin.dto';
import { WorkspaceLogAuthorizedService } from './workspace-log.authorized.service';
import { WorkspaceDataIntakeAuthorizedService } from './workspace-data-intake.authorized.service';
import { DataIntakeQueryDto } from './dto/workspace-data-intake.dto';

@ApiBearerAuth()
@ApiTags('Authorized Workspace')
@Controller('authorized/workspace')
@UseGuards(JwtAccessGuard)
export class WorkspaceAuthorizedController {
  constructor(
    private readonly workspaceAuthorizedService: WorkspaceAuthorizedService,
    private readonly dataIntakeService: WorkspaceDataIntakeAuthorizedService,
    private readonly logService: WorkspaceLogAuthorizedService,
  ) {}

  @Get('/')
  @HttpCode(200)
  @ApiOperation({ summary: 'List all workspaces for current user' })
  async getAllWorkspaces(@Users() user: Auth.UserPayload) {
    return this.workspaceAuthorizedService.getAllWorkspaces(user);
  }

  // Declared before '/:id' so 'quota' is not read as a workspace id.
  @Get('/quota')
  @HttpCode(200)
  @ApiOperation({
    summary: "How many workspaces the current user owns vs their plan's cap",
  })
  async getMyWorkspaceQuota(@Users() user: Auth.UserPayload) {
    return this.workspaceAuthorizedService.getMyWorkspaceQuota(user);
  }

  @Get('/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get workspace by ID' })
  async getWorkspaceById(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.workspaceAuthorizedService.getWorkspaceById(id, user);
  }

  @Get('/:id/models')
  @HttpCode(200)
  @ApiOperation({ summary: 'List models in a workspace' })
  async getWorkspaceModels(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.workspaceAuthorizedService.getWorkspaceModels(
      id,
      user.id,
      user.role,
    );
  }

  @Get('/:id/data-intake')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Live tag quality, ingested volume and dataset storage for one workspace',
  })
  async getWorkspaceDataIntake(
    @Param('id') id: string,
    @Query() query: DataIntakeQueryDto,
    @Users() user: Auth.UserPayload,
  ) {
    return this.dataIntakeService.getWorkspaceIntake(id, user, query.range);
  }

  @Get('/:id/logs')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Who did what in a workspace (owners, staff and admins)',
  })
  async getWorkspaceLogs(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
    @Query() query: GetLogsQueryDto,
  ) {
    return this.logService.listService(id, user, query);
  }

  @Get('/:id/members')
  @HttpCode(200)
  @ApiOperation({ summary: 'List members of a workspace' })
  async listMembers(@Param('id') id: string, @Users() user: Auth.UserPayload) {
    return this.workspaceAuthorizedService.listMembers(id, user.id, user.role);
  }

  @Post('/:id/members')
  @HttpCode(201)
  @ApiOperation({ summary: 'Invite a member to a workspace' })
  async inviteMember(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
    @Body() body: InviteMemberDto,
  ) {
    return this.workspaceAuthorizedService.inviteMember(id, user.id, body);
  }

  @Patch('/:id/members/:mid')
  @HttpCode(200)
  @ApiOperation({ summary: "Update a member's role" })
  async updateMemberRole(
    @Param('id') id: string,
    @Param('mid') mid: string,
    @Users() user: Auth.UserPayload,
    @Body() body: UpdateMemberRoleDto,
  ) {
    return this.workspaceAuthorizedService.updateMemberRole(
      id,
      mid,
      user.id,
      body,
    );
  }

  @Patch('/:id')
  @HttpCode(200)
  async updateWorkspaceController(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
    @Body() args: UpdateWorkspaceRequestDto,
  ) {
    return this.workspaceAuthorizedService.updateWorkspaceService(
      id,
      user,
      args,
    );
  }

  @Post('/:id/thumbnail')
  @HttpCode(200)
  @ApiOperation({ summary: 'Upload workspace thumbnail image' })
  async uploadThumbnail(
    @Param('id') id: string,
    @Users() user: Auth.UserPayload,
    @Req() req: FastifyRequest,
  ) {
    return this.workspaceAuthorizedService.uploadThumbnail(
      id,
      user.id,
      user.role,
      req,
    );
  }

  @Delete('/delete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Soft-delete a workspace (owner only)' })
  async deleteWorkspace(
    @Users() user: Auth.UserPayload,
    @Body() body: { workspaceId: string },
  ) {
    return this.workspaceAuthorizedService.deleteWorkspace(
      body.workspaceId,
      user.id,
    );
  }

  @Delete('/:id/members/:mid')
  @HttpCode(200)
  @ApiOperation({ summary: 'Remove a member from a workspace' })
  async removeMember(
    @Param('id') id: string,
    @Param('mid') mid: string,
    @Users() user: Auth.UserPayload,
  ) {
    return this.workspaceAuthorizedService.removeMember(id, mid, user.id);
  }
}
