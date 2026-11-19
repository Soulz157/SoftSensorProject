"""CSV data source: read an uploaded file once, store it, serve slices of it.

A CSV connection used to accept a file in the browser and throw it away, so the
source had no tags and no data. This module is the server half of fixing that:
NestJS hands over the uploaded file, `inspect_and_store` validates and describes
it, stores it under the key prefix NestJS minted, and returns everything NestJS
keeps in `DataSource.config`; `read_rows` later serves a bounded slice of it.
NestJS never parses the file itself.

NOTHING HERE HOLDS THE WHOLE FILE. The upload limit is 10 GiB, so the file is
read as a stream: parsed in chunks of rows (peak memory follows the chunk, not
the file), checksummed while it streams to the object store, and a slice is read
by scanning the stored object. A change that calls `.read()` on the file, decodes
it to one string, or builds one frame from it would work in every test and run a
real upload out of memory.

Parsing follows `apps/client/lib/csv.ts` where that is sensible (a column named
like time/date/timestamp is the time column; a value is a number if it is a
finite float; anything else is a Bad hole), and is stricter where the browser
parser silently loses data (quoted fields, duplicate headers, unreadable
times). Timestamps follow the convention every frame here uses: naive Bangkok
wall-clock; a value that carries an offset is converted to it.
"""

from __future__ import annotations

import csv
import hashlib
import io
import os
import re
import warnings
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import IO, Any, Iterator

import numpy as np
import pandas as pd

from config import settings
from intergrations.object_store import (
    CSV_SOURCE_FILENAME,
    CSV_SOURCE_ROOT,
    ObjectStore,
    csv_source_key,
    is_csv_source_prefix,
)

#: A fence against a pathological header. Wider than any real tag list; the
#: widest artifact documented in this codebase is 16,001 columns, but that is a
#: GOLD artifact built by the pipeline, not something a person exports to CSV.
MAX_COLUMNS = 5_000

#: Rows parsed at a time is capped so that rows x columns stays near this many
#: cells (strings, ~50 bytes each as pandas objects): a wide file gets short
#: chunks, a narrow one long chunks, and peak memory stays roughly constant.
_CHUNK_CELLS = 4_000_000
_MAX_CHUNK_ROWS = 200_000
_MIN_CHUNK_ROWS = 1_000

#: A slice response is JSON, so it is bounded in cells as well as rows: 100,000
#: rows of 50 tags is already ~5M numbers.
MAX_SLICE_CELLS = 3_000_000
DEFAULT_SLICE_ROWS = 200_000

#: Same test as `detectTimestampColumn` in apps/client/lib/csv.ts.
_TIME_NAME = re.compile(r"time|date|timestamp", re.IGNORECASE)

#: A trailing `Z` or `+07:00` / `-0500` marks a time that names its own zone.
_TZ_SUFFIX = re.compile(r"(?:Z|[+-]\d{2}:?\d{2})\s*$", re.IGNORECASE)

_PANDAS_FIELDS = re.compile(
    r"Expected (\d+) fields in line (\d+), saw (\d+)", re.IGNORECASE
)

_FRAME_TZ = "Asia/Bangkok"
_PREVIEW_NAMES = 5


def max_upload_bytes() -> int:
    """The upload ceiling, read per call so a test (or a restart with a new
    `CSV_MAX_UPLOAD_BYTES`) takes effect without re-importing this module."""
    return int(settings.CSV_MAX_UPLOAD_BYTES)


@dataclass(frozen=True)
class CsvUploadSpec:
    #: Seekable binary file: the framework's spooled upload, or `BytesIO` in a
    #: test. Not closed here.
    stream: IO[bytes]
    file_name: str
    #: `csv-sources/{sourceId}/{uploadId}/`, built by NestJS.
    key_prefix: str
    #: Optional override of the detected time column.
    timestamp_column: str | None = None


def spec_from_bytes(
    content: bytes,
    file_name: str,
    key_prefix: str,
    timestamp_column: str | None = None,
) -> CsvUploadSpec:
    """A spec over bytes already in hand — for tests and small callers."""
    return CsvUploadSpec(io.BytesIO(content), file_name, key_prefix, timestamp_column)


def assert_csv_source_prefix(prefix: str) -> None:
    """Refuse a prefix that could write outside the CSV-source root."""
    if not is_csv_source_prefix(prefix):
        raise ValueError(
            f"key_prefix must look like '{CSV_SOURCE_ROOT}<sourceId>/<uploadId>/'."
        )


