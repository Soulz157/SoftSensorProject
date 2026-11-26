'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAtomValue } from 'jotai'
import {
  mpImportFileAtom,
  mpPathAtom,
  mpTargetModelAtom,
} from '@/store/model-import'
import { useImportApproval } from '@/hooks/model/use-import-approval'
import { deployBlockReason, formatBytes } from '@/lib/model-import-setup'
import { toast } from 'sonner'
import {
  CheckCircle2,
  Loader2,
  Rocket,
  Save,
  TriangleAlert,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  ALGORITHM_LABELS,
  mpModeAtom,
  mpServerDraftIdAtom,
  mpTrainingResultAtom,
} from '@/store/model-pipeline'
import { useModelCommit } from '@/hooks/model/use-model-commit'
import type { ModelVersionNumber } from '@/lib/model-version-number'
import {
  cvScoringPhaseOf,
  useDraftRunEvaluation,
} from '@/hooks/model/use-draft-run-evaluation'
import { useRefreshModels } from '@/hooks/use-all-models'
import { modelVersionService } from '@/services/model-version'
import { inferenceWindowService } from '@/services/inference-window'
import type { UsePipelineNavResult } from '@/hooks/model/use-model-pipeline-nav'
import { NewVersionComparison } from './new-version-comparison'

interface Props {
  nav: UsePipelineNavResult
}

/**
 * Save Model — the wizard's terminal step. Shows a read-only review of the
 * configured model and persists it via the shared commit.
 *
 * Two exits: Save Model, and Save & Deploy. MODEL-SERVE-006-T12: deploy is
 * no longer a single `updateModel(..., {deployStatus:'running'})` claim —
 * it is TWO real actions, still a SECOND write after the commit (the
 * persistence boundary, CLAUDE.md §13, is unchanged):
 *   1. Promote the model's version to PRODUCTION (create mode only — Save
 *      Model always mints version 1; edit mode changes no version, so it
 *      skips straight to step 2 against whatever is already PRODUCTION).
 *   2. Enable the model's InferenceSchedule with the five guardrails below.
 * A failure at either step leaves a SAVED model, reported as "saved but not
 * deployed" — never an ambiguous half-failure, never a second save attempt.
 *
 * MODEL-SERVE-006-T09: `mpAutoRetrainAtom` and friends, unpersisted since
 * the old 4-step flow, now have a real home — InferenceSchedule, under
 * these exact names, adopted rather than duplicated into a second
 * vocabulary. Rendered below for the first time.
 */
