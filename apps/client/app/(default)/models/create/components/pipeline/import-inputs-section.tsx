'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Info,
  Loader2,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTagResolution } from '@/hooks/dataset/use-tag-resolution'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import {
  matchModelInputs,
  moveTag,
  parseTagList,
  toggleTag,
  type InputKnowledge,
} from '@/lib/model-import-setup'

interface Props {
  imp: UseModelImportResult
  knowledge: InputKnowledge
  /** Waiting for the isolated container to read the file. */
  inspecting: boolean
  /** The inspection could not read the file: why, for the user. */
  inspectionError: string | null
}

const EMPTY: string[] = []

/**
 * MODEL-IMPORT-005. The model inputs and the lab tag, in the Tags card.
 *
 * How much the user has to know depends on what the file recorded:
 * - its column names: they are listed, matched against the source, and picked
 *   automatically. The platform uses the model's own order, so there is no
 *   ordering to get right and no reorder control is offered.
 * - only a count: the order the user gives is the order the model gets, so
 *   inputs can be moved and pasted, and a count that does not match is flagged.
 * - nothing (not inspected, or unreadable): same controls, with the honest
 *   caveat that the order matters only if the model recorded no names.
 */
export function ImportInputsSection({
  imp,
  knowledge,
  inspecting,
  inspectionError,
}: Props) {
  const { setup } = imp
  const modelNames = knowledge.kind === 'names' ? knowledge.names : EMPTY
  const resolution = useTagResolution(modelNames, [setup.sourceId])
  const match = matchModelInputs(modelNames, resolution.resolved)
  const resolving = knowledge.kind === 'names' && resolution.loading

  // Picked for the user once per file, and only into an empty list: a list the
  // user already built is never overwritten without asking.
  const autoFilledFor = useRef<string | null>(null)
  const namesKey = modelNames.join('\u0000')
  useEffect(() => {
    if (knowledge.kind !== 'names' || resolving || resolution.error) return
    if (autoFilledFor.current === namesKey) return
    autoFilledFor.current = namesKey
    if (setup.featureTags.length === 0 && match.matched.length > 0) {
      imp.updateSetup({ featureTags: match.matched })
    }
    // `match` is derived from the two values the key and `resolving` cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knowledge.kind, namesKey, resolving, resolution.error])

  const sameAsModel =
    knowledge.kind === 'names' &&
    setup.featureTags.length === match.matched.length &&
    match.matched.every(t => setup.featureTags.includes(t))

  return (
    <div className="space-y-4">
      {inspecting && (
        <p
          role="status"
          className="flex items-center gap-2 text-[11px] text-muted-foreground"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Reading which inputs the model expects…
        </p>
      )}
      {inspectionError && (
        <p className="flex items-start gap-2 text-[11px] text-destructive">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            The model file could not be read: {inspectionError} Pick the inputs
            by hand; the check in Step 3 will tell you what is wrong.
          </span>
        </p>
      )}

      {knowledge.kind === 'names' ? (
        <ModelInputList
          names={modelNames}
          picked={setup.featureTags}
          match={match}
          resolving={resolving}
          resolutionError={resolution.error}
          sameAsModel={sameAsModel}
          onUseModelInputs={() =>
            imp.updateSetup({ featureTags: match.matched })
          }
        />
      ) : (
        <OrderedInputs
          imp={imp}
          expectedCount={knowledge.kind === 'count' ? knowledge.count : null}
        />
      )}

      <div className="grid gap-1.5">
        <p className="text-xs font-medium text-foreground">Lab tag</p>
        {setup.targetTag ? (
          <div>
            <Badge className="font-mono">{setup.targetTag}</Badge>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            None yet. Mark the measurement the model predicts as Lab.
          </p>
        )}
      </div>
    </div>
  )
}

/** The model recorded its input names: show them and how they match the source. */
function ModelInputList({
  names,
  picked,
  match,
  resolving,
  resolutionError,
  sameAsModel,
  onUseModelInputs,
}: {
  names: string[]
  picked: string[]
  match: ReturnType<typeof matchModelInputs>
  resolving: boolean
  resolutionError: string | null
  sameAsModel: boolean
  onUseModelInputs: () => void
}) {
  const caseOnly = new Map(match.caseOnly.map(c => [c.model, c.source]))
  const missing = new Set(match.missing)

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">
          The model expects {names.length} input{names.length === 1 ? '' : 's'}
        </p>
        {!sameAsModel && match.matched.length > 0 && (
          <Button size="sm" variant="outline" onClick={onUseModelInputs}>
            Use the model&apos;s inputs
          </Button>
        )}
      </div>
      <ul
        aria-label="Model inputs"
        className="divide-y divide-border/50 overflow-hidden rounded-lg ring-1 ring-foreground/10"
      >
        {names.map(name => {
          const pickedHere = picked.includes(name)
          const sourceName = caseOnly.get(name)
          return (
            <li
              key={name}
              className="flex items-center gap-2 px-3 py-1.5 text-xs"
            >
              <span className="min-w-0 flex-1 truncate font-mono" title={name}>
                {name}
              </span>
              {resolving ? (
                <span className="text-muted-foreground">Checking…</span>
              ) : missing.has(name) ? (
                <span className="text-destructive">Not in this source</span>
              ) : sourceName ? (
                <span className="text-destructive">
                  Source spells it {sourceName}
                </span>
              ) : pickedHere ? (
                <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                  Picked
                </span>
              ) : (
                <span className="text-muted-foreground">Found, not picked</span>
              )}
            </li>
          )
        })}
      </ul>
      {resolutionError ? (
        <p className="text-[11px] text-destructive">
          {resolutionError} The names are listed as the model recorded them.
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          The model recorded its column names, so the platform feeds them in the
          model&apos;s own order. You do not need to order anything.
          {match.missing.length + match.caseOnly.length > 0 &&
            ' Inputs the source does not have under the exact same name cannot be used: the model will be refused in Step 3 until the names match.'}
        </p>
      )}
    </div>
  )
}

/** No names recorded (or not known yet): the user's order is the model's order. */
function OrderedInputs({
  imp,
  expectedCount,
}: {
  imp: UseModelImportResult
  expectedCount: number | null
}) {
  const { setup } = imp
  const tags = setup.featureTags
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const pasted = parseTagList(pasteText, setup.targetTag)
  const countOff = expectedCount !== null && tags.length !== expectedCount

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">
          Inputs ({tags.length}
          {expectedCount !== null && ` of ${expectedCount}`})
        </p>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={pasteOpen}
          aria-controls="import-paste"
          onClick={() => setPasteOpen(o => !o)}
        >
          <ClipboardPaste className="mr-2 h-3.5 w-3.5" />
          Paste a list
        </Button>
      </div>

      {pasteOpen && (
        <div id="import-paste" className="grid gap-1.5">
          <Label htmlFor="import-paste-text" className="text-xs">
            Tag names, one per line, in the order the model was trained with
          </Label>
          <Textarea
            id="import-paste-text"
            rows={4}
            className="font-mono text-xs"
            value={pasteText}
            onChange={e => setPasteText(e.target.value)}
            placeholder={'FLOW_1\nTEMP_2\nPRES_3'}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={pasted.length === 0}
              onClick={() => {
                imp.updateSetup({ featureTags: pasted })
                setPasteOpen(false)
                setPasteText('')
              }}
            >
              Use these {pasted.length > 0 && `(${pasted.length})`}
            </Button>
            <span className="text-[11px] text-muted-foreground">
              Replaces the inputs picked so far.
            </span>
          </div>
        </div>
      )}

      {tags.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          None yet. Mark tags as Input, or paste the list.
        </p>
      ) : (
        <ol
          aria-label="Inputs in order"
          className="divide-y divide-border/50 overflow-hidden rounded-lg ring-1 ring-foreground/10"
        >
          {tags.map((tag, i) => (
            <li key={tag} className="flex items-center gap-1 py-1 pl-3 pr-1">
              <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">
                {i + 1}.
              </span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs"
                title={tag}
              >
                {tag}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Move ${tag} up`}
                disabled={i === 0}
                onClick={() =>
                  imp.updateSetup({ featureTags: moveTag(tags, i, -1) })
                }
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Move ${tag} down`}
                disabled={i === tags.length - 1}
                onClick={() =>
                  imp.updateSetup({ featureTags: moveTag(tags, i, 1) })
                }
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${tag}`}
                onClick={() =>
                  imp.updateSetup({ featureTags: toggleTag(tags, tag) })
                }
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ol>
      )}

      {countOff ? (
        <p className="text-[11px] text-destructive">
          The model expects {expectedCount} input
          {expectedCount === 1 ? '' : 's'}; {tags.length} picked.
        </p>
      ) : expectedCount !== null ? (
        <p className="flex items-start gap-2 text-[11px] text-muted-foreground">
          <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            This model recorded no column names, so it gets the inputs in
            exactly this order and the platform cannot check it. A wrong order
            is not refused; it shows up as poor results in Evaluation.
          </span>
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          If the model recorded its column names, the platform puts the inputs
          in its order for you. The order here only matters for a model trained
          on a plain array.
        </p>
      )}
    </div>
  )
}
