'use client'

import { useState, type ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

/**
 * The Cross-Validation switch + fold-count input, shared by Step 3's
 * `CvControl` and the Retrain dialog so both read and behave the same.
 *
 * Presentational: each caller decides WHEN it is disabled and WHY, and what
 * the folds mean on its own surface (a CV estimate in the wizard, a fold-by-
 * fold gap in a retrain). This component owns only the input's own typing
 * rules: a keystroke commits only an in-range integer, and blur snaps the
 * text back into range.
 */
export interface CvFoldsFieldProps {
  /** Prefix for the switch and input ids (`${idPrefix}-toggle`, `-folds`). */
  idPrefix: string
  nSplits: number | undefined
  onNSplitsChange: (nSplits: number | undefined) => void
  min: number
  /** The effective ceiling, already capped by whatever the caller knows. */
  max: number
  defaultK: number
  /** Non-null disables the switch and replaces the description. */
  disabledReason: string | null
  /** Shown under the title while the control is enabled. */
  description: string
  /** Optional detail under a disabled control (e.g. a "why" disclosure). */
  disabledDetail?: ReactNode
  /** Appended after "min–max folds", e.g. a data-dependent cap. */
  rangeNote?: string
  /** The cost line for a chosen k. */
  costNote: (k: number) => string
}

export function CvFoldsField({
  idPrefix,
  nSplits,
  onNSplitsChange,
  min,
  max,
  defaultK,
  disabledReason,
  description,
  disabledDetail,
  rangeNote,
  costNote,
}: CvFoldsFieldProps) {
  const [kText, setKText] = useState(String(nSplits ?? defaultK))

  // Re-sync from the committed value during render, not in an effect.
  const [syncedNSplits, setSyncedNSplits] = useState(nSplits)
  if (syncedNSplits !== nSplits) {
    setSyncedNSplits(nSplits)
    if (nSplits !== undefined) setKText(String(nSplits))
  }

  const commitK = (raw: string) => {
    const n = Number(raw)
    if (raw.trim() === '' || !Number.isInteger(n)) return
    if (n < min || n > max) return
    if (n !== nSplits) onNSplitsChange(n)
  }

  const normalizeK = () => {
    const n = Number(kText)
    const fallback = nSplits ?? defaultK
    const next =
      kText.trim() === '' || !Number.isInteger(n)
        ? fallback
        : Math.min(max, Math.max(min, n))
    setKText(String(next))
    if (next !== nSplits) onNSplitsChange(next)
  }

  const checked = nSplits !== undefined
  const disabled = disabledReason !== null
  const toggleId = `${idPrefix}-toggle`
  const foldsId = `${idPrefix}-folds`

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Label htmlFor={toggleId} className="text-xs font-medium">
            Cross-Validation
          </Label>
          <p className="text-[11px] text-muted-foreground">
            {disabled ? disabledReason : description}
          </p>
        </div>
        <Switch
          id={toggleId}
          checked={checked}
          disabled={disabled}
          onCheckedChange={on => onNSplitsChange(on ? defaultK : undefined)}
        />
      </div>

      {disabled && disabledDetail}

      {checked && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={foldsId} className="text-xs font-medium">
              Folds (k)
            </Label>
            <Input
              id={foldsId}
              type="number"
              inputMode="numeric"
              min={min}
              max={max}
              step={1}
              value={kText}
              onChange={e => {
                setKText(e.target.value)
                commitK(e.target.value)
              }}
              onBlur={normalizeK}
              className="h-7 w-20 text-right font-mono text-xs tabular-nums"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            {min}–{max} folds{rangeNote ?? ''}.{' '}
            {costNote(Number(kText) || defaultK)}
          </p>
        </div>
      )}
    </div>
  )
}
