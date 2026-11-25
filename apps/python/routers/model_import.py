"""Model-import storage endpoints: keep an uploaded model file as bytes.

NestJS is the only intended caller. Error mapping follows `routers/csv_source.py`:
a problem the person can fix (empty file, wrong prefix) is 422, anything else is
502 with the traceback printed server-side rather than leaked in the response.

The upload is spooled to a temporary file by the framework and streamed to
storage; it is never read into memory and never deserialised
(`services/model_import_service.py` says why).
"""

import asyncio
import traceback

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from dependencies import get_object_store
from intergrations.object_store import ObjectStore, ObjectStoreError
from schemas.model_import import (
    ModelImportDeleteRequest,
    ModelImportDeleteResponse,
    ModelImportPresignRequest,
    ModelImportPresignResponse,
    ModelImportUploadResponse,
)
from services import model_import_service
from services.model_import_service import ModelImportUploadSpec

router = APIRouter(prefix="/v1/model-imports", tags=["ModelImport"])


async def _run(handler, *args):
    try:
        return await asyncio.to_thread(handler, *args)
    except (ObjectStoreError, ValueError) as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception:
        traceback.print_exc()
        raise HTTPException(
            status_code=502,
            detail="Model upload failed. See the connector service logs.",
        )


@router.post(
    "/upload",
    response_model=ModelImportUploadResponse,
    summary="Store an uploaded model file as bytes (never opened)",
    description=(
        "Writes the file to `<key_prefix>model.joblib` and returns its size and "
        "sha256. The file is NOT parsed or loaded here: a pickle executes code when "
        "loaded, so this endpoint only ever stores bytes. `key_prefix` "
        "is supplied by NestJS and must be `drafts/<draftId>/imports/<importId>/`."
    ),
)
async def upload_model(
    file: UploadFile = File(..., description="The .joblib / .pkl file."),
    key_prefix: str = Form(
        ...,
        description="`drafts/<draftId>/imports/<importId>/`.",
        examples=["drafts/draft-1/imports/import-1/"],
    ),
    store: ObjectStore = Depends(get_object_store),
):
    spec = ModelImportUploadSpec(
        stream=file.file,
        file_name=file.filename or "model.joblib",
        key_prefix=key_prefix,
    )
    return await _run(model_import_service.store_model_file, store, spec)


@router.post(
    "/presign",
    response_model=ModelImportPresignResponse,
    summary="A short-lived read URL for one uploaded model",
    description=(
        "For the sandbox container that loads the file (MODEL-IMPORT-004), so "
        "it never holds storage credentials. The prefix must be "
        "`drafts/<draftId>/imports/<importId>/` and hold a stored model; the "
        "checksum is re-hashed from the stored bytes."
    ),
)
async def presign_model_import(
    body: ModelImportPresignRequest,
    store: ObjectStore = Depends(get_object_store),
):
    return await _run(
        model_import_service.presign_model_import, store, body.key_prefix
    )


@router.post(
    "/delete",
    response_model=ModelImportDeleteResponse,
    summary="Delete one uploaded model's stored file",
    description=(
        "Called by NestJS when an upload is replaced or its draft is discarded. "
        "The prefix must be `drafts/<draftId>/imports/<importId>/`."
    ),
)
async def delete_model_import(
    body: ModelImportDeleteRequest,
    store: ObjectStore = Depends(get_object_store),
):
    deleted = await _run(
        model_import_service.delete_model_import, store, body.key_prefix
    )
    return ModelImportDeleteResponse(deleted=deleted)
