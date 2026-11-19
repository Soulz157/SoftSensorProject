"""Pins the CSV -> canonical frame aggregation (CSV-B3).

The lakehouse holds a whole frame in memory at every stage, so a CSV source is
turned into a frame by averaging into fixed time buckets (the way a PI summary
does), never into raw rows. These tests pin the parts that make that safe:

* the result is the canonical value + status frame, regular in time;
* a bucket with no finite value is a Bad hole, never a dropped row or a NaN;
* the file order does not matter and duplicate times are averaged, so the file
  needs no pre-sorting;
* a result too large for the pipeline is refused by name, with the way out.
"""

from __future__ import annotations

import io
from contextlib import contextmanager

import pandas as pd
import pytest

from intergrations.object_store import ObjectStoreError
from services.csv_source_service import CsvBronzeSpec, aggregate_to_frame

KEY = "csv-sources/src-1/up-1/data.csv"


class Store:
    def __init__(self, text: str) -> None:
        self.data = text.encode("utf-8")

    @contextmanager
    def open_binary_stream(self, key, *, chunk_bytes=8 * 1024 * 1024):
        if key != KEY:
            raise ObjectStoreError(f"Could not read '{key}': NoSuchKey")
        yield io.BytesIO(self.data)

    def __getattr__(self, name: str):
        raise AssertionError(f"aggregation called {name!r} on the object store")


def spec(**over) -> CsvBronzeSpec:
    base = dict(
        object_key=KEY,
        columns=["TI-101"],
        timestamp_column="timestamp",
        start_time=None,
        end_time=None,
        interval="1h",
    )
    return CsvBronzeSpec(**{**base, **over})


def frame(text: str, **over) -> pd.DataFrame:
    return aggregate_to_frame(Store(text), spec(**over))


class TestAggregate:
    def test_averages_each_bucket_and_marks_good(self):
        out = frame(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 00:50:00,3\n"
            "2026-01-01 01:30:00,10\n"
        )
        assert list(out.columns) == ["timestamp", "TI-101", "TI-101__status"]
        assert out["timestamp"].tolist() == [
            pd.Timestamp("2026-01-01 00:00"),
            pd.Timestamp("2026-01-01 01:00"),
        ]
        assert out["TI-101"].tolist() == [2.0, 10.0]
        assert out["TI-101__status"].tolist() == [0, 0]
        assert str(out["TI-101__status"].dtype) == "int8"

    def test_empty_bucket_between_data_is_a_bad_hole_not_a_missing_row(self):
        out = frame(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 03:10:00,5\n"
        )
        assert out["timestamp"].tolist() == [
            pd.Timestamp("2026-01-01 00:00"),
            pd.Timestamp("2026-01-01 01:00"),
            pd.Timestamp("2026-01-01 02:00"),
            pd.Timestamp("2026-01-01 03:00"),
        ]
        assert out["TI-101"].tolist() == [1.0, 0.0, 0.0, 5.0]
        assert out["TI-101__status"].tolist() == [0, 1, 1, 0]

    def test_unreadable_cell_is_ignored_and_an_all_unreadable_bucket_is_bad(self):
        out = frame(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,abc\n"
            "2026-01-01 00:20:00,\n"
            "2026-01-01 01:10:00,4\n"
            "2026-01-01 01:20:00,nan\n"
        )
        assert out["TI-101"].tolist() == [0.0, 4.0]
        assert out["TI-101__status"].tolist() == [1, 0]
        assert not out["TI-101"].isna().any()

    def test_a_tag_with_no_value_in_a_bucket_is_bad_for_that_tag_only(self):
        out = frame(
            "timestamp,TI-101,FI-102\n"
            "2026-01-01 00:10:00,1,\n"
            "2026-01-01 00:20:00,3,7\n"
            "2026-01-01 01:10:00,,9\n",
            columns=["TI-101", "FI-102"],
        )
        assert out["TI-101"].tolist() == [2.0, 0.0]
        assert out["TI-101__status"].tolist() == [0, 1]
        assert out["FI-102"].tolist() == [7.0, 9.0]
        assert out["FI-102__status"].tolist() == [0, 0]

    def test_file_order_and_duplicate_times_do_not_matter(self):
        shuffled = frame(
            "timestamp,TI-101\n"
            "2026-01-01 01:30:00,10\n"
            "2026-01-01 00:50:00,3\n"
            "2026-01-01 00:50:00,5\n"
            "2026-01-01 00:10:00,1\n"
        )
        assert shuffled["timestamp"].is_monotonic_increasing
        assert shuffled["TI-101"].tolist() == [3.0, 10.0]

    def test_range_filters_before_averaging(self):
        out = frame(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,100\n"
            "2026-01-01 01:10:00,2\n"
            "2026-01-01 02:10:00,4\n"
            "2026-01-01 03:10:00,100\n",
            start_time="2026-01-01 01:00:00",
            end_time="2026-01-01 02:59:59",
        )
        assert out["TI-101"].tolist() == [2.0, 4.0]

    def test_rows_with_unreadable_time_are_dropped_not_bucketed(self):
        out = frame(
            "timestamp,TI-101\n"
            "not a time,999\n"
            "2026-01-01 00:10:00,1\n"
        )
        assert out["TI-101"].tolist() == [1.0]

    def test_a_zoned_time_is_converted_to_bangkok_wall_clock(self):
        out = frame("timestamp,TI-101\n2026-01-01T00:10:00Z,1\n")
        assert out["timestamp"].tolist() == [pd.Timestamp("2026-01-01 07:00")]

    def test_columns_keep_the_requested_order(self):
        out = frame(
            "timestamp,A,B\n2026-01-01 00:10:00,1,2\n",
            columns=["B", "A"],
        )
        assert list(out.columns) == ["timestamp", "B", "B__status", "A", "A__status"]

    def test_chunk_boundaries_do_not_split_a_bucket(self, monkeypatch):
        import services.csv_source_service as svc

        monkeypatch.setattr(svc, "_MIN_CHUNK_ROWS", 1)
        monkeypatch.setattr(svc, "_MAX_CHUNK_ROWS", 2)
        rows = "".join(f"2026-01-01 00:{m:02d}:00,{m}\n" for m in range(10))
        out = frame("timestamp,TI-101\n" + rows, interval="1h")
        assert out["TI-101"].tolist() == [4.5]


