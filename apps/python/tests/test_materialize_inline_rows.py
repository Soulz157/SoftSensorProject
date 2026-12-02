"""MODEL-IMPORT-007. `materialize` from rows the caller already holds.

An uploaded model's reference JSON carries its own evaluation rows, so the raw
artifact is written from them instead of fetched. Same output contract as the
PI, SQL and CSV branches: the canonical value + status frame, a Bad hole for a
missing (or non-numeric) cell, never a dropped row.
"""

from __future__ import annotations

import pandas as pd
import pytest

from schemas.preprocess import INLINE_ROWS_MAX, MaterializeRequest
from services.artifact_service import materialize
from tests.test_artifact_service import RecordingStore


def _run(rows, tags=("TI-101", "LAB-1")):
    store = RecordingStore()
    out = materialize(
        store,
        MaterializeRequest(
            target_key="ds-1/v1.parquet",
            rows={"tags": list(tags), "rows": rows},
        ),
    )
    return store, out


def test_writes_the_rows_as_the_canonical_frame() -> None:
    store, out = _run(
        [
            {"timestamp": "2026-01-01T01:00:00", "TI-101": 2, "LAB-1": None},
            {"timestamp": "2026-01-01T00:00:00", "TI-101": 1.5, "LAB-1": 7.25},
        ]
    )
    written = store.objects["ds-1/v1.parquet"]
    # Sorted by time, whatever order the file listed them in.
    assert written["timestamp"].tolist() == [
        pd.Timestamp("2026-01-01 00:00:00"),
        pd.Timestamp("2026-01-01 01:00:00"),
    ]
    assert written["TI-101"].tolist() == [1.5, 2.0]
    # A null lab value is a Bad hole, so the row is kept but never scored.
    assert written["LAB-1__status"].tolist() == [0, 1]
    assert out["row_count"] == 2


def test_an_aware_timestamp_is_stored_as_bangkok_wall_clock() -> None:
    store, _ = _run(
        [{"timestamp": "2026-01-01T00:00:00Z", "TI-101": 1, "LAB-1": 2}]
    )
    written = store.objects["ds-1/v1.parquet"]
    assert written["timestamp"].tolist() == [pd.Timestamp("2026-01-01 07:00:00")]


def test_inline_rows_count_as_the_one_source() -> None:
    with pytest.raises(ValueError, match="exactly one"):
        MaterializeRequest(
            target_key="ds-1/v1.parquet",
            rows={"tags": ["TI-101"], "rows": [{"timestamp": "2026-01-01"}]},
            sql={
                "query": {
                    "credentials": {
                        "driver": "postgres",
                        "host": "db.example",
                        "port": 5432,
                        "database": "d",
                        "user": "synthetic",
                        "password": "synthetic",
                    },
                    "table": "readings",
                },
                "timestamp_column": "ts",
            },
        )


def test_too_many_rows_are_refused() -> None:
    with pytest.raises(ValueError):
        MaterializeRequest(
            target_key="ds-1/v1.parquet",
            rows={
                "tags": ["TI-101"],
                "rows": [{"timestamp": "2026-01-01"}] * (INLINE_ROWS_MAX + 1),
            },
        )
