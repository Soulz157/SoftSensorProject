"""MODEL-IMPORT-003. An uploaded model file is stored as BYTES and never opened.

The test that matters is the booby-trapped pickle: loading it would run code, so
if anything on this path ever deserialises an upload, the marker file appears.
"""

from __future__ import annotations

import hashlib
import io
import pickle

import pytest

from intergrations.object_store import (
    MODEL_IMPORT_FILENAME,
    RETENTION_REFERENCED,
    RETENTION_SWEEPABLE,
    class_for_key,
    is_committed_artifact_key,
    is_draft_run_key,
    is_model_import_key,
    is_model_import_prefix,
    model_import_key,
    model_import_prefix,
)
from services import model_import_service
from services.model_import_service import ModelImportUploadSpec

PREFIX = "drafts/draft-1/imports/import-1/"


class _Store:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def presigned_get(self, key: str) -> str:
        return f"https://store.example/{key}?sig=x"

    def checksum_of(self, key: str) -> str:
        return hashlib.sha256(self.objects[key]).hexdigest()

    def exists(self, key: str) -> bool:
        return key in self.objects

    def put_object_stream(self, key, stream, length, *, content_type="", tags=None):
        data = stream.read()
        assert len(data) == length
        self.objects[key] = data

    def delete_prefix(self, prefix: str) -> int:
        gone = [k for k in self.objects if k.startswith(prefix)]
        for k in gone:
            del self.objects[k]
        return len(gone)


def _spec(payload: bytes, name: str = "model.joblib", prefix: str = PREFIX):
    return ModelImportUploadSpec(
        stream=io.BytesIO(payload), file_name=name, key_prefix=prefix
    )


def test_stores_the_bytes_untouched_with_their_size_and_sha256() -> None:
    store = _Store()
    payload = b"\x80\x04 not a real model, just bytes " * 100

    result = model_import_service.store_model_file(store, _spec(payload))

    assert result["object_key"] == PREFIX + MODEL_IMPORT_FILENAME
    assert store.objects[result["object_key"]] == payload
    assert result["size_bytes"] == len(payload)
    assert result["checksum"] == hashlib.sha256(payload).hexdigest()


def test_a_booby_trapped_pickle_is_never_executed(tmp_path) -> None:
    marker = tmp_path / "pwned"

    class Evil:
        def __reduce__(self):
            # Runs at pickle.loads time, not at dumps time.
            return (exec, (f"open({str(marker)!r}, 'w').write('x')",))

    payload = pickle.dumps(Evil())
    assert not marker.exists()  # creating the payload ran nothing

    store = _Store()
    model_import_service.store_model_file(store, _spec(payload, "evil.pkl"))
    model_import_service.delete_model_import(store, PREFIX)

    assert not marker.exists()


def test_the_user_supplied_file_name_never_reaches_the_key() -> None:
    store = _Store()
    result = model_import_service.store_model_file(
        store, _spec(b"x", name="../../etc/passwd\u0000.pkl")
    )
    assert result["object_key"] == PREFIX + MODEL_IMPORT_FILENAME
    assert "/" not in result["file_name"] and "\u0000" not in result["file_name"]
    assert list(store.objects) == [PREFIX + MODEL_IMPORT_FILENAME]


def test_refuses_an_empty_file_and_one_over_the_ceiling(monkeypatch) -> None:
    store = _Store()
    with pytest.raises(ValueError, match="empty"):
        model_import_service.store_model_file(store, _spec(b""))
    monkeypatch.setattr(model_import_service, "MAX_BYTES", 10)
    with pytest.raises(ValueError, match="at most"):
        model_import_service.store_model_file(store, _spec(b"x" * 11))
    assert store.objects == {}


def test_is_write_once() -> None:
    store = _Store()
    model_import_service.store_model_file(store, _spec(b"first"))
    with pytest.raises(ValueError, match="already stored"):
        model_import_service.store_model_file(store, _spec(b"second"))
    assert store.objects[PREFIX + MODEL_IMPORT_FILENAME] == b"first"


@pytest.mark.parametrize(
    "bad",
    [
        "drafts/draft-1/imports/",  # no import id
        "drafts/draft-1/imports/import-1",  # no trailing slash
        "drafts/draft-1/runs/run-1/",  # a training run's prefix
        "drafts/draft-1/artifacts/a-1/",  # a dataset draft's artifact
        "drafts/../imports/import-1/",  # traversal
        "drafts/draft-1/imports/../",  # traversal in the id slot
        "drafts/draft-1/imports/a/b/",  # nested
        "models/draft-1/imports/import-1/",  # wrong root
        "drafts/dr aft/imports/import-1/",  # outside the id alphabet
        "",
    ],
)
def test_refuses_a_prefix_that_is_not_exactly_an_import_prefix(bad: str) -> None:
    assert not is_model_import_prefix(bad)
    store = _Store()
    with pytest.raises(ValueError, match="key_prefix"):
        model_import_service.store_model_file(store, _spec(b"x", prefix=bad))
    with pytest.raises(ValueError, match="key_prefix"):
        model_import_service.delete_model_import(store, bad)
    assert store.objects == {}


