'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { ComparisonOperator } from '@/lib/acceptance-criteria'

export interface BuilderOption {
  key: string
  label: string
}

export type BuilderRight =
  | { kind: 'metric'; key: string }
  | { kind: 'number'; value: number }

/**
 * One acceptance-criteria row builder — [metric] [< or >] [metric or number]
 * — shared by Step 3's Core configuration and the Retrain dialog. Scope-free:
 * the caller supplies its operands, which metrics may face each left side
 * (`partnersOf`, the engine's own pair rules), and why a typed number is
 * refused (`numberRefusal`). A refused row cannot be added, and the reason is
 * shown under it.
 */
export function CriteriaBuilder({
  idPrefix,
  leftOptions,
  partnersOf,
  numberRefusal,
  isDuplicate,
  onAdd,
  disabled,
}: {
  idPrefix: string
  leftOptions: BuilderOption[]
  partnersOf: (leftKey: string) => BuilderOption[]
  numberRefusal: (leftKey: string, value: number) => string | null
  isDuplicate: (
    leftKey: string,
    operator: ComparisonOperator,
    right: BuilderRight,
  ) => boolean
  onAdd: (
    leftKey: string,
    operator: ComparisonOperator,
    right: BuilderRight,
  ) => void
  disabled?: boolean
}) {
  const [leftKey, setLeftKey] = useState(leftOptions[0]?.key ?? '')
  const [operator, setOperator] = useState<ComparisonOperator>('lt')
  const [rightKind, setRightKind] = useState<'metric' | 'number'>('metric')
  const [rightKey, setRightKey] = useState<string | null>(null)
  const [numberText, setNumberText] = useState('')

  const partners = partnersOf(leftKey)
  // A left side no metric may face can still take a number.
  const kind = partners.length === 0 ? 'number' : rightKind
  const partner = partners.find(p => p.key === rightKey) ?? partners[0] ?? null

  const parsed = numberText.trim() === '' ? null : Number(numberText)
  const right: BuilderRight | null =
    kind === 'number'
      ? parsed === null
        ? null
        : { kind: 'number', value: parsed }
      : partner
        ? { kind: 'metric', key: partner.key }
        : null

  const refusal =
    right?.kind === 'number' ? numberRefusal(leftKey, right.value) : null
  const duplicate = right !== null && isDuplicate(leftKey, operator, right)
  const canAdd = !disabled && right !== null && !refusal && !duplicate

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 items-center gap-1.5 sm:grid-cols-[minmax(0,1.3fr)_auto_auto_minmax(0,1fr)_auto]">
        <Select
          value={leftKey}
          onValueChange={v => {
            setLeftKey(v)
            setRightKey(null)
          }}
          disabled={disabled}
        >
          <SelectTrigger
            id={`${idPrefix}-left`}
            className="h-8 text-xs"
            aria-label="Metric"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {leftOptions.map(o => (
              <SelectItem key={o.key} value={o.key}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={operator}
          onValueChange={v => setOperator(v === 'gt' ? 'gt' : 'lt')}
          disabled={disabled}
        >
          <SelectTrigger
            id={`${idPrefix}-op`}
            className="h-8 w-14 text-xs"
            aria-label="Comparison"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="lt">&lt;</SelectItem>
            <SelectItem value="gt">&gt;</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={kind}
          onValueChange={v =>
            setRightKind(v === 'number' ? 'number' : 'metric')
          }
          disabled={disabled || partners.length === 0}
        >
          <SelectTrigger
            id={`${idPrefix}-kind`}
            className="h-8 text-xs"
            aria-label="Compare against"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="metric">Metric</SelectItem>
            <SelectItem value="number">Number</SelectItem>
          </SelectContent>
        </Select>
        {kind === 'number' ? (
          <Input
            id={`${idPrefix}-number`}
            type="number"
            inputMode="decimal"
            step="any"
            placeholder="e.g. 2"
            value={numberText}
            onChange={e => setNumberText(e.target.value)}
            disabled={disabled}
            className="h-8 text-xs"
            aria-label="Number"
          />
        ) : (
          <Select
            value={partner?.key ?? ''}
            onValueChange={setRightKey}
            disabled={disabled}
          >
            <SelectTrigger
              id={`${idPrefix}-right`}
              className="h-8 text-xs"
              aria-label="Other metric"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {partners.map(o => (
                <SelectItem key={o.key} value={o.key}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 text-xs"
          disabled={!canAdd}
          onClick={() => {
            if (!right) return
            onAdd(leftKey, operator, right)
            setNumberText('')
          }}
        >
          Add
        </Button>
      </div>
      {refusal && (
        <p className="text-[11px] text-destructive" role="status">
          {refusal}
        </p>
      )}
      {!refusal && duplicate && (
        <p className="text-[11px] text-muted-foreground" role="status">
          Already in the list.
        </p>
      )}
    </div>
  )
}
