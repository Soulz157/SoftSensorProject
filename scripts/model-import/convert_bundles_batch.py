"""Convert a folder of soft-sensor bundles for SoftSensor's "Upload a model".

For every <name>.joblib bundle (a dict with "pipeline", "features_input",
"y_tag", "interval", ...) it writes into OUT_DIR:

  <name>.platform.joblib   plain scikit-learn / LightGBM model, no custom class
  <name>.reference.json    target, inputs (the model's own column names),
                           interval and an evaluationPeriod to CHECK

plus summary.csv saying what happened to each file. Nothing is retrained.

- A first step PerBaseSensorFilter (column selection after fit) becomes a
  ColumnTransformer keeping the same columns by name; the model's inputs are
  then only those columns. Predictions are checked identical to the original.
- Engineered names (_lag6h, _rmean24h, _rstd24h, _diff, A_minus_B) stay as
  they are: SoftSensor reads the recipe off the names (MODEL-IMPORT-015).
- Bundles without a pipeline, needing modules that are not installed
  (e.g. caustic_model_lib, compat), or saved with a scikit-learn other than
  the one running here, are reported and skipped. Re-saving a model loaded
  across versions would stamp it with this version and hide the mismatch.

Run where PerBaseSensorFilter is importable (paste it below), scikit-learn
the platform's version (1.9.0):  python convert_bundles_batch.py IN_DIR OUT_DIR
"""

from __future__ import annotations

import csv
import datetime as dt
import glob
import json
import os
import pickle
import sys
import warnings

import joblib
import sklearn
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline

# --- make the custom class importable (paste it, or import it) --------------
# from my_training_code import PerBaseSensorFilter
# ---------------------------------------------------------------------------

CUSTOM = "PerBaseSensorFilter"
MAX_DAYS = 366


class VersionMismatch(Exception):
    """The file was saved with a scikit-learn other than this one."""


def _saved_with(path: str) -> str | None:
    """The scikit-learn version the file was saved with, when it differs from
    the one running here; None when they match (or nothing is recorded)."""
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            joblib.load(path)
        except Exception:  # noqa: BLE001 — reported by the real load below
            pass
    for w in caught:
        if type(w.message).__name__ == "InconsistentVersionWarning":
            return str(getattr(w.message, "original_sklearn_version", "?"))
    return None


def _ts(value):
    try:
        t = pd.Timestamp(value)
        return None if pd.isna(t) else t.to_pydatetime().replace(tzinfo=None)
    except Exception:  # noqa: BLE001
        return None


def _period(bundle: dict) -> tuple[str, str, str]:
    """(start, end, how it was chosen), plant time as ISO with +07:00."""
    trained = _ts(bundle.get("trained_at")) or dt.datetime(2026, 7, 1)
    start = _ts(bundle.get("final_holdout_start"))
    how = "final_holdout_start .. trained_at"
    if start is None:
        rng = bundle.get("date_range")
        end_train = _ts(rng[1]) if isinstance(rng, (tuple, list)) and len(rng) == 2 else None
        if end_train is not None and end_train < trained:
            start, how = end_train, "end of training data .. trained_at"
        else:
            start, how = trained - dt.timedelta(days=90), "PLACEHOLDER: 90 days before trained_at"
    end = trained
    if (end - start).days > MAX_DAYS:
        start, how = end - dt.timedelta(days=MAX_DAYS), how + " (cut to 366 days)"
    # Too short to score (training data ending the day the model was saved
    # gives a window of hours): fall back to the placeholder, marked as such.
    if end - start < dt.timedelta(days=7):
        start, how = end - dt.timedelta(days=90), "PLACEHOLDER: 90 days before trained_at"
    iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%S+07:00")  # noqa: E731
    return iso(start), iso(end), how


