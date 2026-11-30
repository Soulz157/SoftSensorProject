'use client'

import { ArrowLeft, ChevronLeft, ChevronRight, Cpu, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCreateModel } from '@/hooks/model/use-create-model'
import { useModelPipelineNav } from '@/hooks/model/use-model-pipeline-nav'
import { useModelWizardMode } from '@/hooks/model/use-model-wizard-mode'
import { WizardStepIndicator } from './wizard-step-indicator'
import { Phase1Details } from './pipeline/phase-1-details'
import { Phase2DatasetReview } from './pipeline/phase-2-dataset-review'
import { Phase2ImportReview } from './pipeline/phase-2-import-review'
import { Phase3TrainingConfig } from './pipeline/phase-3-training-config'
import { Phase3ImportCheck } from './pipeline/phase-3-import-check'
import { useAtomValue } from 'jotai'
import { mpPathAtom } from '@/store/model-import'
import { EmptyPanel } from './pipeline/model-selection/empty-panel'
import { Phase5Evaluation } from './pipeline/phase-5-evaluation'
import { Phase6Deploy } from './pipeline/phase-6-deploy'
import { Phase4ModelSelection } from './pipeline/phase-4-model-selection'

const STEP_LABELS = [
  'Select Dataset',
  'Dataset Review',
  'Model Config',
  'Model Selection',
  'Evaluation',
  'Save Model',
]

const NEXT_LABELS: Record<number, string> = {
  1: 'Continue',
  2: 'Continue',
  3: 'View Results',
  4: 'Continue',
  5: 'Continue',
}

export function CreateModelForm() {
  const {
    form,
    setName,
    setDescription,
    changeWorkspace,
    changePlant,
    setEquipmentId,
    plants,
    equipmentList,
    plantsLoading,
    cancel,
  } = useCreateModel()
  const nav = useModelPipelineNav()
  const { mode, modelName } = useModelWizardMode()
  const isEdit = mode === 'edit'
  // MODEL-IMPORT-005. An uploaded model has nothing to configure or compare:
  // Steps 3 and 4 swap their content, the six steps and the gates stay.
  const uploading = useAtomValue(mpPathAtom) === 'upload' && !isEdit

  // Deploy (6) is terminal with its own Save & Finish action.
  const hideFooterNext = nav.currentStep === 6
  const nextLabel = NEXT_LABELS[nav.currentStep] ?? 'Next'

  let body
  switch (nav.currentStep) {
    case 1:
      body = (
        <Phase1Details
          mode={mode}
          totalSteps={STEP_LABELS.length}
          name={form.name}
          description={form.description}
          workspaceId={form.workspaceId}
          plantId={form.plantId}
          equipmentId={form.equipmentId}
          plants={plants}
          equipmentList={equipmentList}
          plantsLoading={plantsLoading}
          nameConflict={nav.nameConflict}
          modelLimitNote={nav.modelLimitNote}
          selectedDataset={nav.selectedDataset}
          onName={setName}
          onDescription={setDescription}
          onWorkspace={changeWorkspace}
          onPlant={changePlant}
          onEquipment={setEquipmentId}
          onSelectDataset={nav.setSelectedDataset}
        />
      )
      break
    case 2:
      body = uploading ? (
        <Phase2ImportReview nav={nav} />
      ) : (
        <Phase2DatasetReview nav={nav} />
      )
      break
    case 3:
      body = uploading ? (
        <Phase3ImportCheck />
      ) : (
        <Phase3TrainingConfig nav={nav} />
      )
      break
    case 4:
      body = uploading ? (
        <EmptyPanel>
          An uploaded model is a single candidate, so there is nothing to
          choose. Continue to see how it scores.
        </EmptyPanel>
      ) : (
        <Phase4ModelSelection nav={nav} />
      )
      break
    case 5:
      body = <Phase5Evaluation nav={nav} />
      break
    case 6:
      body = <Phase6Deploy nav={nav} />
      break
    default:
      body = null
  }

  return (
    <div className="relative flex-1 overflow-auto bg-background p-6 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6 xl:max-w-[96rem]">
        {/* Header */}
        <div className="space-y-1">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 gap-1.5 text-muted-foreground"
            onClick={cancel}
          >
            <ArrowLeft className="h-4 w-4" />
            Back to models
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {isEdit ? (
              <Pencil className="h-6 w-6 text-amber-500" />
            ) : (
              <Cpu className="h-6 w-6 text-primary" />
            )}
            <h1 className="text-2xl font-semibold text-foreground">
              {isEdit ? `Edit Model: ${modelName}` : 'Create Model'}
            </h1>
            {isEdit && (
              <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-600 ring-1 ring-amber-500/30 dark:text-amber-400">
                Editing
              </span>
            )}
          </div>
          <p className="pl-8 text-sm text-muted-foreground">
            {isEdit
              ? 'Update this model’s configuration, then save your changes.'
              : 'Pick a dataset, configure training, and review the results.'}
          </p>
        </div>

        {/* Wizard */}
        <div className="flex flex-col overflow-hidden rounded-xl ring-1 ring-foreground/10">
          <div className="flex items-center border-b border-border/60 bg-muted/30 px-6 py-3">
            <WizardStepIndicator
              labels={STEP_LABELS}
              currentStep={nav.currentStep}
              highestUnlocked={nav.highestUnlocked}
              onGoTo={nav.goTo}
            />
          </div>

          <div className="min-h-72 flex-1 bg-background p-6 lg:p-8">{body}</div>

          <div className="flex items-center justify-between border-t border-border/60 bg-muted/30 px-4 py-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={nav.back}
              disabled={nav.currentStep === 1}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" />
              Back
            </Button>

            {!hideFooterNext && (
              <Button
                type="button"
                size="sm"
                onClick={nav.next}
                disabled={!nav.canAdvance(nav.currentStep)}
                className="gap-1"
              >
                {nextLabel}
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
