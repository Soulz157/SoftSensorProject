"""`presign_artifact` for the CSV export artifact.

Bug: the Dataset Detail dialog's Export CSV download always failed. The job
committed `export.csv` fine, but presigning it read a PARQUET footer off the
CSV ("not a parquet file"), so every download returned 500. The export's row
count is the FINAL's own, so the CSV is presigned without reading one.
"""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace

from schemas.preprocess import ArtifactPresignResponse
from services import artifact_service

EXPORT_KEY = "ds-1/artifacts/a1/export.csv"
PARQUET_KEY = "ds-1/artifacts/a2/data.parquet"


class StubStore:
    bucket = "datasets"
    PRESIGN_READ_TTL = timedelta(minutes=15)

    def __init__(self) -> None:
        self.metadata_reads: list[str] = []

    def presigned_get(self, key: str) -> str:
        return f"https://store.example/{key}?sig=x"

    def exists(self, key: str) -> bool:
        return True

    def checksum_of(self, key: str) -> str:
        return "abc123"

    def get_frame_metadata(self, key: str) -> dict[str, object]:
        if key.endswith(".csv"):
            raise ValueError(
                "Either the file is corrupted or this is not a parquet file."
            )
        self.metadata_reads.append(key)
        return {"row_count": 42}


def _request(key: str) -> SimpleNamespace:
    return SimpleNamespace(source_key=key, sidecars=[])


def test_presigns_the_csv_export_without_reading_a_parquet_footer() -> None:
    store = StubStore()

    result = artifact_service.presign_artifact(store, _request(EXPORT_KEY))

    assert result["data_url"].startswith("https://store.example/")
    assert result["row_count"] is None
    assert store.metadata_reads == []
    # And it survives the response model FastAPI filters it through.
    assert ArtifactPresignResponse.model_validate(result).row_count is None


def test_a_parquet_artifact_still_reports_its_row_count() -> None:
    store = StubStore()

    result = artifact_service.presign_artifact(store, _request(PARQUET_KEY))

    assert result["row_count"] == 42
    assert store.metadata_reads == [PARQUET_KEY]
