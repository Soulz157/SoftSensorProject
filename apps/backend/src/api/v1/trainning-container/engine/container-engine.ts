import Docker from 'dockerode';
import { env } from '@/config/env.config';
import { AcaJobsEngine } from './aca-jobs-engine';

/**
 * AZURE-HOST-001. The part of the Docker API TrainningContainerAuthorizedService
 * uses, so the same spawn/watch/reconcile logic runs on either engine:
 *
 * - `docker` (default): the local Docker socket, as before.
 * - `aca`: Azure Container Apps Jobs, one execution per container.
 *
 * dockerode satisfies this as-is, which keeps the Docker path byte-for-byte
 * what it was.
 */
export interface EngineContainer {
  id: string;
  start(): Promise<void>;
  wait(): Promise<{ StatusCode: number }>;
  logs(opts: {
    stdout?: boolean;
    stderr?: boolean;
    tail?: number;
    follow?: false;
  }): Promise<Buffer>;
  remove(opts?: { force?: boolean }): Promise<void>;
  kill(): Promise<void>;
  /** Rejects when the container does not exist. */
  inspect(): Promise<{ Id: string; State: { Running: boolean } }>;
}

export type ContainerCreateSpec = {
  Image: string;
  name: string;
  Env: string[];
  Labels: Record<string, string>;
  HostConfig: {
    NetworkMode: string;
    Binds: string[];
    Memory: number;
    MemorySwap: number;
    NanoCpus: number;
    PidsLimit: number;
    CapDrop: string[];
    SecurityOpt: string[];
    ReadonlyRootfs: boolean;
    Tmpfs: Record<string, string>;
    AutoRemove: boolean;
  };
};

export interface ContainerEngine {
  getImage(name: string): {
    inspect(): Promise<{ Id: string; RepoDigests?: string[] }>;
  };
  getContainer(id: string): EngineContainer;
  /** Running containers that carry every label named in `filters.label`. */
  listContainers(opts?: {
    all?: boolean;
    filters?: Record<string, string[]>;
  }): Promise<
    { Id: string; Created: number; Labels: Record<string, string> }[]
  >;
  info(): Promise<{ NCPU: number; MemTotal: number }>;
  createContainer(spec: ContainerCreateSpec): Promise<EngineContainer>;
  pull(
    ref: string,
    cb: (err: Error | null, stream?: NodeJS.ReadableStream) => void,
  ): void;
  modem: {
    followProgress(
      stream: NodeJS.ReadableStream,
      cb: (err: Error | null) => void,
    ): void;
  };
}

export function createContainerEngine(): ContainerEngine {
  if (env.CONTAINER_RUNTIME === 'aca') {
    return new AcaJobsEngine({
      jobResourceId: env.ACA_JOB_RESOURCE_ID,
      maxCpus: env.ACA_MAX_CPUS,
      maxMemoryBytes: env.ACA_MAX_MEMORY_BYTES,
      pollIntervalMs: env.ACA_POLL_INTERVAL_MS,
    });
  }
  return new Docker({ socketPath: '/var/run/docker.sock' });
}
