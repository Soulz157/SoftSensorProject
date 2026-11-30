"""MODEL-IMPORT-004. Score a model somebody else trained. Never fit one.

An imported run takes the same road as a trained one — claim, split, publish,
complete — and only the middle changes: where `chronological.run` builds and
fits an estimator, this loads the uploaded file and scores it. Everything after
(importance, manifest, uploads, `complete`) is the shared postamble, so the
run's artifacts have exactly the shape the Evaluation step and the monitoring
baseline already read.

THIS IS WHERE THE PICKLE IS OPENED. Loading a joblib/pickle runs whatever code
the file carries, and nothing else in the platform's API or connector does it
(apps/backend and apps/python only ever store the bytes). The containment is
the container's, not this module's: it runs in the same sandbox as any other
run (read-only root filesystem, no capabilities, a time-limited run token, no
storage credentials — only presigned URLs). A file that misbehaves can hurt
this one container and what its run token may touch, which is what the sandbox
is for. Do not weaken that to make a model load.

THE ORDER OF THE REFUSALS IS THE USER'S EXPERIENCE. Each one names the cause
and the fix in words the person who uploaded the file can act on, because the
message is what they see (it becomes the run's failure reason):

    load  ->  scikit-learn version  ->  has predict()  ->  feature names
    ->  predict on real rows  ->  finite, one-dimensional output
"""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pandas as pd

from api import RunApi
from config import SCRATCH, STATUS_GOOD, STATUS_SUFFIX, TIMESTAMP_COLUMN
from metrics import regression_metrics
from pipelines.context import PreparedRun, TrainingResult, labelled_frame
from pipelines.known_filters import KnownFilterRefused, known_classes, replace_known_filters
from splits import chronological_split
from storage import download_verified

#: Algorithm name that routes a run here. Mirrored in softsensor_scaling
#: (`RAW_INPUT_ALGORITHMS`) and the backend; change them together.
IMPORTED_ALGORITHM = "imported"

#: Hyperparameter flag (MODEL-IMPORT-007): the run's rows are the model's own
#: reference set, so all of them are scored. Mirrored in the backend's
#: model-import service; change them together.
SCORE_ALL_ROWS = "scoreAllRows"

#: Generous for a message that ends up in a failure reason and a log line.
_MAX_ERROR_CHARS = 300


class ImportedModelRefused(RuntimeError):
    """The uploaded file cannot be used. The text is written for the person who
    uploaded it, so keep it free of internals."""


def _short(err: BaseException) -> str:
    return f"{type(err).__name__}: {err}"[:_MAX_ERROR_CHARS]


def _load(path: Any) -> tuple[Any, list[warnings.WarningMessage]]:
    """`joblib.load`, with every warning it raises kept rather than printed —
    scikit-learn reports a version mismatch only as a warning, and it LOOKS LIKE
    SUCCESS (see manifest.framework_versions)."""
    import joblib

    with warnings.catch_warnings(record=True) as caught, known_classes():
        # MODEL-IMPORT-024. A file pickled with the team's PerBaseSensorFilter
        # loads into a stand-in, replaced by scikit-learn code before use.
        warnings.simplefilter("always")
        try:
            return joblib.load(path), list(caught)
        except ModuleNotFoundError as err:
            raise ImportedModelRefused(
                f"The model needs the Python package '{err.name}', which this "
                "platform does not have installed. Re-save it using only "
                "scikit-learn, numpy, pandas, lightgbm or xgboost."
            ) from err
        except Exception as err:  # noqa: BLE001 — any unpickling failure
            raise ImportedModelRefused(
                "The file could not be loaded as a joblib or pickle model "
                f"({_short(err)})."
            ) from err


def _refuse_version_mismatch(caught: list[warnings.WarningMessage]) -> None:
    for item in caught:
        if item.category.__name__ != "InconsistentVersionWarning":
            continue
        was = getattr(item.message, "original_sklearn_version", "an unknown version")
        now = getattr(item.message, "current_sklearn_version", "this platform's version")
        raise ImportedModelRefused(
            f"The model was saved with scikit-learn {was}, but this platform runs "
            f"{now}. A model loaded under a different version can predict "
            f"differently without any error. Re-save it with scikit-learn {now}."
        )


#: MODEL-IMPORT-022. Keys a training team's bundle keeps its fitted model
#: under ({"pipeline": Pipeline(...), "features_input": [...], "y_tag": ...}).
BUNDLE_MODEL_KEYS = ("pipeline", "model", "estimator")
#: Key holding the input order the bundle's model was fitted with.
BUNDLE_INPUTS_KEY = "features_input"


