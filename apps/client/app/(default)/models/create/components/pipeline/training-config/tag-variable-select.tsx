'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { TagOptionItem, useKeyboardCue } from '@/components/tag-option-item'
import {
  FIELD_TRIGGER_CLASS,
  FIELD_TRIGGER_ICON_CLASS,
} from '@/lib/field-trigger'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandList,
} from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { chartColorVar, resolveTagMeta } from '@/lib/mock-readings'

interface Props {
  tags: string[]
  targetVariables: string[]
  onTargetChange: (next: string[]) => void
  disabled?: boolean
}

export function TargetVariableSelector({
  tags,
  targetVariables,
  onTargetChange,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string | null>(targetVariables[0] ?? null)
  const keyboardCue = useKeyboardCue()

  // Same reset TagsSelector does on open: the dialog is a DRAFT surface, so
  // a cancelled edit must not leak into the next open.
  const handleOpenChange = (next: boolean) => {
    if (next) setDraft(targetVariables[0] ?? null)
    setOpen(next)
  }

  // max === 1 semantics, matching TagsSelector's toggleDraft: a new pick
  // REPLACES rather than being blocked, so the user never has to deselect
  // first. Re-picking the same tag clears it.
  const toggleDraft = (tag: string) =>
    setDraft(prev => (prev === tag ? null : tag))

  const commit = () => {
    onTargetChange(draft ? [draft] : [])
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={disabled || tags.length === 0}
          className={cn(FIELD_TRIGGER_CLASS, 'w-full')}
        >
          <span
            className={cn(
              'truncate',
              !targetVariables[0] && 'text-muted-foreground',
            )}
          >
            {targetVariables[0] ?? 'Select a tag to predict'}
          </span>
          <ChevronDown className={FIELD_TRIGGER_ICON_CLASS} />
        </button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Select Target Variable</DialogTitle>
          <DialogDescription>
            Choose the tag the model will predict. Exactly one.
          </DialogDescription>
        </DialogHeader>

        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {draft ? '1 selected' : 'None selected'}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => setDraft(null)}
            disabled={!draft}
          >
            Clear
          </Button>
        </div>

        <Command
          className="gap-2 rounded-lg ring-1 ring-foreground/10"
          {...keyboardCue}
        >
          <CommandInput placeholder="Search signals…" />
          <CommandList className="max-h-60 overflow-y-auto px-1.5 py-1.5">
            <CommandEmpty>
              {tags.length === 0
                ? 'No dataset tags available.'
                : 'No signals found.'}
            </CommandEmpty>
            {tags.map(tag => {
              const meta = resolveTagMeta(tag)
              return (
                <TagOptionItem
                  key={tag}
                  tag={tag}
                  label={meta.label}
                  unit={meta.unit}
                  dotColor={chartColorVar(meta.chartIndex)}
                  mode="single"
                  checked={draft === tag}
                  onSelect={() => toggleDraft(tag)}
                />
              )
            })}
          </CommandList>
        </Command>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={commit} disabled={!draft}>
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
