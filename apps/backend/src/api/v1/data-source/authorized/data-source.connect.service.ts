import { Injectable } from '@nestjs/common';
import { PrismaService, type PrismaModels } from '@softsensor/prisma';

type DataSource = PrismaModels.DataSourceModel;
import { AppException } from '@softsensor/common';
import { decryptSecret } from '@/lib/crypto';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import { postToPython, PYTHON_TIMEOUT } from '@/lib/python-client';
import { buildPiCredentials } from '@/lib/source-block';
import { readCsvConfig } from '@/lib/csv-source';
import { NO_FAILURES, nextFailureState } from '@/lib/data-source-notify';
import type {
  AdHocSourceDto,
  FetchParamsDto,
  MetadataParamsDto,
  ResolveTagsDto,
  TagsCurrentDto,
} from './dto/data-source.connect.dto';

/**
 * Live-connection service for Data Sources.
 *
 * Loads a saved source (or takes ad-hoc creds), decrypts the secret, maps the
 * row to the connector's credential contract, and calls the FastAPI connector
 * via python-client.ts. The decrypted secret exists only in memory for the
 * duration of the call and is never returned to the client or logged.
 *
 * REST NOTE: the `api` (REST) credential body below is an ASSUMED contract — the
 * Python REST connector is being built separately. When it lands, reconcile the
 * field names in `buildRestCredentials` / the /rest/* paths with its schema.
 */

type SourceType = 'aveva' | 'sql' | 'csv' | 'api';

interface ResolvedSource {
  type: SourceType;
  host: string;
  username: string;
  dbName: string;
  /** Decrypted plaintext secret — in memory only. */
  secret: string;
  config: Record<string, unknown>;
}

export interface ConnectionTestResponse {
  ok: boolean;
  message: string;
}

@Injectable()
export class DataSourceConnectService {
  constructor(private readonly prisma: PrismaService) {}

  // ── public ops ─────────────────────────────────────────────────────────────

  async testConnectionById(userId: string, id: string) {
    const src = await this.resolveById(userId, id);
    // A user's own Test Connection is a probe too: record it, so the Overview
    // map reflects a fix the moment someone confirms it.
    try {
      const res = await this.testConnection(src);
      await this.recordProbe(id, res.data.ok === true, false);
      return res;
    } catch (err) {
      await this.recordProbe(id, false, false);
      throw err;
    }
  }

  /**
   * Background probe (DataSourceHealthService): test a source straight from
   * its row, with no user session — the caller chooses which rows. Returns
   * whether it connected and records the result. Never throws: an
   * unreachable source is the answer, not an error. The connector's message
   * is NOT stored — it can echo hosts or connection strings.
   */
  async probeSourceRow(row: DataSource): Promise<boolean> {
    let ok = false;
    try {
      const res = await this.testConnection(this.fromRow(row));
      ok = res.data.ok === true;
    } catch {
      ok = false;
    }
    await this.recordProbe(row.id, ok, true);
    return ok;
  }

  private async recordProbe(
    id: string,
    ok: boolean,
    background: boolean,
  ): Promise<void> {
    // `updatedAt` is the source's "last used" in the picker: a probe is not
    // a use, so write it back unchanged (Prisma would otherwise bump it).
    const current = await this.prisma.dataSource.findUnique({
      where: { id },
      select: { updatedAt: true },
    });
    // Deleted mid-probe: nothing to record.
    if (!current) return;
    const now = new Date();
    await this.prisma.dataSource.updateMany({
      where: { id },
      data: {
        probeStatus: ok ? 'CONNECTED' : 'FAILED',
        probeCheckedAt: now,
        ...(ok && { probeOkAt: now }),
        updatedAt: current.updatedAt,
      },
    });
    await this.recordFailureRun(id, { ok, background, at: now });
  }

  /** The run of failed background probes, in its own table so writing it
   *  never moves the source's "last used". See `nextFailureState`. */
  private async recordFailureRun(
    id: string,
    probe: { ok: boolean; background: boolean; at: Date },
  ): Promise<void> {
    const prev = await this.prisma.dataSourceHealthState.findUnique({
      where: { sourceId: id },
      select: { failStreak: true, firstFailedAt: true },
    });
    const next = nextFailureState(prev ?? NO_FAILURES, probe);
    // Nothing to remember and nothing remembered: don't create an empty row.
    if (!prev && next.failStreak === 0) return;
    await this.prisma.dataSourceHealthState.upsert({
      where: { sourceId: id },
      create: { sourceId: id, ...next },
      update: next,
    });
  }

