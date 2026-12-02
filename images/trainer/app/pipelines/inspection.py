"""MODEL-IMPORT-005. Read an uploaded model file and report which inputs it
expects, so Step 1 can pick the tags for the user instead of asking them to
remember the columns and their order.

Runs right after the upload, before any data is fetched: it needs nothing but
the file. It is a HINT, not a verdict. It never touches the upload's status or
approval (the Step 3 check owns those) and it trains and scores nothing.

THE FILE IS OPENED HERE, the same way `imported.run` opens it, and for the same
reason this runs in the sandbox container and nowhere else: loading a pickle
runs its author's code. The refusals are the imported pipeline's own, so a file
that will be refused in Step 3 (wrong scikit-learn version, a package missing,
not a model) is refused here first, in the same words, before the user has
picked a single tag.

Named `inspection`, not `inspect`, so it can never shadow the standard library.
"""

from __future__ import annotations

from typing import Any

from api import RunApi
from config import SCRATCH, RunContext
from pipelines.imported import (
    ImportedModelRefused,
    _load,
    _refuse_version_mismatch,
    _unwrap_bundle,
    _require_predict,
)
from storage import download_verified

#: Bounds on what is reported back. The process reporting it has just run the
#: uploader's code, so the backend checks the same bounds again; these keep an
#: honest report inside them.
MAX_INPUT_NAMES = 2000
MAX_NAME_LENGTH = 256


def _input_names(model: Any) -> list[str] | None:
    """The column names the model was fitted on, in its order, or None when it
    was fitted on a plain array (scikit-learn then records no names)."""
    names = getattr(model, "feature_names_in_", None)
    if names is None:
        return None
    out = [str(name) for name in list(names)]
    if len(out) > MAX_INPUT_NAMES:
        raise ImportedModelRefused(
            f"The model expects {len(out)} inputs, more than the "
            f"{MAX_INPUT_NAMES} the platform supports."
        )
    too_long = next((n for n in out if len(n) > MAX_NAME_LENGTH), None)
    if too_long is not None:
        raise ImportedModelRefused(
            f"An input name is longer than {MAX_NAME_LENGTH} characters: "
            f"{too_long[:40]}…"
        )
    return out


def _input_names_from(order: list[str]) -> list[str]:
    """A bundle's stated input order, checked against the same bounds."""
    if len(order) > MAX_INPUT_NAMES:
        raise ImportedModelRefused(
            f"The model expects {len(order)} inputs, more than the "
            f"{MAX_INPUT_NAMES} the platform supports."
        )
    return [n[:MAX_NAME_LENGTH] for n in order]


def _input_count(model: Any, names: list[str] | None) -> int | None:
    if names is not None:
        return len(names)
    count = getattr(model, "n_features_in_", None)
    try:
        return int(count) if count is not None and int(count) >= 0 else None
    except (TypeError, ValueError):
        return None


def inspect_model(path: Any, log: Any) -> dict[str, Any]:
    """Load the file and describe its inputs. Raises `ImportedModelRefused` with
    a message for the user when the file cannot be used at all."""
    loaded, caught = _load(path)
    _refuse_version_mismatch(caught)
    # MODEL-IMPORT-022. A training team's bundle dict: inspect the model it
    # holds, and take its stated input order when the model records none.
    model, bundle_order = _unwrap_bundle(loaded)
    _require_predict(model)
    for item in caught:
        log(f"While loading: {item.category.__name__}: {item.message}", "warn")

    names = _input_names(model)
    if names is None and bundle_order is not None:
        count = getattr(model, "n_features_in_", None)
        if count is None or int(count) == len(bundle_order):
            names = _input_names_from(bundle_order)
    count = _input_count(model, names)
    if names is None:
        log(
            "The model records no input names (it was fitted on a plain array). "
            "The user will have to give the inputs in the training order.",
            "warn",
        )
    return {"inputNames": names, "inputCount": count}


def run_inspection(context: RunContext, api: RunApi) -> int:
    claim = api.claim()
    url, checksum = claim.get("modelUrl"), claim.get("modelChecksum")
    if not url or not checksum:
        api.complete(
            {"status": "FAILED", "failureReason": "No model file to inspect."}
        )
        return 0

    try:
        path, _ = download_verified(
            url, SCRATCH / "inspected_model.joblib", checksum, "Uploaded model"
        )
        api.log("Uploaded model downloaded and verified; reading its inputs")
        found = inspect_model(path, api.log)
    except ImportedModelRefused as refused:
        # A file the user can fix: say why, in their words. Not a crash.
        api.complete({"status": "FAILED", "failureReason": str(refused)})
        return 0

    api.log(
        f"The model expects {found['inputCount']} input(s)"
        + (" and recorded their names." if found["inputNames"] else ".")
    )
    api.complete({"status": "DONE", **found})
    return 0
