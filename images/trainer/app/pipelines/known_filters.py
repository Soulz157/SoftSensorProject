"""MODEL-IMPORT-024. One custom class a training team's models carry,
recognised and replaced automatically in the check.

`PerBaseSensorFilter` (the team's code, pickled as `__main__.PerBaseSensorFilter`)
keeps, after fit, only the columns at `kept_indices_`:

    def transform(self, X):
        if isinstance(X, pd.DataFrame):
            return X.iloc[:, self.kept_indices_]
        return np.asarray(X)[:, self.kept_indices_]

The platform does not have that class, so such a file did not load. Here:

1. While a file loads, `__main__.PerBaseSensorFilter` resolves to
   `KnownPerBaseSensorFilter`, a stand-in implementing exactly the transform
   above and nothing else.
2. Every instance is checked: it may hold only the fields the class has
   (`feature_to_base`, `max_per_base`, `kept_indices_`, sklearn's version
   stamp), and `kept_indices_` must be unique integers inside the inputs. A
   class holding anything else is not this class: refused.
3. Each instance is replaced by a plain scikit-learn `ColumnTransformer`
   keeping the same columns in the same order. At the top of the model it is
   fitted over ALL the bundle's `features_input` (so the model's inputs stay
   what the bundle says), selecting by name when the next step was fitted on
   a DataFrame and by position otherwise. Inside a stacking / voting model,
   whose sub-pipelines were fitted on an array, it selects by position.
4. The converted model must predict exactly like the loaded one on the same
   rows, and no stand-in may remain, or the file is refused.

The file an administrator approves is still the uploaded one; the check run
writes the converted model to model.joblib, which is what serving loads.
Caveat, stated in the run log: the "before" predictions run the stand-in, not
the team's own code, so step 2's field check is what ties the two together.
"""

from __future__ import annotations

import contextlib
import copy
import pickle
import sys
import warnings
from typing import Any, Callable, Iterator

import numpy as np
import pandas as pd

CLASS_NAME = "PerBaseSensorFilter"
_ALLOWED_FIELDS = {"feature_to_base", "max_per_base", "kept_indices_", "_sklearn_version"}
_VERIFY_ROWS = 4000


class KnownFilterRefused(RuntimeError):
    """The file carries the class but cannot be converted safely. The text is
    written for the person who uploaded it."""


class KnownPerBaseSensorFilter:
    """Stand-in for the team's fitted PerBaseSensorFilter: state only, and the
    one transform it performs after fit. Never fitted here."""

    def __setstate__(self, state: Any) -> None:
        self.__dict__.update(state if isinstance(state, dict) else {})

    def transform(self, X: Any) -> Any:
        if isinstance(X, pd.DataFrame):
            return X.iloc[:, self.kept_indices_]
        return np.asarray(X)[:, self.kept_indices_]


@contextlib.contextmanager
def known_classes() -> Iterator[None]:
    """Make `__main__.PerBaseSensorFilter` resolve to the stand-in for the
    duration of one load, and leave `__main__` as it was afterwards."""
    main = sys.modules["__main__"]
    had = hasattr(main, CLASS_NAME)
    previous = getattr(main, CLASS_NAME, None)
    if not had:
        setattr(main, CLASS_NAME, KnownPerBaseSensorFilter)
    try:
        yield
    finally:
        if not had:
            delattr(main, CLASS_NAME)
        else:
            setattr(main, CLASS_NAME, previous)


def _walk(est: Any) -> Iterator[tuple[Any, int, KnownPerBaseSensorFilter]]:
    """(owner pipeline, step index, filter) for every stand-in, at any depth
    of Pipelines and of stacking / voting sub-models."""
    for i, (_, step) in enumerate(getattr(est, "steps", None) or []):
        if isinstance(step, KnownPerBaseSensorFilter):
            yield est, i, step
        else:
            yield from _walk(step)
    subs = getattr(est, "estimators_", None)
    if isinstance(subs, list):
        for sub in subs:
            yield from _walk(sub)


def contains_known_filter(model: Any) -> bool:
    return next(_walk(model), None) is not None


def _check_fields(flt: KnownPerBaseSensorFilter, n_inputs: int) -> list[int]:
    extra = sorted(set(vars(flt)) - _ALLOWED_FIELDS)
    if extra:
        raise KnownFilterRefused(
            f"The model's {CLASS_NAME} holds fields this platform does not know "
            f"({', '.join(extra[:5])}), so it is not the column filter it can "
            "replace safely. Re-save the model with that step replaced by "
            "scikit-learn code."
        )
    kept = getattr(flt, "kept_indices_", None)
    if not isinstance(kept, (list, tuple, np.ndarray)) or len(kept) == 0:
        raise KnownFilterRefused(
            f"The model's {CLASS_NAME} was never fitted (no kept_indices_)."
        )
    try:
        ints = [int(i) for i in kept]
    except (TypeError, ValueError) as err:
        raise KnownFilterRefused(
            f"The model's {CLASS_NAME} keeps columns that are not positions."
        ) from err
    if any(i != k for i, k in zip(ints, kept)) or len(set(ints)) != len(ints):
        raise KnownFilterRefused(
            f"The model's {CLASS_NAME} keeps repeated or non-integer columns."
        )
    if min(ints) < 0 or max(ints) >= n_inputs:
        raise KnownFilterRefused(
            f"The model's {CLASS_NAME} keeps column {max(ints)}, but the bundle "
            f"lists {n_inputs} inputs (features_input)."
        )
    return ints