def _safe_file_name(name: str) -> str:
    """Display only: the last path segment, without control characters."""
    base = os.path.basename(name.replace("\\", "/")).strip()
    cleaned = "".join(ch for ch in base if ch.isprintable())
    return cleaned[:200] or "data.csv"


def _size_of(stream: IO[bytes]) -> int:
    stream.seek(0, os.SEEK_END)
    size = stream.tell()
    stream.seek(0)
    return size


@contextmanager
def _utf8_text(stream: IO[bytes]) -> Iterator[io.TextIOWrapper]:
    """UTF-8 (BOM tolerated) text over `stream` from its start.

    `newline=""` so a quoted field may contain a line break, as csv requires.
    The wrapper is DETACHED on the way out: closing it would close the caller's
    stream, which is still needed (to hash and upload it).
    """
    stream.seek(0)
    text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
    try:
        yield text
    finally:
        text.detach()


def _not_utf8() -> ValueError:
    return ValueError(
        "The file is not UTF-8 text. Save it as CSV UTF-8 and upload it again."
    )


def _header_of(stream: IO[bytes]) -> list[str]:
    """The header row exactly as written, quotes honoured."""
    try:
        with _utf8_text(stream) as text:
            first = next(csv.reader(text))
    except StopIteration:
        raise ValueError("The file is empty.") from None
    except UnicodeDecodeError:
        raise _not_utf8() from None
    return [name.strip() for name in first]


def _check_header(header: list[str]) -> list[str]:
    """Names that carry a column; rejects what cannot be a tag.

    A blank name is allowed here (a trailing comma); whether it sits over data
    is only known after the scan. Two columns with one name would merge values
    silently, so that is refused now.
    """
    named = [n for n in header if n != ""]
    repeated = sorted({n for n in named if named.count(n) > 1})
    if repeated:
        shown = ", ".join(repeated[:_PREVIEW_NAMES])
        raise ValueError(f"These column names appear more than once: {shown}.")
    if len(named) > MAX_COLUMNS:
        raise ValueError(
            f"The file has {len(named)} columns; the limit is {MAX_COLUMNS}."
        )
    return named


