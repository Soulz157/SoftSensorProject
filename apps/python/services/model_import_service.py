"""MODEL-IMPORT-003. Store an uploaded model file — as BYTES, never opened.

A joblib/pickle file runs arbitrary code the moment it is loaded, so this
service is deliberately blind to the file's contents: it counts the bytes,
hashes them as they stream through, and writes them under a key it derives
itself. Nothing here, and nothing else in this service (apps/python), may call
`joblib.load`, `pickle.load` or anything that deserialises the object. It is
loaded by the trainer container (MODEL-IMPORT-004) and, once deployed, by the
serving service; see docs/feature_list_model_import.json
(decisions.serving_loads_in_process) for why that second place matters.

NestJS owns authorization, the `ModelImport` row and the key prefix; this
service owns the object and holds the only storage credentials, the same split
`csv_source_service` keeps.
"""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from typing import IO, Any

from intergrations.object_store import (
    ObjectStore,
    is_model_import_prefix,
    model_import_key,
)

#: A ceiling in the connector, well above what NestJS lets a user upload
#: (`MODEL_IMPORT_MAX_UPLOAD_MB` there): a second check so a caller that
#: bypasses the API still cannot write an unbounded object.
MAX_BYTES = int(os.environ.get("MODEL_IMPORT_MAX_UPLOAD_BYTES", 1024**3))


@dataclass
class ModelImportUploadSpec:
    stream: IO[bytes]
    file_name: str
    key_prefix: str


class _HashingReader:
    """Pass-through `.read()` that hashes what goes by, so the checksum costs no
    second pass over a file that may be hundreds of megabytes."""

    def __init__(self, stream: IO[bytes]) -> None:
        self._stream = stream
        self.digest = hashlib.sha256()

    def read(self, size: int = -1) -> bytes:
        block = self._stream.read(size)
        self.digest.update(block)
        return block


def _safe_file_name(name: str) -> str:
    """For display only. Never part of a key."""
    base = os.path.basename(name.replace("\\", "/"))
    cleaned = "".join(ch for ch in base if ch.isprintable()).strip()
    return cleaned[:255] or "model.joblib"


def store_model_file(store: ObjectStore, spec: ModelImportUploadSpec) -> dict[str, Any]:
    if not is_model_import_prefix(spec.key_prefix):
        raise ValueError(
            "key_prefix must be 'drafts/<draftId>/imports/<importId>/'."
        )

    spec.stream.seek(0, os.SEEK_END)
    size = spec.stream.tell()
    spec.stream.seek(0)
    if size == 0:
        raise ValueError("The uploaded file is empty.")
    if size > MAX_BYTES:
        raise ValueError(
            f"The uploaded file is {size} bytes; the connector accepts at most "
            f"{MAX_BYTES}."
        )

    key = model_import_key(spec.key_prefix)
    # Write-once: a new upload always gets a fresh import id, so an existing
    # object here means a bug or a replay, never something to overwrite.
    if store.exists(key):
        raise ValueError("A model file is already stored at this location.")

    reader = _HashingReader(spec.stream)
    store.put_object_stream(
        key,
        reader,  # type: ignore[arg-type]
        size,
        content_type="application/octet-stream",
    )
    return {
        "object_key": key,
        "size_bytes": size,
        "checksum": reader.digest.hexdigest(),
        "file_name": _safe_file_name(spec.file_name),
    }


def presign_model_import(store: ObjectStore, key_prefix: str) -> dict[str, Any]:
    """A short-lived read URL for ONE uploaded model, for the sandbox container
    that will load it. Refuses any other prefix, and a prefix with no object.

    Returns the checksum re-hashed from the stored bytes (not read off a row), so
    the holder can prove what it downloaded is what was uploaded.
    """
    if not is_model_import_prefix(key_prefix):
        raise ValueError(
            "key_prefix must be 'drafts/<draftId>/imports/<importId>/'."
        )
    key = model_import_key(key_prefix)
    if not store.exists(key):
        raise ValueError("No model file is stored at this location.")
    return {
        "data_url": store.presigned_get(key),
        "checksum": store.checksum_of(key),
    }


def delete_model_import(store: ObjectStore, key_prefix: str) -> int:
    """Remove one uploaded model's objects. Refuses any other prefix."""
    if not is_model_import_prefix(key_prefix):
        raise ValueError(
            "key_prefix must be 'drafts/<draftId>/imports/<importId>/'."
        )
    return store.delete_prefix(key_prefix)