def _replacement(kept: list[int], inputs: list[str], by_name: bool, nested: bool) -> Any:
    """A fitted ColumnTransformer that keeps `kept`."""
    from sklearn.compose import ColumnTransformer

    if nested:
        return ColumnTransformer([("keep", "passthrough", kept)], remainder="drop").fit(
            np.zeros((2, len(inputs)))
        )
    frame = pd.DataFrame(np.zeros((2, len(inputs))), columns=inputs)
    if by_name:
        return (
            ColumnTransformer(
                [("keep", "passthrough", [inputs[i] for i in kept])],
                remainder="drop",
                verbose_feature_names_out=False,
            )
            .set_output(transform="pandas")
            .fit(frame)
        )
    return ColumnTransformer([("keep", "passthrough", kept)], remainder="drop").fit(frame)


def _next_takes_names(pipeline: Any, index: int, kept: list[int], inputs: list[str]) -> bool:
    steps = pipeline.steps
    if index + 1 >= len(steps):
        return False
    names = getattr(steps[index + 1][1], "feature_names_in_", None)
    return names is not None and [str(n) for n in names] == [inputs[i] for i in kept]


def _predict(model: Any, X: pd.DataFrame) -> np.ndarray:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            return np.asarray(model.predict(X), dtype=float).ravel()
        except Exception:  # noqa: BLE001 — a model fitted on a plain array
            return np.asarray(model.predict(X.to_numpy()), dtype=float).ravel()


def _verification_rows(inputs: list[str]) -> pd.DataFrame:
    rng = np.random.default_rng(20261130)
    k, n = len(inputs), _VERIFY_ROWS // 4
    return pd.DataFrame(
        np.vstack([
            rng.normal(0, 1, (n, k)),
            rng.normal(50, 15, (n, k)),
            rng.uniform(-1000, 5000, (n, k)),
            np.round(rng.uniform(0, 200, (n, k)), 1),
        ]),
        columns=inputs,
    )


def _repoint_ensembles(est: Any) -> None:
    """A stacking / voting model also keeps its sub-models in `estimators`
    and `named_estimators_`; point both at the converted ones."""
    subs = getattr(est, "estimators_", None)
    pairs = getattr(est, "estimators", None)
    if isinstance(subs, list) and isinstance(pairs, list) and len(pairs) == len(subs):
        names = [p[0] for p in pairs]
        est.estimators = list(zip(names, subs))
        named = getattr(est, "named_estimators_", None)
        if named is not None:
            for nm, sub in zip(names, subs):
                named[nm] = sub
        for sub in subs:
            _repoint_ensembles(sub)
    for _, step in getattr(est, "steps", None) or []:
        _repoint_ensembles(step)


def replace_known_filters(
    model: Any, inputs: list[str] | None, log: Callable[..., Any]
) -> Any:
    """The model with every known filter replaced and verified, or the model
    itself when it holds none. Raises `KnownFilterRefused`."""
    if not contains_known_filter(model):
        return model
    if not inputs:
        raise KnownFilterRefused(
            f"The model uses {CLASS_NAME}, whose columns are positions in the "
            "inputs it was fitted on. Upload the bundle with its features_input "
            "list so the platform knows those inputs."
        )
    # The fields first: a filter that is not this class must be refused
    # before its transform runs on anything.
    for _, _, flt in _walk(model):
        _check_fields(flt, len(inputs))
    X = _verification_rows(inputs)
    before = _predict(model, X)

    converted = copy.deepcopy(model)
    replaced = 0
    for owner, index, flt in list(_walk(converted)):
        kept = _check_fields(flt, len(inputs))
        nested = owner is not converted
        by_name = not nested and _next_takes_names(owner, index, kept, inputs)
        owner.steps[index] = (owner.steps[index][0], _replacement(kept, inputs, by_name, nested))
        replaced += 1
    _repoint_ensembles(converted)

    if contains_known_filter(converted) or CLASS_NAME.encode() in pickle.dumps(converted):
        raise KnownFilterRefused(
            f"{CLASS_NAME} is still referenced after the replacement, so the "
            "model cannot run on this platform as it is."
        )
    after = _predict(converted, X)
    if before.shape != after.shape or not np.array_equal(before, after):
        diff = (
            float(np.nanmax(np.abs(before - after)))
            if before.shape == after.shape
            else float("nan")
        )
        raise KnownFilterRefused(
            f"Replacing {CLASS_NAME} changed the model's predictions (largest "
            f"difference {diff:.3g}), so it was not used. Re-save the model with "
            "that step replaced by scikit-learn code."
        )
    log(
        f"{CLASS_NAME} replaced by an equivalent scikit-learn column selection "
        f"({replaced} step(s)); predictions identical on {len(X)} test rows. "
        "Checked against this platform's stand-in for the class, field by field."
    )
    return converted