def _unwrap_bundle(obj: Any) -> tuple[Any, list[str] | None]:
    """The model inside a bundle dict, and the bundle's input order.

    A file that is already a model comes back unchanged (order None). A dict
    with exactly one of BUNDLE_MODEL_KEYS holding something with predict() is
    unwrapped; its `features_input`, when it is a list of names, is the order
    the model was fitted with. Anything else is left as is, so
    `_require_predict` refuses it with its own message. The run writes the
    unwrapped model to model.joblib, which is what serving loads.
    """
    if not isinstance(obj, dict):
        return obj, None
    found = [
        k for k in BUNDLE_MODEL_KEYS
        if callable(getattr(obj.get(k), "predict", None))
    ]
    if len(found) > 1:
        raise ImportedModelRefused(
            f"The file is a dictionary holding more than one model "
            f"({', '.join(found)}). Keep one, or upload the model itself."
        )
    if not found:
        return obj, None
    order = obj.get(BUNDLE_INPUTS_KEY)
    names = (
        [str(n) for n in order]
        if isinstance(order, (list, tuple)) and all(isinstance(n, str) for n in order)
        else None
    )
    return obj[found[0]], names


def _require_predict(model: Any) -> None:
    if not callable(getattr(model, "predict", None)):
        raise ImportedModelRefused(
            "The file loaded, but it is not a model: it has no predict() method. "
            "Upload the fitted estimator or Pipeline, or a dictionary holding it "
            "under 'pipeline' or 'model' — not a dataset."
        )


def _feature_order(
    model: Any, picked: list[str], log: Any, bundle_order: list[str] | None = None
) -> list[str]:
    """The columns, in the order the model was fitted on.

    The order matters: scikit-learn refuses a DataFrame whose names are in a
    different order from the fit, and serving hands the model `frame[
    feature_columns]` with the manifest's order — so the manifest must record
    the MODEL's order, not the order the user happened to pick tags in.
    """
    names = getattr(model, "feature_names_in_", None)
    if names is None:
        count = getattr(model, "n_features_in_", None)
        if count is not None and int(count) != len(picked):
            raise ImportedModelRefused(
                f"The model expects {int(count)} input(s) but {len(picked)} tag(s) "
                "were picked."
            )
        # MODEL-IMPORT-022. A bundle states the order its model was fitted
        # with: use it when it names exactly the picked tags.
        if (
            bundle_order is not None
            and len(bundle_order) == len(picked)
            and set(bundle_order) == set(picked)
            and (count is None or int(count) == len(bundle_order))
        ):
            log(
                "The model records no input names; using the input order the "
                "uploaded bundle states (features_input)."
            )
            return list(bundle_order)
        log(
            "The model records no input names (it was fitted on a plain array), "
            "so the picked order is used as is. Check it matches the order the "
            "model was trained with.",
            "warn",
        )
        return list(picked)

    expected = [str(name) for name in names]
    missing = [name for name in expected if name not in picked]
    unused = [tag for tag in picked if tag not in set(expected)]
    if missing or unused:
        parts = []
        if missing:
            parts.append(
                f"it needs {', '.join(missing[:8])}"
                f"{' and more' if len(missing) > 8 else ''}, which were not picked"
            )
        if unused:
            parts.append(
                f"{', '.join(unused[:8])}{' and more' if len(unused) > 8 else ''} "
                "were picked but the model does not use them"
            )
        raise ImportedModelRefused(
            "The picked tags do not match the model's inputs: " + "; ".join(parts) + "."
        )
    return expected


def _scorable(frame: pd.DataFrame, columns: list[str]) -> np.ndarray:
    """Rows whose every input is a finite number with a Good status.

    The platform drops such rows before it trains its own models, and a model
    may have no imputer. Judging an imported model on rows a trained model would
    never see would measure the data's gaps, not the model.
    """
    keep = np.ones(len(frame), dtype=bool)
    for column in columns:
        keep &= np.isfinite(frame[column].to_numpy(dtype="float64"))
        status = f"{column}{STATUS_SUFFIX}"
        if status in frame.columns:
            keep &= frame[status].to_numpy() == STATUS_GOOD
    return keep


def _predict(model: Any, X: pd.DataFrame) -> np.ndarray:
    try:
        raw = model.predict(X)
    except Exception as err:  # noqa: BLE001 — a foreign model can fail any way
        raise ImportedModelRefused(
            f"The model failed to predict on the picked tags ({_short(err)})."
        ) from err
    predicted = np.asarray(raw, dtype="float64")
    if predicted.ndim == 2 and predicted.shape[1] == 1:
        predicted = predicted[:, 0]
    if predicted.ndim != 1 or len(predicted) != len(X):
        raise ImportedModelRefused(
            f"predict() returned an array of shape {predicted.shape} for "
            f"{len(X)} row(s). A soft sensor model must return one number per row."
        )
    bad = int((~np.isfinite(predicted)).sum())
    if bad:
        raise ImportedModelRefused(
            f"predict() returned {bad} value(s) that are not numbers (NaN or "
            "infinite) on rows with complete inputs."
        )
    return predicted