  async testConnectionAdHoc(dto: AdHocSourceDto) {
    return this.testConnection(this.resolveAdHoc(dto));
  }

  async metadataById(userId: string, id: string, params: MetadataParamsDto) {
    return this.metadata(await this.resolveById(userId, id), params);
  }

  async fetchById(userId: string, id: string, params: FetchParamsDto) {
    return this.fetchData(await this.resolveById(userId, id), params);
  }

  /** Current (snapshot) values + quality for selected PI tags — PI sources only. */
  async tagsCurrentById(userId: string, id: string, params: TagsCurrentDto) {
    return this.piCurrent(await this.resolveById(userId, id), params);
  }

  /**
   * `tagsCurrentById` for a caller that has ALREADY decided the user may see
   * this source — the data source impact check, whose access rule is wider
   * than `dataSourceAccessWhere` (a member of a workspace whose running model
   * reads the source may check it). The credentials stay server-side either
   * way; this skips only the per-user lookup.
   */
  async tagsCurrentTrusted(id: string, params: TagsCurrentDto) {
    const row = await this.prisma.dataSource.findUnique({ where: { id } });
    if (!row) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    return this.piCurrent(this.fromRow(row), params);
  }

  private async piCurrent(src: ResolvedSource, params: TagsCurrentDto) {
    if (src.type !== 'aveva') {
      throw new AppException({
        statusCode: 400,
        message: 'Current-value lookup is only available for PI sources.',
        type: 'ERROR',
      });
    }
    const res = await postToPython(
      '/v1/data-sources/pi/current',
      {
        credentials: this.buildPiCredentials(src),
        tag_list: params.tagList,
        ...(params.batchSize && { batch_size: params.batchSize }),
      },
      PYTHON_TIMEOUT.metadata,
    );
    return this.ok(res);
  }

  // ── source resolution ──────────────────────────────────────────────────────

  private async resolveById(
    userId: string,
    id: string,
  ): Promise<ResolvedSource> {
    // Creator OR a member of the workspace the source is shared with — the
    // same rule the list endpoint uses, so every source a user can see is one
    // they can query through (with the creator's stored credentials).
    const row = await this.prisma.dataSource.findFirst({
      where: { id, ...dataSourceAccessWhere(userId) },
    });
    if (!row) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    return this.fromRow(row);
  }

  private fromRow(row: DataSource): ResolvedSource {
    return {
      type: row.type as SourceType,
      host: row.host,
      username: row.username,
      dbName: row.dbName,
      secret: decryptSecret(row.secretCiphertext),
      config: this.asRecord(row.config),
    };
  }

  private resolveAdHoc(dto: AdHocSourceDto): ResolvedSource {
    return {
      type: dto.type,
      host: dto.host ?? '',
      username: dto.username ?? '',
      dbName: dto.dbName ?? '',
      secret: dto.password ?? '',
      config: dto.config ?? {},
    };
  }

  // ── dispatch by type ───────────────────────────────────────────────────────

  private async testConnection(src: ResolvedSource) {
    const [path, body] = this.testTarget(src);
    const res = await postToPython<ConnectionTestResponse>(
      path,
      body,
      PYTHON_TIMEOUT.test,
    );
    return { ...this.ok(res), data: res };
  }

  private testTarget(src: ResolvedSource): [string, unknown] {
    switch (src.type) {
      case 'aveva':
        return [
          '/v1/data-sources/pi/test',
          { credentials: this.buildPiCredentials(src) },
        ];
      case 'sql':
        return [
          '/v1/data-sources/sql/test',
          { credentials: this.buildSqlCredentials(src) },
        ];
      case 'api':
        return [
          '/v1/data-sources/rest/test',
          { credentials: this.buildRestCredentials(src) },
        ];
      default:
        throw this.unsupported(src.type);
    }
  }