def _chunk_rows(width: int) -> int:
    return max(_MIN_CHUNK_ROWS, min(_MAX_CHUNK_ROWS, _CHUNK_CELLS // max(1, width)))


def _csv_error(err: Exception) -> ValueError:
    """pandas' tokenizer message, in words a person can act on."""
    found = _PANDAS_FIELDS.search(str(err))
    if found:
        expected, line, saw = found.groups()
        return ValueError(
            f"Line {line} has {saw} fields but the header has {expected}. "
            "Check for an unquoted comma."
        )
    return ValueError(f"The file is not valid CSV: {err}")


@contextmanager
def _chunks(
    stream: IO[bytes], header: list[str], **read_csv_args: Any
) -> Iterator[Iterator[pd.DataFrame]]:
    """Chunks of the file as all-string frames, read BY POSITION.

    pandas renames a repeated header to `a.1`, so callers address columns by
    their position in the raw header read separately. A row WIDER than the
    header is an error: by default pandas would drop its extra values (or shift
    every column, taking the first as an index) and the file would load with
    data missing.
    """
    with _utf8_text(stream) as text, warnings.catch_warnings():
        warnings.simplefilter("error", pd.errors.ParserWarning)

        def generate() -> Iterator[pd.DataFrame]:
            try:
                reader = pd.read_csv(
                    text,
                    dtype=str,
                    keep_default_na=False,
                    skip_blank_lines=True,
                    index_col=False,
                    on_bad_lines="error",
                    chunksize=_chunk_rows(len(header)),
                    **read_csv_args,
                )
                for chunk in reader:
                    yield chunk
            except pd.errors.EmptyDataError:
                return
            except UnicodeDecodeError:
                raise _not_utf8() from None
            except pd.errors.ParserWarning:
                raise ValueError(
                    "A data row has more fields than the header. "
                    "Check for an unquoted comma."
                ) from None
            except pd.errors.ParserError as err:
                raise _csv_error(err) from None

        yield generate()


def _pick_time_column(
    columns: list[str], requested: str | None
) -> tuple[str | None, bool]:
    """(column, was_requested). A requested name must exist; otherwise detect."""
    if requested:
        if requested not in columns:
            shown = ", ".join(columns[:10])
            raise ValueError(
                f"The timestamp column '{requested}' is not in the file. "
                f"Columns start: {shown}."
            )
        return requested, True
    return next((c for c in columns if _TIME_NAME.search(c)), None), False


def _parse_times(raw: pd.Series) -> pd.Series:
    """Naive Bangkok wall-clock; an unreadable or blank value is NaT."""
    text = raw.str.strip()
    has_zone = text.str.contains(_TZ_SUFFIX, regex=True)
    naive = pd.to_datetime(text.where(~has_zone), errors="coerce", format="mixed")
    zoned = pd.to_datetime(
        text.where(has_zone), errors="coerce", format="mixed", utc=True
    )
    zoned = zoned.dt.tz_convert(_FRAME_TZ).dt.tz_localize(None)
    return naive.fillna(zoned)


def _any_finite(values: pd.Series) -> bool:
    numbers = pd.to_numeric(values.str.strip(), errors="coerce")
    return bool(np.isfinite(numbers.to_numpy(dtype="float64")).any())


class _HashingReader:
    """Pass-through `.read()` that hashes what goes by, so the checksum costs no
    second pass over a file that may be gigabytes."""

    def __init__(self, stream: IO[bytes]) -> None:
        self._stream = stream
        self.digest = hashlib.sha256()

    def read(self, size: int = -1) -> bytes:
        block = self._stream.read(size)
        self.digest.update(block)
        return block


@dataclass
class _Scan:
    rows: int = 0
    numeric: set[str] = field(default_factory=set)
    readable_times: int = 0
    first_time: pd.Timestamp | None = None
    last_time: pd.Timestamp | None = None


def _scan(
    stream: IO[bytes], header: list[str], time_column: str | None
) -> _Scan:
    """One pass over the file: rows, which columns hold numbers, the time span."""
    scan = _Scan()
    blank_positions = [i for i, name in enumerate(header) if name == ""]
    time_pos = header.index(time_column) if time_column is not None else None
    with _chunks(stream, header) as chunks:
        for chunk in chunks:
            if len(chunk.columns) != len(header):
                raise ValueError("The header row does not match the data rows.")
            scan.rows += len(chunk)

            for i in blank_positions:
                if (chunk.iloc[:, i].str.strip() != "").any():
                    raise ValueError(
                        f"Column {i + 1} has values but no name in the header row."
                    )

            for i, name in enumerate(header):
                if name == "" or name in scan.numeric:
                    continue
                if _any_finite(chunk.iloc[:, i]):
                    scan.numeric.add(name)

            if time_pos is not None:
                times = _parse_times(chunk.iloc[:, time_pos])
                readable = int(times.notna().sum())
                if readable:
                    scan.readable_times += readable
                    low, high = times.min(), times.max()
                    scan.first_time = low if scan.first_time is None else min(scan.first_time, low)
                    scan.last_time = high if scan.last_time is None else max(scan.last_time, high)
    return scan


def inspect_and_store(store: ObjectStore, spec: CsvUploadSpec) -> dict[str, Any]:
    """Validate the file, store it under `spec.key_prefix`, describe it.

    Every refusal is a `ValueError` with a message a person can act on; the
    router maps those to 422. Nothing is written until the whole file has
    passed, so a refused upload leaves no object behind.
    """
    assert_csv_source_prefix(spec.key_prefix)

    size = _size_of(spec.stream)
    if size == 0:
        raise ValueError("The uploaded file is empty.")
    limit = max_upload_bytes()
    if size > limit:
        raise ValueError(
            f"The file is over {_gb(limit)}. Split it or trim the date range."
        )

    header = _header_of(spec.stream)
    named = _check_header(header)
    time_column, was_requested = _pick_time_column(named, spec.timestamp_column)

    scan = _scan(spec.stream, header, time_column)
    if scan.rows == 0:
        raise ValueError("The file has a header but no data rows.")

    warn: list[str] = []
    from_time: str | None = None
    to_time: str | None = None
    if time_column is not None:
        if scan.readable_times == 0:
            if was_requested:
                raise ValueError(
                    f"No value in '{time_column}' could be read as a date and time."
                )
            warn.append(
                f"'{time_column}' looks like a time column but no value in it "
                "could be read as a date and time, so it is treated as data."
            )
            time_column = None
        else:
            unreadable = scan.rows - scan.readable_times
            if unreadable:
                warn.append(
                    f"{unreadable:,} of {scan.rows:,} rows have a blank or "
                    f"unreadable time in '{time_column}'."
                )
            assert scan.first_time is not None and scan.last_time is not None
            from_time = scan.first_time.isoformat()
            to_time = scan.last_time.isoformat()
    if time_column is None and not warn:
        warn.append(
            "No time column found. Rows are kept in file order without times; "
            "name a column like 'timestamp' or choose one when uploading."
        )

    tags = [c for c in named if c != time_column]
    if not tags:
        raise ValueError("The file has no data columns besides the time column.")

    numeric = [t for t in tags if t in scan.numeric]
    non_numeric = [t for t in tags if t not in scan.numeric]
    if not numeric:
        raise ValueError("No column in the file holds numbers.")
    if non_numeric:
        shown = ", ".join(non_numeric[:_PREVIEW_NAMES])
        more = (
            f" and {len(non_numeric) - _PREVIEW_NAMES} more"
            if len(non_numeric) > _PREVIEW_NAMES
            else ""
        )
        warn.append(
            f"{len(non_numeric)} column(s) hold no numbers and will read as "
            f"missing: {shown}{more}."
        )

    key = csv_source_key(spec.key_prefix)
    spec.stream.seek(0)
    reader = _HashingReader(spec.stream)
    store.put_object_stream(key, reader, size, content_type="text/csv")  # type: ignore[arg-type]

    return {
        "object_key": key,
        "checksum": reader.digest.hexdigest(),
        "size_bytes": size,
        "file_name": _safe_file_name(spec.file_name),
        "columns": tags,
        "timestamp_column": time_column,
        "row_count": int(scan.rows),
        "from_time": from_time,
        "to_time": to_time,
        "numeric_columns": numeric,
        "non_numeric_columns": non_numeric,
        "warnings": warn,
    }


def _gb(size: int) -> str:
    gib = size / (1024**3)
    return f"{gib:g} GB" if gib >= 1 else f"{size // (1024 * 1024)} MB"


# ── slices ───────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class CsvRowsSpec:
    #: `csv-sources/{sourceId}/{uploadId}/data.csv`, from the source's config.
    object_key: str
    #: Tags to return, in this order. Each must be a column of the file.
    columns: list[str]
    timestamp_column: str | None
    #: Naive Bangkok wall-clock ISO strings, both inclusive; either may be None.
    start_time: str | None
    end_time: str | None
    limit: int


def assert_csv_source_key(key: str) -> None:
    """A stored CSV object and nothing else.

    The key comes from `DataSource.config`, which only the upload routes write,
    but this service holds the storage credentials, so it checks the shape and
    does not become a general object-read primitive over the bucket.
    """
    prefix = key[: -len(CSV_SOURCE_FILENAME)] if key.endswith(CSV_SOURCE_FILENAME) else ""
    if not prefix or not is_csv_source_prefix(prefix):
        raise ValueError("object_key is not a stored CSV source file.")


def read_rows(store: ObjectStore, spec: CsvRowsSpec) -> dict[str, Any]:
    """A bounded slice of the stored file: the chosen tags, optionally one time
    range, at most `limit` rows (and at most `MAX_SLICE_CELLS` values).

    The file is scanned from the start every call: there is no index, so a range
    late in a huge file costs a full read. Turning the file into time-ordered
    Parquet once (CSV-B3) removes that; until then the cap bounds the RESPONSE,
    not the scan.
    """
    assert_csv_source_key(spec.object_key)
    if not spec.columns:
        raise ValueError("Choose at least one tag to read.")

    start = pd.Timestamp(spec.start_time) if spec.start_time else None
    end = pd.Timestamp(spec.end_time) if spec.end_time else None
    if start is not None and end is not None and end < start:
        raise ValueError("end_time must not be before start_time.")

    row_limit = max(1, min(spec.limit, MAX_SLICE_CELLS // max(1, len(spec.columns))))

    with store.open_binary_stream(spec.object_key) as raw:
        header = _header_of_unseekable(raw)
    # The header is read from its own short GET, so the scan below can stream a
    # second one from byte 0 without needing a seekable object.
    wanted = list(dict.fromkeys(spec.columns))
    unknown = [c for c in wanted if c not in header]
    if unknown:
        shown = ", ".join(unknown[:_PREVIEW_NAMES])
        raise ValueError(f"These tags are not in the file: {shown}.")
    if spec.timestamp_column is not None and spec.timestamp_column not in header:
        raise ValueError(f"The time column '{spec.timestamp_column}' is not in the file.")

    positions = {name: header.index(name) for name in wanted}
    time_pos = header.index(spec.timestamp_column) if spec.timestamp_column else None
    use = sorted({*positions.values(), *([time_pos] if time_pos is not None else [])})
    names_by_position = {pos: name for name, pos in positions.items()}

    out_rows: list[list[Any]] = []
    scanned = 0
    unreadable = 0
    truncated = False

    with store.open_binary_stream(spec.object_key) as raw:
        with _chunks_unseekable(raw, header, use) as chunks:
            for chunk in chunks:
                scanned += len(chunk)
                if time_pos is not None:
                    times = _parse_times(chunk.iloc[:, use.index(time_pos)])
                    keep = times.notna()
                    unreadable += int((~keep).sum())
                    if start is not None:
                        keep &= times >= start
                    if end is not None:
                        keep &= times <= end
                else:
                    times = None
                    keep = pd.Series(True, index=chunk.index)

                picked = chunk[keep]
                if picked.empty:
                    continue
                numbers = {
                    name: pd.to_numeric(
                        picked.iloc[:, use.index(pos)].str.strip(), errors="coerce"
                    ).to_numpy(dtype="float64")
                    for pos, name in names_by_position.items()
                }
                stamps = (
                    [t.isoformat() for t in times[keep]] if times is not None else None
                )
                for i in range(len(picked)):
                    if len(out_rows) >= row_limit:
                        truncated = True
                        break
                    out_rows.append(
                        [stamps[i] if stamps is not None else None]
                        + [
                            _json_number(numbers[name][i])
                            for name in wanted
                        ]
                    )
                if truncated:
                    break

    return {
        "columns": wanted,
        "timestamp_column": spec.timestamp_column,
        "rows": out_rows,
        "truncated": truncated,
        "row_limit": row_limit,
        "scanned_rows": scanned,
        "skipped_unreadable_time": unreadable,
    }


def _json_number(value: float) -> float | None:
    """NaN and +-inf are not JSON; they are the file's blanks, so null."""
    return float(value) if np.isfinite(value) else None


def _header_of_unseekable(raw: IO[bytes]) -> list[str]:
    """First row of a forward-only byte stream. Reads one buffer, not the file."""
    text = io.TextIOWrapper(io.BufferedReader(raw), encoding="utf-8-sig", newline="")  # type: ignore[arg-type]
    try:
        first = next(csv.reader(text))
    except StopIteration:
        raise ValueError("The file is empty.") from None
    except UnicodeDecodeError:
        raise _not_utf8() from None
    finally:
        text.detach()
    return [name.strip() for name in first]


@contextmanager
def _chunks_unseekable(
    raw: IO[bytes], header: list[str], use: list[int]
) -> Iterator[Iterator[pd.DataFrame]]:
    """`_chunks`' counterpart for a forward-only stream, reading only the
    positions in `use` (so unrequested columns of a wide file are never kept)."""
    text = io.TextIOWrapper(io.BufferedReader(raw), encoding="utf-8-sig", newline="")  # type: ignore[arg-type]
    with warnings.catch_warnings():
        warnings.simplefilter("error", pd.errors.ParserWarning)

        def generate() -> Iterator[pd.DataFrame]:
            try:
                reader = pd.read_csv(
                    text,
                    dtype=str,
                    keep_default_na=False,
                    skip_blank_lines=True,
                    index_col=False,
                    on_bad_lines="error",
                    usecols=use,
                    header=0,
                    chunksize=_chunk_rows(len(use)),
                )
                for chunk in reader:
                    yield chunk
            except pd.errors.EmptyDataError:
                return
            except UnicodeDecodeError:
                raise _not_utf8() from None
            except pd.errors.ParserWarning:
                raise ValueError(
                    "A data row has more fields than the header. "
                    "Check for an unquoted comma."
                ) from None
            except pd.errors.ParserError as err:
                raise _csv_error(err) from None

        try:
            yield generate()
        finally:
            text.detach()
