"""Turn an externally trained soft-sensor bundle into what SoftSensor's
"Upload a model" takes: a plain scikit-learn model + a reference JSON whose
`features` recipe makes the platform compute the model's inputs itself.

Handles bundles shaped like
    {"pipeline": Pipeline([("per_base", PerBaseSensorFilter), ...]),
     "features_input": [...], "y_tag": "...", "interval": "1h", ...}

What it does (nothing is retrained):
  1. Unwraps `pipeline` from the bundle dict.
  2. Replaces the fitted PerBaseSensorFilter (column selection after fit)
     with a built-in ColumnTransformer that keeps the same columns.
  3. Keeps only the columns the model really uses and renames them to the
     platform's feature names, e.g. FIC505.PV_lag24h -> FIC505.PV__lag24,
     X_rmean24h -> X__roll24_mean, X_rstd24h -> X__roll24_std,
     A_minus_B -> A__sub__B (lags and windows in rows of `interval`).
  4. Checks the new model predicts exactly like the original on the same
     values, and that the custom class is no longer referenced.
  5. Writes <out>.joblib and <out>.reference.json (schemaVersion 1).

Run where the custom class is importable (paste or import it below), with
the platform's scikit-learn (1.9.0):

    python convert_bundle_to_platform.py bundle.joblib out \\
        --start 2026-03-01T00:00:00+07:00 --end 2026-07-01T00:00:00+07:00

--start/--end = the period the model was evaluated on (it must hold lab
values in PI); edit them in the JSON later if unsure.
"""

from __future__ import annotations

import argparse
import json
import pickle
import re
import sys
import warnings

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline

# --- make the custom class importable (paste it, or import it) --------------
# from my_training_code import PerBaseSensorFilter
# ---------------------------------------------------------------------------

CUSTOM = "PerBaseSensorFilter"
PATTERNS = [
    (re.compile(r"^(?P<tag>.+)_lag(?P<n>\d+)h$"), "lag"),
    (re.compile(r"^(?P<tag>.+)_rmean(?P<n>\d+)h$"), "mean"),
    (re.compile(r"^(?P<tag>.+)_rstd(?P<n>\d+)h$"), "std"),
    (re.compile(r"^(?P<tag>.+)_rmin(?P<n>\d+)h$"), "min"),
    (re.compile(r"^(?P<tag>.+)_rmax(?P<n>\d+)h$"), "max"),
]
MINUS = re.compile(r"^(?P<a>.+?)_minus_(?P<b>.+)$")
ENGINEERED = re.compile(r"_(lag|rmean|rstd|rmin|rmax)\d+h$|_minus_")


def _hours_per_row(interval: str) -> float:
    m = re.fullmatch(r"(\d+)([smhd])", interval.strip())
    if not m:
        raise SystemExit(f"Unreadable interval {interval!r}")
    n, unit = int(m.group(1)), m.group(2)
    return n * {"s": 1 / 3600, "m": 1 / 60, "h": 1, "d": 24}[unit]


def to_platform(name: str, raw_tags: set[str], hours: float):
    """(platform column name, recipe step or None for a raw tag)."""
    if name in raw_tags:
        return name, None
    for rx, kind in PATTERNS:
        m = rx.match(name)
        if m and m.group("tag") in raw_tags:
            rows = int(m.group("n")) / hours
            if rows != int(rows):
                raise SystemExit(f"{name}: {m.group('n')}h is not a whole number of rows")
            rows, tag = int(rows), m.group("tag")
            if kind == "lag":
                return f"{tag}__lag{rows}", {"kind": "lag", "tag": tag, "k": rows}
            return f"{tag}__roll{rows}_{kind}", {
                "kind": "rolling", "tag": tag, "window": rows, "agg": kind,
            }
    m = MINUS.match(name)
    if m and m.group("a") in raw_tags and m.group("b") in raw_tags:
        a, b = m.group("a"), m.group("b")
        return f"{a}__sub__{b}", {"kind": "arith", "tags": [a, b], "op": "sub"}
    raise SystemExit(f"No platform feature matches {name!r}; extend PATTERNS.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("bundle")
    ap.add_argument("out")
    ap.add_argument("--start", required=True)
    ap.add_argument("--end", required=True)
    args = ap.parse_args()

    bundle = joblib.load(args.bundle)
    pipe: Pipeline = bundle["pipeline"]
    feats = list(bundle["features_input"])
    interval = bundle.get("interval", "1h")
    hours = _hours_per_row(interval)
    raw_tags = {f for f in feats if not ENGINEERED.search(f)}

    first_name, first = pipe.steps[0]
    if type(first).__name__ != CUSTOM:
        raise SystemExit(f"Expected {CUSTOM} first, got {type(first).__name__}")
    kept = [feats[int(i)] for i in first.kept_indices_]
    mapped = [to_platform(n, raw_tags, hours) for n in kept]
    platform_names = [m[0] for m in mapped]
    steps = [m[1] for m in mapped if m[1] is not None]

    # Original model on the original named columns vs the new one on the kept
    # columns under platform names: same values, so predictions must match.
    rng = np.random.default_rng(0)
    X_old = pd.DataFrame(rng.normal(size=(500, len(feats))) * 10 + 50, columns=feats)
    X_new = X_old[kept].copy()
    X_new.columns = platform_names
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        before = pipe.predict(X_old)

    keep = (
        ColumnTransformer(
            [("keep", "passthrough", platform_names)],
            remainder="drop",
            verbose_feature_names_out=False,
        )
        .set_output(transform="pandas")
        .fit(X_new)
    )
    rest = list(pipe.steps[1:])
    nxt = rest[0][1]
    if hasattr(nxt, "feature_names_in_"):
        # Fitted on the kept columns under their old names: the same columns in
        # the same order, now under the platform names.
        if list(nxt.feature_names_in_) != kept:
            raise SystemExit("Unexpected columns in the step after the filter.")
        nxt.feature_names_in_ = np.asarray(platform_names, dtype=object)
    new = Pipeline([(first_name, keep)] + rest)
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        after = new.predict(X_new)
    if not np.allclose(before, after, rtol=0, atol=1e-12):
        raise SystemExit("The converted model predicts differently; nothing saved.")
    if CUSTOM.encode() in pickle.dumps(new):
        raise SystemExit(f"{CUSTOM} is still referenced; nothing saved.")

    joblib.dump(new, f"{args.out}.joblib")
    reported = ", ".join(
        f"{k}={bundle[k]}" for k in ("test_r2", "fval_r2", "fval_rmse") if k in bundle
    )
    reference = {
        "schemaVersion": 1,
        "target": bundle["y_tag"],
        "inputs": platform_names,
        "features": steps,
        "evaluationPeriod": {"start": args.start, "end": args.end},
        "interval": interval,
        "trainedWith": {"scikit-learn": sklearn.__version__},
        # No "metrics": the bundle records no MAE, and r2/rmse/mae come
        # together. Its figures are kept here for the reader instead.
        "description": (
            f"{bundle.get('model_name', 'model')} trained {bundle.get('trained_at', '?')} "
            f"({reported}). Features computed by the SoftSensor recipe."
        ),
    }
    with open(f"{args.out}.reference.json", "w") as f:
        json.dump(reference, f, indent=2)
    tags = sorted({t for s in steps for t in (s.get("tags") or [s["tag"]])})
    print(f"Saved {args.out}.joblib ({len(platform_names)} inputs) + {args.out}.reference.json")
    print("inputs:", platform_names)
    print("raw PI tags read:", tags)
    return 0


if __name__ == "__main__":
    sys.exit(main())
