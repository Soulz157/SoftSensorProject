import { classifyPiTag } from './pi-tag-quality';

describe('classifyPiTag', () => {
  it('a tag PI said nothing about is UNKNOWN, never Good', () => {
    expect(classifyPiTag(undefined).status).toBe('UNKNOWN');
    expect(classifyPiTag({ isGood: null }).status).toBe('UNKNOWN');
    expect(classifyPiTag({}).status).toBe('UNKNOWN');
  });

  it('grades by PI’s flags', () => {
    expect(classifyPiTag({ isGood: false }).status).toBe('Bad');
    expect(classifyPiTag({ isGood: true, questionable: true }).status).toBe(
      'Questionable',
    );
    expect(classifyPiTag({ isGood: true }).status).toBe('Good');
  });

  it('says so when a good value is substituted', () => {
    expect(classifyPiTag({ isGood: true, substituted: true }).reason).toMatch(
      /substituted/,
    );
    expect(classifyPiTag({ isGood: true }).reason).toBeUndefined();
  });
});
