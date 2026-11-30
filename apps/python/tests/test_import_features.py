"""MODEL-IMPORT-014. An uploaded model's engineered inputs, computed from the
raw import artifact by the platform's own recipe engine."""

from __future__ import annotations

import pandas as pd
import pytest

from schemas.preprocess import ImportFeaturesRequest
from services.artifact_service import write_import_features
from tests.test_artifact_service import RecordingStore

SOURCE = "drafts/d1/artifacts/a1/data_bronze.parquet"
TARGET = "drafts/d1/artifacts/a2/data_silver.parquet"


def _store() -> RecordingStore:
    store = RecordingStore()
    n = 30
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2026-01-01", periods=n, freq="h"),
            "A": [float(i) for i in range(n)],
            "A__status": pd.array([0] * n, dtype="int8"),
            "B": [2.0] * n,
            "B__status": pd.array([0] * n, dtype="int8"),
            "LAB": [float(i % 5) for i in range(n)],
            "LAB__status": pd.array([0] * n, dtype="int8"),
        }
    )
    store.objects[SOURCE] = frame
    return store


def _req(**over):
    base = dict(
        source_key=SOURCE,
        target_key=TARGET,
        features=[
            {"id": "f1", "kind": "lag", "tag": "A", "k": 2},
            {"id": "f2", "kind": "rolling", "tag": "A", "window": 3, "agg": "mean"},
            {"id": "f3", "kind": "arith", "tags": ["A", "B"], "op": "sub"},
        ],
        inputs=["A__lag2", "A__roll3_mean", "A__sub__B"],
        target_y="LAB",
    )
    base.update(over)
    return ImportFeaturesRequest(**base)


def test_writes_raw_plus_derived_columns_and_a_raw_input_spec_with_the_recipe() -> None:
    store = _store()
    out = write_import_features(store, _req())
    written = store.objects[TARGET]
    for col in ("A", "B", "LAB", "A__lag2", "A__roll3_mean", "A__sub__B"):
        assert col in written.columns
    assert written["A__lag2"].iloc[5] == 3.0
    assert written["A__sub__B"].iloc[5] == 3.0
    spec = next(v for k, v in store.documents.items() if k.endswith("feature_spec.json"))
    assert spec["rawInput"] is True
    assert [f["kind"] for f in spec["features"]] == ["lag", "rolling", "arith"]
    assert set(spec["psiRefEdges"]) == {"A__lag2", "A__roll3_mean", "A__sub__B"}
    assert out["feature_spec_key"].endswith("feature_spec.json")


def test_refuses_an_input_nothing_produces() -> None:
    with pytest.raises(ValueError, match="neither read from PI nor produced"):
        write_import_features(_store(), _req(inputs=["A__lag2", "C__lag2"]))


def test_refuses_kinds_outside_the_generated_set() -> None:
    with pytest.raises(ValueError, match="not available"):
        write_import_features(
            _store(),
            _req(features=[{"id": "x", "kind": "group", "name": "G"}], inputs=["A"]),
        )


def test_a_formula_input_is_computed_under_the_model_column_name() -> None:
    """MODEL-IMPORT-017. A "Tag Cal" input: arithmetic over base tags, named as
    the model was trained (here a description with spaces and '#'). The
    backend has already rewritten the expression to aliases."""
    store = _store()
    out = write_import_features(
        store,
        _req(
            features=[
                {
                    "id": "f1",
                    "kind": "formula",
                    "name": "Load Header#1 (A x B)",
                    "expr": "( c0 * c1 ) / ( c1 + 2 )",
                    "vars": {"c0": "A", "c1": "B"},
                }
            ],
            inputs=["A", "Load Header#1 (A x B)"],
        ),
    )
    written = store.objects[TARGET]
    assert written["Load Header#1 (A x B)"].iloc[5] == pytest.approx(5 * 2 / 4)
    spec = next(v for k, v in store.documents.items() if k.endswith("feature_spec.json"))
    assert spec["features"][0]["kind"] == "formula"
    assert "Load Header#1 (A x B)" in spec["psiRefEdges"]
    assert out["feature_spec_key"].endswith("feature_spec.json")


def test_a_formula_outside_the_grammar_is_refused() -> None:
    with pytest.raises(Exception, match="not supported|unsupported"):
        write_import_features(
            _store(),
            _req(
                features=[{"id": "f1", "kind": "formula", "name": "X", "expr": "c0 ^ 2", "vars": {"c0": "A"}}],
                inputs=["X"],
            ),
        )


def test_output_names_the_column_as_the_uploaded_model_expects() -> None:
    """MODEL-IMPORT-015. The model was trained on its own names."""
    store = _store()
    write_import_features(
        store,
        _req(
            features=[
                {"id": "f1", "kind": "lag", "tag": "A", "k": 2, "output": "A_lag2h"},
                {"id": "f2", "kind": "delta", "tag": "A", "output": "A_diff"},
                {"id": "f3", "kind": "arith", "tags": ["A", "B"], "op": "sub", "output": "A_minus_B"},
            ],
            inputs=["A", "A_lag2h", "A_diff", "A_minus_B"],
        ),
    )
    written = store.objects[TARGET]
    assert written["A_lag2h"].iloc[5] == 3.0
    assert written["A_diff"].iloc[5] == 1.0
    assert written["A_minus_B"].iloc[5] == 3.0
    assert "A__lag2" not in written.columns


def test_a_stated_range_replaces_the_reference_edges() -> None:
    """MODEL-IMPORT-016. The model's own operating range, not the reference
    period's, is what live values are graded against."""
    store = _store()
    write_import_features(
        store,
        _req(
            inputs=["A__lag2", "A__roll3_mean", "A__sub__B"],
            ranges={"A__lag2": {"min": -100, "max": 500}, "A": {"min": 0, "max": 40}},
        ),
    )
    spec = next(v for k, v in store.documents.items() if k.endswith("feature_spec.json"))
    lag = spec["psiRefEdges"]["A__lag2"]
    assert lag[0] == -100 and lag[-1] == 500
    # A base tag named in the ranges is graded as well.
    assert spec["psiRefEdges"]["A"][0] == 0 and spec["psiRefEdges"]["A"][-1] == 40
    # Every reference value inside the range is still counted.
    assert sum(spec["psiRefCounts"]["A"]) == 30


def test_a_range_with_max_below_min_is_refused() -> None:
    with pytest.raises(ValueError):
        _req(ranges={"A": {"min": 5, "max": 1}})


def test_a_lag_and_rolling_mean_of_a_formula_column() -> None:
    """MODEL-IMPORT-018. The base of an engineered input can itself be a
    calculated tag ("Total gas feed flow" behind "Total gas feed flow_rmean24h"):
    the formula runs first and the later steps read its column."""
    store = _store()
    write_import_features(
        store,
        _req(
            features=[
                {"id": "f1", "kind": "formula", "name": "Total flow", "expr": "c0 + c1", "vars": {"c0": "A", "c1": "B"}},
                {"id": "f2", "kind": "rolling", "tag": "Total flow", "window": 3, "agg": "mean", "output": "Total flow_rmean3h"},
                {"id": "f3", "kind": "lag", "tag": "Total flow", "k": 2, "output": "Total flow_lag2h"},
            ],
            inputs=["A", "Total flow_rmean3h", "Total flow_lag2h"],
        ),
    )
    written = store.objects[TARGET]
    # A = i, B = 2: Total flow = i + 2.
    assert written["Total flow_lag2h"].iloc[5] == 5.0
    assert written["Total flow_rmean3h"].iloc[5] == pytest.approx((5 + 6 + 7) / 3)
