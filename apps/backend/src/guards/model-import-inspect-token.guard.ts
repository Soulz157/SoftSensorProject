import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '@softsensor/prisma';
import { FastifyRequest } from 'fastify/types/request';

type InspectTokenRequest = FastifyRequest<{ Params: { importId?: string } }>;

/**
 * MODEL-IMPORT-005. Guards the inspect container's own callbacks
 * (`/inspect-claim`, `/inspect-log`, `/inspect-complete`) for ONE upload.
 *
 * Its own guard and its own token columns, not a reuse of `RunTokenGuard`: an
 * upload is not a training run, and the container holding this token has just
 * run the uploader's code. So the token admits only these three routes, for
 * only this row, and only while the inspection is still pending or running.
 */
@Injectable()
export class ModelImportInspectTokenGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<InspectTokenRequest>();
    const importId = req.params.importId;
    const header = req.headers.authorization;
    if (!importId || !header?.startsWith('Bearer ')) {
      throw new UnauthorizedException();
    }

    const hash = createHash('sha256')
      .update(header.slice('Bearer '.length))
      .digest('hex');

    const upload = await this.prisma.modelImport.findUnique({
      where: { id: importId },
      select: {
        inspectTokenHash: true,
        inspectTokenExpiresAt: true,
        inspectStatus: true,
      },
    });

    if (!upload?.inspectTokenHash || upload.inspectTokenHash !== hash) {
      throw new UnauthorizedException();
    }
    if (
      !upload.inspectTokenExpiresAt ||
      upload.inspectTokenExpiresAt < new Date()
    ) {
      throw new UnauthorizedException();
    }
    if (
      upload.inspectStatus !== 'PENDING' &&
      upload.inspectStatus !== 'RUNNING'
    ) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
