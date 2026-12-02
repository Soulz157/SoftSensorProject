"""MODEL-IMPORT-001. Batch scoring of an imported model hands the pipeline the
RAW tag values — no scaling, no 3-decimal rounding, and no demand for
scalingParams it never recorded — while a trained model is scaled exactly as
before.

Runs `run_batch_scoring` end to end with the container's I/O faked: the model
is an `_Echo` that returns its first column, so the output parquet IS what
`predict()` was handed.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from pipelines import batch as batch_pipeline


class _Echo:
    def predict(self, X: pd.DataFrame) -> np.ndarray:
        return X.iloc[:, 0].to_numpy()


class _Api:
    def __init__(self, spec: dict[str, Any]) -> None:
        self._spec = spec
        self.completed: dict[str, Any] | None = None

    def claim(self) -> dict[str, Any]:
        return self._spec

    def log(self, message: str, level: str = "info") -> None:
        pass

    def complete(self, payload: dict[str, Any]) -> None:
        self.completed = payload


def _run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, **spec_overrides: Any
) -> np.ndarray:
    input_path = tmp_path / "input.parquet"
    pq.write_table(
        pa.table({"a": [0.0004, 0.00051, 5.0], "b": [1.0, 2.0, 3.0]}), input_path
    )
    spec = {
        "modelId": "m1",
        "modelVersionId": "v1",
        "featureColumns": ["a", "b"],
        "scalers": {},
        "scalingParams": {},
        "modelUrl": "unused",
        "modelChecksum": "unused",
        "inputUrl": "unused",
        "inputChecksum": "unused",
        **spec_overrides,
    }
    scratch = tmp_path / "scratch"
    monkeypatch.setattr(batch_pipeline, "SCRATCH", scratch)
    monkeypatch.setattr(
        batch_pipeline,
        "download_verified",
        lambda url, dest, checksum, label: (
            (input_path, "x") if label == "Input" else (dest, "x")
        ),
    )
    monkeypatch.setattr("joblib.load", lambda path: _Echo())
    monkeypatch.setattr(
        batch_pipeline, "upload_artifacts", lambda api, outputs, log_fn=None: []
    )
    api = _Api(spec)
    code = batch_pipeline.run_batch_scoring(SimpleNamespace(), api)
    assert code == 0 and api.completed is not None
    return pq.read_table(scratch / batch_pipeline.OUTPUT_FILENAME)[
        "prediction"
    ].to_numpy()


def test_an_imported_model_is_scored_on_raw_values_with_no_scaling_params(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    got = _run(tmp_path, monkeypatch, algorithm="imported")
    np.testing.assert_array_equal(got, [0.0004, 0.00051, 5.0])


def test_a_trained_model_is_still_scaled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    params = {"a": {"min": 0.0, "max": 10.0}, "b": {"min": 0.0, "max": 10.0}}
    got = _run(tmp_path, monkeypatch, algorithm="ridge", scalingParams=params)
    # minmax over [0, 10], rounded to 3 decimals by the scaler.
    np.testing.assert_allclose(got, [0.0, 0.0, 0.5])


def test_a_trained_model_without_scaling_params_is_still_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with pytest.raises(ValueError, match="Scaling refused"):
        _run(tmp_path, monkeypatch, algorithm="ridge")
