import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import type { MultipartFields } from '@fastify/multipart';
import { z } from 'zod';
import { logEntry } from '@/lib/workspace-log';
import { Injectable, Logger } from '@nestjs/common';
import {
  PrismaService,
  PrismaTypes,
  type PrismaModels,
} from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { encryptSecret } from '@/lib/crypto';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import { activityNames, recordActivityWith } from '@/lib/activity';
import { ACTIVITY } from '@/lib/activity-events';
import {
  csvSourceKey,
  csvSourcePrefix,
  csvSourceScope,
} from '@/lib/artifact-keys';
import {
  PythonCsvUploadSchema,
  describeBytes,
  maxCsvUploadBytes,
  isCsvSource,
  readCsvConfig,
  toCsvConfig,
  type CsvSourceConfig,
} from '@/lib/csv-source';
import {
  postMultipartFileToPython,
  postToPython,
  PYTHON_TIMEOUT,
} from '@/lib/python-client';
import type {
  CreateDataSourceDto,
  UpdateDataSourceDto,
} from './dto/data-source.authorized.dto';

/** A form field from the multipart body, or undefined when absent. */
function fieldText(
  fields: MultipartFields | undefined,
  key: string,
): string | undefined {
  const entry = fields?.[key];
  const one = Array.isArray(entry) ? entry[0] : entry;
  return one && one.type === 'field' && typeof one.value === 'string'
    ? one.value
    : undefined;
}

type DataSourceWithUser = PrismaModels.DataSourceModel & {
  createdBy: Pick<PrismaModels.UserModel, 'firstName' | 'lastName'>;
};

@Injectable()
export class DataSourceAuthorizedService {
  private readonly logger = new Logger(DataSourceAuthorizedService.name);

  constructor(private readonly prisma: PrismaService) {}

