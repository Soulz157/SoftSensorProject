"""Pins the CSV data-source upload (CSV-B1).

No MinIO. `RecordingStore` duck-types the single write the service may make and
raises on anything else, like the fake in `test_preset_service.py`: a mock would
silently satisfy a service that started reading or deleting objects.

What matters here is not that a good file works but that a bad one is refused
BEFORE anything is written, and that nothing the browser parser used to lose
silently (duplicate headers, headers over data, unreadable times) gets through.
"""

from __future__ import annotations

import hashlib
import io
from contextlib import contextmanager

import pytest

from intergrations.object_store import (
    ObjectStoreError,
    RETENTION_REFERENCED,
    class_for_key,
    csv_source_key,
    csv_source_prefix,
    is_csv_source_prefix,
)
from schemas.csv_source import CsvUploadResponse
from config import settings
from services.csv_source_service import (
    CsvRowsSpec,
    delete_stored,
    is_csv_source_scope,
    inspect_and_store,
    read_rows,
    spec_from_bytes,
)

PREFIX = "csv-sources/src-1/up-1/"
GOOD = (
    "timestamp,TI-101,FI-102\n"
    "2026-01-01 00:00:00,1.5,10\n"
    "2026-01-01 01:00:00,2.5,11\n"
    "2026-01-01 02:00:00,3.5,12\n"
)


class RecordingStore:
    """Duck-types the two things the service may do with the object store."""

    def __init__(self, objects: dict[str, bytes] | None = None) -> None:
        self.objects: dict[str, bytes] = dict(objects or {})
        self.upload_lengths: dict[str, int] = {}

    def put_object_stream(self, key, stream, length, *, content_type="application/octet-stream", tags=None):
        # Read the way the real backends do: in blocks, never `.read()` whole.
        blocks = []
        while block := stream.read(64 * 1024):
            blocks.append(block)
        data = b"".join(blocks)
        assert len(data) == length, "the declared length must match what streams"
        self.objects[key] = data
        self.upload_lengths[key] = length

    def delete_prefix(self, prefix):
        gone = [k for k in self.objects if k.startswith(prefix)]
        for k in gone:
            del self.objects[k]
        return len(gone)

    @contextmanager
    def open_binary_stream(self, key, *, chunk_bytes=8 * 1024 * 1024):
        if key not in self.objects:
            raise ObjectStoreError(f"Could not read '{key}': NoSuchKey")
        yield io.BytesIO(self.objects[key])

    def __getattr__(self, name: str):
        raise AssertionError(
            f"csv service called {name!r} on the object store. It may only "
            "put_object_stream, open_binary_stream and delete_prefix."
        )


def upload(text: str | bytes, *, prefix: str = PREFIX, time_column: str | None = None):
    store = RecordingStore()
    content = text if isinstance(text, bytes) else text.encode("utf-8")
    result = inspect_and_store(
        store, spec_from_bytes(content, "readings.csv", prefix, time_column)
    )
    return store, result


class TestKeys:
    def test_prefix_and_key_shape(self):
        prefix = csv_source_prefix("src-1", "up-1")
        assert prefix == PREFIX
        assert csv_source_key(prefix) == "csv-sources/src-1/up-1/data.csv"

    def test_only_a_clean_two_segment_prefix_is_accepted(self):
        assert is_csv_source_prefix(PREFIX)
        for bad in (
            "csv-sources/",
            "csv-sources/src-1/",
            "csv-sources/src-1/up-1",  # no trailing slash: could match a sibling
            "csv-sources/src-1/up-1/extra/",
            "csv-sources/../up-1/",
            "csv-sources/src-1/../",
            "csv-sources//up-1/",
            "feature-presets/src-1/up-1/",
            "datasets/csv-sources/src-1/up-1/",
        ):
            assert not is_csv_source_prefix(bad), bad

    def test_a_csv_file_is_referenced_not_sweepable(self):
        # A lifecycle rule must never reclaim a file a live source points at.
        assert class_for_key("csv-sources/src-1/up-1/data.csv") == RETENTION_REFERENCED


