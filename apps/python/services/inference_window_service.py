"""MODEL-SERVE-006. Materialize ONE scheduled inference window: fetch,
apply the pinned recipe's features, trim to the window's own boundaries,
and drop (never impute) any row with a Bad feature cell.

Division of labour restated from `artifact_service.py`'s own header,
because it applies identically here: NestJS owns the schedule, the window
row, and its idempotency key; this module owns the data and holds the only
source credentials in the call.

Deliberately NOT `artifact_service.materialize`: that function commits an
immutable, versioned dataset artifact under `drafts/`/`datasets/` — this
one writes a disposable, overwrite-on-retry scoring input under
`inference/`, and it applies a PINNED recipe (`feature_spec.json`'s
`features`) rather than accepting a fresh one from the caller, mirroring
`replay_holdout_for_run`'s relationship to `replay_holdout` one entity
over.

decisions.batch_input_is_pre_scale (pipelines/batch.py) applies here
identically: this module never calls `to_model_ready` to produce the frame
it WRITES — that frame carries feature columns in RAW engineering units,
plus their `__status` sidecars (required by `assert_frame_shape`, and
re-derived to all-Good by the container's own `to_model_ready` regardless).
The container applies the fitted transform, exactly as MODEL-SERVE-002's
synchronous /predict and MODEL-SERVE-003's batch input already do, so the
three paths cannot disagree about what scaling means.

MODEL-SERVE-001-T17 amendment, narrated rather than silent: this module now
ALSO computes drift aggregates (`_scaled_feature_stats`) and PSI histograms
(`_psi_histograms`) from this same cleaned frame before it is written. The
boundary above is unchanged — `to_model_ready` is called on a THROWAWAY
SCALED COPY, purely to derive sufficient statistics in the same units
`column_stats.json` was built in, never to alter what gets persisted to
`inference/`. See both helpers' own doc comments for why this does not
reopen the "three paths must agree" question the paragraph above raises.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from typing import Any

import pandas as pd

from intergrations.object_store import (
    INFERENCE_CONTEXT_FILENAME,
    INFERENCE_INPUT_FILENAME,
    STATUS_BAD,
    STATUS_GOOD,
    STATUS_QUESTIONABLE,
    TIMESTAMP_COLUMN,
    inference_window_key,
    status_column,
)
from intergrations.object_store import missing_pct as _missing_pct
from intergrations.object_store import (
    is_committed_artifact_key,
    is_draft_run_key,
    is_model_run_key,
)
from schemas.preprocess import (
    EvalFrameCell,
    EvalFrameRow,
    FeatureConfigRequest,
    InferenceEvalFrameRequest,
    InferenceWindowMaterializeRequest,
    ReferenceCompareRequest,
)
from services.boxplot_service import good_values
from services.data_service import parse_interval
from services.data_source_service import PIDataSourceService, SQLDataSourceService
from services.feature_service import (
    apply_features,
    drop_bad_feature_rows,
    select_columns,
)
from services.feature_spec_service import max_replay_lookback
from services.frame_service import (
    diagnose_empty_pi_fetch,
    from_pi_response,
    from_sql_response,
    rename_mapped_tags,
    utc_iso,
    utc_to_wall_clock,
)
from softsensor_scaling import (
    DEFAULT_SCALER,
    assert_scaling_coverage,
    bucket_histogram,
    to_model_ready,
)

_pi = PIDataSourceService()
_sql = SQLDataSourceService()

# Same format `data_service._fmt_pi_time` uses, and the shape
# `PIFetchRequest.start_time`/`end_time`'s own examples already show — a
# naive absolute string every downstream parser here (`parse_timestamp`,
# `pd.to_datetime`) already accepts.
_TIME_FMT = "%Y-%m-%d %H:%M:%S.%f"


def _as_mapping(response: Any) -> dict[str, Any]:
    """Pydantic response -> plain dict for `frame_service`. Same one-line
    adapter `artifact_service._as_mapping` defines — kept local rather than
    imported, since importing an underscore-prefixed name across modules
    would read as reaching into that module's internals for something this
    small and stateless."""
    return response.model_dump() if hasattr(response, "model_dump") else dict(response)


def _psi_histograms(
    frame: pd.DataFrame, feature_columns: list[str], spec: Mapping[str, Any]
) -> dict[str, dict[str, Any]] | None:
    """MODEL-SERVE-001-T17. Bucket this window's own cleaned, RAW frame
    against each tag's frozen `feature_spec.json` PSI reference
    (`psiRefEdges`/`psiBinCount`/`psiBinMode`) — the window-plane
    counterpart of `apps/serving`'s `prediction_log.bucket_histograms`,
    delegating to the SAME shared primitive (`softsensor_scaling.
    bucket_histogram`) so a value bins identically whether it arrived via a
    live `/predict` request or a scheduled window.

    Called AFTER `drop_bad_feature_rows`, so every kept cell is already
    Good — `good_values` (the same Good-cell filter `compute_psi_ref_edges`
    itself uses to FIT the reference) is used anyway, for identical
    selection semantics on both sides of the comparison rather than a
    second, merely-equivalent filter.

    A tag missing ANY of the three spec fields is SKIPPED, never given a
    fabricated all-zero histogram — same discipline `prediction-log.
    authorized.service.ts`'s `resolvePsiReference` applies one layer up.
    Returns `None` (not `{}`) when nothing was bucketable at all, so the
    caller can tell "computed, no tag had a reference" from "present but
    empty" — the convention `apps/serving`'s own `bucket_histograms`
    already sets.
    """
    edges_by_tag = spec.get("psiRefEdges") or {}
    bin_count_by_tag = spec.get("psiBinCount") or {}
    bin_mode_by_tag = spec.get("psiBinMode") or {}

    result: dict[str, dict[str, Any]] = {}
    for column in feature_columns:
        edges = edges_by_tag.get(column)
        bin_mode = bin_mode_by_tag.get(column)
        if not edges or bin_count_by_tag.get(column) is None or bin_mode is None:
            continue
        result[column] = bucket_histogram(good_values(frame, column), edges, bin_mode)

    return result or None


def _column_aggregate(values: pd.Series) -> dict[str, float]:
    """`{n, sum, sumsq, min, max}` — same shape and same `n=0` zero-fill
    convention as `apps/serving`'s own `prediction_log._column_aggregate`,
    duplicated rather than cross-imported: apps/python and apps/serving are
    separate deployables, the same reasoning this module's own `_as_mapping`
    already gives for its local copy of that adapter."""
    arr = values.to_numpy(dtype=float)
    if arr.size == 0:
        return {"n": 0, "sum": 0.0, "sumsq": 0.0, "min": 0.0, "max": 0.0}
    return {
        "n": int(arr.size),
        "sum": float(arr.sum()),
        "sumsq": float((arr * arr).sum()),
        "min": float(arr.min()),
        "max": float(arr.max()),
    }


def _scaled_feature_stats(
    frame: pd.DataFrame, feature_columns: list[str], spec: Mapping[str, Any]
) -> dict[str, dict[str, float]] | None:
    """MODEL-SERVE-001-T17. Sufficient statistics per feature column, in
    MODEL-READY (scaled) units — the window-plane counterpart of
    `PredictionLog.featureStats`, so the drift z-score's baseline
    (`column_stats.json`, itself built over the SCALED GOLD frame) is
    compared against a live population in the same units. `None` (not
    `{}`) exactly when NO tag was coverable — same "absent means nothing
    computed" convention `_psi_histograms` sets; an all-`n:0` result for a
    covered-but-empty frame (a SKIPPED window) is a different, legitimate
    state and stays a real dict.

    Amends this module's own header claim ("never calls `to_model_ready`
    [to produce the frame it writes]"): what runs here is a THROWAWAY
    scaled COPY, computed only to derive these aggregates, via the SAME
    shared `to_model_ready` and the SAME persisted `scalingParams` every
    other path in this system scales with — never a fourth
    reimplementation that could silently disagree. Nothing here is
    written to object storage.

    `fitted_params` (`spec["scalingParams"]`) is load-bearing, not
    optional: without it `to_model_ready` would FIT on this window's own
    18-60 rows instead of applying what the model actually trained on —
    the exact silently-wrong transform DS-LAKE-018-T02 exists to prevent,
    one layer over.

    A tag whose scaler is not `"none"` but has NO `scalingParams` entry is
    EXCLUDED from the result, never scaled with re-fit params. This is a
    real, expected state — `to_model_ready`'s own docstring: a `"none"`-
    scaled tag and a zero-finite-value `"robust"` tag are both legitimately
    absent from `scalingParams` — not a corrupt spec. The exclusion is
    verified via `assert_scaling_coverage` against exactly the tag set
    about to be scaled (never the full `feature_columns` list — one
    uncovered tag must not fail the whole window), so a bug in this
    partition itself raises loudly rather than silently re-fitting.
    """
    # MODEL-IMPORT-004. An imported model's artifact is raw and nothing scaled
    # it, so its live window is summarised in raw units — the same units its
    # `column_stats.json` baseline was built in. (Without this the function
    # found no scalingParams, covered nothing, and returned None: live drift
    # was silently blind for every imported model.)
    if spec.get("rawInput"):
        raw_covered = [c for c in feature_columns if c in frame.columns]
        return {c: _column_aggregate(frame[c]) for c in raw_covered} or None

    scalers = {entry["tag"]: entry["method"] for entry in (spec.get("scaling") or [])}
    fitted_params = spec.get("scalingParams") or {}

    covered = [
        tag
        for tag in feature_columns
        if scalers.get(tag, DEFAULT_SCALER) == "none" or tag in fitted_params
    ]
    assert_scaling_coverage(covered, scalers, fitted_params)

    scaled, _used_params = to_model_ready(frame, covered, scalers, fitted_params)
    return {
        column: _column_aggregate(scaled[column]) for column in covered
    } or None


def _target_aggregates(
    frame: pd.DataFrame, target_column: str | None, spec: Mapping[str, Any]
) -> tuple[dict[str, float] | None, dict[str, Any] | None]:
    """MODEL-SERVE-018-T01. `(target_stats, target_histogram)` for the
    model's TARGET tag — display-only drift/PSI for y, kept out of
    `feature_stats`/`feature_histograms` so nothing that reads those maps
    (model health, the report-level status) ever sees the target
    (MODEL-SERVE-018-D02).

    Must be called BEFORE `select_columns` narrows the target away. Uses
    `good_values` as its own Good-cell filter, since `drop_bad_feature_rows`
    only ever looks at feature cells.

    Stats are RAW units, not scaled: the target is never scaled in GOLD
    (`artifact_service._scalable_tags` excludes it), so its
    `column_stats.json` baseline is raw too. A `target_scaled` spec is the
    one case where that stops being true — stats are `None` then, the same
    refusal `replay_holdout_for_run` makes. The histogram follows
    `_psi_histograms`'s rule: `None` unless all three reference fields exist.
    """
    if not target_column or target_column not in frame.columns:
        return None, None

    values = good_values(frame, target_column)
    values = values[pd.notna(values)]

    stats = (
        None
        if spec.get("target_scaled")
        else _column_aggregate(pd.Series(values, dtype="float64"))
    )

    edges = (spec.get("psiRefEdges") or {}).get(target_column)
    bin_count = (spec.get("psiBinCount") or {}).get(target_column)
    bin_mode = (spec.get("psiBinMode") or {}).get(target_column)
    histogram = (
        bucket_histogram(values, edges, bin_mode)
        if edges and bin_count is not None and bin_mode is not None
        else None
    )
    return stats, histogram


def _tag_observations(
    frame: pd.DataFrame,
    feature_columns: list[str],
) -> dict[str, dict[str, Any]]:
    """MODEL-SERVE-009-T02. The LAST value and arrival status per tag, as of
    this fetch.

    COMPUTED BEFORE `drop_bad_feature_rows`, and that ordering is the whole
    point. MODEL-SERVE-001-T15 measured what happens when `input.parquet` is
    read as a per-tag status surface: the drop removes every row carrying a
    Bad kept-feature cell, so what survives is Good BY CONSTRUCTION and a
    status read off it is the constant `Good` dressed as a measurement.
    Reading the frame here — after `select_columns`, before the drop — is the
    only point where a Bad cell is still visible AND the frame is already
    narrowed to the model's own columns.

    DERIVED FROM THE `{tag}__status` SIDECARS `from_pi_response` ALREADY
    BUILT, never a second status computed some other way: decisions.
    arrival_health_and_pi_quality_are_two_fields keeps this the FETCH PATH's
    arrival health, which is what the pipeline itself acts on. PI's own
    good/questionable/substituted flag lives only on the snapshot path
    (MODEL-SERVE-001-T15) and is deliberately NOT merged in here — one column
    holding whichever flag happened to be available is a field whose meaning
    depends on which path last wrote it.

    `last_value` is the last row's value REGARDLESS of that row's status, and
    `last_status` says which it was. A caller deciding whether a tag has
    changed must read both: a Bad cell still carries a number, and treating
    it as a reading is the fabricate-a-plausible-number trade this ledger has
    refused repeatedly.

    A tag absent from the frame entirely is OMITTED rather than reported with
    a null value — absence of evidence is not evidence, the same rule
    `detectFrozenColumns`' guard (5) applies when it skips an absent column
    rather than reading it as flat.
    """
    if frame.empty:
        return {}

    last = frame.iloc[-1]
    observed_at = last.get(TIMESTAMP_COLUMN)
    out: dict[str, dict[str, Any]] = {}
    for tag in feature_columns:
        if tag not in frame.columns:
            continue
        status_col = status_column(tag)
        raw_status = last.get(status_col)
        value = last.get(tag)
        if pd.isna(value):
            continue
        out[tag] = {
            "last_value": float(value),
            # An absent sidecar is NOT assumed Good — `assert_frame_shape`
            # requires one per tag, so its absence is a real anomaly and
            # reporting Good here would launder it.
            "last_status": (
                int(raw_status) if raw_status is not None and not pd.isna(raw_status)
                else int(STATUS_GOOD) + 1
            ),
            "observed_at": (
                observed_at.isoformat()
                if hasattr(observed_at, "isoformat")
                else str(observed_at)
            ),
        }
    return out


def _recipe_steps(spec: Mapping[str, Any]) -> list:
    """A pinned feature spec's recipe as the steps `apply_features` runs."""
    return [
        FeatureConfigRequest(
            id=entry.get("name") or f"f{i}",
            name=entry.get("name"),
            **entry.get("config", {}),
        ).to_step()
        for i, entry in enumerate(spec.get("features", []))
    ]