  private mapToResponse(item: DataSourceWithUser, userId: string) {
    const canManage = item.createdById === userId;
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      host: item.host,
      // A teammate can query through a shared source but never sees its
      // login — only the creator (who can edit it) gets the username back.
      username: canManage ? item.username : '',
      dbName: item.dbName,
      config: item.config ?? null,
      status: item.status,
      lastUsed: item.updatedAt.toISOString().split('T')[0] ?? '',
      createdBy:
        [item.createdBy.firstName, item.createdBy.lastName]
          .filter(Boolean)
          .join(' ') || 'Unknown',
      workspaceId: item.workspaceId,
      canManage,
    };
  }

  /**
   * A source can only be shared into a workspace the caller belongs to. An
   * ADMIN is exempt, as on every other workspace check: the workspace picker
   * lists every workspace to an admin, so a membership rule here refused
   * most of what the picker offered with "Workspace not found".
   */
  private async assertWorkspaceMember(
    workspaceId: string,
    userId: string,
    userRole?: string,
  ) {
    const workspace = await this.prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        deletedAt: null,
        ...(userRole !== 'ADMIN' && {
          OR: [{ ownerId: userId }, { members: { some: { userId } } }],
        }),
      },
      select: { id: true },
    });
    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }
  }

  private toJsonInput(
    config: Record<string, unknown> | undefined,
  ): PrismaTypes.InputJsonValue | undefined {
    return config === undefined
      ? undefined
      : (config as PrismaTypes.InputJsonValue);
  }

  async listDataSourceService(userId: string, workspaceId?: string) {
    const items = await this.prisma.dataSource.findMany({
      where: {
        ...dataSourceAccessWhere(userId),
        ...(workspaceId && { workspaceId }),
      },
      include: { createdBy: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      statusCode: 200,
      message: 'Data sources fetched successfully',
      type: 'SUCCESS' as const,
      data: items.map((item) => this.mapToResponse(item, userId)),
    };
  }

  /**
   * The workspace log's side of a share change: shared INTO the new
   * workspace, removed FROM the old one — each workspace's own trail. Returns
   * the writes so the caller puts them in the same transaction as the change.
   */
  private shareLogs(
    db: Pick<PrismaService, 'workspaceLog'>,
    userId: string,
    name: string,
    from: string | null,
    to: string | null,
  ) {
    if (from === to) return [];
    return [
      ...(from
        ? [
            logEntry(db, {
              workspaceId: from,
              userId,
              action: 'DATA_SOURCE_UNSHARED' as const,
              details: { subject: name },
            }),
          ]
        : []),
      ...(to
        ? [
            logEntry(db, {
              workspaceId: to,
              userId,
              action: 'DATA_SOURCE_SHARED' as const,
              details: { subject: name },
            }),
          ]
        : []),
    ];
  }

  /**
   * The bell: a source moved into or out of a workspace. After the write has
   * committed, best-effort; nothing when the workspace did not change.
   */
  private async recordShareChange(
    actorId: string,
    sourceName: string,
    from: string | null,
    to: string | null,
  ): Promise<void> {
    if (from === to) return;
    await recordActivityWith(this.prisma, async () => {
      const [fromNames, toNames] = await Promise.all([
        from ? activityNames(this.prisma, from, [actorId]) : null,
        to ? activityNames(this.prisma, to, [actorId]) : null,
      ]);
      return [
        ...(from && fromNames
          ? [
              {
                kind: ACTIVITY.DATA_SOURCE_UNSHARED,
                audience: 'WORKSPACE' as const,
                workspaceId: from,
                actorId,
                payload: {
                  workspaceName: fromNames.workspaceName,
                  actorName: fromNames.person(actorId),
                  sourceName,
                },
              },
            ]
          : []),
        ...(to && toNames
          ? [
              {
                kind: ACTIVITY.DATA_SOURCE_SHARED,
                audience: 'WORKSPACE' as const,
                workspaceId: to,
                actorId,
                payload: {
                  workspaceName: toNames.workspaceName,
                  actorName: toNames.person(actorId),
                  sourceName,
                },
              },
            ]
          : []),
      ];
    });
  }

  /** Insert a new source and write its share log, in one transaction. */
  private async persistNewSource(
    userId: string,
    data: Omit<PrismaTypes.DataSourceUncheckedCreateInput, 'createdById'>,
  ) {
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.dataSource.create({
        data: { ...data, createdById: userId },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      });
      await Promise.all(
        this.shareLogs(tx, userId, created.name, null, created.workspaceId),
      );
      return created;
    });
    await this.recordShareChange(userId, item.name, null, item.workspaceId);
    return item;
  }

  async createDataSourceService(
    userId: string,
    dto: CreateDataSourceDto,
    userRole?: string,
  ) {
    // A CSV source IS its file. Creating one here would give a source with no
    // tags and no data, which is exactly the bug the CSV route replaces.
    if (isCsvSource(dto.type)) {
      throw new AppException({
        statusCode: 400,
        message: 'A CSV source needs its file. Upload it with the CSV route.',
        type: 'ERROR',
      });
    }
    if (dto.workspaceId) {
      await this.assertWorkspaceMember(dto.workspaceId, userId, userRole);
    }
    const item = await this.persistNewSource(userId, {
      name: dto.name,
      type: dto.type,
      host: dto.host ?? '',
      username: dto.username ?? '',
      // Encrypt the user-supplied secret; never store it plaintext.
      secretCiphertext: encryptSecret(dto.password ?? ''),
      dbName: dto.dbName ?? '',
      config: this.toJsonInput(dto.config),
      status: 'connected',
      workspaceId: dto.workspaceId ?? null,
    });
    return {
      statusCode: 201,
      message: 'Data source created successfully',
      type: 'SUCCESS' as const,
      data: this.mapToResponse(item, userId),
    };
  }

  // ── CSV sources ───────────────────────────────────────────────────────────

  /**
   * Remove stored CSV file(s) after the row that pointed at them has changed.
   *
   * Best effort BY DESIGN. By now the database is already right (the source is
   * gone, or points at the new file), so a storage hiccup must not turn a
   * completed request into an error; the cost of a miss is an orphaned object,
   * not a wrong answer. A 10 GiB file makes that cost real, so a failure is
   * logged with the prefix (never the file name or body).
   */
  private async purgeCsvFiles(prefix: string): Promise<void> {
    try {
      await postToPython(
        '/v1/data-sources/csv/delete',
        { key_prefix: prefix },
        PYTHON_TIMEOUT.fetch,
      );
    } catch {
      this.logger.warn(`csv_purge_failed prefix=${prefix}`);
    }
  }

  /**
   * Land the uploaded part in a temp file and hand it to `use`, deleting the
   * file afterwards whatever happens.
   *
   * The upload can be 10 GiB, so it is NEVER held in memory: the multipart
   * stream is piped to disk (backpressure all the way back to the browser) and
   * forwarded from there. The multipart plugin is registered with a 5 MB cap for
   * presets (main.ts), so the CSV ceiling is passed per call; exceeding it
   * truncates the stream rather than throwing, which is checked explicitly.
   * Form fields must be sent BEFORE the file: the plugin only exposes the ones
   * it has already seen when the file part arrives.
   */
  private async withCsvUpload<T>(
    req: FastifyRequest,
    use: (file: {
      path: string;
      fileName: string;
      name: string | undefined;
      workspaceId: string | null;
      timestampColumn: string | undefined;
    }) => Promise<T>,
  ): Promise<T> {
    const max = maxCsvUploadBytes();
    const upload = await req.file({ limits: { fileSize: max } });
    if (!upload) {
      throw new AppException({
        statusCode: 400,
        message: 'No file uploaded',
        type: 'ERROR',
      });
    }
    const fileName = upload.filename || 'data.csv';
    if (!fileName.toLowerCase().endsWith('.csv')) {
      // Drain what the client is still sending; it would otherwise stall.
      upload.file.resume();
      throw new AppException({
        statusCode: 400,
        message: 'Upload a .csv file',
        type: 'ERROR',
      });
    }

    const path = join(tmpdir(), `csv-upload-${randomUUID()}.csv`);
    try {
      await pipeline(upload.file, createWriteStream(path));
      if (upload.file.truncated) {
        throw new AppException({
          statusCode: 413,
          message: `The file is over ${describeBytes(max)}. Split it or trim the date range.`,
          type: 'ERROR',
        });
      }
      // Empty file: python would say so too, but not before a hop.
      if ((await stat(path)).size === 0) {
        throw new AppException({
          statusCode: 400,
          message: 'The uploaded file is empty.',
          type: 'ERROR',
        });
      }
      // Fields after the file are only complete once the file is consumed.
      return await use({
        path,
        fileName,
        name: fieldText(upload.fields, 'name')?.trim(),
        workspaceId: fieldText(upload.fields, 'workspaceId')?.trim() || null,
        timestampColumn:
          fieldText(upload.fields, 'timestampColumn')?.trim() || undefined,
      });
    } finally {
      await rm(path, { force: true });
    }
  }

  /**
   * Send the file to python under a fresh `csv-sources/{source}/{upload}/`
   * prefix and turn its answer into the source's config. A new upload id per
   * call is what makes Replace safe: the old object is never overwritten.
   */
  private async storeCsv(
    sourceId: string,
    file: { path: string; fileName: string; timestampColumn?: string },
  ): Promise<CsvSourceConfig> {
    const uploadId = randomUUID();
    const prefix = csvSourcePrefix(sourceId, uploadId);

    const raw = await postMultipartFileToPython<unknown>(
      '/v1/data-sources/csv/upload',
      {
        fields: {
          key_prefix: prefix,
          ...(file.timestampColumn
            ? { timestamp_column: file.timestampColumn }
            : {}),
        },
        file: { path: file.path, name: file.fileName, type: 'text/csv' },
      },
      PYTHON_TIMEOUT.csvUpload,
    );
    // Parsed, not cast: this goes straight into a Json column that python
    // later reads an object key from.
    const parsed = PythonCsvUploadSchema.parse(raw);
    if (parsed.object_key !== csvSourceKey(prefix)) {
      throw new AppException({
        statusCode: 502,
        message: 'The data connector stored the file somewhere unexpected.',
        type: 'ERROR',
      });
    }
    return toCsvConfig(parsed, uploadId, new Date());
  }

  async createCsvDataSourceService(
    user: Auth.UserPayload,
    req: FastifyRequest,
  ) {
    return this.withCsvUpload(req, async (file) => {
      if (!file.name) {
        throw new AppException({
          statusCode: 400,
          message: 'Connection name is required',
          type: 'ERROR',
        });
      }
      if (file.workspaceId) {
        if (!z.string().uuid().safeParse(file.workspaceId).success) {
          throw new AppException({
            statusCode: 400,
            message: 'Invalid workspace',
            type: 'ERROR',
          });
        }
        await this.assertWorkspaceMember(file.workspaceId, user.id, user.role);
      }

      // Minted here, before the upload, because it is half the object prefix.
      // The row is written only AFTER python has stored the file, so a refused
      // file leaves no source behind. An object stored for a row that then
      // fails to insert would be unreferenced, so it is deleted right away
      // (a crash between the two steps can still orphan one).
      const sourceId = randomUUID();
      const config = await this.storeCsv(sourceId, file);
      const item = await this.persistNewSource(user.id, {
        id: sourceId,
        name: file.name,
        type: 'csv',
        host: '',
        username: '',
        secretCiphertext: encryptSecret(''),
        dbName: '',
        config: this.toJsonInput(config),
        status: 'connected',
        workspaceId: file.workspaceId,
      }).catch(async (err: unknown) => {
        await this.purgeCsvFiles(csvSourcePrefix(sourceId, config.uploadId));
        throw err;
      });
      return {
        statusCode: 201,
        message: 'CSV source created successfully',
        type: 'SUCCESS' as const,
        data: this.mapToResponse(item, user.id),
      };
    });
  }

  /**
   * Replace a CSV source's file. Also how a CSV connection saved before upload
   * existed (config `{}`) gets its first file. The previous object is deleted
   * once the row points at the new one; datasets already built from it keep
   * their own data either way.
   */
  async replaceCsvFileService(
    user: Auth.UserPayload,
    id: string,
    req: FastifyRequest,
  ) {
    const existing = await this.prisma.dataSource.findUnique({ where: { id } });
    if (
      !existing ||
      existing.createdById !== user.id ||
      !isCsvSource(existing.type)
    ) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    return this.withCsvUpload(req, async (file) => {
      const config = await this.storeCsv(id, file);
      const item = await this.prisma.dataSource
        .update({
          where: { id },
          data: { config: this.toJsonInput(config) },
          include: {
            createdBy: { select: { firstName: true, lastName: true } },
          },
        })
        .catch(async (err: unknown) => {
          // The row still points at the previous file, so only the NEW upload
          // is dead weight; the previous one must stay.
          await this.purgeCsvFiles(csvSourcePrefix(id, config.uploadId));
          throw err;
        });
      // The row now points at the new file; the old one is dead weight.
      const previous = readCsvConfig(existing.config);
      if (previous) {
        await this.purgeCsvFiles(csvSourcePrefix(id, previous.uploadId));
      }
      return {
        statusCode: 200,
        message: 'CSV file replaced successfully',
        type: 'SUCCESS' as const,
        data: this.mapToResponse(item, user.id),
      };
    });
  }

  async updateDataSourceService(
    userId: string,
    id: string,
    dto: UpdateDataSourceDto,
    userRole?: string,
  ) {
    const existing = await this.prisma.dataSource.findUnique({ where: { id } });
    if (!existing || existing.createdById !== userId) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    // A CSV source's config names the object python reads, so it is written
    // only by the upload routes. Here a CSV source can be renamed or shared and
    // nothing else; and no other source can be turned into one (that would
    // give it a type with no file behind it).
    const csv = isCsvSource(existing.type);
    if (
      (csv && dto.type !== undefined && !isCsvSource(dto.type)) ||
      (!csv && isCsvSource(dto.type))
    ) {
      throw new AppException({
        statusCode: 400,
        message: 'A source cannot change to or from CSV. Create a new one.',
        type: 'ERROR',
      });
    }
    if (dto.workspaceId) {
      await this.assertWorkspaceMember(dto.workspaceId, userId, userRole);
    }
    const item = await this.prisma.$transaction(async (tx) => {
      const next = await tx.dataSource.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(!csv && dto.type !== undefined && { type: dto.type }),
          ...(!csv && dto.host !== undefined && { host: dto.host }),
          ...(!csv && dto.username !== undefined && { username: dto.username }),
          // Re-encrypt only when a new secret is provided; a blank/omitted
          // password leaves the stored ciphertext untouched.
          ...(!csv &&
            dto.password !== undefined &&
            dto.password !== '' && {
              secretCiphertext: encryptSecret(dto.password),
            }),
          ...(!csv && dto.dbName !== undefined && { dbName: dto.dbName }),
          ...(!csv &&
            dto.config !== undefined && {
              config: this.toJsonInput(dto.config),
            }),
          // null = stop sharing (private to the creator again).
          ...(dto.workspaceId !== undefined && {
            workspaceId: dto.workspaceId,
          }),
        },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      });
      await Promise.all(
        this.shareLogs(
          tx,
          userId,
          next.name,
          existing.workspaceId,
          next.workspaceId,
        ),
      );
      return next;
    });
    await this.recordShareChange(
      userId,
      item.name,
      existing.workspaceId,
      item.workspaceId,
    );
    return {
      statusCode: 200,
      message: 'Data source updated successfully',
      type: 'SUCCESS' as const,
      data: this.mapToResponse(item, userId),
    };
  }

  async deleteDataSourceService(userId: string, id: string) {
    const existing = await this.prisma.dataSource.findUnique({ where: { id } });
    if (!existing || existing.createdById !== userId) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    await this.prisma.$transaction([
      this.prisma.dataSource.delete({ where: { id } }),
      ...this.shareLogs(
        this.prisma,
        userId,
        existing.name,
        existing.workspaceId,
        null,
      ),
    ]);
    await this.recordShareChange(
      userId,
      existing.name,
      existing.workspaceId,
      null,
    );
    // A CSV source owns its stored files; they go with it.
    if (isCsvSource(existing.type)) {
      await this.purgeCsvFiles(csvSourceScope(id));
    }
    return {
      statusCode: 200,
      message: 'Data source deleted successfully',
      type: 'SUCCESS' as const,
      data: null,
    };
  }
}