class TestGoodFile:
    def test_stores_the_bytes_under_the_prefix_and_describes_them(self):
        store, result = upload(GOOD)

        key = "csv-sources/src-1/up-1/data.csv"
        assert store.objects == {key: GOOD.encode()}
        assert result["object_key"] == key
        assert result["checksum"] == hashlib.sha256(GOOD.encode()).hexdigest()
        assert result["size_bytes"] == len(GOOD.encode())
        assert result["columns"] == ["TI-101", "FI-102"]
        assert result["timestamp_column"] == "timestamp"
        assert result["row_count"] == 3
        assert result["from_time"] == "2026-01-01T00:00:00"
        assert result["to_time"] == "2026-01-01T02:00:00"
        assert result["numeric_columns"] == ["TI-101", "FI-102"]
        assert result["non_numeric_columns"] == []
        assert result["warnings"] == []

    def test_response_matches_the_wire_schema(self):
        _, result = upload(GOOD)
        CsvUploadResponse.model_validate(result)

    def test_a_bom_and_crlf_are_read_like_any_other_file(self):
        _, result = upload(("﻿" + GOOD.replace("\n", "\r\n")).encode("utf-8"))
        assert result["columns"] == ["TI-101", "FI-102"]
        assert result["row_count"] == 3

    def test_a_quoted_header_and_values_with_commas_survive(self):
        text = 'timestamp,"TI-101, top"\n2026-01-01 00:00:00,"1.5"\n'
        _, result = upload(text)
        assert result["columns"] == ["TI-101, top"]
        assert result["numeric_columns"] == ["TI-101, top"]

    def test_a_trailing_comma_over_an_empty_column_is_dropped(self):
        text = "timestamp,TI-101,\n2026-01-01 00:00:00,1.5,\n"
        _, result = upload(text)
        assert result["columns"] == ["TI-101"]

    def test_the_time_column_can_be_chosen(self):
        text = "TI-101,logged,created_date\n1,2026-01-01 00:00:00,2020-01-01\n"
        _, detected = upload(text)
        assert detected["timestamp_column"] == "created_date"
        _, chosen = upload(text, time_column="logged")
        assert chosen["timestamp_column"] == "logged"
        assert chosen["from_time"] == "2026-01-01T00:00:00"
        assert "created_date" in chosen["columns"]

    def test_a_time_with_an_offset_becomes_bangkok_wall_clock(self):
        text = "timestamp,TI-101\n2026-01-01T00:00:00Z,1\n2026-01-01T00:00:00+07:00,2\n"
        _, result = upload(text)
        assert result["from_time"] == "2026-01-01T00:00:00"  # the +07:00 row
        assert result["to_time"] == "2026-01-01T07:00:00"  # the Z row, in Bangkok

    def test_a_file_with_no_time_column_is_kept_with_a_warning(self):
        _, result = upload("TI-101,FI-102\n1,2\n3,4\n")
        assert result["timestamp_column"] is None
        assert result["from_time"] is None
        assert result["columns"] == ["TI-101", "FI-102"]
        assert any("No time column" in w for w in result["warnings"])

    def test_unreadable_times_are_counted_not_hidden(self):
        text = "timestamp,TI-101\n2026-01-01 00:00:00,1\nnot a time,2\n,3\n"
        _, result = upload(text)
        assert result["row_count"] == 3
        assert any("2 of 3 rows" in w for w in result["warnings"])

    def test_a_non_numeric_column_is_listed_and_warned(self):
        text = "timestamp,TI-101,note\n2026-01-01 00:00:00,1,ok\n"
        _, result = upload(text)
        assert result["numeric_columns"] == ["TI-101"]
        assert result["non_numeric_columns"] == ["note"]
        assert any("note" in w for w in result["warnings"])


