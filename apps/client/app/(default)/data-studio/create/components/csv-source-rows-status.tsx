'use client'

import { CircleDot, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CsvSourceRowsState } from '@/hooks/dataset/use-csv-source-rows'

/**
 * Step 2, for a dataset whose source is a CSV source: while the rows are being
 * read, when they could not be, and when the file has none for the chosen tags.
 *
 * Neutral surface, never amber/red (DESIGN.md §2): a data-workflow state, not a
 * plant one. Once rows exist the usual "CSV Dataset Ready" card takes over.
 */
export function CsvSourceRowsStatus({
  state,
  onRetry,
}: {
  state: CsvSourceRowsState
  onRetry: () => void
}) {
  const title =
    state.status === 'loading'
      ? 'Reading rows from the CSV file…'
      : state.status === 'error'
        ? 'Could not read the CSV file'
        : state.status === 'done'
          ? 'No rows for these tags'
          : 'Choose tags to read'

  const detail =
    state.status === 'error'
      ? state.message
      : state.status === 'loading'
        ? 'A large file can take a few minutes. Keep this tab open.'
        : state.status === 'done'
          ? 'The file has no usable rows for the selected tags.'
          : 'Go back to Verified Tags and select the tags to use; their rows are read from the stored file.'

  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
    >
      {state.status === 'loading' ? (
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      )}
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
        {state.status === 'error' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-1"
            onClick={onRetry}
          >
            Try again
          </Button>
        )}
      </div>
    </div>
  )
}