def _build_window_frame(store, request) -> tuple[pd.DataFrame, dict, pd.Timestamp, pd.Timestamp]:
    """Fetch -> apply the pinned recipe's features -> trim to the window.

    Shared by `materialize_window` (scheduled scoring, which then DROPS Bad
    rows and writes an artifact) and `evaluation_frame` (the Evaluation page,
    which keeps Bad rows visible and persists nothing). `request` is anything
    with `feature_spec_key`, `window_start`, `window_end`, `interval`, `pi`
    and `sql` -- both request models qualify.

    Returns `(frame, spec, window_start_wall, window_end_wall)`; the frame is
    naive Bangkok wall-clock, still carrying every fetched tag, its
    `__status` sidecar and the computed feature columns.
    """
    spec = store.get_json(request.feature_spec_key)
    step_configs = _recipe_steps(spec)

    # T04: the recipe's own compound lookback, in ROWS (packages/py-scaling
    # softsensor_scaling.features.max_replay_lookback) — converted to a
    # fetch DURATION by `request.interval`, the one cadence value recorded
    # anywhere in this system that can do that conversion (see
    # InferenceWindowMaterializeRequest's own doc comment).
    required_rows = max_replay_lookback(step_configs)
    interval_td = parse_interval(request.interval)

    # T04's own finding, restated: PI tags do not arrive together, so a
    # window ending at now() is structurally complete and factually empty
    # in places. window_start/window_end already have the schedule's
    # configured lag baked in by the caller (the tick computes
    # windowEnd = now() - lag before this endpoint is ever called) — this
    # function only widens the FETCH for lookback, never applies a lag of
    # its own.
    window_start_wall = utc_to_wall_clock(request.window_start)
    window_end_wall = utc_to_wall_clock(request.window_end)
    # MODEL-SERVE-043. A sequence model's lead-in: `context_rows` more rows
    # BEFORE window_start, kept through the trim below (and split off by
    # `materialize_window`). The feature lookback pads in front of THAT, so
    # the first lead-in row's lag/rolling values are as correct as row one's.
    # 0 (every non-sequence caller, and `evaluation_frame`) changes nothing.
    context_rows = getattr(request, "context_rows", 0) or 0
    lead_start_wall = window_start_wall - context_rows * interval_td
    fetch_start_wall = lead_start_wall - required_rows * interval_td

    pi_payload: Mapping[str, Any] | None = None
    if request.pi is not None:
        widened = request.pi.model_copy(
            update={
                "start_time": fetch_start_wall.strftime(_TIME_FMT),
                "end_time": window_end_wall.strftime(_TIME_FMT),
            }
        )
        # `_pi.fetch` is a coroutine; this module runs inside a worker
        # thread with no event loop of its own — same reasoning
        # `artifact_service.materialize` states on its own identical call.
        response = asyncio.run(
            _pi.fetch(widened, interval=widened.summary_duration or request.interval)
        )
        # Kept as a mapping rather than passed straight through: the per-tag
        # status/error this payload carries is the ONLY record of whether an
        # empty result means "no samples" or "never reached the historian",
        # and building the frame discards it.
        pi_payload = _as_mapping(response)
        frame = from_pi_response(pi_payload)
    else:
        sql_spec = request.sql
        assert sql_spec is not None  # guaranteed by the request's own validator
        widened_query = sql_spec.query.model_copy(
            update={
                "start_time": fetch_start_wall.strftime(_TIME_FMT),
                "end_time": window_end_wall.strftime(_TIME_FMT),
            }
        )
        frame = from_sql_response(
            _as_mapping(_sql.query(widened_query)),
            timestamp_column=sql_spec.timestamp_column,
            tags=sql_spec.tags,
        )

    # MODEL-SERVE-037-T03. Before the recipe runs: it, the scalers and the
    # model all address columns by their TRAINING names.
    frame = rename_mapped_tags(frame, request.column_tag_map)

    if len(frame) == 0:
        # Two different failures used to share one sentence, and the sentence
        # described only one of them. A fetch that never reached the
        # historian is not a tag-selection problem, and telling an operator
        # to "check the fetch config" while DNS is failing costs them the
        # afternoon. The source's own error wins whenever it reported one.
        diagnosis = (
            diagnose_empty_pi_fetch(pi_payload) if pi_payload is not None else None
        )
        if diagnosis:
            raise ValueError(
                "Could not read the source for this window's fetch range "
                f"[{fetch_start_wall}, {window_end_wall}): {diagnosis}"
            )
        raise ValueError(
            "The source returned no rows for this window's fetch range "
            f"[{fetch_start_wall}, {window_end_wall}) — the source answered "
            "but had no data in that range. Check the tag selection and "
            "whether the historian actually holds data this far back."
        )

    # Feature computation runs on the WIDENED frame (lookback padding
    # included), same order replay_holdout itself uses — a later config
    # may read an earlier config's own derived column, and lag/rolling need
    # the padding rows to compute correctly for rows near window_start.
    frame = apply_features(frame, step_configs)

    # Trim AFTER feature computation — the padding rows were scaffolding
    # for lag/rolling, never rows to score (replay_holdout's own phrasing).
    frame = frame[
        (frame[TIMESTAMP_COLUMN] >= lead_start_wall)
        & (frame[TIMESTAMP_COLUMN] < window_end_wall)
    ].reset_index(drop=True)

    if not (frame[TIMESTAMP_COLUMN] >= window_start_wall).any():
        raise ValueError(
            "The fetch returned rows, but none fell inside this window's "
            f"own boundaries [{window_start_wall}, {window_end_wall}) — "
            "the fetch config's tag/time range likely does not cover it."
        )

    return frame, spec, window_start_wall, window_end_wall