export function Phase6Deploy({ nav }: Props) {
  const router = useRouter()
  const mode = useAtomValue(mpModeAtom)
  const commit = useModelCommit()
  const refreshModels = useRefreshModels()
  // MODEL-FLOW-016-T12. The SAME call Phase 5 makes, for the same reason: the
  // run row is the only place the CV facts live. `mpNSplitsAtom` is not an
  // option here — it is client-only by design and comes back `undefined`
  // after a draft resume (see its own doc), so keying this screen off it
  // would print a train/test split for exactly the runs that have none.
  // Edit mode has no draft, so the hook resolves to `run: null` and every
  // branch below falls back to today's behaviour.
  const serverDraftId = useAtomValue(mpServerDraftIdAtom)
  const trainingResult = useAtomValue(mpTrainingResultAtom)
  const { run } = useDraftRunEvaluation(
    serverDraftId,
    trainingResult?.runId ?? null,
  )
  const isCvRun = Boolean(run?.cvFoldsKey)
  // MODEL-IMPORT-005. An uploaded model: nothing was trained or tuned here, it
  // cannot be retrained, and it may only go live once an administrator approves
  // the file. Saving is not gated — the model is scored and the user may keep it.
  const uploaded = useAtomValue(mpPathAtom) === 'upload' && mode !== 'edit'
  const importFile = useAtomValue(mpImportFileAtom)
  const approval = useImportApproval(uploaded)
  const deployBlock = uploaded ? deployBlockReason(importFile) : null
  // MODEL-IMPORT-006-T04. Saving adds the next version to this model: no new
  // model, no deploy from here (a version goes live through approval and
  // promote on the model's Versions tab), and the model's own schedule keeps
  // its monitoring settings.
  const targetModel = useAtomValue(mpTargetModelAtom)
  const unscoredCv = cvScoringPhaseOf(run) === 'awaiting-scoring'
  // Which action is in flight, so only the pressed button spins and the other
  // still reads as disabled rather than both claiming to be working.
  const [busy, setBusy] = useState<'save' | 'deploy' | null>(null)

  const {
    selectedDataset,
    targetVariables,
    algorithms,
    trainTestSplit,
    findBestParams,
    autoRetrain,
    setAutoRetrain,
    warnSd,
    setWarnSd,
    criticalSd,
    setCriticalSd,
    driftMonitor,
    setDriftMonitor,
  } = nav

  const savedLabel = mode === 'edit' ? 'Changes saved' : 'Model saved'
  // MODEL-SERVE-041. A resumed draft can reach here without passing Step 1's
  // check; the draft is kept, only the save waits for room.
  const limitNote = mode === 'edit' ? null : (nav.modelLimitNote ?? null)

  /**
   * Save is the persistence boundary; deploying is a second, separate write on
   * the row Save just created. They are sequenced, never combined — if the
   * deploy call fails the model still EXISTS, so the failure is reported as
   * "saved but not deployed" and the user is still taken to the list. Telling
   * them the whole thing failed would invite a duplicate save.
   */
  const handleSave = async (deploy: boolean) => {
    if (deploy && deployBlock) {
      toast.error(deployBlock)
      return
    }
    setBusy(deploy ? 'deploy' : 'save')
    let modelId: string | null
    let version: ModelVersionNumber | null
    try {
      ;({ modelId, version } = await commit())
    } catch (err) {
      // MODEL-FLOW-007. `saveDraftService` returns a specific reason (409
      // already saved, 422 no successful run, 400 name collision) — surface
      // it rather than one generic, wrongly-retryable message for every
      // failure. Falls back to the generic string only for a genuinely
      // unknown throw (e.g. a network error with no message).
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to save. Please try again.'
      toast.error(message)
      setBusy(null)
      return
    }

    if (deploy) {
      try {
        if (!modelId) throw new Error('No model id returned from save')
        // MODEL-SERVE-006-T12/MODEL-SERVE-001-T08. Create mode's own save
        // just minted a version — promote THAT number (never a literal;
        // MODEL-SERVE-004-T04's retrain path mints max(version)+1, so "Save
        // Model always mints version 1" was never a fact this call could
        // lean on, only true incidentally for the mode this branch is
        // gated to) before the schedule can be enabled (the schedule
        // refuses with no PRODUCTION version). Edit mode changes no
        // version, so it has nothing new to promote; it enables the
        // schedule against whatever is already PRODUCTION, if anything is.
        // `promote` is idempotent for an already-PRODUCTION version (the
        // backend returns success either way), so this never needs an
        // "already deployed" branch of its own.
        if (mode !== 'edit') {
          if (!version) {
            throw new Error('No version returned from save — cannot deploy.')
          }
          await modelVersionService.promote(modelId, version)
        }
        await inferenceWindowService.putSchedule(modelId, {
          enabled: true,
          autoRetrain,
          warnSd,
          criticalSd,
          driftMonitor,
        })
        toast.success(`${savedLabel} — deploying`)
      } catch (err) {
        // The save itself DID succeed, so the framing stays "saved, but not
        // deployed" — telling someone the whole thing failed invites a
        // duplicate save. What changes is that the reason now travels with
        // it. This catch swallowing the promote endpoint's r2-floor refusal
        // is why models sat in STAGING with no way forward and no clue why.
        const reason = err instanceof Error && err.message ? err.message : null
        toast.warning(
          `${savedLabel}, but deployment could not be started.${
            reason ? ` ${reason}` : ''
          } You can promote and start it from the model's page.`,
        )
      }
    } else {
      toast.success(
        targetModel && version !== null
          ? `Saved as version ${version}`
          : savedLabel,
      )
    }

    refreshModels()
    // A new version is promoted from its model's Versions tab, so land there.
    router.push(
      targetModel && modelId
        ? `/models/${modelId}?tab=versions`
        : '/models/views',
    )
  }

  const rows: { label: string; value: string }[] = [
    { label: 'Dataset', value: selectedDataset?.name ?? '—' },
    {
      label: 'Target variable(s)',
      value: targetVariables.length ? targetVariables.join(', ') : '—',
    },
    uploaded
      ? {
          label: 'Model',
          value: importFile
            ? `Uploaded: ${importFile.fileName} (${formatBytes(importFile.sizeBytes)})`
            : 'Uploaded model',
        }
      : {
          label: 'Algorithms',
          value: algorithms.map(a => ALGORITHM_LABELS[a]).join(', ') || '—',
        },
    // MODEL-IMPORT-005. An uploaded model was not trained or tuned here, so the
    // split and tuning rows would describe things that never happened; what
    // matters instead is whether it may go live.
    ...(uploaded
      ? [
          {
            label: 'Approval',
            value: importFile?.approvedAt ? 'Approved' : 'Waiting for approval',
          },
        ]
      : [
          // MODEL-FLOW-016-T12. A CV run has no single train/test cut, so
          // printing one here would describe a split that never happened — the
          // same "looks like success" class this feature keeps naming. k comes
          // from the run's own cv_folds.json; if that has not loaded, the row
          // still tells the truth, just without the number.
          isCvRun
            ? {
                label: 'Validation',
                value: run?.cvFolds
                  ? `Cross-validation — ${run.cvFolds.n_splits} expanding folds`
                  : 'Cross-validation — expanding folds',
              }
            : {
                label: 'Train / Test split',
                value: `${trainTestSplit} / ${100 - trainTestSplit}`,
              },
          {
            label: 'Automated tuning',
            value: findBestParams
              ? algorithms.length > 1
                ? 'Find best parameters — tuned the winning algorithm'
                : 'Find best parameters'
              : 'Off',
          },
        ]),
  ]

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <Save className="h-4 w-4 text-muted-foreground" />
          {targetModel
            ? `Save as a new version of ${targetModel.name}`
            : 'Save model'}
        </h2>
        <p className="text-xs text-muted-foreground">
          {targetModel
            ? 'It is added as the next version of this model, in staging. Promote it from the Versions tab once an administrator has approved the file.'
            : 'Review the configuration, then save — or save and start deploying in one step.'}
        </p>
      </div>

      <NewVersionComparison />

      <dl className="divide-y divide-border/60 overflow-hidden rounded-xl ring-1 ring-foreground/10">
        {rows.map(r => (
          <div
            key={r.label}
            className="flex items-center justify-between gap-4 px-4 py-3"
          >
            <dt className="text-xs text-muted-foreground">{r.label}</dt>
            <dd className="truncate text-sm font-medium text-foreground">
              {r.value}
            </dd>
          </div>
        ))}
      </dl>

      {/* MODEL-SERVE-006-T09. The wizard's five deploy-step guardrails,
          rendered for the first time — previously unpersisted, now backed
          by InferenceSchedule under these exact names. Applies whether or
          not this save also deploys: a schedule already running picks up
          an edit-mode change to these values on its next enable. */}
      {!targetModel && (
        <div className="space-y-3 rounded-xl px-4 py-3 ring-1 ring-foreground/10">
          <h3 className="text-xs font-medium text-foreground">
            Monitoring &amp; retrain
          </h3>

          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label htmlFor="drift-monitor" className="text-xs font-normal">
                Drift monitor
              </Label>
              <p className="text-xs text-muted-foreground">
                Flag when live input values fall outside the range the model was
                trained on.
              </p>
            </div>
            <Switch
              id="drift-monitor"
              checked={driftMonitor}
              onCheckedChange={setDriftMonitor}
            />
          </div>

          {!uploaded && (
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="auto-retrain" className="text-xs font-normal">
                  Auto-retrain
                </Label>
                <p className="text-xs text-muted-foreground">
                  Trigger a retrain automatically past the critical SD band.
                </p>
              </div>
              <Switch
                id="auto-retrain"
                checked={autoRetrain}
                onCheckedChange={setAutoRetrain}
              />
            </div>
          )}

          {autoRetrain && !uploaded && (
            <div className="grid grid-cols-2 gap-3 pl-4">
              <div className="space-y-1">
                <Label
                  htmlFor="warn-sd"
                  className="text-xs font-normal text-muted-foreground"
                >
                  Warning beyond (× SD)
                </Label>
                <Input
                  id="warn-sd"
                  type="number"
                  min={0}
                  step={0.1}
                  value={warnSd}
                  onChange={e => setWarnSd(Number(e.target.value))}
                  className="h-8"
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor="critical-sd"
                  className="text-xs font-normal text-muted-foreground"
                >
                  Alert beyond (× SD)
                </Label>
                <Input
                  id="critical-sd"
                  type="number"
                  min={0}
                  step={0.1}
                  value={criticalSd}
                  onChange={e => setCriticalSd(Number(e.target.value))}
                  className="h-8"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODEL-FLOW-016-T12. Saving is one-way for scoring: the phase is
          draft-scoped (assertDraftWritable refuses a SAVED draft), so a CV
          run saved unscored can never be scored afterward — it ships with
          fold metrics that describe the CONFIGURATION and no held-out number
          of its own, permanently. Stated here rather than blocked: scoring is
          an explicitly optional pre-save action, so this is the user's call
          to make with the consequence in front of them. Neutral, not amber —
          red/amber are reserved for workspace and plant status. */}
      {unscoredCv && (
        <div className="flex gap-3 rounded-xl bg-muted/50 px-4 py-3 ring-1 ring-foreground/10">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              This model comes from a cross-validation run that was never scored
              against the holdout. Its fold metrics describe the configuration,
              not this model, which has no held-out score of its own —{' '}
              <span className="font-medium text-foreground">
                scoring cannot be run after saving.
              </span>
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => nav.goTo(5)}
              disabled={busy !== null}
            >
              Back to Evaluation
            </Button>
          </div>
        </div>
      )}

      {deployBlock && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 px-4 py-3 ring-1 ring-foreground/10"
        >
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {deployBlock}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={approval.checking}
            onClick={() => void approval.refresh()}
          >
            {approval.checking ? 'Checking…' : 'Check again'}
          </Button>
        </div>
      )}
      {approval.error && (
        <p role="alert" className="text-xs text-destructive">
          {approval.error}
        </p>
      )}

      {limitNote && (
        <p className="text-right text-xs text-muted-foreground">
          {limitNote} Your draft is kept.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-4">
        <Button
          variant="outline"
          onClick={() => handleSave(false)}
          disabled={busy !== null || limitNote !== null}
          className="gap-2"
        >
          {busy === 'save' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : mode === 'edit' ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {busy === 'save'
            ? 'Saving…'
            : mode === 'edit'
              ? 'Save Changes'
              : targetModel
                ? 'Save as new version'
                : 'Save Model'}
        </Button>

        {!targetModel && (
          <Button
            onClick={() => handleSave(true)}
            disabled={
              busy !== null || limitNote !== null || deployBlock !== null
            }
            className="gap-2"
          >
            {busy === 'deploy' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Rocket className="h-4 w-4" />
            )}
            {busy === 'deploy' ? 'Deploying…' : 'Save & Deploy'}
          </Button>
        )}
      </div>
    </div>
  )
}