class TestRefusals:
    def test_a_file_without_a_time_column_cannot_be_bucketed(self):
        with pytest.raises(ValueError, match="time column"):
            frame("timestamp,TI-101\n2026-01-01 00:10:00,1\n", timestamp_column=None)

    def test_unknown_tag_unknown_time_column_and_bad_interval(self):
        text = "timestamp,TI-101\n2026-01-01 00:10:00,1\n"
        with pytest.raises(ValueError, match="not in the file"):
            frame(text, columns=["NOPE"])
        with pytest.raises(ValueError, match="time column 'when'"):
            frame(text, timestamp_column="when")
        with pytest.raises(ValueError, match="Invalid interval"):
            frame(text, interval="soon")

    def test_no_tags_chosen(self):
        with pytest.raises(ValueError, match="at least one tag"):
            frame("timestamp,TI-101\n2026-01-01 00:10:00,1\n", columns=[])

    def test_nothing_in_the_range_is_refused_not_written_empty(self):
        with pytest.raises(ValueError, match="No readable rows"):
            frame(
                "timestamp,TI-101\n2026-01-01 00:10:00,1\n",
                start_time="2027-01-01 00:00:00",
            )

    def test_end_before_start(self):
        with pytest.raises(ValueError, match="end_time"):
            frame(
                "timestamp,TI-101\n2026-01-01 00:10:00,1\n",
                start_time="2026-02-01 00:00:00",
                end_time="2026-01-01 00:00:00",
            )

    def test_too_many_buckets_names_the_way_out(self, monkeypatch):
        import services.csv_source_service as svc

        monkeypatch.setattr(svc, "MAX_BRONZE_ROWS", 3)
        text = (
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 09:10:00,1\n"
        )
        with pytest.raises(ValueError) as err:
            frame(text, interval="1h")
        message = str(err.value)
        assert "10 rows" in message and "3" in message
        assert "longer interval" in message

    def test_too_many_cells_for_a_wide_selection(self, monkeypatch):
        import services.csv_source_service as svc

        monkeypatch.setattr(svc, "MAX_BRONZE_CELLS", 3)
        with pytest.raises(ValueError, match="longer interval"):
            frame(
                "timestamp,A,B\n"
                "2026-01-01 00:10:00,1,2\n"
                "2026-01-01 02:10:00,1,2\n",
                columns=["A", "B"],
            )

    def test_a_key_that_is_not_a_stored_csv_is_refused(self):
        with pytest.raises(ValueError):
            frame(
                "timestamp,TI-101\n2026-01-01 00:10:00,1\n",
                object_key="datasets/ds-1/v1.parquet",
            )


