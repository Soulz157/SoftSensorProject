"""MODEL-IMPORT-024. The team's PerBaseSensorFilter, recognised and replaced
in the check. Fixtures are pickled with the team's own class registered as
`__main__.PerBaseSensorFilter`, then loaded without it, as the platform does."""

from __future__ import annotations

import pickle
import sys
from contextlib import contextmanager
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.ensemble import StackingRegressor
from sklearn.feature_selection import SelectKBest, f_regression
from sklearn.linear_model import LinearRegression, Ridge
from sklearn.pipeline import Pipeline

from pipelines.imported import ImportedModelRefused, _load, _unwrap_bundle
from pipelines.known_filters import (
    CLASS_NAME,
    KnownFilterRefused,
    replace_known_filters,
)

INPUTS = ["A.PV", "B.PV", "C.PV", "D.PV", "E.PV"]


class PerBaseSensorFilter(BaseEstimator, TransformerMixin):
    """The training team's class, as pasted (fit simplified to keep 3 cols)."""

    def __init__(self, feature_to_base=None, max_per_base=2):
        self.feature_to_base = feature_to_base or {}
        self.max_per_base = max_per_base

    def fit(self, X, y):
        self.kept_indices_ = [0, 2, 4]
        return self

    def transform(self, X):
        if isinstance(X, pd.DataFrame):
            return X.iloc[:, self.kept_indices_]
        return np.asarray(X)[:, self.kept_indices_]


@contextmanager
def as_main_class():
    PerBaseSensorFilter.__module__ = "__main__"
    PerBaseSensorFilter.__qualname__ = CLASS_NAME
    main = sys.modules["__main__"]
    setattr(main, CLASS_NAME, PerBaseSensorFilter)
    try:
        yield
    finally:
        delattr(main, CLASS_NAME)


def _frame(n: int = 200) -> pd.DataFrame:
    rng = np.random.default_rng(0)
    return pd.DataFrame(rng.normal(50, 10, (n, len(INPUTS))), columns=INPUTS)


def _y(X: pd.DataFrame) -> np.ndarray:
    return 2 * X["A.PV"].to_numpy() - X["C.PV"].to_numpy() + 0.5 * X["E.PV"].to_numpy()


def _dump(tmp_path: Path, obj) -> Path:
    path = tmp_path / "model.joblib"
    with as_main_class():
        joblib.dump(obj, path)
    assert not hasattr(sys.modules["__main__"], CLASS_NAME)
    return path


def _log(*_a, **_k) -> None:
    return None


def _load_and_replace(path: Path, inputs=INPUTS):
    loaded, caught = _load(path)
    model, order = _unwrap_bundle(loaded)
    return replace_known_filters(model, inputs if order is None else order, _log)


def test_a_dataframe_pipeline_is_converted_and_predicts_the_same(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([
        ("per_base", PerBaseSensorFilter()),
        ("select", SelectKBest(f_regression, k=2)),
        ("model", Ridge()),
    ]).fit(X, _y(X))
    expected = pipe.predict(X)

    converted = _load_and_replace(_dump(tmp_path, {"pipeline": pipe, "features_input": INPUTS}))

    assert CLASS_NAME.encode() not in pickle.dumps(converted)
    np.testing.assert_array_equal(converted.predict(X), expected)
    # Inputs stay the bundle's full list, so the reference file still matches.
    assert list(converted.feature_names_in_) == INPUTS
    assert not hasattr(sys.modules["__main__"], CLASS_NAME)


def test_a_pipeline_fitted_on_an_array_keeps_positions(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([("per_base", PerBaseSensorFilter()), ("model", LinearRegression())])
    pipe.fit(X.to_numpy(), _y(X))
    expected = pipe.predict(X.to_numpy())

    converted = _load_and_replace(_dump(tmp_path, {"pipeline": pipe, "features_input": INPUTS}))

    np.testing.assert_allclose(converted.predict(X), expected, rtol=0, atol=0)


def test_stacking_sub_pipelines_are_converted(tmp_path) -> None:
    X = _frame()
    sub = lambda: Pipeline([("per_base", PerBaseSensorFilter(feature_to_base={"A.PV": "A"})), ("m", Ridge())])  # noqa: E731
    stack = StackingRegressor([("a", sub()), ("b", sub())], final_estimator=Ridge(), cv=3)
    stack.fit(X.to_numpy(), _y(X))
    expected = stack.predict(X.to_numpy())

    converted = _load_and_replace(_dump(tmp_path, {"pipeline": stack, "features_input": INPUTS}))

    assert CLASS_NAME.encode() not in pickle.dumps(converted)
    np.testing.assert_array_equal(converted.predict(X.to_numpy()), expected)


def test_refuses_a_filter_holding_fields_it_does_not_know(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([("per_base", PerBaseSensorFilter()), ("model", Ridge())]).fit(X, _y(X))
    pipe.steps[0][1].secret_rule_ = "does more than select columns"

    with pytest.raises(KnownFilterRefused, match="does not know"):
        _load_and_replace(_dump(tmp_path, {"pipeline": pipe, "features_input": INPUTS}))


def test_refuses_kept_columns_outside_the_inputs(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([("per_base", PerBaseSensorFilter()), ("model", Ridge())]).fit(X, _y(X))

    with pytest.raises(KnownFilterRefused, match="lists 3 inputs"):
        _load_and_replace(
            _dump(tmp_path, {"pipeline": pipe, "features_input": INPUTS[:3]})
        )


def test_refuses_without_the_bundles_input_list(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([("per_base", PerBaseSensorFilter()), ("model", Ridge())]).fit(X, _y(X))

    with pytest.raises(KnownFilterRefused, match="features_input"):
        _load_and_replace(_dump(tmp_path, pipe), inputs=None)


def test_a_model_without_the_class_is_untouched(tmp_path) -> None:
    X = _frame()
    pipe = Pipeline([("model", Ridge())]).fit(X, _y(X))
    loaded, _ = _load(_dump(tmp_path, pipe))
    assert replace_known_filters(loaded, INPUTS, _log) is loaded


def test_any_other_unknown_class_is_still_refused(tmp_path) -> None:
    path = tmp_path / "other.joblib"
    path.write_bytes(
        b"\x80\x04\x95\x1d\x00\x00\x00\x00\x00\x00\x00\x8c\x08__main__\x94\x8c\x0bSomeOtherOne\x94\x93\x94."
    )
    with pytest.raises(ImportedModelRefused, match="could not be loaded"):
        _load(path)
