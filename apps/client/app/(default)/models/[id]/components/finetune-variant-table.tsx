'use client'

import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { HYPERPARAMS } from '@/lib/training-config'
import { formatVariantValue, type VariantColumn } from '@/lib/tuning-preview'
import { cn } from '@/lib/utils'
import type { Algorithm, HyperparamValue } from '@/store/model-pipeline'

export interface VariantTableRow {
  key: string
  values: Record<string, HyperparamValue>
  /** "Current" for the current version's own settings; numbered otherwise. */
  current?: boolean
  action?: ReactNode
}

const HEAD = 'h-7 px-2 text-[11px] font-medium text-muted-foreground'
const NUM = 'px-2 py-1.5 font-mono tabular-nums text-muted-foreground'

/**
 * The hyperparameter-variant table, laid out like the Create Model wizard's
 * GridSearch table (training-config/variant-preview.tsx): a `#` column, one
 * column per hyperparameter the variants vary — in the form's field order and
 * with its labels — and values formatted the way the form shows them.
 */
export function FinetuneVariantTable({
  algorithm,
  columns,
  rows,
  label,
  actionLabel,
}: {
  algorithm: Algorithm
  columns: VariantColumn[]
  rows: VariantTableRow[]
  label: string
  /** Heading of the action column, for screen readers. */
  actionLabel?: string
}) {
  const fields = HYPERPARAMS[algorithm] ?? []
  const withAction = rows.some(r => r.action)
  // Numbered rows skip the "Current" one: 1, 2, 3 are the candidates.
  const numbers = rows.reduce<Array<number | null>>(
    (acc, r) => [
      ...acc,
      r.current ? null : acc.filter(x => x !== null).length + 1,
    ],
    [],
  )
  // A variant sets only the keys it lists; say what an empty cell means.
  const hasUnset = rows.some(
    r => !r.current && columns.some(c => !(c.key in r.values)),
  )
  return (
    <div className="space-y-1.5">
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table aria-label={label} className="text-xs">
          <TableHeader>
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableHead scope="col" className={cn(HEAD, 'w-16')}>
                #
              </TableHead>
              {columns.map(c => (
                <TableHead key={c.key} scope="col" className={HEAD}>
                  {c.label}
                </TableHead>
              ))}
              {withAction && (
                <TableHead scope="col" className={cn(HEAD, 'w-16 text-right')}>
                  <span className="sr-only">{actionLabel ?? 'Action'}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => {
              return (
                <TableRow
                  key={row.key}
                  className={cn(
                    row.current && 'bg-primary/5 hover:bg-primary/5',
                  )}
                >
                  <TableCell className={NUM}>
                    {row.current ? (
                      <Badge variant="secondary" className="font-sans">
                        Current
                      </Badge>
                    ) : (
                      numbers[i]
                    )}
                  </TableCell>
                  {columns.map(c => (
                    <TableCell
                      key={c.key}
                      className="px-2 py-1.5 font-mono tabular-nums"
                    >
                      {formatVariantValue(
                        fields.find(f => f.key === c.key),
                        row.values[c.key] ?? null,
                      )}
                    </TableCell>
                  ))}
                  {withAction && (
                    <TableCell className="px-2 py-1 text-right">
                      {row.action}
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      {hasUnset && (
        <p className="text-[11px] text-muted-foreground">
          <span className="font-mono">—</span> the variant does not set this
          hyperparameter.
        </p>
      )}
    </div>
  )
}
