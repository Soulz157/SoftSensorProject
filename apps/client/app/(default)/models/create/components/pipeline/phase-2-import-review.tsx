'use client'

import { useAtomValue } from 'jotai'
import { Database } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { UsePipelineNavResult } from '@/hooks/model/use-model-pipeline-nav'
import { mpImportSetupAtom } from '@/store/model-import'

interface Props {
  nav: UsePipelineNavResult
}

/**
 * MODEL-IMPORT-005. Step 2 of the "Upload a model" path.
 *
 * The usual Dataset Review is about data that has been through cleaning and
 * feature engineering and is about to be split for training. The data here is
 * the uploaded model's own reference rows (MODEL-IMPORT-007), which it will be
 * scored on: nothing was cleaned or scaled (the model's own Pipeline does
 * that), nothing is split for training, and it belongs to this draft alone, so
 * there is no Data Studio dataset to open or edit. This shows what the
 * reference file held and the roles each tag will play.
 */
export function Phase2ImportReview({ nav }: Props) {
  const dataset = nav.selectedDataset
  const setup = useAtomValue(mpImportSetupAtom)

  if (!dataset) {
    return (
      <p className="text-sm text-muted-foreground">
        Use the reference file in Step 1 first.
      </p>
    )
  }

  const missing = `${dataset.missingPct.toFixed(1)}%`
  const tiles = [
    { label: 'Rows', value: dataset.rowCount.toLocaleString() },
    { label: 'Tags', value: String(dataset.tags.length) },
    { label: 'Missing', value: missing },
  ]

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <Database className="h-4 w-4 text-muted-foreground" aria-hidden />
          Review the data
        </h2>
        <p className="text-xs text-muted-foreground">
          The readings from the reference file, which the model will be scored
          on. Nothing has been cleaned or scaled; the uploaded model handles its
          own preprocessing.
        </p>
      </div>

      <dl className="grid max-w-md grid-cols-3 gap-3">
        {tiles.map(t => (
          <div
            key={t.label}
            className="rounded-xl px-4 py-3 ring-1 ring-foreground/10"
          >
            <dt className="text-xs text-muted-foreground">{t.label}</dt>
            <dd className="text-lg font-semibold text-foreground">{t.value}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-2">
        <h3 className="text-xs font-medium text-foreground">Tags</h3>
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl ring-1 ring-foreground/10">
          {setup.featureTags.map(tag => (
            <li
              key={tag}
              className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
            >
              <span className="min-w-0 truncate">{tag}</span>
              <Badge variant="secondary">Input</Badge>
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
            <span className="min-w-0 truncate">{setup.targetTag}</span>
            <Badge>Lab (target)</Badge>
          </li>
        </ul>
        <p className="text-xs text-muted-foreground">
          Every row with a lab value is scored, except where an input is
          missing.
        </p>
      </div>
    </div>
  )
}