def materialize_window(
    store, request: InferenceWindowMaterializeRequest
) -> dict[str, Any]:
    """MODEL-SERVE-006-T04/T05/T06. Returns
    `{object_key, row_count, scored_rows, missing_pct, checksum}` —
    `InferenceWindowMaterializeResponse`'s own field set.

    `row_count` counts rows inside [window_start, window_end) BEFORE
    dropping any Bad-feature row; `scored_rows` counts what is actually
    written. The gap between them, divided by `row_count`, is
    `missing_pct` — the same relationship MODEL-FLOW-010-T06's holdout
    `missingPct` already has to its own row counts.
    """
    frame, spec, window_start_wall, window_end_wall = _build_window_frame(
        store, request
    )
    # MODEL-SERVE-043. Split the lead-in off FIRST: every figure below
    # (tag observations, target and feature aggregates, row counts,
    # missing_pct) describes THIS window, never the history before it.
    context = frame[frame[TIMESTAMP_COLUMN] < window_start_wall].reset_index(
        drop=True
    )
    frame = frame[frame[TIMESTAMP_COLUMN] >= window_start_wall].reset_index(
        drop=True
    )

    # Narrow to exactly the model's own feature columns (+ their status
    # sidecars, kept — assert_frame_shape requires every tag to carry one,
    # and to_model_ready's own doc comment states it re-derives them to
    # all-Good regardless, so keeping them costs nothing and loses nothing).
    # MODEL-SERVE-009-T02/T05. Read BEFORE `select_columns` as well as before
    # the Bad-row drop, and the ORDER matters twice over. After the drop,
    # every surviving row is Good by construction (MODEL-SERVE-001-T15
    # measured that). After `select_columns`, the TARGET tag is gone — it is
    # not a feature, so it is narrowed away like any other unused base tag —
    # and the target's own held value is exactly what T05 needs. Here the
    # frame still carries every fetched tag plus its `__status` sidecar.
    tag_observations = _tag_observations(
        frame,
        [
            *request.feature_columns,
            *([request.target_column] if request.target_column else []),
        ],
    )

    # MODEL-SERVE-018-T01. Same "before select_columns" constraint as
    # `_tag_observations` above — the target is narrowed away next line.
    target_stats, target_histogram = _target_aggregates(
        frame, request.target_column, spec
    )

    frame = select_columns(frame, request.feature_columns)

    row_count = len(frame)
    rate = _missing_pct(frame)

    # T05: NEVER IMPUTED. A row carrying any Bad kept-feature cell is
    # dropped entirely, not filled — the same rule and the same reason
    # MODEL-FLOW-010-T06's holdout missingPct states on itself, and the
    # exact trap to_model_ready's own docstring names: scaling silently
    # launders a Bad cell holding a real number to Good, with the evidence
    # gone afterward. This MUST run before any scaling — the container
    # still owns the transform that scores this frame; this module's own
    # `to_model_ready` calls below (module docstring's T17 amendment) are a
    # throwaway copy for drift aggregates only, and both run AFTER this
    # line for the identical reason.
    frame, _dropped = drop_bad_feature_rows(frame, request.feature_columns)
    scored_rows = len(frame)

    # MODEL-SERVE-001-T17. Both derived from this same cleaned, RAW frame —
    # `None`/`{}` are legitimate ("no reference" / "no covered tag"), never
    # an error, so a spec that predates T13 (no psiRefEdges) or a window
    # with zero scored rows still returns cleanly.
    feature_histograms = _psi_histograms(frame, request.feature_columns, spec)
    feature_stats = _scaled_feature_stats(frame, request.feature_columns, spec)

    # Filename-keyed, built HERE — never accepted from the caller. inference/
    # has exactly one writer and one key-builder (this module), the same
    # arrangement object_store.SERVING_LOG_ROOT already documents for
    # itself; a target_key field on the request would be a second builder
    # for a root only this side is meant to own.
    target_key = inference_window_key(
        request.model_id,
        request.model_version_id,
        request.dt,
        request.hour,
        INFERENCE_INPUT_FILENAME,
    )
    stats = store.put_frame(frame, target_key, overwrite=request.overwrite)

    # MODEL-SERVE-043. The same narrowing and the same never-imputed Bad-row
    # drop as the window's own rows: a dropped lead-in row leaves a gap the
    # container sees in the timestamps, and it then refuses to score a row
    # whose history crosses it — exactly what it does for a gap inside the
    # window. No Good lead-in row left means no file, not an empty one.
    context_result: dict[str, Any] = {
        "context_object_key": None,
        "context_checksum": None,
        "context_rows": 0,
    }
    if request.context_rows > 0 and len(context) > 0:
        context = select_columns(context, request.feature_columns)
        context, _ = drop_bad_feature_rows(context, request.feature_columns)
        if len(context) > 0:
            context_stats = store.put_frame(
                context,
                inference_window_key(
                    request.model_id,
                    request.model_version_id,
                    request.dt,
                    request.hour,
                    INFERENCE_CONTEXT_FILENAME,
                ),
                overwrite=request.overwrite,
            )
            context_result = {
                "context_object_key": context_stats.object_key,
                "context_checksum": context_stats.checksum,
                "context_rows": len(context),
            }

    return {
        **context_result,
        "object_key": stats.object_key,
        "row_count": row_count,
        "scored_rows": scored_rows,
        "missing_pct": rate,
        "checksum": stats.checksum,
        "feature_histograms": feature_histograms,
        "feature_stats": feature_stats,
        "target_stats": target_stats,
        "target_histogram": target_histogram,
        "tag_observations": tag_observations,
    }