def _convert(bundle: dict):
    """(model, inputs, note), or raise ValueError."""
    model = bundle.get("pipeline")
    if model is None:
        raise ValueError("bundle has no 'pipeline' (custom multi-model logic)")
    feats = list(bundle.get("features_input") or [])
    steps = getattr(model, "steps", None)
    if steps and type(steps[0][1]).__name__ == CUSTOM:
        if not feats:
            raise ValueError("PerBaseSensorFilter without features_input")
        kept = [feats[int(i)] for i in steps[0][1].kept_indices_]
        rng = np.random.default_rng(0)
        X = pd.DataFrame(rng.normal(size=(300, len(feats))) * 10 + 50, columns=feats)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            before = model.predict(X)
        keep = (
            ColumnTransformer([("keep", "passthrough", kept)], remainder="drop",
                              verbose_feature_names_out=False)
            .set_output(transform="pandas")
            .fit(X[kept])
        )
        new = Pipeline([(steps[0][0], keep)] + list(steps[1:]))
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            after = new.predict(X[kept])
        if not np.allclose(before, after, rtol=0, atol=1e-9):
            raise ValueError("converted model predicts differently")
        return new, kept, f"filter replaced; uses {len(kept)} of {len(feats)} inputs"
    subs = getattr(model, "estimators_", None)
    if subs and any(
        getattr(e, "steps", None) and type(e.steps[0][1]).__name__ == CUSTOM for e in subs
    ):
        # A stacking/voting model whose sub-pipelines start with the filter.
        # They were fitted on a plain array, so the replacement keeps the
        # same columns by POSITION and outputs an array, as the filter did.
        if not feats:
            raise ValueError("nested PerBaseSensorFilter without features_input")
        X = np.random.default_rng(0).normal(size=(300, len(feats))) * 10 + 50
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            before = model.predict(X)
        for i, est in enumerate(subs):
            first_name, first = est.steps[0]
            if type(first).__name__ != CUSTOM:
                continue
            kept = [int(j) for j in first.kept_indices_]
            keep = ColumnTransformer([("keep", "passthrough", kept)], remainder="drop").fit(X)
            subs[i] = Pipeline([(first_name, keep)] + list(est.steps[1:]))
        # The model also keeps its sub-models in its init params
        # (`estimators`) and in `named_estimators_`; both still point at the
        # old pipelines and so at the custom class. Point them at the new ones.
        names_ = [n for n, _ in model.estimators]
        model.estimators = list(zip(names_, subs))
        if hasattr(model, "named_estimators_"):
            for n, e in zip(names_, subs):
                model.named_estimators_[n] = e
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            after = model.predict(X)
        if not np.allclose(before, after, rtol=0, atol=1e-9):
            raise ValueError("converted model predicts differently")
        return model, feats, f"nested filters replaced in {len(subs)} sub-models; all {len(feats)} inputs (fitted on an array: features_input order)"
    names = getattr(model, "feature_names_in_", None)
    inputs = [str(n) for n in names] if names is not None else feats
    if not inputs:
        raise ValueError("no input names recorded")
    note = "unwrapped" if names is not None else "unwrapped (fitted on an array: inputs in features_input order)"
    return model, inputs, note


