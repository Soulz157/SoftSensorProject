import {
  AcaJobsEngine,
  acaResources,
  appServiceManagedIdentity,
} from './aca-jobs-engine';
import type { ContainerCreateSpec } from './container-engine';

const JOB =
  '/subscriptions/s/resourceGroups/rg/providers/Microsoft.App/jobs/caj-trainer';
const GIB = 1024 ** 3;

const token = () => Promise.resolve('t');

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function execution(
  name: string,
  status: string,
  containerName: string,
  labels: Record<string, string>,
  startTime = '2026-11-09T00:00:00Z',
) {
  return {
    name,
    properties: {
      status,
      startTime,
      template: {
        containers: [
          {
            env: [
              { name: 'RUN_ID', value: 'r1' },
              { name: 'DSLAKE_NAME', value: containerName },
              { name: 'DSLAKE_LABELS', value: JSON.stringify(labels) },
            ],
          },
        ],
      },
    },
  };
}

function build(pages: unknown[][]) {
  const calls: Call[] = [];
  let listCall = 0;
  const fetchFn = jest.fn((url: string, init?: RequestInit) => {
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    calls.push({ method: init?.method ?? 'GET', url, body });
    let payload: unknown = null;
    if (url.includes('/executions?')) {
      payload = { value: pages[Math.min(listCall, pages.length - 1)] };
      listCall += 1;
    } else if (url.includes('/start?')) {
      payload = {
        name: 'caj-trainer-abc',
        id: `${JOB}/executions/caj-trainer-abc`,
      };
    }
    return Promise.resolve(
      new Response(payload === null ? '' : JSON.stringify(payload), {
        status: 200,
      }),
    );
  });
  const engine = new AcaJobsEngine({
    jobResourceId: JOB,
    maxCpus: 8,
    maxMemoryBytes: 16 * GIB,
    pollIntervalMs: 1,
    token,
    fetchFn: fetchFn as unknown as typeof fetch,
    sleep: () => Promise.resolve(),
  });
  return { engine, calls };
}

const spec: ContainerCreateSpec = {
  Image: 'acr.azurecr.io/soft-sensor-trainer@sha256:abc',
  name: 'train-r1',
  Env: ['RUN_ID=r1', 'RUN_TOKEN=a=b', 'MODE=train'],
  Labels: { 'dslake.role': 'training', 'dslake.runId': 'r1' },
  HostConfig: {
    NetworkMode: 'n',
    Binds: [],
    Memory: 4 * GIB,
    MemorySwap: 4 * GIB,
    NanoCpus: 2e9,
    PidsLimit: 512,
    CapDrop: ['ALL'],
    SecurityOpt: [],
    ReadonlyRootfs: true,
    Tmpfs: {},
    AutoRemove: false,
  },
};

describe('acaResources', () => {
  it('keeps a 2 CPU / 4 GiB training at 2 vCPU / 4Gi', () => {
    expect(acaResources(2e9, 4 * GIB)).toEqual({ cpu: 2, memory: '4Gi' });
  });
  it('rounds up when memory needs more than the CPU gives', () => {
    expect(acaResources(1e9, 3 * GIB)).toEqual({ cpu: 1.5, memory: '3Gi' });
  });
  it('never exceeds the 4 vCPU consumption ceiling', () => {
    expect(acaResources(8e9, 32 * GIB)).toEqual({ cpu: 4, memory: '8Gi' });
  });
});