class TestRefusals:
    @pytest.mark.parametrize(
        ("text", "message"),
        [
            (b"", "empty"),
            ("timestamp,TI-101\n", "no data rows"),
            ("timestamp,TI-101\n\n\n", "no data rows"),
            ("timestamp,TI-101,TI-101\n2026-01-01 00:00:00,1,2\n", "more than once"),
            ("timestamp,,TI-101\n2026-01-01 00:00:00,5,1\n", "no name"),
            ("timestamp\n2026-01-01 00:00:00\n", "no data columns"),
            ("timestamp,note\n2026-01-01 00:00:00,hello\n", "holds numbers"),
            (b"timestamp,TI-101\n2026-01-01,\xff\xfe\n", "UTF-8"),
        ],
    )
    def test_refused_with_a_reason_and_nothing_written(self, text, message):
        store = RecordingStore()
        content = text if isinstance(text, bytes) else text.encode()
        with pytest.raises(ValueError, match=message):
            inspect_and_store(store, spec_from_bytes(content, "x.csv", PREFIX))
        assert store.objects == {}

    def test_an_unknown_requested_time_column(self):
        with pytest.raises(ValueError, match="is not in the file"):
            upload(GOOD, time_column="nope")

    def test_a_requested_time_column_that_holds_no_dates(self):
        with pytest.raises(ValueError, match="could be read as a date"):
            upload(GOOD, time_column="FI-102")

    def test_a_file_over_the_limit_is_refused_before_it_is_parsed(self, monkeypatch):
        monkeypatch.setattr(settings, "CSV_MAX_UPLOAD_BYTES", 2 * 1024 * 1024)
        store = RecordingStore()
        too_big = b"a" * (2 * 1024 * 1024 + 1)  # not even CSV: the size check is first
        with pytest.raises(ValueError, match="over 2 MB"):
            inspect_and_store(store, spec_from_bytes(too_big, "x.csv", PREFIX))
        assert store.objects == {}

    def test_the_limit_is_ten_gigabytes_unless_configured(self):
        assert settings.CSV_MAX_UPLOAD_BYTES == 10 * 1024**3

    @pytest.mark.parametrize(
        "prefix",
        ["csv-sources/src-1/", "csv-sources/../x/", "datasets/src-1/up-1/", "csv-sources/a/b"],
    )
    def test_a_prefix_outside_the_csv_root(self, prefix):
        store = RecordingStore()
        with pytest.raises(ValueError, match="key_prefix"):
            inspect_and_store(store, spec_from_bytes(GOOD.encode(), "x.csv", prefix))
        assert store.objects == {}

    def test_a_row_with_extra_fields_is_refused_and_named(self):
        # pandas would drop the extra values (or shift the columns) without an
        # error; the file must not load with data missing.
        with pytest.raises(ValueError, match=r"Line 3 has 4 fields but the header has 2"):
            upload("timestamp,TI-101\n2026-01-01 00:00:00,1\n2026-01-01 01:00:00,1,2,3\n")

    def test_a_short_row_reads_the_missing_value_as_blank(self):
        _, result = upload("timestamp,TI-101,FI-102\n2026-01-01 00:00:00,1\n2026-01-01 01:00:00,2,3\n")
        assert result["row_count"] == 2
        assert result["numeric_columns"] == ["TI-101", "FI-102"]


# ── the HTTP route ───────────────────────────────────────────────────────────


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient

    from dependencies import get_object_store
    from main import app

    store = RecordingStore()
    app.dependency_overrides[get_object_store] = lambda: store
    try:
        yield TestClient(app), store
    finally:
        app.dependency_overrides.pop(get_object_store, None)


def post(http, content=GOOD.encode(), prefix=PREFIX, **data):
    return http.post(
        "/v1/data-sources/csv/upload",
        files={"file": ("readings.csv", content, "text/csv")},
        data={"key_prefix": prefix, **data},
    )


class TestRoute:
    def test_a_good_upload_is_stored_and_described(self, client):
        http, store = client

        response = post(http)

        assert response.status_code == 200
        body = response.json()
        assert body["object_key"] == "csv-sources/src-1/up-1/data.csv"
        assert body["columns"] == ["TI-101", "FI-102"]
        assert body["row_count"] == 3
        assert list(store.objects) == ["csv-sources/src-1/up-1/data.csv"]

    def test_a_chosen_time_column_is_used(self, client):
        http, _ = client
        text = "TI-101,logged,created_date\n1,2026-01-01 00:00:00,2020-01-01\n"

        response = post(http, text.encode(), timestamp_column="logged")

        assert response.json()["timestamp_column"] == "logged"

    def test_a_bad_file_is_422_with_the_reason_and_writes_nothing(self, client):
        http, store = client

        response = post(http, b"timestamp,TI-101\n")

        assert response.status_code == 422
        assert "no data rows" in response.json()["detail"]
        assert store.objects == {}

    def test_a_prefix_outside_the_csv_root_is_422(self, client):
        http, store = client

        response = post(http, prefix="feature-presets/src-1/up-1/")

        assert response.status_code == 422
        assert store.objects == {}

    def test_an_oversized_body_is_refused_not_stored(self, client, monkeypatch):
        http, store = client
        monkeypatch.setattr(settings, "CSV_MAX_UPLOAD_BYTES", 1024 * 1024)

        response = post(http, b"a" * (1024 * 1024 + 5))

        assert response.status_code == 422
        assert "over 1 MB" in response.json()["detail"]
        assert store.objects == {}


