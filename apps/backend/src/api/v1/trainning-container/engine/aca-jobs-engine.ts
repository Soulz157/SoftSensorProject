import type {
  ContainerCreateSpec,
  ContainerEngine,
  EngineContainer,
} from './container-engine';

/**
 * AZURE-HOST-001. Runs the trainer image as Azure Container Apps Job
 * executions instead of Docker containers.
 *
 * One manual-trigger job (infra/modules/container-jobs.bicep) is started once
 * per container, with the image, env and size overridden per execution.
 *
 * The container NAME (`train-<id>`, `score-<id>`, ...) is the id this engine
 * hands back, not the generated execution name. It is set before the
 * execution exists, which keeps `spawn()`'s score ordering (id written before
 * start) intact, and `adopt()` can find a container by name the same way it
 * does on Docker. The name and the labels travel as env on the execution,
 * and executions are matched back to them through that env.
 *
 * Differences from Docker, by design:
 * - Isolation comes from the Container Apps sandbox. CapDrop, PidsLimit and a
 *   read-only rootfs are Docker-only and are not applied here.
 * - Size is rounded up to a combination Container Apps accepts
 *   (0.25-vCPU steps, 2 GiB per vCPU).
 * - Logs go to Log Analytics; `logs()` says where to find them.
 * - Executions cannot be deleted; `remove()` is a no-op and Container Apps
 *   keeps the most recent executions as history.
 */

const API_VERSION = '2024-03-01';
const ARM = 'https://management.azure.com';
const ARM_RESOURCE = 'https://management.azure.com/';
/** Must match the container name in the job template. */
const TEMPLATE_CONTAINER = 'trainer';
const NAME_ENV = 'DSLAKE_NAME';
const LABELS_ENV = 'DSLAKE_LABELS';
const GIB = 1024 ** 3;

type ExecutionStatus =
  | 'Running'
  | 'Processing'
  | 'Stopped'
  | 'Degraded'
  | 'Failed'
  | 'Unknown'
  | 'Succeeded';

interface Execution {
  name: string;
  status: ExecutionStatus;
  startMs: number;
  env: Map<string, string>;
}

interface RawExecution {
  name?: string;
  properties?: {
    status?: ExecutionStatus;
    startTime?: string;
    template?: {
      containers?: { env?: { name?: string; value?: string }[] }[];
    };
  };
}

type FetchFn = typeof fetch;

/** Returns a bearer token for Azure Resource Manager. */
export type ArmTokenSource = () => Promise<string>;

/**
 * The App Service managed identity endpoint (IDENTITY_ENDPOINT /
 * IDENTITY_HEADER are set by the platform). Called directly rather than
 * through @azure/identity: this engine only ever runs on App Service, and the
 * SDK's ESM-only dependencies do not load under the backend's CommonJS jest.
 * AZURE_CLIENT_ID selects a user-assigned identity when one is attached.
 */
export function appServiceManagedIdentity(fetchFn: FetchFn): ArmTokenSource {
  let cached: { token: string; expiresAtMs: number } | null = null;
  return async () => {
    if (cached && cached.expiresAtMs - Date.now() > 5 * 60_000) {
      return cached.token;
    }
    const endpoint = process.env.IDENTITY_ENDPOINT;
    const header = process.env.IDENTITY_HEADER;
    if (!endpoint || !header) {
      throw new Error(
        'CONTAINER_RUNTIME=aca needs a managed identity (IDENTITY_ENDPOINT is not set).',
      );
    }
    const url = new URL(endpoint);
    url.searchParams.set('resource', ARM_RESOURCE);
    url.searchParams.set('api-version', '2019-08-01');
    if (process.env.AZURE_CLIENT_ID) {
      url.searchParams.set('client_id', process.env.AZURE_CLIENT_ID);
    }
    const res = await fetchFn(url, {
      headers: { 'X-IDENTITY-HEADER': header },
    });
    if (!res.ok) {
      throw new Error(`Managed identity token request failed: ${res.status}`);
    }
    const body = (await res.json()) as {
      access_token?: string;
      expires_on?: string;
    };
    if (!body.access_token) {
      throw new Error('Managed identity returned no access token.');
    }
    cached = {
      token: body.access_token,
      expiresAtMs: Number(body.expires_on ?? 0) * 1000,
    };
    return cached.token;
  };
}