def run(prepared: PreparedRun, api: RunApi) -> TrainingResult:
    spec = prepared.spec
    url, checksum = spec.get("importModelUrl"), spec.get("importModelChecksum")
    if not url or not checksum:
        raise ImportedModelRefused(
            "This run carries no uploaded model file. Upload one and start again."
        )

    path, _ = download_verified(
        url, SCRATCH / "imported_model.joblib", checksum, "Uploaded model"
    )
    api.log("Uploaded model downloaded and verified; loading it in this container")

    loaded, caught = _load(path)
    _refuse_version_mismatch(caught)
    model, bundle_order = _unwrap_bundle(loaded)
    if model is not loaded:
        api.log("The file is a bundle; scoring the model it holds")
    _require_predict(model)
    for item in caught:
        api.log(f"While loading: {item.category.__name__}: {item.message}", "warn")
    try:
        model = replace_known_filters(model, bundle_order, api.log)
    except KnownFilterRefused as err:
        raise ImportedModelRefused(str(err)) from err

    columns = _feature_order(model, prepared.feature_cols, api.log, bundle_order)
    # The one place a strategy writes to `PreparedRun`: the manifest is built
    # from `prepared.feature_cols`, and serving feeds the model in THAT order.
    prepared.feature_cols = columns

    labelled = labelled_frame(prepared, log_fn=api.log)
    ratio = float(spec["splitSpec"].get("ratio", 0.5))
    if prepared.hyperparameters.get(SCORE_ALL_ROWS):
        # MODEL-IMPORT-007. The rows came from the model's own reference file,
        # which is already its evaluation set: every labelled row is scored and
        # none is skipped.
        window = labelled.sort_values(TIMESTAMP_COLUMN).reset_index(drop=True)
        earlier = window.iloc[:0]
        if window.empty:
            raise ImportedModelRefused(
                "The reference file has no row with a lab value, so the model "
                "could not be scored. Add the lab readings to its rows."
            )
        cut_timestamp = str(window.loc[0, TIMESTAMP_COLUMN])
        ratio = 0.0
        api.log(f"Scoring every reference row ({len(window)} with a lab value)")
    else:
        # Only to carve the evaluation window. The model was not fitted here, so
        # the rows before the cut are not "training data" and are never scored.
        earlier, window, cut_timestamp = chronological_split(labelled, ratio)

    usable = _scorable(window, columns)
    dropped = int((~usable).sum())
    if dropped:
        api.log(
            f"{dropped} of {len(window)} evaluation row(s) skipped: an input was "
            "missing or not Good.",
            "warn",
        )
    scored = window.loc[usable]
    if scored.empty:
        raise ImportedModelRefused(
            "No row in the evaluation window has every input present and Good, "
            "so the model could not be scored. Pick a wider time range or fewer "
            "tags."
        )
    api.log(f"Scoring {len(scored)} row(s) after {cut_timestamp}")

    predicted = _predict(model, scored[columns])
    actual = scored[prepared.target_y]

    metrics: dict[str, Any] = {
        **regression_metrics(actual, predicted),
        "test_rows": int(len(scored)),
        "feature_count": len(columns),
        # Said plainly so nothing downstream mistakes this for a fitted run: no
        # `train_*` figures exist, because the platform does not know which rows
        # the model was fitted on.
        "imported_model": True,
        "model_class": type(model).__name__,
        "input_names_recorded": getattr(model, "feature_names_in_", None) is not None,
    }
    api.log(
        f"r2={metrics['r2']:.4f} mae={metrics['mae']:.4f} rmse={metrics['rmse']:.4f}"
    )

    return TrainingResult(
        model=model,
        metrics=metrics,
        # `.strict()` on the backend: exactly the keys a chronological run sends.
        split_spec={
            "method": "chronological",
            "ratio": ratio,
            "cut_timestamp": cut_timestamp,
            "train_rows": int(len(earlier)),
            "test_rows": int(len(scored)),
            "source_rows": int(len(prepared.frame)),
            "labelled_rows": int(len(labelled)),
        },
        predictions=pd.DataFrame(
            {
                TIMESTAMP_COLUMN: scored[TIMESTAMP_COLUMN].values,
                "y_true": actual.values,
                "y_pred": predicted,
            }
        ),
        loss_history=None,
        # The dataset has no holdout, and an imported model is not replayed
        # through a scaler.
        holdout_eligible=False,
        train_feature_std=None,
    )
