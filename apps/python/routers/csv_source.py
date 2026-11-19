"""CSV data-source endpoint: store an uploaded file and describe it (CSV-B1).

NestJS is the only intended caller. It owns authorization, the `DataSource` row
and the key prefix; this service owns the object and holds the only storage
credentials. Error mapping follows `routers/presets.py`: a problem the person
can fix (wrong encoding, duplicate headers, a prefix outside the CSV root) is
422, and anything else is 502 with the traceback printed server-side rather
than leaked in the response body.

The upload is NOT read into memory: the framework spools it to a temporary
file (the limit is 10 GiB, `CSV_MAX_UPLOAD_BYTES`), and the service parses that
file in chunks and streams it to storage.
"""

import asyncio
import traceback

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from dependencies import get_object_store
from intergrations.object_store import ObjectStore, ObjectStoreError
from schemas.csv_source import (
    CsvDeleteRequest,
    CsvDeleteResponse,
    CsvRowsRequest,
    CsvRowsResponse,
    CsvUploadResponse,
)
from services import csv_source_service
from services.csv_source_service import CsvRowsSpec, CsvUploadSpec

router = APIRouter(prefix="/v1/data-sources/csv", tags=["DataSources"])


async def _run(handler, *args):
    """Offload + error mapping, identical to `routers/presets.py:_run` so this
    router answers 422 and 502 on the same conditions as its neighbours."""
    try:
        return await asyncio.to_thread(handler, *args)
    except ObjectStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception:
        traceback.print_exc()
        raise HTTPException(
            status_code=502,
            detail="CSV upload failed. See the connector service logs.",
        )


@router.post(
    "/upload",
    response_model=CsvUploadResponse,
    summary="Validate a CSV file, store it, and describe its columns and time span",
    description=(
        "Writes the file to `<key_prefix>data.csv` and returns what NestJS keeps "
        "in the data source's config: the columns (tags), the time column, the "
        "row count, the time span and a checksum. `key_prefix` is supplied by "
        "the caller and must be `csv-sources/<sourceId>/<uploadId>/`. Nothing is "
        "written unless the whole file passes."
    ),
)
async def upload_csv(
    file: UploadFile = File(..., description="The .csv file (UTF-8)."),
    key_prefix: str = Form(
        ...,
        description="`csv-sources/<sourceId>/<uploadId>/`.",
        examples=["csv-sources/src-1/up-1/"],
    ),
    timestamp_column: str | None = Form(
        None, description="Use this column as time instead of detecting one."
    ),
    store: ObjectStore = Depends(get_object_store),
):
    spec = CsvUploadSpec(
        stream=file.file,
        file_name=file.filename or "data.csv",
        key_prefix=key_prefix,
        timestamp_column=(timestamp_column or "").strip() or None,
    )
    return await _run(csv_source_service.inspect_and_store, store, spec)


@router.post(
    "/rows",
    response_model=CsvRowsResponse,
    summary="Read a bounded slice of a stored CSV file",
    description=(
        "The chosen tags, optionally within one time range, at most `limit` rows "
        "(lowered for wide reads so the response stays bounded). The file is "
        "scanned from the start every call; `truncated` says more rows matched."
    ),
)
async def read_csv_rows(
    body: CsvRowsRequest,
    store: ObjectStore = Depends(get_object_store),
):
    spec = CsvRowsSpec(
        object_key=body.object_key,
        columns=body.columns,
        timestamp_column=body.timestamp_column,
        start_time=body.start_time,
        end_time=body.end_time,
        limit=body.limit,
        interval=body.interval,
    )
    return await _run(csv_source_service.read_rows, store, spec)


@router.post(
    "/delete",
    response_model=CsvDeleteResponse,
    summary="Delete the stored file(s) of a CSV source",
    description=(
        "Removes one upload or every upload of a source. Called by NestJS when a "
        "source is deleted or its file is replaced; the prefix must be one of the "
        "two CSV-source shapes."
    ),
)
async def delete_csv_files(
    body: CsvDeleteRequest,
    store: ObjectStore = Depends(get_object_store),
):
    deleted = await _run(csv_source_service.delete_stored, store, body.key_prefix)
    return CsvDeleteResponse(deleted=deleted)