_STATUS_WORD = {
    STATUS_GOOD: "Good",
    STATUS_BAD: "Bad",
    STATUS_QUESTIONABLE: "Questionable",
}


def evaluation_frame(store, request: InferenceEvalFrameRequest) -> dict[str, Any]:
    """MODEL-SERVE-032. The Evaluation page's range read.

    Same fetch + recipe + trim as `materialize_window` (they share
    `_build_window_frame`), but:

    * rows come back INLINE and nothing is written -- no `inference/` key, so
      nothing here can collide with a scheduled window's artifact;
    * Bad rows are KEPT and marked, not dropped: the page must show a gap as a
      gap and the caller scores only `usable` rows. Dropping them here would
      make the chart silently shorter than the range the user asked for;
    * a Bad cell carries `value: None`, never its stored 0.0 placeholder.

    The row cap is checked from the range and the cadence BEFORE any fetch, so
    an oversized request fails in milliseconds, not after minutes of PI reads.
    """
    interval_td = parse_interval(request.interval)
    start = pd.Timestamp(request.window_start)
    end = pd.Timestamp(request.window_end)
    if start.tzinfo is None or end.tzinfo is None:
        raise ValueError("window_start / window_end must be UTC instants (with 'Z').")
    if end <= start:
        raise ValueError("window_end must be after window_start.")
    expected_rows = int((end - start) / interval_td)
    if expected_rows > request.max_rows:
        raise ValueError(
            f"This range is about {expected_rows} rows at a {request.interval} "
            f"interval; the limit is {request.max_rows}. Narrow the range."
        )

    frame, _spec, _ws, _we = _build_window_frame(store, request)

    missing = [c for c in request.feature_columns if c not in frame.columns]
    if missing:
        raise ValueError(
            "The recipe did not produce the model's feature column(s) "
            f"{sorted(missing)} -- the feature spec and the model version "
            "disagree."
        )

    columns = list(dict.fromkeys([*request.feature_columns, *request.display_tags]))
    present = [c for c in columns if c in frame.columns]
    feature_set = set(request.feature_columns)

    rows: list[EvalFrameRow] = []
    unusable = 0
    for rec in frame.to_dict("records"):
        cells: dict[str, EvalFrameCell] = {}
        for col in columns:
            if col not in present:
                cells[col] = EvalFrameCell(value=None, status="Bad")
                continue
            code = int(rec.get(status_column(col), STATUS_BAD))
            word = _STATUS_WORD.get(code, "Bad")
            raw = rec[col]
            ok = word != "Bad" and pd.notna(raw)
            cells[col] = EvalFrameCell(
                value=float(raw) if ok else None,
                status=word if pd.notna(raw) else "Bad",
            )
        usable = all(cells[c].status == "Good" for c in feature_set)
        unusable += 0 if usable else 1
        rows.append(
            EvalFrameRow(
                timestamp=utc_iso(rec[TIMESTAMP_COLUMN]),
                usable=usable,
                cells=cells,
            )
        )

    return {
        "rows": rows,
        "feature_columns": list(request.feature_columns),
        "display_tags": list(request.display_tags),
        "unusable_rows": unusable,
    }


