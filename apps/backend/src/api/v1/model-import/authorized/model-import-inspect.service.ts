import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { modelImportPrefix } from '@/lib/artifact-keys';
import { presignModelImport } from '@/lib/python-preprocess-client';
import { ContainerDispatchService } from '@/api/v1/trainning-container/authorized/container-dispatch.service';
import {
  InspectCompleteSchema,
  type InspectLogDto,
} from './dto/model-import.authorized.dto';

function fail(statusCode: number, message: string): AppException {
  return new AppException({ statusCode, message, type: 'ERROR' });
}

/**
 * MODEL-IMPORT-005. Reading an uploaded model's inputs right after upload, in
 * the sandbox container, so Step 1 can pick the tags for the user.
 *
 * A HINT: everything here writes only the `inspect*` columns. The upload's
 * `status` and `validation` belong to the Step 3 check, and approval reads only
 * those, so nothing an inspection reports can make a file look checked or
 * approved.
 */
@Injectable()
export class ModelImportInspectService {
  private readonly log = new Logger(ModelImportInspectService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatch: ContainerDispatchService,
  ) {}

  /**
   * Queue an inspection of a freshly stored upload. Best effort: when the queue
   * is unreachable the row stays PENDING and the dispatch sweep picks it up.
   */
  async start(importId: string): Promise<void> {
    await this.dispatch.enqueue('inspect', importId);
  }

  /** The only thing the container gets: a presigned URL and the checksum the
   *  bytes must have. No storage credentials, no draft, no dataset. */
  async claimService(importId: string) {
    const row = await this.prisma.modelImport.findUniqueOrThrow({
      where: { id: importId },
      select: { modelDraftId: true, checksum: true },
    });
    const presigned = await presignModelImport({
      key_prefix: modelImportPrefix(row.modelDraftId, importId),
    });
    if (presigned.checksum !== row.checksum) {
      // Same refusal the check run makes: never read bytes that are not the
      // ones uploaded.
      throw fail(
        409,
        'The stored model file no longer matches what was uploaded.',
      );
    }
    return { modelUrl: presigned.data_url, modelChecksum: row.checksum };
  }

  /** Mirrored to the server log; nothing is stored. The text comes from a
   *  process that ran the uploader's code, so it is never shown to anyone. */
  logService(importId: string, dto: InspectLogDto) {
    const line = `inspection ${importId}: ${dto.message.slice(0, 500)}`;
    if (dto.level === 'error') this.log.error(line);
    else if (dto.level === 'warn') this.log.warn(line);
    else this.log.log(line);
    return { statusCode: 200, message: 'Logged', type: 'SUCCESS' as const };
  }

  async completeService(importId: string, body: unknown) {
    const parsed = InspectCompleteSchema.safeParse(body);
    if (!parsed.success) {
      // A malformed report is a failed inspection, never a partial one.
      this.log.warn(
        `inspection ${importId} sent a malformed report: ${parsed.error.message.slice(0, 300)}`,
      );
      await this.finish(importId, {
        inspectStatus: 'FAILED',
        inspectError: 'The file could not be read.',
      });
      throw fail(400, 'Malformed inspection report.');
    }
    const report = parsed.data;
    if (report.status === 'DONE') {
      await this.finish(importId, {
        inspectStatus: 'DONE',
        inspectInputNames: report.inputNames ?? undefined,
        inspectInputCount: report.inputCount,
        inspectError: null,
      });
    } else {
      await this.finish(importId, {
        inspectStatus: 'FAILED',
        inspectError: report.failureReason.slice(0, 500),
      });
    }
    return { statusCode: 200, message: 'Recorded', type: 'SUCCESS' as const };
  }

  /** Terminal write, once: only a row still pending or running moves, and the
   *  token dies with it. */
  private async finish(
    importId: string,
    data: {
      inspectStatus: 'DONE' | 'FAILED';
      inspectInputNames?: string[];
      inspectInputCount?: number | null;
      inspectError: string | null;
    },
  ) {
    await this.prisma.modelImport.updateMany({
      where: { id: importId, inspectStatus: { in: ['PENDING', 'RUNNING'] } },
      data: {
        ...data,
        inspectedAt: new Date(),
        inspectTokenExpiresAt: new Date(0),
      },
    });
  }
}
