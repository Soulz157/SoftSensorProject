import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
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
import { ModelImportAuthorizedService } from './model-import.authorized.service';
import {
  ImportDatasetDto,
  ImportReferenceDto,
  StartImportRunDto,
} from './dto/model-import.authorized.dto';

/**
 * Bringing an externally trained model into the Create Model flow
 * (MODEL-IMPORT). Routed under `authorized/model-drafts/:id/import` because
 * everything here belongs to a ModelDraft — it creates no Model row, which
 * stays the sole job of Save Model.
 *
 * Thin by design (CLAUDE.md §5) — every method delegates.
 */
@ApiBearerAuth()
@ApiTags('Model Import')
@Controller('authorized/model-drafts')
@UseGuards(JwtAccessGuard)
export class ModelImportAuthorizedController {
  constructor(private readonly service: ModelImportAuthorizedService) {}

  @Post('/:id/import/dataset')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Build the raw dataset an imported model is scored on',
    description:
      'Fetches the picked tags from the picked data source with no cleaning, ' +
      'feature engineering or scaling, saves them as a Dataset and links it ' +
      'to the draft. Creates NO Model row.',
  })
  async createImportDatasetController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: ImportDatasetDto,
  ) {
    return this.service.createImportDatasetService(user, id, body);
  }

  @Post('/:id/import/reference')
  @HttpCode(201)
  @ApiOperation({
    summary: "Build the import dataset from the model's reference file",
    description:
      'Instead of fetching: the reference JSON names the input and lab tags, ' +
      'carries the readings the model was evaluated on and the metrics its ' +
      'trainer reported. Saved raw as a Dataset linked to the draft, like a ' +
      'fetch. Creates NO Model row.',
  })
  async createImportReferenceController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: ImportReferenceDto,
  ) {
    return this.service.createImportReferenceService(user, id, body);
  }

  @Post('/:id/import/model')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload an externally trained model (.joblib / .pkl)',
    description:
      'Multipart: one file. Stored as bytes and NEVER opened by the API — a ' +
      'pickle runs code when loaded, so this route only stores bytes. ' +
      'Replaces the draft’s previous upload. Creates NO Model row.',
  })
  async uploadModelController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ) {
    return this.service.uploadModelService(user, id, req);
  }

  @Get('/:id/import')
  @HttpCode(200)
  @ApiOperation({
    summary: 'The draft’s current uploaded model, or null',
  })
  async getImportController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.service.getImportService(user, id);
  }

  @Get('/:id/import/compare')
  @HttpCode(200)
  @ApiOperation({
    summary: 'A new version: the upload and the live version on the same rows',
    description:
      'For a draft made from "Upload a new version": scores the model\'s live ' +
      "version on the upload's reference rows and returns both sets of " +
      'metrics over the identical rows, or why that is not possible. Writes nothing.',
  })
  async compareImportController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
  ) {
    return this.service.compareWithLiveVersionService(user, id);
  }

  @Post('/:id/import/run')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Check the uploaded model in the sandbox container',
    description:
      'Loads the uploaded file in an isolated container, refuses it with a ' +
      'reason if it cannot be used, and otherwise scores it on the later part ' +
      'of the picked time range. Creates NO Model row.',
  })
  async startImportRunController(
    @Users() user: Auth.UserPayload,
    @Param('id') id: string,
    @Body() body: StartImportRunDto,
  ) {
    return this.service.startImportRunService(user, id, body);
  }
}