export interface AcaJobsEngineOptions {
  /** /subscriptions/.../resourceGroups/.../providers/Microsoft.App/jobs/<name> */
  jobResourceId: string;
  maxCpus: number;
  maxMemoryBytes: number;
  pollIntervalMs: number;
  token?: ArmTokenSource;
  fetchFn?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
}

const LIVE: ReadonlySet<ExecutionStatus> = new Set(['Running', 'Processing']);

function exitCode(status: ExecutionStatus): number {
  if (status === 'Succeeded') return 0;
  if (status === 'Stopped') return 137;
  return 1;
}

/** Container Apps sizes: 0.25-vCPU steps up to 4, memory fixed at 2 GiB per
 *  vCPU. Rounded UP so the container never gets less than it asked for. */
export function acaResources(
  nanoCpus: number,
  memoryBytes: number,
): { cpu: number; memory: string } {
  const wanted = Math.max(nanoCpus / 1e9, memoryBytes / GIB / 2, 0.25);
  const cpu = Math.min(4, Math.ceil(wanted * 4) / 4);
  return { cpu, memory: `${cpu * 2}Gi` };
}

function toExecution(raw: RawExecution): Execution | null {
  const name = raw.name;
  const status = raw.properties?.status;
  if (!name || !status) return null;
  const env = new Map<string, string>();
  for (const c of raw.properties?.template?.containers ?? []) {
    for (const e of c.env ?? []) {
      if (e.name && e.value !== undefined) env.set(e.name, e.value);
    }
  }
  const started = raw.properties?.startTime
    ? Date.parse(raw.properties.startTime)
    : NaN;
  return {
    name,
    status,
    startMs: Number.isNaN(started) ? Date.now() : started,
    env,
  };
}

function parseLabels(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') labels[k] = v;
    }
    return labels;
  } catch {
    return {};
  }
}

class NotFoundError extends Error {
  readonly statusCode = 404;
}

