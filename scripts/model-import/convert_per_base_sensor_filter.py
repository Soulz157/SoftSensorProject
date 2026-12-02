"""Replace every fitted PerBaseSensorFilter in a saved model with an equivalent
built-in scikit-learn step, so the file loads without the custom class.

Run it where the model was trained, with the platform's scikit-learn (1.9.0):

    python convert_model.py model.joblib model_platform.joblib sample.csv

- The custom class must be importable here so the OLD file can be read: define
  or import PerBaseSensorFilter at the top of this script (see below).
- `sample.csv` = a few hundred rows of the model's raw inputs (same columns as
  at fit time). The script saves only when the new model predicts exactly like
  the old one on those rows and no longer references the custom class.

Why it is safe: after a fit, PerBaseSensorFilter.transform only keeps the
columns at `kept_indices_`. A ColumnTransformer that passes those columns
through and drops the rest does exactly that, in plain scikit-learn.
"""

from __future__ import annotations

import pickle
import sys

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import FeatureUnion, Pipeline

# --- make the custom class importable (paste it, or import it) --------------
# from my_training_code import PerBaseSensorFilter
# ---------------------------------------------------------------------------

CUSTOM_NAME = "PerBaseSensorFilter"


def _is_filter(obj) -> bool:
    return type(obj).__name__ == CUSTOM_NAME and hasattr(obj, "kept_indices_")


def _replacement(step, X_in):
    """A fitted ColumnTransformer keeping `step.kept_indices_`, by position."""
    kept = [int(i) for i in step.kept_indices_]
    ct = ColumnTransformer(
        [("keep", "passthrough", kept)],
        remainder="drop",
        verbose_feature_names_out=False,
    )
    if isinstance(X_in, pd.DataFrame):
        # Keep the column names, as the filter's iloc did, so later steps that
        # were fitted on a DataFrame still see their own feature names.
        ct.set_output(transform="pandas")
    return ct.fit(X_in)


def _convert(est, X_in):
    """Replace filters inside Pipelines and FeatureUnions. `X_in` is the data
    as it reaches `est`, used only to fit the column selectors."""
    if _is_filter(est):
        return _replacement(est, X_in), True
    changed = False
    if isinstance(est, Pipeline):
        X = X_in
        for i, (name, step) in enumerate(est.steps):
            if step in (None, "passthrough"):
                continue
            new, did = _convert(step, X)
            if did:
                est.steps[i] = (name, new)
                changed = True
            if i < len(est.steps) - 1:
                X = est.steps[i][1].transform(X)
    elif isinstance(est, FeatureUnion):
        for i, (name, part) in enumerate(est.transformer_list):
            new, did = _convert(part, X_in)
            if did:
                est.transformer_list[i] = (name, new)
                changed = True
    return est, changed


def main(src: str, dst: str, sample_csv: str) -> int:
    original = joblib.load(src)
    X = pd.read_csv(sample_csv)
    names = getattr(original, "feature_names_in_", None)
    if names is not None:
        X = X[list(names)]
    before = np.asarray(original.predict(X), dtype=float)

    converted, changed = _convert(joblib.load(src), X)
    if not changed:
        print(f"No fitted {CUSTOM_NAME} found; nothing to convert.")
        return 1
    after = np.asarray(converted.predict(X), dtype=float)
    if not np.allclose(before, after, rtol=0, atol=1e-9, equal_nan=True):
        print("The converted model predicts differently; NOT saved.")
        return 2
    if CUSTOM_NAME.encode() in pickle.dumps(converted):
        print(f"{CUSTOM_NAME} is still referenced somewhere; NOT saved.")
        return 3
    joblib.dump(converted, dst)
    print(
        f"Saved {dst}: identical predictions on {len(X)} rows, no custom class.")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:4]))