class TestMaterialize:
    """The CSV branch of `materialize`: same output contract as PI and SQL."""

    @staticmethod
    def run(text: str, **csv_over):
        from schemas.preprocess import MaterializeRequest
        from services.artifact_service import materialize
        from tests.test_artifact_service import RecordingStore as ArtifactStore

        class CsvAwareStore(ArtifactStore):
            @contextmanager
            def open_binary_stream(self, key, *, chunk_bytes=8 * 1024 * 1024):
                yield io.BytesIO(text.encode("utf-8"))

        store = CsvAwareStore()
        csv = {
            "object_key": KEY,
            "tags": ["TI-101"],
            "timestamp_column": "timestamp",
            "interval": "1h",
            **csv_over,
        }
        out = materialize(
            store, MaterializeRequest(target_key="ds-1/v1.parquet", csv=csv)
        )
        return store, out

    def test_writes_the_bronze_frame_and_reports_its_rows(self):
        store, out = self.run(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 00:50:00,3\n"
            "2026-01-01 02:30:00,10\n"
        )
        written = store.objects["ds-1/v1.parquet"]
        assert written["TI-101"].tolist() == [2.0, 0.0, 10.0]
        assert written["TI-101__status"].tolist() == [0, 1, 0]
        assert out["row_count"] == 3
        assert "ds-1/column_stats.json" in store.documents or any(
            k.endswith("column_stats.json") for k in store.documents
        )

    def test_a_too_fine_interval_is_a_value_error_the_router_maps_to_422(self, monkeypatch):
        import services.csv_source_service as svc

        monkeypatch.setattr(svc, "MAX_BRONZE_ROWS", 2)
        with pytest.raises(ValueError, match="longer interval"):
            self.run(
                "timestamp,TI-101\n"
                "2026-01-01 00:10:00,1\n"
                "2026-01-01 05:10:00,1\n"
            )

    def test_request_needs_exactly_one_source(self):
        from schemas.preprocess import MaterializeRequest

        csv = {
            "object_key": KEY,
            "tags": ["TI-101"],
            "timestamp_column": "timestamp",
        }
        with pytest.raises(ValueError, match="exactly one"):
            MaterializeRequest(target_key="ds-1/v1.parquet")
        with pytest.raises(ValueError, match="exactly one"):
            MaterializeRequest(
                target_key="ds-1/v1.parquet",
                csv=csv,
                sql={
                    "query": {
                        "credentials": {
                            "driver": "postgres",
                            "host": "db.example",
                            "port": 5432,
                            "database": "d",
                            "user": "u",
                            "password": "p",
                        },
                        "table": "t",
                    },
                    "timestamp_column": "ts",
                },
            )


class TestRowsWithInterval:
    """`read_rows(interval=...)`: the browser sees the frame BRONZE is built from."""

    @staticmethod
    def rows(text: str, **over):
        from services.csv_source_service import CsvRowsSpec, read_rows

        base = dict(
            object_key=KEY,
            columns=["TI-101"],
            timestamp_column="timestamp",
            start_time=None,
            end_time=None,
            limit=1000,
            interval="1h",
        )
        return read_rows(Store(text), CsvRowsSpec(**{**base, **over}))

    def test_returns_bucket_rows_with_null_for_a_bad_hole(self):
        out = self.rows(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 00:50:00,3\n"
            "2026-01-01 02:30:00,10\n"
        )
        assert out["rows"] == [
            ["2026-01-01T00:00:00", 2.0],
            ["2026-01-01T01:00:00", None],
            ["2026-01-01T02:00:00", 10.0],
        ]
        assert out["truncated"] is False

    def test_truncates_to_the_row_limit_and_says_so(self):
        out = self.rows(
            "timestamp,TI-101\n"
            "2026-01-01 00:10:00,1\n"
            "2026-01-01 05:10:00,1\n",
            limit=2,
        )
        assert len(out["rows"]) == 2
        assert out["truncated"] is True

    def test_without_an_interval_it_is_still_the_raw_read(self):
        out = self.rows(
            "timestamp,TI-101\n2026-01-01 00:10:00,1\n2026-01-01 00:50:00,3\n",
            interval=None,
        )
        assert [r[1] for r in out["rows"]] == [1.0, 3.0]


class TestMissingFile:
    """The stored file is gone (deleted out from under the source, bucket
    swapped): say what to do, not an object key."""

    class Gone:
        @contextmanager
        def open_binary_stream(self, key, *, chunk_bytes=8 * 1024 * 1024):
            from intergrations.object_store import ObjectNotFoundError

            raise ObjectNotFoundError(f"Could not read '{key}': NoSuchKey")
            yield  # pragma: no cover

    def test_aggregate_names_the_fix_and_hides_the_key(self):
        with pytest.raises(ValueError) as err:
            aggregate_to_frame(self.Gone(), spec())
        assert "file is missing" in str(err.value)
        assert "Upload" in str(err.value)
        assert "csv-sources/" not in str(err.value)

    def test_rows_read_says_the_same(self):
        from services.csv_source_service import CsvRowsSpec, read_rows

        with pytest.raises(ValueError, match="file is missing"):
            read_rows(
                self.Gone(),
                CsvRowsSpec(KEY, ["TI-101"], "timestamp", None, None, 10),
            )

    def test_other_storage_failures_are_not_called_missing(self):
        class Down:
            @contextmanager
            def open_binary_stream(self, key, *, chunk_bytes=8 * 1024 * 1024):
                raise ObjectStoreError("Could not read: AccessDenied")
                yield  # pragma: no cover

        with pytest.raises(ObjectStoreError, match="AccessDenied"):
            aggregate_to_frame(Down(), spec())