export class AcaJobsEngine implements ContainerEngine {
  private readonly token: ArmTokenSource;
  private readonly fetchFn: FetchFn;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: AcaJobsEngineOptions) {
    if (!opts.jobResourceId) {
      throw new Error(
        'CONTAINER_RUNTIME=aca needs ACA_JOB_RESOURCE_ID (the job resource id).',
      );
    }
    this.fetchFn = opts.fetchFn ?? fetch;
    this.token = opts.token ?? appServiceManagedIdentity(this.fetchFn);
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms)));
  }

  /** A digest reference is passed in by the pipeline (TRAINING_IMAGE), so the
   *  ref already pins the bytes; there is no local image store to ask. */
  getImage(name: string) {
    return {
      inspect: () => Promise.resolve({ Id: name, RepoDigests: [name] }),
    };
  }

  pull(
    _ref: string,
    cb: (err: Error | null, stream?: NodeJS.ReadableStream) => void,
  ): void {
    cb(null);
  }

  readonly modem = {
    followProgress(
      _stream: NodeJS.ReadableStream,
      cb: (err: Error | null) => void,
    ): void {
      cb(null);
    },
  };

  /** The admission budget. There is no host to measure: the ceiling is a
   *  setting, sized to what the environment and the bill should allow. */
  info(): Promise<{ NCPU: number; MemTotal: number }> {
    return Promise.resolve({
      NCPU: this.opts.maxCpus,
      MemTotal: this.opts.maxMemoryBytes,
    });
  }

  createContainer(spec: ContainerCreateSpec): Promise<EngineContainer> {
    return Promise.resolve(this.handle(spec.name, spec));
  }

  getContainer(id: string): EngineContainer {
    return this.handle(id, null);
  }

  async listContainers(opts?: {
    filters?: Record<string, string[]>;
  }): Promise<
    { Id: string; Created: number; Labels: Record<string, string> }[]
  > {
    const required = opts?.filters?.label ?? [];
    const latest = this.latestByName(await this.listExecutions());
    const out: {
      Id: string;
      Created: number;
      Labels: Record<string, string>;
    }[] = [];
    for (const [name, exec] of latest) {
      if (!LIVE.has(exec.status)) continue;
      const labels = parseLabels(exec.env.get(LABELS_ENV));
      if (!required.every((key) => key in labels)) continue;
      out.push({
        Id: name,
        Created: Math.floor(exec.startMs / 1000),
        Labels: labels,
      });
    }
    return out;
  }

  private handle(
    name: string,
    spec: ContainerCreateSpec | null,
  ): EngineContainer {
    return {
      id: name,
      start: async () => {
        if (!spec) throw new Error(`Container ${name} has no spec to start.`);
        await this.startExecution(spec);
      },
      inspect: async () => {
        const exec = await this.findByName(name);
        if (!exec) throw new NotFoundError(`No execution named ${name}.`);
        return { Id: name, State: { Running: LIVE.has(exec.status) } };
      },
      wait: () => this.waitFor(name),
      logs: () =>
        Promise.resolve(
          Buffer.from(
            `Logs are in Log Analytics (ContainerAppConsoleLogs_CL) for ` +
              `execution of ${name}.`,
          ),
        ),
      remove: () => Promise.resolve(),
      kill: async () => {
        const exec = await this.findByName(name);
        if (!exec || !LIVE.has(exec.status)) return;
        await this.arm(
          'POST',
          `${this.opts.jobResourceId}/executions/${exec.name}/stop`,
        );
      },
    };
  }

  private async startExecution(spec: ContainerCreateSpec): Promise<void> {
    const env = spec.Env.map((pair) => {
      const at = pair.indexOf('=');
      return { name: pair.slice(0, at), value: pair.slice(at + 1) };
    });
    env.push({ name: NAME_ENV, value: spec.name });
    env.push({ name: LABELS_ENV, value: JSON.stringify(spec.Labels) });

    await this.arm('POST', `${this.opts.jobResourceId}/start`, {
      containers: [
        {
          name: TEMPLATE_CONTAINER,
          image: spec.Image,
          env,
          resources: acaResources(
            spec.HostConfig.NanoCpus,
            spec.HostConfig.Memory,
          ),
        },
      ],
    });
  }

  /** Resolves with the exit code once the execution reaches a final state. An
   *  execution that never appears or disappears reads as a failure. */
  private async waitFor(name: string): Promise<{ StatusCode: number }> {
    let missing = 0;
    for (;;) {
      const exec = await this.findByName(name);
      if (exec && !LIVE.has(exec.status) && exec.status !== 'Unknown') {
        return { StatusCode: exitCode(exec.status) };
      }
      if (!exec) {
        missing += 1;
        // Started executions can take a moment to be listed.
        if (missing >= 5) return { StatusCode: 1 };
      } else {
        missing = 0;
      }
      await this.sleep(this.opts.pollIntervalMs);
    }
  }

  private async findByName(name: string): Promise<Execution | null> {
    return this.latestByName(await this.listExecutions()).get(name) ?? null;
  }

  /** A score container's name repeats when scoring is re-run; the newest
   *  execution is the one that counts. */
  private latestByName(executions: Execution[]): Map<string, Execution> {
    const byName = new Map<string, Execution>();
    for (const exec of executions) {
      const name = exec.env.get(NAME_ENV);
      if (!name) continue;
      const seen = byName.get(name);
      if (!seen || exec.startMs > seen.startMs) byName.set(name, exec);
    }
    return byName;
  }

  private async listExecutions(): Promise<Execution[]> {
    const out: Execution[] = [];
    let next: string | null =
      `${ARM}${this.opts.jobResourceId}/executions?api-version=${API_VERSION}`;
    while (next) {
      const page = (await this.armUrl('GET', next)) as {
        value?: RawExecution[];
        nextLink?: string;
      } | null;
      for (const raw of page?.value ?? []) {
        const exec = toExecution(raw);
        if (exec) out.push(exec);
      }
      next = page?.nextLink ?? null;
    }
    return out;
  }

  private arm(method: 'GET' | 'POST', path: string, body?: unknown) {
    return this.armUrl(
      method,
      `${ARM}${path}?api-version=${API_VERSION}`,
      body,
    );
  }

  private async armUrl(
    method: 'GET' | 'POST',
    url: string,
    body?: unknown,
  ): Promise<unknown> {
    const token = await this.token();
    const res = await this.fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 404) throw new NotFoundError(`ARM 404 for ${url}`);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `ARM ${method} ${res.status}: ${text.slice(0, 500) || res.statusText}`,
      );
    }
    const text = await res.text();
    return text ? (JSON.parse(text) as unknown) : null;
  }
}
