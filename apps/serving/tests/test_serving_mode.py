"""MODEL-IMPORT-004. An uploaded pickle runs its author's code when it is loaded,
so it is loaded ONLY by the instance built for that: the shared instance refuses
it before downloading a byte, and the isolated instance refuses everything else.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import joblib
import pytest

import services.loader as loader_mod
from config import settings
from services.loader import LoadError, ModelLoader, serves_algorithm
from services.predict import rows_to_predictions
from services.warmup import warm_production_set


class _Echo:
    feature_names_in_ = ["a", "b"]

    def predict(self, X):
        return X["a"].to_numpy() + 100 * X["b"].to_numpy()


@pytest.fixture(autouse=True)
def _scratch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(loader_mod, "SCRATCH", tmp_path / "cache")
    (tmp_path / "cache").mkdir(parents=True, exist_ok=True)


@pytest.fixture()
def downloads(monkeypatch: pytest.MonkeyPatch):
    """Records every download so a test can prove NONE happened."""
    calls: list[str] = []

    def fake(url: str, dest: Path) -> Path:
        calls.append(url)
        joblib.dump(_Echo(), dest)
        return dest

    monkeypatch.setattr(loader_mod, "_download", fake)
    return calls


def _descriptor(algorithm: str, **over: Any) -> dict[str, Any]:
    return {
        "versionId": "v1",
        "algorithm": algorithm,
        "modelUrl": "https://store.example/model",
        "modelChecksum": None,
        "frameworkVersions": None,
        "featureColumns": ["a", "b"],
        "scalers": {},
        "scalingParams": {},
        "derivedFromTarget": [],
        **over,
    }


@pytest.mark.parametrize(
    "algorithm, mode, expected",
    [
        ("ridge", "shared", True),
        ("lstm", "shared", True),
        (None, "shared", True),
        ("imported", "shared", False),
        ("imported", "imported", True),
        ("ridge", "imported", False),
        ("lstm", "imported", False),
        (None, "imported", False),
    ],
)
def test_the_one_rule(algorithm, mode, expected) -> None:
    assert serves_algorithm(algorithm, mode) is expected


def test_the_shared_instance_refuses_an_uploaded_model_before_downloading(
    monkeypatch: pytest.MonkeyPatch, downloads
) -> None:
    monkeypatch.setattr(settings, "SERVING_MODE", "shared")

    with pytest.raises(LoadError, match="dedicated, isolated instance"):
        ModelLoader().get("m1", _descriptor("imported"))

    assert downloads == []  # not one byte fetched, let alone unpickled


def test_the_isolated_instance_serves_uploaded_models_and_nothing_else(
    monkeypatch: pytest.MonkeyPatch, downloads
) -> None:
    monkeypatch.setattr(settings, "SERVING_MODE", "imported")
    loader = ModelLoader()

    assert loader.get("m1", _descriptor("imported")) is not None
    assert len(downloads) == 1

    with pytest.raises(LoadError, match="only serves models uploaded"):
        loader.get("m2", _descriptor("ridge", versionId="v9"))
    assert len(downloads) == 1  # the trained model was never fetched


def test_a_model_already_cached_is_still_refused_by_the_wrong_instance(
    monkeypatch: pytest.MonkeyPatch, downloads
) -> None:
    """The check runs BEFORE the cache, so a mode change cannot be bypassed by
    something loaded earlier."""
    monkeypatch.setattr(settings, "SERVING_MODE", "imported")
    loader = ModelLoader()
    loader.get("m1", _descriptor("imported"))

    monkeypatch.setattr(settings, "SERVING_MODE", "shared")
    with pytest.raises(LoadError):
        loader.get("m1", _descriptor("imported"))


def test_the_default_mode_is_shared_so_nothing_changes_unless_it_is_set() -> None:
    assert settings.SERVING_MODE == "shared"


def test_an_uploaded_model_is_predicted_on_the_raw_values(
    monkeypatch: pytest.MonkeyPatch, downloads
) -> None:
    """End to end through the real loader and the real predict path: the model
    sees the rows exactly as sent — no minmax, no rounding — and needs no
    scalingParams."""
    monkeypatch.setattr(settings, "SERVING_MODE", "imported")
    descriptor = _descriptor("imported")
    model = ModelLoader().get("m1", descriptor)

    predictions, _ = rows_to_predictions(
        model, descriptor, [{"a": 0.0004, "b": 3.0}, {"a": 5.0, "b": 0.00051}]
    )

    assert predictions == pytest.approx([300.0004, 5.051])


class _Loader:
    """What the warm-up sees: records which models it was asked to load."""

    def __init__(self, serves) -> None:
        self.loaded: list[str] = []
        self._serves = serves

    def serves(self, algorithm: str | None) -> bool:
        return self._serves(algorithm)

    def get(self, model_id: str, descriptor: dict[str, Any]) -> None:
        self.loaded.append(model_id)


class _Descriptors:
    def __init__(self, versions: list[dict[str, Any]]) -> None:
        self.versions = versions
        self.asked: list[str] = []

    def list_production_versions(self) -> list[dict[str, Any]]:
        return self.versions

    def get_descriptor(self, model_id: str) -> dict[str, Any]:
        self.asked.append(model_id)
        return {"modelId": model_id}


def test_the_warm_skips_what_this_instance_does_not_serve_without_a_trace() -> None:
    descriptors = _Descriptors(
        [
            {"modelId": "trained", "algorithm": "ridge"},
            {"modelId": "uploaded", "algorithm": "imported"},
            {"modelId": "legacy"},  # an older backend that sends no algorithm
        ]
    )
    shared = _Loader(lambda a: serves_algorithm(a, "shared"))

    result = warm_production_set(
        descriptors, shared, retry_seconds=0, stop=threading.Event()
    )

    assert shared.loaded == ["trained", "legacy"]
    # No descriptor was even fetched for the model this instance may not load,
    # and nothing counts as a failure.
    assert descriptors.asked == ["trained", "legacy"]
    assert result.failed == 0 and result.warmed == 2