# ── slices (CSV-B2) ──────────────────────────────────────────────────────────

KEY = "csv-sources/src-1/up-1/data.csv"
ROWS_FILE = (
    "timestamp, TI-101 ,FI-102\n"
    "2026-01-01 00:00:00,1,10\n"
    "2026-01-01 01:00:00,2,\n"
    "2026-01-01 02:00:00,3,12\n"
    "not a time,9,9\n"
    "2026-01-02 00:00:00,4,13\n"
)


def rows_of(text: str = ROWS_FILE, **over):
    store = RecordingStore({KEY: text.encode()})
    base = dict(
        object_key=KEY,
        columns=["TI-101", "FI-102"],
        timestamp_column="timestamp",
        start_time=None,
        end_time=None,
        limit=1000,
    )
    return read_rows(store, CsvRowsSpec(**{**base, **over}))


class TestRows:
    def test_returns_the_chosen_tags_in_order_with_blanks_as_null(self):
        out = rows_of(columns=["FI-102", "TI-101"])

        assert out["columns"] == ["FI-102", "TI-101"]
        assert out["rows"][:2] == [
            ["2026-01-01T00:00:00", 10.0, 1.0],
            ["2026-01-01T01:00:00", None, 2.0],
        ]
        assert out["truncated"] is False

    def test_a_row_with_an_unreadable_time_is_left_out_and_counted(self):
        out = rows_of()

        assert [r[0] for r in out["rows"]] == [
            "2026-01-01T00:00:00",
            "2026-01-01T01:00:00",
            "2026-01-01T02:00:00",
            "2026-01-02T00:00:00",
        ]
        assert out["scanned_rows"] == 5
        assert out["skipped_unreadable_time"] == 1

    def test_a_time_range_is_inclusive_at_both_ends(self):
        out = rows_of(start_time="2026-01-01T01:00:00", end_time="2026-01-01T02:00:00")

        assert [r[0] for r in out["rows"]] == [
            "2026-01-01T01:00:00",
            "2026-01-01T02:00:00",
        ]

    def test_a_reversed_range_is_refused(self):
        with pytest.raises(ValueError, match="end_time"):
            rows_of(start_time="2026-01-02T00:00:00", end_time="2026-01-01T00:00:00")

    def test_the_row_cap_truncates_and_says_so(self):
        out = rows_of(limit=2)

        assert len(out["rows"]) == 2
        assert out["truncated"] is True
        assert out["row_limit"] == 2

    def test_exactly_the_cap_is_not_truncated(self):
        out = rows_of(limit=4)

        assert len(out["rows"]) == 4
        assert out["truncated"] is False

    def test_a_wide_read_lowers_the_cap_so_the_response_stays_bounded(self):
        out = rows_of(limit=2_000_000)

        # 3,000,000 cells / 2 tags: far above this file, so nothing is cut ...
        assert out["row_limit"] == 1_500_000
        # ... but the cap is what bounds a real, much longer file.

    def test_a_file_without_a_time_column_returns_rows_without_times(self):
        out = rows_of("TI-101\n1\n2\n", columns=["TI-101"], timestamp_column=None)

        assert out["rows"] == [[None, 1.0], [None, 2.0]]

    def test_unknown_tags_are_refused_by_name(self):
        with pytest.raises(ValueError, match="not in the file: nope"):
            rows_of(columns=["TI-101", "nope"])

    def test_an_unknown_time_column_is_refused(self):
        with pytest.raises(ValueError, match="time column 'when'"):
            rows_of(timestamp_column="when")

    def test_no_tags_is_refused(self):
        with pytest.raises(ValueError, match="at least one tag"):
            rows_of(columns=[])

    @pytest.mark.parametrize(
        "key",
        [
            "datasets/x/artifacts/y/data_gold.parquet",
            "csv-sources/src-1/up-1/other.csv",
            "csv-sources/src-1/data.csv",
            "csv-sources/../up-1/data.csv",
            "data.csv",
        ],
    )
    def test_only_a_stored_csv_source_file_can_be_read(self, key):
        store = RecordingStore({key: ROWS_FILE.encode()})
        with pytest.raises(ValueError, match="not a stored CSV source file"):
            read_rows(
                store,
                CsvRowsSpec(key, ["TI-101"], "timestamp", None, None, 10),
            )

    def test_a_missing_object_is_a_storage_error(self):
        with pytest.raises(ObjectStoreError):
            read_rows(
                RecordingStore(),
                CsvRowsSpec(KEY, ["TI-101"], "timestamp", None, None, 10),
            )