  private async metadata(src: ResolvedSource, params: MetadataParamsDto) {
    switch (src.type) {
      case 'aveva': {
        const res = await postToPython(
          '/v1/data-sources/pi/tags',
          {
            credentials: this.buildPiCredentials(src),
            name_filter: params.nameFilter ?? '*',
            page: params.page ?? 1,
            page_size: params.pageSize ?? 200,
          },
          PYTHON_TIMEOUT.metadata,
        );
        return this.ok(res);
      }
      case 'sql': {
        // With a table → its columns; without → the table list.
        const credentials = this.buildSqlCredentials(src);
        const res = params.table
          ? await postToPython(
              '/v1/data-sources/sql/columns',
              { credentials, table: params.table },
              PYTHON_TIMEOUT.metadata,
            )
          : await postToPython(
              '/v1/data-sources/sql/tables',
              { credentials },
              PYTHON_TIMEOUT.metadata,
            );
        return this.ok(res);
      }
      case 'api': {
        // No metadata catalog for REST — validating the endpoint is the test.
        const res = await postToPython<ConnectionTestResponse>(
          '/v1/data-sources/rest/test',
          { credentials: this.buildRestCredentials(src) },
          PYTHON_TIMEOUT.metadata,
        );
        return this.ok(res);
      }
      default:
        throw this.unsupported(src.type);
    }
  }

  private async fetchData(src: ResolvedSource, params: FetchParamsDto) {
    switch (src.type) {
      case 'aveva': {
        if (!params.tagList?.length || !params.startTime || !params.endTime) {
          throw new AppException({
            statusCode: 400,
            message:
              'tagList, startTime and endTime are required for PI fetch.',
            type: 'ERROR',
          });
        }
        const res = await postToPython(
          '/v1/data-sources/pi/fetch',
          {
            credentials: this.buildPiCredentials(src),
            tag_list: params.tagList,
            start_time: params.startTime,
            end_time: params.endTime,
            ...(params.calBasis && { cal_basis: params.calBasis }),
            ...(params.summaryType && { summary_type: params.summaryType }),
            ...(params.summaryDuration && {
              summary_duration: params.summaryDuration,
            }),
            ...(params.batchSize && { batch_size: params.batchSize }),
          },
          PYTHON_TIMEOUT.fetch,
        );
        return this.ok(res);
      }
      case 'sql': {
        if (!params.table) {
          throw new AppException({
            statusCode: 400,
            message: 'table is required for SQL fetch.',
            type: 'ERROR',
          });
        }
        const res = await postToPython(
          '/v1/data-sources/sql/query',
          {
            credentials: this.buildSqlCredentials(src),
            table: params.table,
            ...(params.columns && { columns: params.columns }),
            ...(params.timeColumn && { time_column: params.timeColumn }),
            ...(params.startTime && { start_time: params.startTime }),
            ...(params.endTime && { end_time: params.endTime }),
            ...(params.limit && { limit: params.limit }),
          },
          PYTHON_TIMEOUT.fetch,
        );
        return this.ok(res);
      }
      case 'csv': {
        // The object key comes from the source's server-written config, never
        // from the request, so a caller cannot point python at another object.
        const file = readCsvConfig(src.config);
        if (!file) {
          throw new AppException({
            statusCode: 400,
            message:
              'This CSV source has no file. Upload one from Data Sources.',
            type: 'ERROR',
          });
        }
        const tags = params.tagList ?? [];
        if (tags.length === 0) {
          throw new AppException({
            statusCode: 400,
            message: 'tagList is required to read a CSV source.',
            type: 'ERROR',
          });
        }
        const unknown = tags.filter((tag) => !file.columns.includes(tag));
        if (unknown.length > 0) {
          throw new AppException({
            statusCode: 400,
            message: `These tags are not in the file: ${unknown.slice(0, 5).join(', ')}.`,
            type: 'ERROR',
          });
        }
        const res = await postToPython(
          '/v1/data-sources/csv/rows',
          {
            object_key: file.objectKey,
            columns: tags,
            timestamp_column: file.timestampColumn,
            ...(params.startTime && { start_time: params.startTime }),
            ...(params.endTime && { end_time: params.endTime }),
            ...(params.maxRows && { limit: params.maxRows }),
            // CSV-B3. With an interval the rows are averaged per time bucket,
            // the same frame the dataset BRONZE is built from.
            ...(params.summaryDuration && {
              interval: params.summaryDuration,
            }),
          },
          PYTHON_TIMEOUT.csvRead,
        );
        return this.ok(res);
      }
      case 'api': {
        const res = await postToPython(
          '/v1/data-sources/rest/fetch',
          {
            credentials: this.buildRestCredentials(src),
            ...(params.jsonPath && { json_path: params.jsonPath }),
            ...(params.limit && { limit: params.limit }),
          },
          PYTHON_TIMEOUT.fetch,
        );
        return this.ok(res);
      }
      default:
        throw this.unsupported(src.type);
    }
  }

