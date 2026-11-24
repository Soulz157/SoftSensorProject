-- Residual status by SHARE of points beyond each band (replacing the worst
-- single point). Every pair's |predicted - actual| per window, one per pair.
ALTER TABLE "InferenceWindowTruth"
  ADD COLUMN IF NOT EXISTS "absResiduals" DOUBLE PRECISION[] NOT NULL DEFAULT ARRAY[]::DOUBLE PRECISION[];

-- Recoverable history: a window with exactly one pair IS its worst point, so
-- its only residual is `maxAbsResidual`. Only where that value was really
-- recorded (> 0): rows joined before 2026-11-03 got `maxAbsResidual` = 0 by
-- column default, and must stay [] (no evidence) rather than read as perfect.
-- Windows with several pairs stay [] too; a re-join over their range fills
-- them from the stored pairs.
UPDATE "InferenceWindowTruth"
  SET "absResiduals" = ARRAY["maxAbsResidual"]
  WHERE "n" = 1 AND "maxAbsResidual" > 0 AND cardinality("absResiduals") = 0;
