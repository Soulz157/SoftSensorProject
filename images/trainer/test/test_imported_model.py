"""MODEL-IMPORT-004. A model somebody else trained is loaded and scored by the
real `run_training`, never fitted — and every way the file can be unusable is
refused with a message the uploader can act on.

Real scikit-learn Pipelines and the real preamble/strategy/postamble run here;
only the container's I/O is faked (downloads, uploads, the HTTP callbacks).
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.exceptions import InconsistentVersionWarning
from sklearn.linear_model import LinearRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

import pipelines
from config import RunContext
from pipelines.imported import ImportedModelRefused

TARGET = "LAB.lab"
PICKED = ["T1", "T2"]  # the order the user picked the tags in
ROWS = 400


def _frame(n: int = ROWS) -> pd.DataFrame:
    rng = np.random.default_rng(7)
    t1 = rng.normal(50, 5, n)
    t2 = rng.normal(10, 2, n)
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2026-01-01", periods=n, freq="h"),
            "T1": t1,
            "T2": t2,
            TARGET: 2.0 * t1 + t2 + rng.normal(0, 0.01, n),
        }
    )
    for column in ("T1", "T2", TARGET):
        frame[f"{column}__status"] = 0
    return frame


def _fitted_pipeline(order: list[str]) -> Pipeline:
    frame = _frame()
    model = Pipeline([("scale", StandardScaler()), ("fit", LinearRegression())])
    return model.fit(frame[order], frame[TARGET])


class _Api:
    def __init__(self, spec: dict[str, Any]) -> None:
        self._spec = spec
        self.logs: list[tuple[str, str]] = []
        self.completed: dict[str, Any] | None = None

    def claim(self) -> dict[str, Any]:
        return self._spec

    def log(self, message: str, level: str = "info") -> None:
        self.logs.append((level, message))

    def complete(self, payload: dict[str, Any]) -> None:
        self.completed = payload


def _spec(**over: Any) -> dict[str, Any]:
    return {
        "runId": "run-1",
        "targetY": TARGET,
        "algorithm": "imported",
        "hyperparameters": {"importId": "import-1"},
        "seed": 42,
        "splitSpec": {"method": "chronological", "ratio": 0.5},
        "artifactChecksum": "unused",
        "imageDigest": "sha256:test",
        "goldObjectKey": "ds/artifacts/f/data_bronze.parquet",
        "goldBucket": "datasets",
        "goldArtifactId": "f",
        "dataUrl": "data-url",
        "featureSpecUrl": "spec-url",
        "featureColumns": PICKED,
        "importModelUrl": "model-url",
        "importModelChecksum": "model-sum",
        **over,
    }


@pytest.fixture()
def harness(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Runs `run_training` with fake I/O. Returns a callable
    `(model_or_writer, frame=None, **spec_over) -> (api, uploaded_names, scratch)`."""
    scratch = tmp_path / "scratch"
    monkeypatch.setattr(pipelines, "SCRATCH", scratch)
    import pipelines.imported as imported_module

    monkeypatch.setattr(imported_module, "SCRATCH", scratch)

    state: dict[str, Any] = {"model": None, "frame": None, "uploaded": []}

    def fake_verified(url, dest, checksum, label):
        dest = Path(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        if label == "Artifact":
            state["frame"].to_parquet(dest)
        else:
            model = state["model"]
            if callable(model) and not hasattr(model, "predict"):
                model(dest)  # a writer: lets a test put arbitrary bytes there
            else:
                joblib.dump(model, dest)
        return dest, checksum

    def fake_download(url, dest):
        dest = Path(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(
            json.dumps({"target_y": TARGET, "target_scaled": False, "features": []})
        )
        return dest

    def fake_upload(api, outputs, log_fn=None):
        names = list(outputs)  # filename -> (local path, content type)
        state["uploaded"] = names
        return names

    monkeypatch.setattr(pipelines, "download_verified", fake_verified)
    monkeypatch.setattr(imported_module, "download_verified", fake_verified)
    monkeypatch.setattr(pipelines, "download", fake_download)
    monkeypatch.setattr(pipelines, "upload_artifacts", fake_upload)

    def go(model, frame: pd.DataFrame | None = None, **spec_over):
        state["model"] = model
        state["frame"] = _frame() if frame is None else frame
        api = _Api(_spec(**spec_over))
        context = RunContext(
            run_id="run-1", run_token="t", api_base="http://backend", mode="train"
        )
        pipelines.run_training(context, api)  # type: ignore[arg-type]
        return api, state["uploaded"], scratch

    return go


def test_scores_an_uploaded_pipeline_without_fitting_it(harness) -> None:
    pipeline = _fitted_pipeline(["T2", "T1"])  # fitted in a DIFFERENT order

    api, uploaded, scratch = harness(pipeline)

    done = api.completed
    assert done is not None and done["status"] == "SUCCEEDED"
    metrics = done["metrics"]
    assert metrics["r2"] > 0.999
    assert metrics["imported_model"] is True
    assert metrics["model_class"] == "Pipeline"
    # Nothing was fitted here, so no train-split figures are claimed.
    assert not any(key.startswith("train_") for key in metrics)
    # `.strict()` on the backend: exactly the keys a chronological run sends.
    assert set(done["splitSpec"]) == {
        "method",
        "ratio",
        "cut_timestamp",
        "train_rows",
        "test_rows",
        "source_rows",
        "labelled_rows",
    }
    assert done["splitSpec"]["test_rows"] == metrics["test_rows"] == 200
    for name in ("model.joblib", "metrics.json", "predictions.parquet", "run_manifest.json"):
        assert name in uploaded


def test_the_manifest_records_the_models_own_input_order(harness) -> None:
    api, _, scratch = harness(_fitted_pipeline(["T2", "T1"]))

    manifest = json.loads((scratch / "run_manifest.json").read_text())

    # Serving feeds the model `frame[feature_columns]`: it must be the order the
    # model was fitted on, not the order the tags were picked in.
    assert manifest["feature_columns"] == ["T2", "T1"]
    assert manifest["algorithm"] == "imported"
    assert manifest["framework_versions"]["sklearn"]
    assert manifest["model_sha256"]


def test_the_stored_model_predicts_like_the_uploaded_one(harness) -> None:
    pipeline = _fitted_pipeline(["T1", "T2"])
    _, _, scratch = harness(pipeline)

    stored = joblib.load(scratch / "model.joblib")
    probe = _frame(5)[["T1", "T2"]]
    np.testing.assert_allclose(stored.predict(probe), pipeline.predict(probe))


def test_the_prediction_series_is_the_scored_window(harness) -> None:
    _, _, scratch = harness(_fitted_pipeline(["T1", "T2"]))

    predictions = pd.read_parquet(scratch / "predictions.parquet")

    assert list(predictions.columns) == ["timestamp", "y_true", "y_pred"]
    assert len(predictions) == 200
    assert predictions["timestamp"].is_monotonic_increasing


@pytest.mark.parametrize(
    "picked, expect",
    [
        (["T1"], "it needs T2, which were not picked"),
        (["T1", "T2", "EXTRA"], "EXTRA were picked but the model does not use them"),
    ],
)
def test_refuses_tags_that_do_not_match_the_models_inputs(harness, picked, expect) -> None:
    frame = _frame()
    frame["EXTRA"] = 1.0
    frame["EXTRA__status"] = 0
    with pytest.raises(ImportedModelRefused, match="do not match the model's inputs") as err:
        harness(_fitted_pipeline(["T1", "T2"]), frame, featureColumns=picked)
    assert expect in str(err.value)


def test_refuses_a_file_that_is_not_a_model(harness) -> None:
    with pytest.raises(ImportedModelRefused, match="no predict"):
        harness({"coef": [1, 2, 3]})


def test_refuses_bytes_that_are_not_a_pickle(harness) -> None:
    with pytest.raises(ImportedModelRefused, match="could not be loaded"):
        harness(lambda dest: Path(dest).write_bytes(b"not a pickle at all"))


def test_refuses_a_file_whose_loading_raises(harness) -> None:
    class Raises:
        def __reduce__(self):
            return (exec, ("raise RuntimeError('boom while loading')",))

    with pytest.raises(ImportedModelRefused, match="boom while loading"):
        harness(Raises())


def test_refuses_a_model_saved_by_another_scikit_learn(
    harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    pipeline = _fitted_pipeline(["T1", "T2"])
    real_load = joblib.load

    def load_with_warning(path):
        warnings.warn(
            InconsistentVersionWarning(
                estimator_name="Pipeline",
                current_sklearn_version="1.5.2",
                original_sklearn_version="1.3.0",
            )
        )
        return real_load(path)

    monkeypatch.setattr(joblib, "load", load_with_warning)

    with pytest.raises(ImportedModelRefused, match="scikit-learn 1.3.0") as err:
        harness(pipeline)
    assert "1.5.2" in str(err.value)


def test_names_the_missing_package(harness, monkeypatch: pytest.MonkeyPatch) -> None:
    def load(path):
        raise ModuleNotFoundError("No module named 'fancylib'", name="fancylib")

    monkeypatch.setattr(joblib, "load", load)
    with pytest.raises(ImportedModelRefused, match="'fancylib'"):
        harness(_fitted_pipeline(["T1", "T2"]))


class _Broken:
    """Module level on purpose: a class defined inside a test cannot be pickled."""

    feature_names_in_ = np.array(PICKED)

    def predict(self, X):
        raise ValueError("shapes do not line up")


class _Odd:
    feature_names_in_ = np.array(PICKED)

    def __init__(self, kind: str) -> None:
        self.kind = kind

    def predict(self, X):
        n = len(X)
        if self.kind == "wide":
            return np.zeros((n, 3))
        if self.kind == "short":
            return np.zeros(n - 1)
        return np.full(n, np.nan)


def test_refuses_a_model_whose_predict_fails(harness) -> None:
    with pytest.raises(ImportedModelRefused, match="failed to predict.*shapes do not line up"):
        harness(_Broken())


@pytest.mark.parametrize(
    "kind, expect",
    [("wide", "shape"), ("short", "shape"), ("nan", "not numbers")],
)
def test_refuses_output_a_soft_sensor_cannot_use(harness, kind, expect) -> None:
    with pytest.raises(ImportedModelRefused, match=expect):
        harness(_Odd(kind))


def test_skips_rows_whose_inputs_are_missing_or_bad_and_says_so(harness) -> None:
    frame = _frame()
    frame.loc[300:309, "T1"] = np.nan  # inside the evaluation window
    frame.loc[320:324, "T2__status"] = 1  # Bad
    api, _, _ = harness(_fitted_pipeline(["T1", "T2"]), frame)

    assert api.completed["metrics"]["test_rows"] == 200 - 10 - 5
    assert any("skipped" in message for _, message in api.logs)


def test_refuses_when_no_evaluation_row_has_complete_inputs(harness) -> None:
    frame = _frame()
    frame.loc[200:, "T1"] = np.nan  # the whole evaluation window
    with pytest.raises(ImportedModelRefused, match="No row in the evaluation window"):
        harness(_fitted_pipeline(["T1", "T2"]), frame)


def test_refuses_a_run_that_carries_no_uploaded_file(harness) -> None:
    with pytest.raises(ImportedModelRefused, match="no uploaded model"):
        harness(_fitted_pipeline(["T1", "T2"]), importModelUrl=None)


def test_a_model_without_input_names_is_checked_by_count(harness) -> None:
    frame = _frame()
    model = LinearRegression().fit(frame[["T1", "T2"]].to_numpy(), frame[TARGET])
    api, _, scratch = harness(model)

    manifest = json.loads((scratch / "run_manifest.json").read_text())
    assert manifest["feature_columns"] == PICKED  # picked order, nothing to verify
    assert api.completed["metrics"]["input_names_recorded"] is False
    assert any(level == "warn" and "no input names" in m for level, m in api.logs)

    wrong = LinearRegression().fit(frame[["T1"]].to_numpy(), frame[TARGET])
    with pytest.raises(ImportedModelRefused, match="expects 1 input"):
        harness(wrong)


def test_trained_algorithms_do_not_take_this_road() -> None:
    prepared = SimpleNamespace(
        algorithm="ridge", spec={"splitSpec": {"method": "chronological"}}
    )
    strategy = pipelines._select_strategy(prepared, None)  # type: ignore[arg-type]
    assert strategy is not pipelines.imported.run


def test_a_reference_run_scores_every_labelled_row(harness) -> None:
    """MODEL-IMPORT-007. Rows from the model's own reference file are its
    evaluation set: none is skipped, whatever ratio the run carries."""
    api, uploaded, _ = harness(
        _fitted_pipeline(PICKED),
        hyperparameters={"importId": "import-1", "scoreAllRows": True},
    )
    done = api.completed
    assert done is not None and done["status"] == "SUCCEEDED"
    assert done["metrics"]["test_rows"] == ROWS
    assert done["splitSpec"]["train_rows"] == 0
    assert done["splitSpec"]["test_rows"] == ROWS
    assert done["splitSpec"]["ratio"] == 0.0
    assert done["splitSpec"]["cut_timestamp"] == str(pd.Timestamp("2026-01-01"))
    assert "predictions.parquet" in uploaded


def test_a_reference_run_with_no_lab_value_is_refused(harness) -> None:
    frame = _frame()
    frame[f"{TARGET}__status"] = 1
    # The shared preamble refuses it before the strategy runs, by name.
    with pytest.raises(Exception, match="Good target"):
        harness(
            _fitted_pipeline(PICKED),
            frame=frame,
            hyperparameters={"importId": "import-1", "scoreAllRows": True},
        )


# MODEL-IMPORT-022. A training team's bundle dict is accepted as uploaded.


def test_scores_the_model_inside_a_bundle(harness) -> None:
    pipeline = _fitted_pipeline(["T2", "T1"])
    bundle = {"pipeline": pipeline, "features_input": ["T2", "T1"], "y_tag": TARGET}

    api, uploaded, scratch = harness(bundle)

    assert api.completed is not None and api.completed["status"] == "SUCCEEDED"
    # What serving loads is the model itself, never the dictionary.
    stored = joblib.load(scratch / "model.joblib")
    assert not isinstance(stored, dict)
    probe = _frame(5)[["T2", "T1"]]
    np.testing.assert_allclose(stored.predict(probe), pipeline.predict(probe))


def test_a_bundle_states_the_order_a_nameless_model_was_fitted_with(harness) -> None:
    frame = _frame()
    # Fitted on a plain array in T2, T1 order: the model records no names.
    model = LinearRegression().fit(frame[["T2", "T1"]].to_numpy(), frame[TARGET])
    bundle = {"pipeline": model, "features_input": ["T2", "T1"]}

    _, _, scratch = harness(bundle)

    manifest = json.loads((scratch / "run_manifest.json").read_text())
    assert manifest["feature_columns"] == ["T2", "T1"]


def test_refuses_a_bundle_holding_two_models(harness) -> None:
    pipeline = _fitted_pipeline(["T1", "T2"])
    with pytest.raises(ImportedModelRefused, match="more than one model"):
        harness({"pipeline": pipeline, "model": pipeline})