def main(in_dir: str, out_dir: str) -> int:
    os.makedirs(out_dir, exist_ok=True)
    report = []
    for path in sorted(glob.glob(os.path.join(in_dir, "*.joblib"))):
        name = os.path.basename(path)[: -len(".joblib")]
        row = {"file": name, "status": "", "inputs": "", "target": "", "period": "",
               "note": "", "reason": "", "next_step": ""}
        try:
            # The platform runs scikit-learn 1.9.0 and refuses a model saved
            # with another version. Loading one here and saving it again would
            # stamp it with this version and HIDE that mismatch, while its trees can
            # predict differently: refuse instead (see _saved_with).
            saved_with = _saved_with(path)
            if saved_with:
                raise VersionMismatch(saved_with)
            bundle = joblib.load(path)
            if not isinstance(bundle, dict):
                raise ValueError(f"not a bundle dict ({type(bundle).__name__})")
            model, inputs, note = _convert(bundle)
            if CUSTOM.encode() in pickle.dumps(model):
                raise ValueError(f"{CUSTOM} still referenced")
            start, end, how = _period(bundle)
            reported = ", ".join(
                f"{k}={bundle[k]}" for k in ("test_r2", "fval_r2", "fval_rmse")
                if bundle.get(k) is not None
            )
            reference = {
                "schemaVersion": 1,
                "target": bundle["y_tag"],
                "inputs": inputs,
                "evaluationPeriod": {"start": start, "end": end},
                "interval": bundle.get("interval", "1h"),
                "trainedWith": {"scikit-learn": sklearn.__version__},
                "description": (
                    f"{bundle.get('model_name', 'model')} trained {bundle.get('trained_at', '?')}"
                    f"{' (' + reported + ')' if reported else ''}. evaluationPeriod: {how}."
                )[:2000],
            }
            joblib.dump(model, os.path.join(out_dir, f"{name}.platform.joblib"))
            with open(os.path.join(out_dir, f"{name}.reference.json"), "w") as f:
                json.dump(reference, f, indent=2)
            row.update(status="converted", inputs=len(inputs), target=bundle["y_tag"],
                       period=f"{start[:10]}..{end[:10]} ({how})", note=note,
                       reason="แปลงสำเร็จ",
                       next_step=("แก้ evaluationPeriod ใน reference.json เป็นช่วงประเมินจริงก่อน upload"
                                  if "PLACEHOLDER" in how else
                                  "ตรวจ evaluationPeriod แล้ว upload ได้"))
        except VersionMismatch as e:
            row.update(
                status="skipped",
                note=f"saved with scikit-learn {e.args[0]}; platform runs {sklearn.__version__}",
                reason=f"โมเดลถูกบันทึกด้วย scikit-learn {e.args[0]} แต่ platform ใช้ {sklearn.__version__} โหลดข้ามเวอร์ชันแล้วผลทำนายอาจต่างโดยไม่มี error",
                next_step=f"ให้ทีม train บันทึก (หรือ train ใหม่) ด้วย scikit-learn {sklearn.__version__}",
            )
        except ModuleNotFoundError as e:
            row.update(
                status="skipped",
                note=f"needs module '{e.name}' (not installed)",
                reason=f"ไฟล์อ้างถึง module '{e.name}' ที่ทีม train เขียนเอง ซึ่งไม่มีในเครื่องนี้ จึงเปิดไฟล์ไม่ได้",
                next_step=f"ขอ source code ของ module '{e.name}' (class ที่ใช้ในโมเดล) จากทีม train แล้วแปลงใหม่",
            )
        except Exception as e:  # noqa: BLE001
            msg = f"{type(e).__name__}: {e}"[:300]
            if "no 'pipeline'" in msg:
                reason = ("ไม่มี pipeline ในไฟล์: เป็นโมเดลหลายตัว (เช่น High-S/Low-S) ที่สลับใช้ด้วยเงื่อนไขของทีม train "
                          "ซึ่ง sklearn ตัวเดียวทำแทนไม่ได้")
                step = "ขอเงื่อนไขการสลับโมเดลจากทีม train เพื่อดูว่ารวมเป็นโมเดลเดียวได้หรือไม่ หรือ upload แยกเป็น 2 โมเดล"
            elif "predicts differently" in msg:
                reason = "แปลงแล้วผลทำนายไม่ตรงกับต้นฉบับ จึงไม่บันทึก"
                step = "ส่งให้ตรวจโครงสร้างโมเดลเพิ่ม"
            elif "still referenced" in msg:
                reason = "ยังมี class ที่เขียนเองซ่อนอยู่ในโมเดลหลังแปลง"
                step = "ส่งให้ตรวจโครงสร้างโมเดลเพิ่ม"
            else:
                reason, step = "แปลงไม่ได้ (ดู note)", "ส่งให้ตรวจโครงสร้างโมเดลเพิ่ม"
            row.update(status="skipped", note=msg, reason=reason, next_step=step)
        report.append(row)
        print(f"{row['status']:9} {name[:58]:58} {str(row['note'])[:90]}")
    with open(os.path.join(out_dir, "summary.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(report[0]))
        w.writeheader()
        w.writerows(report)
    done = sum(r["status"] == "converted" for r in report)
    print(f"\n{done} converted, {len(report) - done} skipped -> {out_dir}/summary.csv")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
