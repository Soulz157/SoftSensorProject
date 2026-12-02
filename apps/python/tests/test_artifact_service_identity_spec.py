"""MODEL-IMPORT-002. The empty-recipe feature spec written beside a RAW
artifact, so an imported model's dataset can be scored like any other.
"""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from schemas.preprocess import IdentityFeatureSpecRequest
from services import artifact_service
from services.validation_service import check_feature_consistency

DRAFT_BRONZE_KEY = "drafts/dd-1/artifacts/a-1/data_bronze.parquet"


def _raw_frame(n: int = 200) -> pd.DataFrame:
    rng = np.random.default_rng(3)
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2026-01-01", periods=n, freq="h"),
            "FI101.PV": rng.normal(50, 5, n),
            "TI205.PV": rng.normal(120, 10, n),
            "U101FBP.lab": rng.normal(30, 1, n),
        }
    )
    for tag in ("FI101.PV", "TI205.PV", "U101FBP.lab"):
        frame[f"{tag}__status"] = 0
    return frame


class _SidecarStore:
    def __init__(self, frame: pd.DataFrame | None = None) -> None:
        self.written: dict[str, object] = {}
        self._frame = _raw_frame() if frame is None else frame

    def get_frame(self, key: str) -> pd.DataFrame:
        return self._frame

    def put_json(self, key: str, document: object, *, overwrite: bool = True) -> int:
        self.written[key] = document
        return 1


def _write_with(frame: pd.DataFrame, key: str = DRAFT_BRONZE_KEY, target: str = "U101FBP.lab"):
    store = _SidecarStore(frame)
    result = artifact_service.write_identity_feature_spec(
        store, SimpleNamespace(source_key=key, target_y=target)
    )
    return store, result


def _write(key: str = DRAFT_BRONZE_KEY, target: str | None = "U101FBP.lab"):
    store = _SidecarStore()
    result = artifact_service.write_identity_feature_spec(
        store, SimpleNamespace(source_key=key, target_y=target)
    )
    return store, result


def test_writes_a_spec_that_says_nothing_was_done_to_the_frame() -> None:
    store, result = _write()

    assert result["feature_spec_key"] == "drafts/dd-1/artifacts/a-1/feature_spec.json"
    spec = store.written[result["feature_spec_key"]]
    assert spec["features"] == []
    assert spec["scaling"] == []
    assert spec["scalingParams"] == {}
    assert spec["selectedColumns"] is None
    assert spec["target_y"] == "U101FBP.lab"
    assert spec["target_scaled"] is False
    assert result["feature_hash"] == spec["featureHash"]


def test_the_empty_spec_is_consistent_with_any_raw_frame() -> None:
    # `feature_consistency` is a BLOCKING check: it must not fail a frame just
    # because a spec now exists.
    store, result = _write()
    spec = store.written[result["feature_spec_key"]]
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2026-01-01", periods=3, freq="h"),
            "FI101.PV": [1.0, 2.0, 3.0],
            "FI101.PV__status": [0, 0, 0],
        }
    )
    outcome = check_feature_consistency(frame, spec)
    assert outcome.passed and not outcome.skipped


def test_freezes_a_raw_unit_drift_reference_for_the_inputs_only() -> None:
    store, result = _write()
    spec = store.written[result["feature_spec_key"]]

    # One reference per INPUT tag; the target is graded separately.
    assert set(spec["psiRefEdges"]) == {"FI101.PV", "TI205.PV"}
    assert set(spec["psiRefCounts"]) == {"FI101.PV", "TI205.PV"}
    # RAW engineering units (a live payload carries raw values), not [0, 1].
    edges = spec["psiRefEdges"]["TI205.PV"]
    assert min(edges) > 50 and max(edges) > 100
    assert sum(spec["psiRefCounts"]["FI101.PV"]) == 200
    assert spec["rawInput"] is True
    # Still "nothing was done": no scaling and no features.
    assert spec["scaling"] == [] and spec["scalingParams"] == {}


def test_a_tag_with_no_good_values_gets_no_reference_rather_than_a_made_up_one() -> None:
    frame = _raw_frame()
    frame["TI205.PV__status"] = 1  # every cell Bad
    store, result = _write_with(frame)
    spec = store.written[result["feature_spec_key"]]

    assert "TI205.PV" not in spec["psiRefEdges"]
    assert "FI101.PV" in spec["psiRefEdges"]


def test_refuses_a_key_that_is_not_a_committed_artifact() -> None:
    for key in ("tmp/x.parquet", "presets/a.json", "drafts/dd-1/runs/r-1/model.joblib"):
        with pytest.raises(ValueError, match="committed artifact"):
            _write(key)


def test_request_refuses_unknown_fields() -> None:
    # The spec's content is never caller-supplied.
    with pytest.raises(ValueError):
        IdentityFeatureSpecRequest(
            source_key=DRAFT_BRONZE_KEY, target_y=None, features=[{"x": 1}]
        )