def reference_compare_frame(store, request: ReferenceCompareRequest) -> dict[str, Any]:
    """MODEL-IMPORT-010. The rows on which an uploaded new version and the
    version it would replace can BOTH be scored, from the upload's own
    reference rows.

    The current version's recipe is replayed over the raw reference frame
    exactly as for an inference window (same `apply_features`), then joined on
    time with the upload's scored rows. A row is kept only when every one of
    the current version's inputs is Good there, so both models are judged on
    the identical rows and lab values. Nothing is written.

    A reference that lacks a raw tag the current version needs is refused by
    name: the comparison would otherwise be on a different row set than the
    one it claims.
    """
    if not is_committed_artifact_key(request.source_key):
        raise ValueError(f"'{request.source_key}' is not a committed artifact data key.")
    key = request.predictions_key
    if not (is_draft_run_key(key) or is_model_run_key(key)):
        raise ValueError(f"'{key}' is not a well-formed training-run output key.")

    spec = store.get_json(request.feature_spec_key)
    steps = _recipe_steps(spec)
    frame = store.get_frame(request.source_key)
    try:
        frame = apply_features(frame, steps)
    except (KeyError, ValueError) as err:
        raise ValueError(
            "The current version's features could not be built from the "
            f"reference rows ({err}). Add the tags it reads to the reference file."
        ) from err
    missing = [c for c in request.feature_columns if c not in frame.columns]
    if missing:
        raise ValueError(
            "The reference rows do not carry what the current version reads: "
            f"{', '.join(sorted(missing)[:8])}. Add those tags to the reference "
            "file to compare on the same rows."
        )

    predictions = store.get_frame(key)
    if set(predictions.columns) != {TIMESTAMP_COLUMN, "y_true", "y_pred"}:
        raise ValueError(f"'{key}' is not a predictions frame.")

    joined = predictions.merge(frame, on=TIMESTAMP_COLUMN, how="inner")
    usable = pd.Series(True, index=joined.index)
    for column in request.feature_columns:
        status = status_column(column)
        if status in joined.columns:
            usable &= joined[status] == STATUS_GOOD
        usable &= joined[column].notna()
    kept = joined.loc[usable].sort_values(TIMESTAMP_COLUMN)
    if len(kept) > request.max_rows:
        kept = kept.iloc[: request.max_rows]

    rows = [
        {
            "timestamp": utc_iso(rec[TIMESTAMP_COLUMN]),
            "y_true": float(rec["y_true"]),
            "y_pred_upload": float(rec["y_pred"]),
            "features": {c: float(rec[c]) for c in request.feature_columns},
        }
        for rec in kept.to_dict("records")
    ]
    return {
        "rows": rows,
        "upload_rows": int(len(predictions)),
        "skipped_rows": int(len(predictions) - len(rows)),
    }
