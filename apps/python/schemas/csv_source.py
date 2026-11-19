"""Response contract for the CSV data-source upload (CSV-B1).

snake_case on the wire, like the other schemas here; NestJS maps it to the
camelCase `DataSource.config` it stores. Everything NestJS keeps comes from this
response — it never parses the file itself.
"""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class CsvUploadResponse(BaseModel):
    """What was stored, and what is in it."""

    object_key: str = Field(
        ..., examples=["csv-sources/src-1/up-1/data.csv"],
        description="Where the file now lives. Server-owned: a client never supplies it.",
    )
    checksum: str = Field(..., description="SHA-256 of the stored bytes (hex).")
    size_bytes: int
    file_name: str
    #: Every column except the time column, in file order. These are the tags.
    columns: list[str]
    #: The column used as time, or None when the file has none (rows are then
    #: only ordered, not timed).
    timestamp_column: Optional[str] = None
    row_count: int = Field(..., description="Data rows, header excluded.")
    #: Earliest / latest parseable time, naive Bangkok wall-clock ISO strings.
    from_time: Optional[str] = None
    to_time: Optional[str] = None
    #: Columns where at least one value is a number / none is.
    numeric_columns: list[str]
    non_numeric_columns: list[str]
    #: Things a person should look at, in plain words. Never errors.
    warnings: list[str] = Field(default_factory=list)


class CsvRowsRequest(BaseModel):
    """A bounded slice of a stored CSV file (CSV-B2)."""

    object_key: str = Field(
        ...,
        examples=["csv-sources/src-1/up-1/data.csv"],
        description="From the source's config, never from a client.",
    )
    columns: list[str] = Field(..., min_length=1, description="The tags to read.")
    timestamp_column: Optional[str] = None
    #: Naive Bangkok wall-clock ISO strings, both inclusive.
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    limit: int = Field(200_000, ge=1, le=2_000_000)
    #: `<number><s|m|h|d>`. When set, rows are averaged per time bucket (the
    #: same frame the dataset BRONZE is built from) instead of read raw.
    interval: Optional[str] = None


class CsvRowsResponse(BaseModel):
    columns: list[str]
    timestamp_column: Optional[str] = None
    #: One row per line: `[time or null, value-or-null for each column]`.
    rows: list[list[Optional[float | str]]]
    #: True when more rows matched than were returned.
    truncated: bool
    #: The row cap actually applied (the request's, lowered for wide reads).
    row_limit: int
    scanned_rows: int
    skipped_unreadable_time: int


class CsvDeleteRequest(BaseModel):
    """Remove the stored file(s) of a CSV source (CSV-B4)."""

    key_prefix: str = Field(
        ...,
        examples=["csv-sources/src-1/", "csv-sources/src-1/up-1/"],
        description=(
            "One upload (`csv-sources/<sourceId>/<uploadId>/`) or every upload of "
            "a source (`csv-sources/<sourceId>/`). Nothing else is deletable here."
        ),
    )


class CsvDeleteResponse(BaseModel):
    deleted: int
