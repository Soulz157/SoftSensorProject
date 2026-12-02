"""MODEL-SERVE-002-T04/T06. Column-naming, coverage-guard refusal, and the
target-derived history guard — all against a trivial fitted model so the
result value itself is not the point.
"""

from __future__ import annotations

import pytest

from services.predict import (
    PredictError,
    assert_history_satisfies_target_derivation,
    check_input_tags,
    required_history_rows,
    rows_to_predictions,
)


class _SumModel:
    """predict(X) = row sum — deterministic, no real fit needed for these tests."""

    def predict(self, X):
        return X.sum(axis=1).to_numpy()


def _descriptor(**overrides) -> dict:
    base = {
        "featureColumns": ["a", "b"],
        "scalers": {},
        "scalingParams": {
            "a": {"min": 0.0, "max": 10.0},
            "b": {"min": 0.0, "max": 10.0},
        },
        "derivedFromTarget": [],
    }
    base.update(overrides)
    return base


def test_missing_column_named_in_error() -> None:
    with pytest.raises(PredictError, match=r"\['b'\]"):
        rows_to_predictions(_SumModel(), _descriptor(), [{"a": 1.0}])


def test_coverage_guard_refuses_an_uncovered_feature_column() -> None:
    """The empty-scaling-array trap, reached from the predict side: a
    feature column with no scalingParams entry must refuse rather than
    silently re-fit on this single request's own statistics."""
    descriptor = _descriptor(scalingParams={"a": {"min": 0.0, "max": 10.0}})
    with pytest.raises(PredictError, match="b"):
        rows_to_predictions(_SumModel(), descriptor, [{"a": 1.0, "b": 2.0}])


def test_happy_path_scales_and_predicts() -> None:
    descriptor = _descriptor()
    predictions, scaled = rows_to_predictions(
        _SumModel(), descriptor, [{"a": 5.0, "b": 5.0}]
    )
    # minmax(5, 0, 10) = 0.5 for both columns -> sum = 1.0
    assert predictions == pytest.approx([1.0])
    assert list(scaled.columns) == ["a", "b"]
    assert scaled["a"].tolist() == pytest.approx([0.5])


def test_column_order_is_enforced_regardless_of_request_key_order() -> None:
    descriptor = _descriptor()
    predictions, _scaled = rows_to_predictions(
        _SumModel(), descriptor, [{"b": 10.0, "a": 0.0}]
    )
    assert predictions == pytest.approx([1.0])


# ── MODEL-SERVE-002: check_input_tags ──────────────────────────────────────
#
# `frame[feature_columns]` in rows_to_predictions silently drops any key a
# caller sent that isn't a required column — a typo'd or stale tag name
# never surfaces anywhere. check_input_tags is the pure computation behind
# the /predict response's `inputTagCheck` field: what did the caller send,
# and which of it went unused.


def test_check_input_tags_flags_an_extra_key_as_unused() -> None:
    received, unused = check_input_tags([{"a": 1.0, "b": 2.0, "c": 3.0}], ["a", "b"])
    assert received == ["a", "b", "c"]
    assert unused == ["c"]


def test_check_input_tags_reports_no_unused_when_request_matches_exactly() -> None:
    received, unused = check_input_tags([{"a": 1.0, "b": 2.0}], ["a", "b"])
    assert received == ["a", "b"]
    assert unused == []


def test_check_input_tags_preserves_first_seen_order_not_sorted() -> None:
    # Deliberately NOT alphabetical — "z" arrives before "a" in the request,
    # and the caller should see it in the order they sent it, not a sorted
    # rewrite that hides which row a stray key came from.
    received, unused = check_input_tags([{"z": 1.0, "a": 2.0}], ["a"])
    assert received == ["z", "a"]
    assert unused == ["z"]


def test_check_input_tags_dedupes_a_repeated_extra_across_rows() -> None:
    received, unused = check_input_tags(
        [{"a": 1.0, "c": 9.0}, {"a": 2.0, "c": 9.0}], ["a"]
    )
    assert received == ["a", "c"]
    assert unused == ["c"]


def test_check_input_tags_unions_keys_that_only_appear_in_a_later_row() -> None:
    """One row's extra key does not get lost because an earlier row didn't
    carry it — check_input_tags looks across the whole request, not just
    the first row."""
    received, unused = check_input_tags(
        [{"a": 1.0}, {"a": 2.0, "d": 5.0}], ["a"]
    )
    assert received == ["a", "d"]
    assert unused == ["d"]


def test_check_input_tags_empty_rows_reports_nothing_received() -> None:
    received, unused = check_input_tags([], ["a", "b"])
    assert received == []
    assert unused == []


def test_target_history_guard_passes_when_empty_derivation() -> None:
    assert_history_satisfies_target_derivation(_descriptor(), [{"a": 1.0}])


def test_target_history_guard_refuses_missing_history_column() -> None:
    descriptor = _descriptor(derivedFromTarget=["lag_1"])
    with pytest.raises(PredictError, match="lag_1"):
        assert_history_satisfies_target_derivation(descriptor, [{"a": 1.0}])


def test_target_history_guard_passes_when_history_present() -> None:
    descriptor = _descriptor(derivedFromTarget=["lag_1"])
    assert_history_satisfies_target_derivation(
        descriptor, [{"a": 1.0, "lag_1": 3.0}]
    )


# ── MODEL-SERVE-002-V03: the fabricated target-derived fixture ────────────
#
# No real feature_spec.json in this system has a non-empty
# derived_from_target (0 of 21, per MODEL-SERVE-000-T04's live census), so
# this class of model is exercised here by construction. The recipe below is
# the shape build_feature_spec would emit for "lag 3 of the target, then a
# 12-wide rolling mean OF that lag" — the compounding case, whose depth
# (12 + 3 = 15) a non-compounding implementation would under-report as 12.

