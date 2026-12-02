import {
  featuresProblem,
  formulaProblem,
  referenceRawTags,
  toRecipeStep,
  tokenizeFormula,
} from './model-import-reference';
import type {
  ReferenceFeature,
  ReferenceFile,
} from '@/api/v1/model-import/authorized/dto/model-import.authorized.dto';

/** MODEL-IMPORT-017. Formula inputs ("Tag Cal"), with formulas as the S202
 *  feature preset writes them: tag names holding "/" and ".". */
const SPGR: ReferenceFeature = {
  kind: 'formula',
  output: 'Spgr in feed Header#1',
  expr: '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
  tags: ['S001Spgr60/60f.Lab', 'FI001.PV', 'FI003.PV'],
};

function ref(features: ReferenceFeature[], inputs: string[]): ReferenceFile {
  return {
    schemaVersion: 1,
    target: 's202spgr60/60f.lab',
    inputs,
    features,
    evaluationPeriod: {
      start: '2026-02-01T00:00:00+07:00',
      end: '2026-02-28T00:00:00+07:00',
    },
    interval: '1h',
  };
}

describe('formula features', () => {
  it('keeps a tag holding "/" whole instead of reading it as a division', () => {
    const t = tokenizeFormula(SPGR.expr!, SPGR.tags!);
    expect(t.vars).toEqual({
      c0: 'S001Spgr60/60f.Lab',
      c1: 'FI001.PV',
      c2: 'FI003.PV',
    });
    expect(t.expr).toBe('( c0 * c1 )/( c2 + c1 )');
    expect(t.unknown).toEqual([]);
  });

  it('matches the longest tag first', () => {
    const t = tokenizeFormula('FIC114A.PV + FIC114.PV', [
      'FIC114.PV',
      'FIC114A.PV',
    ]);
    expect(t.vars).toEqual({ c0: 'FIC114A.PV', c1: 'FIC114.PV' });
  });

  it('allows numbers, including a scale factor', () => {
    const f = { ...SPGR, expr: '100 * FI001.PV / 1e3', tags: ['FI001.PV'] };
    expect(formulaProblem(f)).toBeNull();
  });

  it('names a tag the formula reads but does not list', () => {
    const f = { ...SPGR, tags: ['FI001.PV', 'FI003.PV'] };
    expect(formulaProblem(f)).toContain('not in its "tags"');
  });

  it('refuses functions and powers', () => {
    expect(
      formulaProblem({ ...SPGR, expr: 'abs(FI001.PV)', tags: ['FI001.PV'] }),
    ).toContain('abs');
    expect(
      formulaProblem({ ...SPGR, expr: 'FI001.PV ^ 2', tags: ['FI001.PV'] }),
    ).toContain('only + - * /');
  });

  it('is sent as the platform formula config, named by the model column', () => {
    expect(toRecipeStep(SPGR)).toEqual({
      kind: 'formula',
      name: 'Spgr in feed Header#1',
      expr: '( c0 * c1 )/( c2 + c1 )',
      vars: { c0: 'S001Spgr60/60f.Lab', c1: 'FI001.PV', c2: 'FI003.PV' },
      display: '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
    });
  });

  it('reads the base tags from PI, not the formula column', () => {
    const r = ref([SPGR], ['FY107.CPV', 'Spgr in feed Header#1']);
    expect(referenceRawTags(r)).toEqual([
      'S001Spgr60/60f.Lab',
      'FI001.PV',
      'FI003.PV',
      'FY107.CPV',
    ]);
    expect(featuresProblem(r)).toBeNull();
  });

  it('needs an output name', () => {
    const r = ref([{ ...SPGR, output: undefined }], ['FY107.CPV']);
    expect(featuresProblem(r)).toContain('formula needs output, expr and tags');
  });

  it('still needs two tags for arith', () => {
    const r = ref(
      [{ kind: 'arith', op: 'sub', tags: ['A.PV'], output: 'x' }],
      ['x'],
    );
    expect(featuresProblem(r)).toContain('exactly two tags');
  });
});
