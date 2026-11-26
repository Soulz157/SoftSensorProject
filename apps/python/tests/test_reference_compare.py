"""MODEL-IMPORT-010. The rows on which an uploaded new version and the version
it would replace can both be scored, built from the upload's reference rows.

Runs the real recipe replay (`apply_features`) on a fake store: the current
version's inputs are rebuilt from the same raw rows, joined on time with the
upload's scored rows, and only rows where every current input is Good stay.
"""

from __future__ import annotations

import pandas as pd
import pytest

from schemas.preprocess import ReferenceCompareRequest
from services import inference_window_service as svc

SOURCE = "drafts/d1/artifacts/a1/data_bronze.parquet"
PREDS = "drafts/d1/runs/r1/predictions.parquet"
T = pd.date_range("2026-10-01 08:00", periods=4, freq="h")


class FakeStore:
    def __init__(self, spec=None):
        self.spec = spec if spec is not None else {"features": []}

    def get_json(self, key):
        return self.spec

    def get_frame(self, key):
        if key == SOURCE:
            return pd.DataFrame(
                {
                    "timestamp": T,
                    "A": [1.0, 2.0, 0.0, 4.0],
                    "A__status": pd.array([0, 0, 1, 0], dtype="int8"),
                    "LAB": [10.0, 20.0, 30.0, 40.0],
                    "LAB__status": pd.array([0, 0, 0, 0], dtype="int8"),
                }
            )
        if key == PREDS:
            # The upload scored rows 0, 1, 2 (row 3 had no lab value for it).
            return pd.DataFrame(
                {"timestamp": T[:3], "y_true": [10.0, 20.0, 30.0], "y_pred": [11.0, 19.0, 33.0]}
            )
        raise KeyError(key)

    def put_frame(self, *a, **k):
        raise AssertionError("must not write")


def request(**over):
    base = dict(
        source_key=SOURCE,
        predictions_key=PREDS,
        feature_spec_key="spec.json",
        feature_columns=["A"],
    )
    base.update(over)
    return ReferenceCompareRequest(**base)


def test_keeps_only_rows_both_models_can_score() -> None:
    out = svc.reference_compare_frame(FakeStore(), request())
    # Row 2: A is Bad for the current version. Row 3: the upload never scored it.
    assert [r["y_true"] for r in out["rows"]] == [10.0, 20.0]
    assert out["rows"][0] == {
        "timestamp": "2026-10-01T01:00:00.000Z",
        "y_true": 10.0,
        "y_pred_upload": 11.0,
        "features": {"A": 1.0},
    }
    assert out["upload_rows"] == 3
    assert out["skipped_rows"] == 1


def test_names_inputs_the_reference_does_not_carry() -> None:
    with pytest.raises(ValueError, match="B"):
        svc.reference_compare_frame(FakeStore(), request(feature_columns=["A", "B"]))


def test_refuses_keys_that_are_not_an_artifact_and_a_run_output() -> None:
    with pytest.raises(ValueError, match="committed artifact"):
        svc.reference_compare_frame(FakeStore(), request(source_key="elsewhere/x.parquet"))
    with pytest.raises(ValueError, match="training-run"):
        svc.reference_compare_frame(FakeStore(), request(predictions_key="x/y.parquet"))