_TARGET = "S204FBP.lab"

_TARGET_DERIVED_RECIPE = [
    {"kind": "lag", "tag": _TARGET, "k": 3},
    {"kind": "rolling", "tag": f"{_TARGET}__lag3", "window": 12, "agg": "mean"},
]


def _target_derived_descriptor(**overrides) -> dict:
    lag_col = f"{_TARGET}__lag3"
    roll_col = f"{lag_col}__roll12_mean"
    base = {
        "featureColumns": ["a", lag_col, roll_col],
        "scalers": {},
        "scalingParams": {
            "a": {"min": 0.0, "max": 10.0},
            lag_col: {"min": 0.0, "max": 10.0},
            roll_col: {"min": 0.0, "max": 10.0},
        },
        "derivedFromTarget": [lag_col, roll_col],
        "features": _TARGET_DERIVED_RECIPE,
    }
    base.update(overrides)
    return base


def test_v03_required_history_rows_compounds_through_the_recipe() -> None:
    """15, not 12: the rolling(12) sits on top of a lag(3), so the recipe
    reaches back both. Same compounding prepare_holdout_for_run refuses on."""
    assert required_history_rows(_target_derived_descriptor()) == 15


def test_v03_history_less_request_is_refused_naming_columns_and_depth() -> None:
    descriptor = _target_derived_descriptor()
    with pytest.raises(PredictError) as exc:
        assert_history_satisfies_target_derivation(descriptor, [{"a": 1.0}])
    message = str(exc.value)
    # Names WHICH history is missing...
    assert f"{_TARGET}__lag3" in message
    # ...and HOW FAR BACK the caller must go to produce it, which is the
    # half a bare presence check leaves the caller unable to act on.
    assert "15 consecutive prior observation(s)" in message


def test_v03_request_carrying_the_full_history_columns_is_accepted() -> None:
    descriptor = _target_derived_descriptor()
    lag_col = f"{_TARGET}__lag3"
    roll_col = f"{lag_col}__roll12_mean"
    assert_history_satisfies_target_derivation(
        descriptor, [{"a": 1.0, lag_col: 2.0, roll_col: 3.0}]
    )


def test_v03_partial_history_across_rows_is_still_refused() -> None:
    """One row carrying the column does not excuse another that omits it —
    a batch is refused if ANY row is short, since the missing row would
    otherwise predict from an absent lag."""
    descriptor = _target_derived_descriptor()
    lag_col = f"{_TARGET}__lag3"
    roll_col = f"{lag_col}__roll12_mean"
    with pytest.raises(PredictError, match=lag_col):
        assert_history_satisfies_target_derivation(
            descriptor,
            [
                {"a": 1.0, lag_col: 2.0, roll_col: 3.0},
                {"a": 1.0, roll_col: 3.0},
            ],
        )


def test_required_history_rows_is_zero_when_no_recipe_is_carried() -> None:
    """A descriptor with no `features` (a spec read before the field was
    passed through) reports unknown depth as 0 rather than fabricating a
    number, and the refusal then simply omits the depth sentence."""
    descriptor = _target_derived_descriptor(features=[])
    assert required_history_rows(descriptor) == 0
    with pytest.raises(PredictError) as exc:
        assert_history_satisfies_target_derivation(descriptor, [{"a": 1.0}])
    assert "consecutive prior observation" not in str(exc.value)


def test_required_history_rows_survives_an_unreadable_recipe() -> None:
    """An unparseable recipe must not turn a satisfiable request into a
    500 — depth is advisory context on a refusal, not itself a gate."""
    descriptor = _target_derived_descriptor(
        features=[{"kind": "lag", "tag": "x"}]  # no `k`
    )
    assert required_history_rows(descriptor) == 0


class _EchoModel:
    """Returns its first column, so the test reads exactly what predict() got."""

    def predict(self, X):
        self.seen = X.copy()
        return X.iloc[:, 0].to_numpy()


def test_imported_model_receives_the_raw_values_and_needs_no_scaling_params() -> None:
    """MODEL-IMPORT-001. The uploaded Pipeline carries its own preprocessing:
    the platform must hand it the tag values untouched (no minmax, no
    3-decimal rounding) and must not demand scalingParams it never recorded."""
    model = _EchoModel()
    descriptor = _descriptor(algorithm="imported", scalingParams={})
    predictions, scaled = rows_to_predictions(
        model, descriptor, [{"b": 7.0, "a": 0.00042}]
    )
    # Column order still follows featureColumns, regardless of key order.
    assert list(model.seen.columns) == ["a", "b"]
    assert model.seen["a"].tolist() == [0.00042]
    assert model.seen["b"].tolist() == [7.0]
    assert predictions == [0.00042]
    assert scaled["a"].tolist() == [0.00042]


def test_trained_model_path_is_unchanged_by_the_raw_input_marker() -> None:
    model = _EchoModel()
    descriptor = _descriptor(algorithm="ridge")
    predictions, _ = rows_to_predictions(model, descriptor, [{"a": 5.0, "b": 5.0}])
    assert predictions == pytest.approx([0.5])  # minmax(5, 0, 10)


def test_a_trained_model_with_missing_scaling_params_is_still_refused() -> None:
    descriptor = _descriptor(
        algorithm="ridge", scalingParams={"a": {"min": 0.0, "max": 10.0}}
    )
    with pytest.raises(PredictError, match="b"):
        rows_to_predictions(_EchoModel(), descriptor, [{"a": 1.0, "b": 2.0}])
