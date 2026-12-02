'use client'

import { useState } from 'react'
import type { WorkspacePlant } from '@/types'
import type { CanvasNode } from '@/services/canvas'
import type { WizardMode } from '@/store/model-pipeline'
import type { SavedDataset } from '@/store/datasets'
import { ModelMetadataSection } from '../model-metadata-section'
import { DraftResumeSection } from './draft-resume-section'
import { PresetPicker } from './preset-picker'
import { DatasetPicker } from './dataset-picker'
import { ImportSourcePanel } from './import-source-panel'
import { useModelImport } from '@/hooks/model/use-model-import'
import { cn } from '@/lib/utils'
import { mpTargetModelAtom, type ModelPath } from '@/store/model-import'
import { useAtomValue } from 'jotai'
import { GitBranch } from 'lucide-react'
import { CreateDatasetDialog } from '@/app/(default)/data-studio/components/create-dataset-dialog'
import { useModelCreateDatasetHandoff } from '@/hooks/dataset/use-model-create-dataset-handoff'

interface Props {
  mode: WizardMode
  name: string
  description: string
  workspaceId: string
  plantId: string
  equipmentId: string
  plants: WorkspacePlant[]
  equipmentList: CanvasNode[]
  plantsLoading: boolean
  nameConflict: boolean
  /** MODEL-SERVE-041. The chosen workspace takes no more models. */
  modelLimitNote: string | null
  selectedDataset: SavedDataset | null
  totalSteps: number
  onName: (v: string) => void
  onDescription: (v: string) => void
  onWorkspace: (id: string) => void
  onPlant: (id: string) => void
  onEquipment: (id: string) => void
  onSelectDataset: (dataset: SavedDataset | null) => void
}

const PATH_OPTIONS: { value: ModelPath; label: string; hint: string }[] = [
  {
    value: 'train',
    label: 'Train a new model',
    hint: 'Pick a dataset and train on the platform.',
  },
  {
    value: 'upload',
    label: 'Upload a model',
    hint: 'Bring a scikit-learn model trained elsewhere.',
  },
]

/**
 * Step 1 — order follows the Laws of UX, not the historical build order:
 *
 * 1. Drafts (unscoped) and the preset trigger (gated) sit ABOVE the form —
 *    Zeigarnik/Serial Position for the accelerators, Von Restorff for the
 *    primary path they must not visually outrank.
 * 2. Identity → Location resolves `workspaceId` before anything that reads
 *    it (Jakob's Law: dependency order should match reading order), rather
 *    than reordering the accelerators away from the top where recall is
 *    highest — instead each downstream consumer states its own prerequisite.
 * 3. DatasetPicker is the last block, and states its own prerequisite
 *    explicitly instead of rendering nothing (Visibility of System Status).
 */
export function Phase1Details({
  mode,
  selectedDataset,
  onSelectDataset,
  totalSteps,
  ...props
}: Props) {
  // Shared by both accelerators so "does this form already hold work"
  // means the same thing whichever one is asked (Jakob's Law — the two
  // should behave consistently, not just look alike).
  const dirty = props.name.trim() !== '' || selectedDataset !== null

  // MODEL-FLOW-032. Create mode only: edit mode is a saved Model, and the
  // return trip lands on `/models/create`, which would drop the edit.
  const [createOpen, setCreateOpen] = useState(false)
  const handOffToDataStudio = useModelCreateDatasetHandoff()
  // MODEL-IMPORT-005. Create only: an edited saved model has its own history.
  const imp = useModelImport(onSelectDataset)
  const uploading = mode === 'create' && imp.path === 'upload'
  // MODEL-IMPORT-006-T04. A new version of an uploaded model: always the upload
  // path, and the model's own name and place, which cannot change here.
  const targetModel = useAtomValue(mpTargetModelAtom)

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium text-foreground">Model details</h2>
          <span className="text-xs text-muted-foreground">
            Step 1 of {totalSteps}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Name your model and choose where it lives.
        </p>
      </div>

      {targetModel && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl bg-muted/50 px-4 py-3 ring-1 ring-foreground/10"
        >
          <GitBranch
            className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              New version of {targetModel.name}
            </p>
            <p className="text-xs text-muted-foreground">
              The file you upload is checked the same way, then saved as the
              next version of this model. Its reference file must predict the
              same lab tag, from the data source the model reads live. It goes
              live only after an administrator approves it and it is promoted.
            </p>
          </div>
        </div>
      )}

      {mode === 'create' && !targetModel && (
        <div
          role="radiogroup"
          aria-label="How to get the model"
          className="grid gap-2 sm:grid-cols-2"
        >
          {PATH_OPTIONS.map(option => {
            const active = imp.path === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => imp.choosePath(option.value)}
                className={cn(
                  'rounded-lg border px-4 py-3 text-left transition-colors',
                  active
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted/40',
                )}
              >
                <span className="block text-sm font-medium text-foreground">
                  {option.label}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {option.hint}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {mode === 'create' && !uploading && (
        <>
          {/* Above the preset picker: picking up unfinished work is a
              different intent from starting new, and it should be offered
              before the choices that assume you are starting new. Edit mode
              is editing a saved Model — there is no draft to resume. */}
          <DraftResumeSection workspaceId={props.workspaceId} dirty={dirty} />
          <PresetPicker workspaceId={props.workspaceId} dirty={dirty} />
        </>
      )}

      <ModelMetadataSection {...props} disabled={targetModel !== null} />

      {uploading ? (
        <ImportSourcePanel imp={imp} workspaceId={props.workspaceId} />
      ) : (
        <DatasetPicker
          workspaceId={props.workspaceId}
          selectedDataset={selectedDataset}
          onSelectDataset={onSelectDataset}
          onCreateDataset={
            mode === 'create' ? () => setCreateOpen(true) : undefined
          }
        />
      )}

      {mode === 'create' && (
        <CreateDatasetDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          defaultWorkspaceId={props.workspaceId}
          lockWorkspace
          onConfirm={(name, description, workspaceId, sources, csv) => {
            setCreateOpen(false)
            handOffToDataStudio(
              {
                name: props.name,
                description: props.description,
                workspaceId: props.workspaceId,
                plantId: props.plantId,
                nodeId: props.equipmentId,
              },
              { name, description, workspaceId, sources, csv },
            )
          }}
        />
      )}
    </div>
  )
}
