"""MODEL-IMPORT-005. Inspect mode: read an uploaded file and report the inputs
it expects, before any data is fetched. Real scikit-learn models, real joblib
files; only the network is faked.
"""

from __future__ import annotations

import warnings
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.exceptions import InconsistentVersionWarning
from sklearn.linear_model import LinearRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

import pipelines.inspection as inspection
import train
from config import RunContext


def _frame(n: int = 60) -> pd.DataFrame:
    rng = np.random.default_rng(3)
    return pd.DataFrame({"T1": rng.normal(50, 5, n), "T2": rng.normal(10, 2, n)})


def _fitted(order: list[str]) -> Pipeline:
    frame = _frame()
    y = 2.0 * frame["T1"] + frame["T2"]
    model = Pipeline([("scale", StandardScaler()), ("fit", LinearRegression())])
    return model.fit(frame[order], y)


class _NotAModel:
    """Module level so it can be pickled. Loads fine, predicts nothing."""


class _Api:
    def __init__(self, claim: dict[str, Any]) -> None:
        self._claim = claim
        self.logs: list[tuple[str, str]] = []
        self.completed: dict[str, Any] | None = None

    def claim(self) -> dict[str, Any]:
        return self._claim

    def log(self, message: str, level: str = "info") -> None:
        self.logs.append((level, message))

    def complete(self, payload: dict[str, Any]) -> None:
        self.completed = payload


CLAIM = {"modelUrl": "model-url", "modelChecksum": "model-sum"}
CONTEXT = RunContext(
    run_id="import-1", run_token="t", api_base="http://b", mode="inspect"
)

#: Everything an inspection may report. Never the upload's status or its check
#: result: the Step 3 check owns those; inspection is only a hint.
REPORTABLE = {"status", "inputNames", "inputCount", "failureReason"}


@pytest.fixture()
def run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """`run(model) -> api`: writes `model` where the download would land, then
    runs the inspect pipeline against it."""
    monkeypatch.setattr(inspection, "SCRATCH", tmp_path)
    state: dict[str, Any] = {}

    def fake_verified(url, dest, checksum, label):
        assert (url, checksum) == ("model-url", "model-sum")
        dest = Path(dest)
        writer = state["model"]
        if callable(writer) and not hasattr(writer, "predict"):
            writer(dest)
        else:
            joblib.dump(writer, dest)
        return dest, checksum

    monkeypatch.setattr(inspection, "download_verified", fake_verified)

    def go(model: Any, claim: dict[str, Any] = CLAIM) -> _Api:
        state["model"] = model
        api = _Api(claim)
        assert inspection.run_inspection(CONTEXT, api) == 0
        assert api.completed is not None
        assert set(api.completed) <= REPORTABLE
        return api

    return go


def test_reports_the_names_in_the_order_the_model_was_fitted_on(run) -> None:
    api = run(_fitted(["T2", "T1"]))

    assert api.completed == {
        "status": "DONE",
        "inputNames": ["T2", "T1"],
        "inputCount": 2,
    }


def test_a_model_fitted_on_a_plain_array_reports_only_the_count(run) -> None:
    frame = _frame()
    model = LinearRegression().fit(frame.to_numpy(), frame["T1"] * 2)

    api = run(model)

    assert api.completed == {
        "status": "DONE",
        "inputNames": None,
        "inputCount": 2,
    }
    assert any(
        level == "warn" and "no input names" in message
        for level, message in api.logs
    )


def test_a_file_that_is_not_a_model_is_refused_in_the_users_words(run) -> None:
    api = run(_NotAModel())

    assert api.completed["status"] == "FAILED"
    assert "no predict() method" in api.completed["failureReason"]


def test_bytes_that_are_not_a_pickle_are_refused_not_crashed(run) -> None:
    api = run(lambda dest: Path(dest).write_bytes(b"not a pickle at all"))

    assert api.completed["status"] == "FAILED"


def test_another_scikit_learn_version_is_refused_before_any_data_is_picked(
    run, monkeypatch: pytest.MonkeyPatch
) -> None:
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

    api = run(_fitted(["T1", "T2"]))

    assert api.completed["status"] == "FAILED"
    assert "1.3.0" in api.completed["failureReason"]


def test_a_missing_package_is_named(run, monkeypatch: pytest.MonkeyPatch) -> None:
    def missing(path):
        raise ModuleNotFoundError("No module named 'fancylib'", name="fancylib")

    monkeypatch.setattr(joblib, "load", missing)

    api = run(_fitted(["T1", "T2"]))

    assert "fancylib" in api.completed["failureReason"]


def test_too_many_inputs_are_refused_rather_than_reported(
    run, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inspection, "MAX_INPUT_NAMES", 1)

    api = run(_fitted(["T1", "T2"]))

    assert api.completed["status"] == "FAILED"
    assert "more than the 1" in api.completed["failureReason"]


def test_a_claim_with_no_file_fails_without_downloading(run) -> None:
    api = run(_fitted(["T1"]), claim={})

    assert api.completed == {
        "status": "FAILED",
        "failureReason": "No model file to inspect.",
    }


@pytest.mark.parametrize("mode", ["inspect", "train", "score", "batch", "infer"])
def test_the_entrypoint_knows_every_mode_the_backend_spawns(mode) -> None:
    assert mode in train.KNOWN_MODES


def test_an_unknown_mode_is_refused_instead_of_training() -> None:
    context = RunContext(run_id="x", run_token="t", api_base="http://b", mode="future")

    with pytest.raises(ValueError, match="does not know the mode 'future'"):
        train.main(context, _Api({}))


def test_inspect_mode_addresses_the_upload_not_a_training_run() -> None:
    assert CONTEXT.is_inspect_mode
    assert CONTEXT.api == "http://b/api/v1/authorized/model-imports/import-1"


def test_a_bundle_reports_the_inputs_of_the_model_it_holds(run) -> None:
    """MODEL-IMPORT-022. A training team's bundle dict."""
    api = run({"pipeline": _fitted(["T2", "T1"]), "features_input": ["T2", "T1"]})

    assert api.completed == {
        "status": "DONE",
        "inputNames": ["T2", "T1"],
        "inputCount": 2,
    }


def test_a_bundle_names_the_inputs_of_a_model_fitted_on_an_array(run) -> None:
    frame = _frame()
    model = LinearRegression().fit(frame[["T2", "T1"]].to_numpy(), frame["T1"] * 2)

    api = run({"pipeline": model, "features_input": ["T2", "T1"]})

    assert api.completed == {
        "status": "DONE",
        "inputNames": ["T2", "T1"],
        "inputCount": 2,
    }
