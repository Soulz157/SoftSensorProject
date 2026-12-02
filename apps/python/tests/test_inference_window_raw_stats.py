"""MODEL-IMPORT-004. Live drift aggregates for an imported model are taken in RAW
units. Before this they were silently absent (`None`): the function found no
scalingParams to cover anything with, so drift monitoring was blind for every
imported model while looking merely "not computed yet".
"""

from __future__ import annotations

import pandas as pd

from services import inference_window_service as service

RAW_SPEC = {"rawInput": True, "scaling": [], "scalingParams": {}}
TRAINED_SPEC = {
    "scaling": [],
    "scalingParams": {
        "a": {"min": 0.0, "max": 10.0},
        "b": {"min": 0.0, "max": 10.0},
    },
}


def _window() -> pd.DataFrame:
    return pd.DataFrame({"a": [0.0004, 5.0, 10.0], "b": [1.0, 2.0, 3.0]})


def test_an_imported_models_window_is_summarised_in_raw_units() -> None:
    stats = service._scaled_feature_stats(_window(), ["a", "b"], RAW_SPEC)

    assert stats is not None and set(stats) == {"a", "b"}
    assert stats["a"]["n"] == 3
    assert stats["a"]["min"] == 0.0004 and stats["a"]["max"] == 10.0
    assert stats["b"]["sum"] == 6.0


def test_a_column_the_window_does_not_carry_is_skipped_not_invented() -> None:
    stats = service._scaled_feature_stats(_window(), ["a", "missing"], RAW_SPEC)

    assert stats is not None and set(stats) == {"a"}
    assert service._scaled_feature_stats(_window(), ["missing"], RAW_SPEC) is None


def test_a_trained_models_window_is_still_summarised_after_scaling() -> None:
    stats = service._scaled_feature_stats(_window(), ["a", "b"], TRAINED_SPEC)

    assert stats is not None
    assert stats["a"]["max"] == 1.0  # 10 on a [0, 10] minmax scale
    assert stats["b"]["max"] == 0.3
