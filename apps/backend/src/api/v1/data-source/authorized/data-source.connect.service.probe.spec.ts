/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import type { PrismaService, PrismaModels } from '@softsensor/prisma';
import { postToPython } from '@/lib/python-client';
import { DataSourceConnectService } from './data-source.connect.service';

jest.mock('@/lib/python-client', () => ({
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { test: 15_000 },
}));
jest.mock('@/lib/crypto', () => ({ decryptSecret: () => 'plain' }));

const lastUsed = new Date('2026-10-01T00:00:00.000Z');

const row = {
  id: 'src-1',
  name: 'Plant PI',
  type: 'aveva',
  host: 'pi.example.test',
  username: 'svc',
  secretCiphertext: 'cipher',
  dbName: '',
  status: 'connected',
  config: {},
  createdById: 'u-1',
  workspaceId: 'ws-1',
  probeStatus: null,
  probeCheckedAt: null,
  probeOkAt: null,
  createdAt: lastUsed,
  updatedAt: lastUsed,
} as unknown as PrismaModels.DataSourceModel;

function make() {
  const prisma = {
    dataSource: {
      findUnique: jest.fn().mockResolvedValue({ updatedAt: lastUsed }),
      findFirst: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    dataSourceHealthState: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
  };
  const svc = new DataSourceConnectService(prisma as unknown as PrismaService);
  return { prisma, svc };
}

describe('DataSourceConnectService.probeSourceRow', () => {
  beforeEach(() => jest.mocked(postToPython).mockReset());

  it('records CONNECTED and keeps "last used" (updatedAt) unchanged', async () => {
    jest.mocked(postToPython).mockResolvedValue({ ok: true, message: 'ok' });
    const { prisma, svc } = make();

    await expect(svc.probeSourceRow(row)).resolves.toBe(true);

    const data = prisma.dataSource.updateMany.mock.calls[0][0].data;
    expect(data.probeStatus).toBe('CONNECTED');
    expect(data.probeOkAt).toBeInstanceOf(Date);
    expect(data.updatedAt).toBe(lastUsed);
  });

  it('an unreachable source records FAILED, keeps probeOkAt, never throws', async () => {
    jest
      .mocked(postToPython)
      .mockRejectedValue(new Error('connect ETIMEDOUT pi.example.test'));
    const { prisma, svc } = make();

    await expect(svc.probeSourceRow(row)).resolves.toBe(false);

    const data = prisma.dataSource.updateMany.mock.calls[0][0].data;
    expect(data.probeStatus).toBe('FAILED');
    expect(data.probeOkAt).toBeUndefined();
    // The connector's message (it can echo the host) is never stored.
    expect(JSON.stringify(data)).not.toContain('pi.example.test');
  });

  it('ok:false from the connector is a failure too', async () => {
    jest
      .mocked(postToPython)
      .mockResolvedValue({ ok: false, message: 'auth failed' });
    const { prisma, svc } = make();

    await expect(svc.probeSourceRow(row)).resolves.toBe(false);
    expect(prisma.dataSource.updateMany.mock.calls[0][0].data.probeStatus).toBe(
      'FAILED',
    );
  });

  it('a source deleted mid-probe records nothing', async () => {
    jest.mocked(postToPython).mockResolvedValue({ ok: true, message: 'ok' });
    const { prisma, svc } = make();
    prisma.dataSource.findUnique.mockResolvedValue(null);

    await svc.probeSourceRow(row);
    expect(prisma.dataSource.updateMany).not.toHaveBeenCalled();
  });

  describe('the run of failed probes (drives the "down" message)', () => {
    it('a background failure starts the run', async () => {
      jest.mocked(postToPython).mockRejectedValue(new Error('timeout'));
      const { prisma, svc } = make();

      await svc.probeSourceRow(row);

      const call = prisma.dataSourceHealthState.upsert.mock.calls[0][0];
      expect(call.where).toEqual({ sourceId: 'src-1' });
      expect(call.update.failStreak).toBe(1);
      expect(call.update.firstFailedAt).toBeInstanceOf(Date);
    });

    it('a second background failure extends it and keeps when it began', async () => {
      jest.mocked(postToPython).mockRejectedValue(new Error('timeout'));
      const { prisma, svc } = make();
      const began = new Date('2026-11-16T00:00:00.000Z');
      prisma.dataSourceHealthState.findUnique.mockResolvedValue({
        failStreak: 1,
        firstFailedAt: began,
      });

      await svc.probeSourceRow(row);

      const call = prisma.dataSourceHealthState.upsert.mock.calls[0][0];
      expect(call.update).toEqual({ failStreak: 2, firstFailedAt: began });
    });

    it("a user's own failed Test Connection never extends it", async () => {
      jest.mocked(postToPython).mockRejectedValue(new Error('timeout'));
      const { prisma, svc } = make();
      const began = new Date('2026-11-16T00:00:00.000Z');
      prisma.dataSourceHealthState.findUnique.mockResolvedValue({
        failStreak: 1,
        firstFailedAt: began,
      });

      await expect(svc.testConnectionById('u-1', 'src-1')).rejects.toThrow(
        'timeout',
      );

      // It is still recorded as a failed check, but the run stays at 1.
      expect(prisma.dataSource.updateMany).toHaveBeenCalled();
      expect(
        prisma.dataSourceHealthState.upsert.mock.calls[0][0].update,
      ).toEqual({ failStreak: 1, firstFailedAt: began });
    });

    it('a success ends the run; a source that never failed gets no row', async () => {
      jest.mocked(postToPython).mockResolvedValue({ ok: true, message: 'ok' });
      const { prisma, svc } = make();

      await svc.probeSourceRow(row);
      expect(prisma.dataSourceHealthState.upsert).not.toHaveBeenCalled();

      prisma.dataSourceHealthState.findUnique.mockResolvedValue({
        failStreak: 3,
        firstFailedAt: new Date('2026-11-16T00:00:00.000Z'),
      });
      await svc.probeSourceRow(row);
      expect(
        prisma.dataSourceHealthState.upsert.mock.calls[0][0].update,
      ).toEqual({ failStreak: 0, firstFailedAt: null });
    });
  });
});
