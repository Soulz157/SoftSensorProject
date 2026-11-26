/**
 * MODEL-IMPORT-010. R², RMSE and MAE over paired values, the same definitions
 * the trainer reports (images/trainer/app/metrics.py: sklearn r2_score,
 * root of mean_squared_error, mean_absolute_error), so a comparison computed
 * here reads like the metrics a run reports.
 */
export interface RegressionMetrics {
  r2: number | null;
  rmse: number;
  mae: number;
}

export function regressionMetrics(
  actual: readonly number[],
  predicted: readonly number[],
): RegressionMetrics | null {
  const n = actual.length;
  if (n === 0 || predicted.length !== n) return null;
  let sse = 0;
  let sae = 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const err = actual[i] - predicted[i];
    sse += err * err;
    sae += Math.abs(err);
    sum += actual[i];
  }
  const mean = sum / n;
  let sst = 0;
  for (const y of actual) sst += (y - mean) ** 2;
  return {
    // Undefined for a constant target, as sklearn warns; never a made-up 0.
    r2: sst > 0 ? 1 - sse / sst : null,
    rmse: Math.sqrt(sse / n),
    mae: sae / n,
  };
}
