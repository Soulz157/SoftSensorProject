import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { JwtAccessGuard } from '@/guards/jwt-access.guard';
import { Users } from '@/common/decorators/user.decorator';
import { DataSourceAuthorizedService } from './data-source.authorized.service';
import { DataSourceConnectService } from './data-source.connect.service';
import { DataSourceHealthService } from './data-source-health.service';
import { DataSourceImpactService } from './data-source-impact.service';
import {
  CreateDataSourceDto,
  UpdateDataSourceDto,
} from './dto/data-source.authorized.dto';
import {
  AdHocSourceDto,
  FetchParamsDto,
  MetadataParamsDto,
  ResolveTagsDto,
  TagsCurrentDto,
} from './dto/data-source.connect.dto';

@ApiBearerAuth()
@ApiTags('DataSource')
@Controller('authorized/data-source')
@UseGuards(JwtAccessGuard)
export class DataSourceAuthorizedController {
  constructor(
    private readonly service: DataSourceAuthorizedService,
    private readonly connect: DataSourceConnectService,
    private readonly health: DataSourceHealthService,
    private readonly impact: DataSourceImpactService,
  ) {}

  @Get('/')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'List data sources the current user created or that are shared with their workspaces',
  })
  async listDataSourceController(
    @Users() user: Auth.UserPayload,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.service.listDataSourceService(user.id, workspaceId);
  }

  @Get('/health')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Connection health of the data sources shared with the current user’s workspaces',
  })
  async listDataSourceHealthController(@Users() user: Auth.UserPayload) {
    return this.health.listHealthService(user);
  }

  @Post('/')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a new data source connection' })
  async createDataSourceController(
    @Users() user: Auth.UserPayload,
    @Body() body: CreateDataSourceDto,
  ) {
    return this.service.createDataSourceService(user.id, body, user.role);
  }

  @Post('/csv')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Create a CSV data source from an uploaded file',
    description:
      'Multipart: send the text fields (name, workspaceId?, timestampColumn?) ' +
      'BEFORE the file. The file is validated and stored; the source gets its ' +
      'columns, time column, row count and time span from it. 10 GB limit.',
  })
  async createCsvDataSourceController(
    @Users() user: Auth.UserPayload,
    @Req() req: FastifyRequest,
  ) {
    return this.service.createCsvDataSourceService(user, req);
  }

  @Put('/:id/csv')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Replace the file of a CSV data source',
    description:
      'Multipart: timestampColumn? BEFORE the file. Also gives a CSV ' +
      'connection saved without a file its first one.',
  })
  async replaceCsvFileController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ) {
    return this.service.replaceCsvFileService(user, id, req);
  }

  @Patch('/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update an existing data source' })
  async updateDataSourceController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: UpdateDataSourceDto,
  ) {
    return this.service.updateDataSourceService(user.id, id, body, user.role);
  }

  @Delete('/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a data source' })
  async deleteDataSourceController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.service.deleteDataSourceService(user.id, id);
  }

  // ── live connection ops (via FastAPI connectors) ───────────────────────────

  @Post('/test-connection')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Test connection with ad-hoc credentials (before saving)',
  })
  async testAdHocConnectionController(@Body() body: AdHocSourceDto) {
    return this.connect.testConnectionAdHoc(body);
  }

  @Post('/:id/test-connection')
  @HttpCode(200)
  @ApiOperation({ summary: 'Test connection for a saved data source' })
  async testConnectionController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.connect.testConnectionById(user.id, id);
  }

  @Post('/:id/metadata')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Fetch source metadata (PI tags / SQL tables|columns)',
  })
  async metadataController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: MetadataParamsDto,
  ) {
    return this.connect.metadataById(user.id, id, body);
  }

  @Post('/:id/fetch')
  @HttpCode(200)
  @ApiOperation({ summary: 'Fetch preview/raw rows from a saved data source' })
  async fetchController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: FetchParamsDto,
  ) {
    return this.connect.fetchById(user.id, id, body);
  }

  @Post('/:id/tags/current')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Current (snapshot) values + quality for selected PI tags',
  })
  async tagsCurrentController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: TagsCurrentDto,
  ) {
    return this.connect.tagsCurrentById(user.id, id, body);
  }

  @Get('/:id/impact')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'The tags a data source supplies and the models that depend on each',
  })
  async impactController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.impact.getImpactService(user, id);
  }

  @Post('/:id/impact/check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read PI’s current quality and time for the source’s tags now',
  })
  async impactCheckController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.impact.checkService(user, id);
  }

  @Post('/:id/tags/resolve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check whether tag names exist in the source, by name',
  })
  async resolveTagsController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: ResolveTagsDto,
  ) {
    return this.connect.resolveTagsById(user.id, id, body);
  }
}