describe('AcaJobsEngine', () => {
  it('starts one execution with the image, env, size and name carried as env', async () => {
    const { engine, calls } = build([[]]);
    const container = await engine.createContainer(spec);
    expect(container.id).toBe('train-r1');
    await container.start();

    const start = calls.find((c) => c.url.includes('/start?'));
    expect(start?.method).toBe('POST');
    expect(start?.url).toBe(
      `https://management.azure.com${JOB}/start?api-version=2024-03-01`,
    );
    expect(start?.body).toEqual({
      containers: [
        {
          name: 'trainer',
          image: spec.Image,
          resources: { cpu: 2, memory: '4Gi' },
          env: [
            { name: 'RUN_ID', value: 'r1' },
            // Only the first "=" separates the name from the value.
            { name: 'RUN_TOKEN', value: 'a=b' },
            { name: 'MODE', value: 'train' },
            { name: 'DSLAKE_NAME', value: 'train-r1' },
            { name: 'DSLAKE_LABELS', value: JSON.stringify(spec.Labels) },
          ],
        },
      ],
    });
  });

  it('inspect rejects for a name with no execution, like a missing Docker container', async () => {
    const { engine } = build([[]]);
    await expect(engine.getContainer('train-r1').inspect()).rejects.toThrow();
  });

  it('reports the newest execution for a name that ran twice', async () => {
    const { engine } = build([
      [
        execution('e-old', 'Failed', 'score-r1', {}, '2026-11-09T00:00:00Z'),
        execution('e-new', 'Running', 'score-r1', {}, '2026-11-09T01:00:00Z'),
      ],
    ]);
    await expect(engine.getContainer('score-r1').inspect()).resolves.toEqual({
      Id: 'score-r1',
      State: { Running: true },
    });
  });

  it('lists only live executions that carry the requested label', async () => {
    const { engine } = build([
      [
        execution('e1', 'Running', 'train-r1', {
          'dslake.role': 'training',
          'dslake.runId': 'r1',
          'dslake.workspaceId': 'ws1',
        }),
        execution('e2', 'Succeeded', 'train-r2', { 'dslake.role': 'training' }),
        execution('e3', 'Running', 'other', {}),
      ],
    ]);
    const listed = await engine.listContainers({
      filters: { label: ['dslake.role'] },
    });
    expect(listed).toEqual([
      {
        Id: 'train-r1',
        Created: Date.parse('2026-11-09T00:00:00Z') / 1000,
        Labels: {
          'dslake.role': 'training',
          'dslake.runId': 'r1',
          'dslake.workspaceId': 'ws1',
        },
      },
    ]);
  });

  it('wait polls until the execution ends and maps the status to an exit code', async () => {
    const { engine } = build([
      [execution('e1', 'Running', 'train-r1', {})],
      [execution('e1', 'Failed', 'train-r1', {})],
    ]);
    await expect(engine.getContainer('train-r1').wait()).resolves.toEqual({
      StatusCode: 1,
    });
  });

  it('wait reads a vanished execution as a failure instead of hanging', async () => {
    const { engine } = build([[]]);
    await expect(engine.getContainer('train-r1').wait()).resolves.toEqual({
      StatusCode: 1,
    });
  });

  it('kill stops the live execution by its generated name', async () => {
    const { engine, calls } = build([
      [execution('caj-trainer-xyz', 'Running', 'train-r1', {})],
    ]);
    await engine.getContainer('train-r1').kill();
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      url: `https://management.azure.com${JOB}/executions/caj-trainer-xyz/stop?api-version=2024-03-01`,
    });
  });

  it('reports the configured ceiling as the host budget', async () => {
    const { engine } = build([[]]);
    await expect(engine.info()).resolves.toEqual({
      NCPU: 8,
      MemTotal: 16 * GIB,
    });
  });
});

describe('appServiceManagedIdentity', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('asks the App Service identity endpoint for an ARM token and caches it', async () => {
    process.env.IDENTITY_ENDPOINT = 'http://169.254.129.2:8081/msi/token';
    process.env.IDENTITY_HEADER = 'h';
    delete process.env.AZURE_CLIENT_ID;
    const expires = String(Math.floor(Date.now() / 1000) + 3600);
    const fetchFn = jest.fn((_url: URL, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ access_token: 'arm', expires_on: expires })),
      ),
    );
    const source = appServiceManagedIdentity(
      fetchFn as unknown as typeof fetch,
    );
    await expect(source()).resolves.toBe('arm');
    await expect(source()).resolves.toBe('arm');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url.searchParams.get('resource')).toBe(
      'https://management.azure.com/',
    );
    expect(init?.headers).toEqual({ 'X-IDENTITY-HEADER': 'h' });
  });

  it('fails clearly outside App Service', async () => {
    delete process.env.IDENTITY_ENDPOINT;
    const source = appServiceManagedIdentity(jest.fn() as unknown as typeof fetch);
    await expect(source()).rejects.toThrow('IDENTITY_ENDPOINT');
  });
});
