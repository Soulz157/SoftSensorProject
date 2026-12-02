"""Prove an uploaded bundle predicts the same under the platform's scikit-learn
as under the version it was saved with, and only then convert it.

A model saved with scikit-learn X and loaded under Y can predict differently
with no error, and re-saving it under Y stamps it Y and hides that. So:

  1. native   — run in an image with the bundle's OWN scikit-learn version:
                load, build a fixed test frame, predict, write both out.
  2. platform — run in the platform trainer image (scikit-learn 1.9.0): load
                the same file, predict the same frame, compare. Only when the
                predictions match does it write <name>.platform.joblib and
                <name>.reference.json (as convert_bundles_batch does), then
                reload the written file and compare once more.

    docker run --rm --network none -v IN:/in:ro -v WORK:/work -v SCRIPTS:/s:ro \
        softsensor-verify:skl-1.9.0 python -I /s/verify_cross_version.py native
    docker run --rm --network none -v IN:/in:ro -v WORK:/work -v OUT:/out \
        -v SCRIPTS:/s:ro --entrypoint python scgc/soft-sensor-trainer:1.0.31 \
        -I /s/verify_cross_version.py platform

The test frame mixes several scales (around 0, around 50, a wide uniform
range, and one-decimal steps) so tree splits on both sides are exercised.
Rows with missing values are not used: the platform scores only complete rows.
"""

from __future__ import annotations

import csv
import glob
import json
import os
import sys
import warnings

import joblib
import numpy as np
import pandas as pd
import sklearn

ROWS = 4000
TOL = 1e-9


def _load(path: str):
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        obj = joblib.load(path)
    saved = {
        str(getattr(w.message, "original_sklearn_version", ""))
        for w in caught
        if type(w.message).__name__ == "InconsistentVersionWarning"
    }
    return obj, sorted(v for v in saved if v)


def _inputs(bundle: dict, model) -> list[str]:
    names = getattr(model, "feature_names_in_", None)
    if names is not None:
        return [str(n) for n in names]
    return [str(n) for n in bundle.get("features_input") or []]


def _frame(cols: list[str]) -> pd.DataFrame:
    rng = np.random.default_rng(20261130)
    n = ROWS // 4
    k = len(cols)
    parts = [
        rng.normal(0, 1, (n, k)),
        rng.normal(50, 15, (n, k)),
        rng.uniform(-1000, 5000, (n, k)),
        np.round(rng.uniform(0, 200, (n, k)), 1),
    ]
    return pd.DataFrame(np.vstack(parts), columns=cols)


def native() -> int:
    os.makedirs("/work", exist_ok=True)
    for path in sorted(glob.glob("/in/*.joblib")):
        name = os.path.basename(path)[: -len(".joblib")]
        bundle, mismatch = _load(path)
        model = bundle.get("pipeline") if isinstance(bundle, dict) else bundle
        meta = {"file": name, "native_sklearn": sklearn.__version__}
        if mismatch:
            meta["skip"] = f"saved with {mismatch}, this image runs {sklearn.__version__}"
        elif model is None:
            meta["skip"] = "no pipeline in the bundle"
        else:
            cols = _inputs(bundle, model)
            X = _frame(cols)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                y = np.asarray(model.predict(X), dtype=float)
            X.to_parquet(f"/work/{name}.X.parquet")
            np.save(f"/work/{name}.y_native.npy", y)
            meta["inputs"] = len(cols)
        with open(f"/work/{name}.native.json", "w") as f:
            json.dump(meta, f)
        print(name, meta.get("skip", f"predicted {ROWS} rows"))
    return 0


def platform() -> int:
    sys.path.insert(0, "/s")
    from convert_bundles_batch import _convert, _period  # noqa: PLC0415

    report = []
    for meta_path in sorted(glob.glob("/work/*.native.json")):
        meta = json.load(open(meta_path))
        name = meta["file"]
        row = {"file": name, "saved_with": meta["native_sklearn"],
               "platform": sklearn.__version__, "status": "", "max_abs_diff": "",
               "rows": "", "note": ""}
        if "skip" in meta:
            row.update(status="skipped", note=meta["skip"])
            report.append(row)
            continue
        bundle, _ = _load(f"/in/{name}.joblib")
        model = bundle["pipeline"]
        X = pd.read_parquet(f"/work/{name}.X.parquet")
        y_native = np.load(f"/work/{name}.y_native.npy")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            y_here = np.asarray(model.predict(X), dtype=float)
        diff = float(np.max(np.abs(y_here - y_native)))
        scale = max(1.0, float(np.max(np.abs(y_native))))
        row.update(max_abs_diff=f"{diff:.3g}", rows=len(X))
        if not np.allclose(y_here, y_native, rtol=0, atol=TOL * scale):
            row.update(status="DIFFERENT",
                       note="predictions differ across versions: ask the training team to re-save with the platform's scikit-learn")
            report.append(row)
            continue
        new, inputs, note = _convert(bundle)
        os.makedirs("/out", exist_ok=True)
        out_model = f"/out/{name}.platform.joblib"
        joblib.dump(new, out_model)
        again, mismatch = _load(out_model)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            y_again = np.asarray(again.predict(X[inputs]), dtype=float)
        if mismatch or not np.allclose(y_again, y_native, rtol=0, atol=TOL * scale):
            os.remove(out_model)
            row.update(status="FAILED", note="written file did not reload identically; removed")
            report.append(row)
            continue
        start, end, how = _period(bundle)
        reported = ", ".join(f"{k}={bundle[k]}" for k in ("test_r2", "fval_r2", "fval_rmse")
                             if bundle.get(k) is not None)
        reference = {
            "schemaVersion": 1,
            "target": bundle["y_tag"],
            "inputs": inputs,
            "evaluationPeriod": {"start": start, "end": end},
            "interval": bundle.get("interval", "1h"),
            "trainedWith": {"scikit-learn": sklearn.__version__},
            "description": (
                f"{bundle.get('model_name', 'model')} trained {bundle.get('trained_at', '?')}"
                f"{' (' + reported + ')' if reported else ''}. Saved with scikit-learn "
                f"{meta['native_sklearn']}; predictions verified identical under "
                f"{sklearn.__version__} on {len(X)} rows (max diff {diff:.3g}). "
                f"evaluationPeriod: {how}."
            )[:2000],
        }
        with open(f"/out/{name}.reference.json", "w") as f:
            json.dump(reference, f, indent=2)
        row.update(status="converted", note=f"{note}; evaluationPeriod: {how}")
        report.append(row)
    with open("/out/verify_summary.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(report[0]))
        w.writeheader()
        w.writerows(report)
    for r in report:
        print(f"{r['status']:10} {r['file'][:52]:52} diff={r['max_abs_diff']:>8} {r['note'][:70]}")
    return 0


if __name__ == "__main__":
    sys.exit({"native": native, "platform": platform}[sys.argv[1]]())