def test_delete_removes_only_that_import() -> None:
    store = _Store()
    model_import_service.store_model_file(store, _spec(b"a", prefix=PREFIX))
    other = "drafts/draft-1/imports/import-2/"
    model_import_service.store_model_file(store, _spec(b"b", prefix=other))

    assert model_import_service.delete_model_import(store, PREFIX) == 1
    assert list(store.objects) == [other + MODEL_IMPORT_FILENAME]


def test_key_helpers_agree_and_stay_out_of_the_other_draft_shapes() -> None:
    prefix = model_import_prefix("draft-1", "import-1")
    key = model_import_key(prefix)
    assert prefix == PREFIX and is_model_import_prefix(prefix)
    # Neither the run-object nor the committed-artifact guards accept it, so an
    # uploaded model can never be presigned or reclaimed through them.
    assert not is_draft_run_key(key)
    assert not is_committed_artifact_key(key)


def test_an_uploaded_model_is_referenced_not_sweepable() -> None:
    # It is the user's only copy until Save and is referenced by a ModelImport
    # row, so a future `sweepable` lifecycle rule must never be able to take it.
    key = model_import_key(PREFIX)
    assert is_model_import_key(key)
    assert class_for_key(key) == RETENTION_REFERENCED
    # Everything else under drafts/ keeps its class.
    assert class_for_key("drafts/d1/artifacts/a1/data_bronze.parquet") == RETENTION_SWEEPABLE
    assert class_for_key("drafts/d1/runs/r1/model.joblib") == RETENTION_REFERENCED
    # Only the exact object counts, not anything that merely sits in that prefix.
    assert not is_model_import_key(PREFIX + "other.bin")
    assert not is_model_import_key("drafts/d1/imports/../model.joblib")
    assert class_for_key(PREFIX + "other.bin") == RETENTION_SWEEPABLE


def test_presign_returns_a_url_and_the_rehashed_checksum() -> None:
    store = _Store()
    model_import_service.store_model_file(store, _spec(b"abc"))

    result = model_import_service.presign_model_import(store, PREFIX)

    assert result["data_url"].endswith("drafts/draft-1/imports/import-1/model.joblib?sig=x")
    assert result["checksum"] == hashlib.sha256(b"abc").hexdigest()


def test_presign_refuses_a_missing_file_and_any_other_prefix() -> None:
    store = _Store()
    with pytest.raises(ValueError, match="No model file"):
        model_import_service.presign_model_import(store, PREFIX)
    for bad in ("drafts/draft-1/runs/run-1/", "tmp/x/", "drafts/d/imports/../"):
        with pytest.raises(ValueError, match="key_prefix"):
            model_import_service.presign_model_import(store, bad)


class TestRoute:
    @pytest.fixture()
    def client(self):
        from fastapi.testclient import TestClient

        from dependencies import get_object_store
        from main import app

        store = _Store()
        app.dependency_overrides[get_object_store] = lambda: store
        try:
            yield TestClient(app), store
        finally:
            app.dependency_overrides.pop(get_object_store, None)

    def test_upload_then_delete(self, client) -> None:
        http, store = client
        up = http.post(
            "/v1/model-imports/upload",
            files={"file": ("m.pkl", b"abc", "application/octet-stream")},
            data={"key_prefix": PREFIX},
        )
        assert up.status_code == 200
        assert up.json()["checksum"] == hashlib.sha256(b"abc").hexdigest()
        assert store.objects == {PREFIX + MODEL_IMPORT_FILENAME: b"abc"}

        gone = http.post("/v1/model-imports/delete", json={"key_prefix": PREFIX})
        assert gone.status_code == 200 and gone.json() == {"deleted": 1}

    def test_a_wrong_prefix_is_422_not_500(self, client) -> None:
        http, store = client
        up = http.post(
            "/v1/model-imports/upload",
            files={"file": ("m.pkl", b"abc", "application/octet-stream")},
            data={"key_prefix": "drafts/draft-1/runs/run-1/"},
        )
        assert up.status_code == 422
        bad = http.post(
            "/v1/model-imports/delete", json={"key_prefix": "tmp/anything/"}
        )
        assert bad.status_code == 422
        assert store.objects == {}

    def test_presign_route(self, client) -> None:
        http, store = client
        store.objects[PREFIX + MODEL_IMPORT_FILENAME] = b"abc"
        ok = http.post("/v1/model-imports/presign", json={"key_prefix": PREFIX})
        assert ok.status_code == 200
        assert ok.json()["checksum"] == hashlib.sha256(b"abc").hexdigest()
        missing = http.post(
            "/v1/model-imports/presign",
            json={"key_prefix": "drafts/draft-1/imports/other/"},
        )
        assert missing.status_code == 422
        wrong = http.post("/v1/model-imports/presign", json={"key_prefix": "tmp/x/"})
        assert wrong.status_code == 422
