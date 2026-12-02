"""Run-scoped configuration and this container's own environment contract.

Every constant here was module-level in the original single-file train.py.
So was the environment read — and that is the one thing this split
deliberately changes: `RunContext.from_env()` is called ONCE, explicitly, by
the entrypoint, instead of four `os.environ[...]` lookups executing at import
time. Nothing about the runtime contract moved; what moved is that importing
any function in this codebase no longer requires RUN_ID/RUN_TOKEN/API_BASE to
be set, so a unit test can import `labelled_mask` or `build_windows` without
monkeypatching the environment first.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

SCRATCH = Path("/scratch")


def cpu_budget() -> int:
    """How many CPUs this container may actually use.

    NOT `os.cpu_count()`: that reports every core of the HOST, because a
    container's CPU quota throttles CPU time and does not change what the
    kernel says (the trap models.py records for torch). The backend sets this
    from the quota it gives the container (`NanoCpus`); 2 is the production
    default and what sequence_model.py has always assumed. Never below 1, and
    an unparseable value falls back to 2 rather than failing a run over a
    tuning knob.
    """
    try:
        return max(1, int(os.environ.get("TRAINER_CPU_BUDGET", "2")))
    except ValueError:
        return 2

STATUS_SUFFIX = "__status"
STATUS_GOOD = 0
TIMESTAMP_COLUMN = "timestamp"


@dataclass(frozen=True)
class RunContext:
    """Everything this process knows about which run it is and what it may do.

    Frozen on purpose: `mode` decides which API surface every callback in this
    container is allowed to touch (see `api.RunApi`), and a value that
    load-bearing must not be reassignable partway through a run.
    """

    run_id: str
    run_token: str
    api_base: str
    # MODEL-FLOW-016-T07. Set by TrainningContainerAuthorizedService.spawn's own
    # `MODE=${mode}` Env entry — "train" (default, unset falls back to it),
    # "score", or (MODEL-SERVE-003) "batch". Threaded through every callback
    # this container makes, never just the entrypoint choice: a scoring
    # container that posted to the TRAINING `/log` or `/complete` would hit
    # routes ScoreTokenGuard's own token can't authorize anyway (see that
    # guard's doc comment), but never calling them in the first place is the
    # cheaper, first line of defence — and the only one that keeps a scoring
    # container's OWN logs from being silently lost (RunApi.log's `except
    # requests.RequestException` does not notice a 401; it only catches
    # transport failures). Same reasoning applies to batch mode, against
    # PredictionJobTokenGuard.
    mode: str = "train"

    @property
    def is_score_mode(self) -> bool:
        return self.mode == "score"

    @property
    def is_batch_mode(self) -> bool:
        return self.mode == "batch"

    @property
    def is_infer_mode(self) -> bool:
        return self.mode == "infer"

    @property
    def is_inspect_mode(self) -> bool:
        # MODEL-IMPORT-005. RUN_ID is a ModelImport id: read an uploaded model
        # file and report which inputs it expects. Loads the file, so it runs in
        # the same sandbox as every other mode, and it never trains or scores.
        return self.mode == "inspect"

    @property
    def api(self) -> str:
        # MODEL-SERVE-003/006. RUN_ID holds a PredictionJob id in batch
        # mode and an InferenceWindow id in infer mode — the env var name
        # is generic on purpose (it always meant "this container's own
        # identity", never specifically a ModelTrainingRun id), but the
        # entity it addresses is a DIFFERENT one each time, so the route
        # BASE must branch here, not just the per-role path _ROUTES
        # already branches in api.py.
        if self.is_batch_mode:
            return f"{self.api_base}/api/v1/authorized/prediction-jobs/{self.run_id}"
        if self.is_infer_mode:
            return f"{self.api_base}/api/v1/authorized/inference-windows/{self.run_id}"
        if self.is_inspect_mode:
            return f"{self.api_base}/api/v1/authorized/model-imports/{self.run_id}"
        return f"{self.api_base}/api/v1/authorized/model/runs/{self.run_id}"

    @classmethod
    def from_env(cls) -> "RunContext":
        return cls(
            run_id=os.environ["RUN_ID"],
            run_token=os.environ["RUN_TOKEN"],
            api_base=os.environ["API_BASE"].rstrip("/"),
            mode=os.environ.get("MODE", "train"),
        )
