import type { ReactNode } from 'react'
import { Cpu } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

/**
 * The section card the Create Model "Training configuration" step uses
 * (phase-3-training-config.tsx), so Auto and Custom Finetune read as the same
 * kind of form as the wizard step the model was first configured in.
 */
export function FinetuneSection({
  title,
  description,
  children,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="min-w-0 space-y-4 rounded-xl border border-border/60 p-4 sm:p-5">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {description && (
          <p className="max-w-[72ch] text-xs text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children}
    </section>
  )
}

/**
 * The algorithm a finetune keeps: pinned to the current version's, so the
 * comparison has a shared basis. One read-only row for both tabs.
 */
export function AlgorithmReadout({ label }: { label: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Cpu className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="text-xs font-medium text-muted-foreground">
          Algorithm
        </span>
        <span className="truncate text-sm font-medium text-foreground">
          {label}
        </span>
      </div>
      <Badge variant="secondary">same as the current version</Badge>
    </div>
  )
}