  async resolveTagsById(userId: string, id: string, params: ResolveTagsDto) {
    return this.resolveTags(await this.resolveById(userId, id), params);
  }

  /**
   * Existence check by NAME, independent of the tag-catalog pagination.
   *
   * Non-PI sources return exists:false rather than throwing — preset comparison
   * runs across every selected source, and one SQL source in the list must not
   * fail the whole check. Contrast tagsCurrentById, which throws 400: that one
   * is a direct user action on a single PI source.
   */
  private async resolveTags(src: ResolvedSource, params: ResolveTagsDto) {
    if (src.type !== 'aveva') {
      return this.ok({
        count: params.tagNames.length,
        found: 0,
        tags: params.tagNames.map((t) => ({ tagName: t, exists: false })),
      });
    }
    const res = await postToPython(
      '/v1/data-sources/pi/tags/resolve',
      {
        credentials: this.buildPiCredentials(src),
        tag_list: params.tagNames,
      },
      PYTHON_TIMEOUT.metadata,
    );
    return this.ok(res);
  }

  // ── credential mapping (row/config → connector contract) ────────────────────

  private buildPiCredentials(src: ResolvedSource) {
    return buildPiCredentials(src, src.secret);
  }

  private buildSqlCredentials(src: ResolvedSource) {
    const driver = this.str(src.config, 'driver');
    const port = this.num(src.config, 'port');
    if (!driver) {
      throw new AppException({
        statusCode: 400,
        message: 'SQL source is missing a driver in its configuration.',
        type: 'ERROR',
      });
    }
    if (!port) {
      throw new AppException({
        statusCode: 400,
        message: 'SQL source is missing a port in its configuration.',
        type: 'ERROR',
      });
    }
    const schema = this.str(src.config, 'schema');
    return {
      driver,
      host: src.host,
      port,
      database: src.dbName,
      user: src.username,
      password: src.secret,
      ...(schema && { schema }),
    };
  }

  private buildRestCredentials(src: ResolvedSource) {
    const authType = this.str(src.config, 'authType') || 'none';
    const headers = this.record(src.config, 'headers');
    const credentials: Record<string, unknown> = {
      base_url: this.str(src.config, 'baseUrl') || src.host,
      endpoint: this.str(src.config, 'endpoint'),
      method: this.str(src.config, 'method') || 'GET',
      auth_type: authType,
      user: src.username,
      api_key_name: this.str(src.config, 'apiKeyName'),
      api_key_location: this.str(src.config, 'apiKeyLocation') || 'header',
      ...(headers && { headers }),
    };
    // The single stored secret fills the field the chosen auth scheme uses.
    if (authType === 'bearer') credentials.token = src.secret;
    else if (authType === 'api_key') credentials.api_key = src.secret;
    else credentials.password = src.secret; // basic (and harmless for none)
    return credentials;
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private str(config: Record<string, unknown>, key: string): string {
    const v = config[key];
    return typeof v === 'string' ? v : '';
  }

  private num(config: Record<string, unknown>, key: string): number | null {
    const v = config[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) {
      return Number(v);
    }
    return null;
  }

  private record(
    config: Record<string, unknown>,
    key: string,
  ): Record<string, string> | null {
    const v = config[key];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return Object.keys(out).length ? out : null;
  }

  private unsupported(type: string): AppException {
    return new AppException({
      statusCode: 400,
      message: `Live connection is not supported for '${type}' sources.`,
      type: 'ERROR',
    });
  }

  private ok(data: unknown) {
    return {
      statusCode: 200,
      message: 'OK',
      type: 'SUCCESS' as const,
      data,
    };
  }
}
