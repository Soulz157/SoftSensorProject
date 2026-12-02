import {
  IMPORTED_ALGORITHM,
  assertImportedModelApproved,
  importIdOf,
} from './model-import-approval';

/**
 * MODEL-IMPORT-004. An uploaded model does not run until an administrator has
 * approved its file — and a trained model must never notice the gate exists.
 */

function prismaWith(row: { approvedAt: Date | null } | null) {
  const findUnique = jest.fn().mockResolvedValue(row);
  return { prisma: { modelImport: { findUnique } } as never, findUnique };
}

const imported = (hyperparameters: unknown) => ({
  algorithm: IMPORTED_ALGORITHM,
  hyperparameters,
});

describe('importIdOf', () => {
  it('reads the upload id the server wrote at launch', () => {
    expect(importIdOf({ importId: 'import-1' })).toBe('import-1');
  });

  it.each([
    null,
    undefined,
    'import-1',
    42,
    [],
    {},
    { importId: '' },
    { importId: 7 },
  ])('finds nothing in %j', (value) => {
    expect(importIdOf(value)).toBeNull();
  });
});

describe('assertImportedModelApproved', () => {
  it('lets an approved imported model through', async () => {
    const { prisma, findUnique } = prismaWith({ approvedAt: new Date() });

    await expect(
      assertImportedModelApproved(
        prisma,
        imported({ importId: 'import-1' }),
        'm1',
      ),
    ).resolves.toBeUndefined();
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      select: { approvedAt: true },
    });
  });

  it('refuses an imported model nobody has approved, and says what to do', async () => {
    const { prisma } = prismaWith({ approvedAt: null });

    const refusal = (await assertImportedModelApproved(
      prisma,
      imported({ importId: 'import-1' }),
      'm1',
    ).catch((e: unknown) => e)) as { statusCode: number; message: string };
    expect(refusal.statusCode).toBe(403);
    expect(refusal.message).toContain('platform administrator must approve');
  });

  it.each([
    ['its upload row is gone', null, { importId: 'import-1' }],
    ['it records no upload at all', { approvedAt: new Date() }, {}],
  ])('fails closed when %s', async (_why, row, hyperparameters) => {
    const { prisma, findUnique } = prismaWith(row);

    await expect(
      assertImportedModelApproved(prisma, imported(hyperparameters), 'm1'),
    ).rejects.toMatchObject({ statusCode: 403 });
    // With no id to look up, nothing is queried and nothing is assumed.
    if (Object.keys(hyperparameters).length === 0) {
      expect(findUnique).not.toHaveBeenCalled();
    }
  });

  it.each(['ridge', 'random_forest', 'lightgbm', 'lstm'])(
    'never touches a trained %s model',
    async (algorithm) => {
      const { prisma, findUnique } = prismaWith(null);

      await expect(
        assertImportedModelApproved(
          prisma,
          { algorithm, hyperparameters: { importId: 'import-1' } },
          'm1',
        ),
      ).resolves.toBeUndefined();
      expect(findUnique).not.toHaveBeenCalled();
    },
  );
});
