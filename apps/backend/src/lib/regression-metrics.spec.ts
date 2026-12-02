import { regressionMetrics } from './regression-metrics';

describe('regressionMetrics (MODEL-IMPORT-010)', () => {
  it('matches the textbook definitions', () => {
    const m = regressionMetrics([1, 2, 3, 4], [1, 2, 3, 5]);
    expect(m?.rmse).toBeCloseTo(0.5);
    expect(m?.mae).toBeCloseTo(0.25);
    expect(m?.r2).toBeCloseTo(1 - 1 / 5);
  });

  it('gives no R² for a constant target and nothing for no rows', () => {
    expect(regressionMetrics([2, 2], [1, 3])?.r2).toBeNull();
    expect(regressionMetrics([], [])).toBeNull();
  });
});