class TestRowsRoute:
    def test_a_slice_over_http(self, client):
        http, store = client
        store.objects[KEY] = ROWS_FILE.encode()

        response = http.post(
            "/v1/data-sources/csv/rows",
            json={
                "object_key": KEY,
                "columns": ["TI-101"],
                "timestamp_column": "timestamp",
                "start_time": "2026-01-01T01:00:00",
                "limit": 10,
            },
        )

        assert response.status_code == 200
        body = response.json()
        assert body["rows"][0] == ["2026-01-01T01:00:00", 2.0]
        assert body["truncated"] is False

    def test_an_unknown_tag_is_422_with_the_reason(self, client):
        http, store = client
        store.objects[KEY] = ROWS_FILE.encode()

        response = http.post(
            "/v1/data-sources/csv/rows",
            json={"object_key": KEY, "columns": ["nope"], "timestamp_column": None},
        )

        assert response.status_code == 422
        assert "nope" in response.json()["detail"]

    def test_a_key_outside_the_csv_root_is_422(self, client):
        http, store = client
        store.objects["datasets/x/data.parquet"] = b"x"

        response = http.post(
            "/v1/data-sources/csv/rows",
            json={"object_key": "datasets/x/data.parquet", "columns": ["a"]},
        )

        assert response.status_code == 422


class TestWideFirstRow:
    def test_a_first_data_row_wider_than_the_header_is_refused(self):
        # pandas would take column one as an index and shift every other column,
        # or silently drop the extra value: the file must not load with data lost.
        with pytest.raises(ValueError, match="more fields than the header"):
            upload("timestamp,TI-101\n2026-01-01 00:00:00,1,2,3\n")


# ── removal (CSV-B4) ─────────────────────────────────────────────────────────


class TestDelete:
    def test_only_a_source_or_one_of_its_uploads_is_a_deletable_scope(self):
        assert is_csv_source_scope("csv-sources/src-1/")
        assert is_csv_source_scope("csv-sources/src-1/up-1/")
        for bad in (
            "csv-sources/",  # would wipe every source's file
            "csv-sources",
            "csv-sources/src-1",  # no trailing slash: could match src-10
            "csv-sources/src-1/up-1/data.csv",
            "csv-sources/src-1/up-1/extra/",
            "csv-sources/../",
            "csv-sources/src-1/../",
            "csv-sources//",
            "datasets/src-1/",
            "feature-presets/src-1/up-1/",
            "",
        ):
            assert not is_csv_source_scope(bad), bad

    def test_deleting_a_source_removes_every_upload_and_nothing_else(self):
        store = RecordingStore(
            {
                "csv-sources/src-1/up-1/data.csv": b"a",
                "csv-sources/src-1/up-2/data.csv": b"b",
                "csv-sources/src-10/up-1/data.csv": b"c",  # a sibling that shares a prefix
                "datasets/ds-1/artifacts/a/data_gold.parquet": b"d",
            }
        )

        assert delete_stored(store, "csv-sources/src-1/") == 2
        assert sorted(store.objects) == [
            "csv-sources/src-10/up-1/data.csv",
            "datasets/ds-1/artifacts/a/data_gold.parquet",
        ]

    def test_deleting_one_upload_leaves_the_others(self):
        store = RecordingStore(
            {
                "csv-sources/src-1/up-1/data.csv": b"a",
                "csv-sources/src-1/up-2/data.csv": b"b",
            }
        )

        assert delete_stored(store, "csv-sources/src-1/up-1/") == 1
        assert list(store.objects) == ["csv-sources/src-1/up-2/data.csv"]

    def test_a_bad_scope_is_refused_and_deletes_nothing(self):
        store = RecordingStore({"csv-sources/src-1/up-1/data.csv": b"a"})

        with pytest.raises(ValueError, match="key_prefix"):
            delete_stored(store, "csv-sources/")
        assert len(store.objects) == 1

    def test_deleting_what_is_not_there_is_zero_not_an_error(self):
        assert delete_stored(RecordingStore(), "csv-sources/ghost/") == 0
