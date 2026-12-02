import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ModelImportInspectTokenGuard } from '@/guards/model-import-inspect-token.guard';
import { ModelImportInspectService } from './model-import-inspect.service';
import { InspectLogDto } from './dto/model-import.authorized.dto';

/**
 * MODEL-IMPORT-005. The inspect container's own callbacks. Not for people:
 * authenticated by the per-upload inspect token only (see the guard), and left
 * out of the API docs. Thin by design (CLAUDE.md §5).
 */
@ApiExcludeController()
@Controller('authorized/model-imports')
@UseGuards(ModelImportInspectTokenGuard)
export class ModelImportInspectController {
  constructor(private readonly service: ModelImportInspectService) {}

  @Post('/:importId/inspect-claim')
  @HttpCode(200)
  claimController(@Param('importId') importId: string) {
    return this.service.claimService(importId);
  }

  @Post('/:importId/inspect-log')
  @HttpCode(200)
  logController(
    @Param('importId') importId: string,
    @Body() dto: InspectLogDto,
  ) {
    return this.service.logService(importId, dto);
  }

  @Post('/:importId/inspect-complete')
  @HttpCode(200)
  completeController(
    @Param('importId') importId: string,
    @Body() body: unknown,
  ) {
    return this.service.completeService(importId, body);
  }
}
