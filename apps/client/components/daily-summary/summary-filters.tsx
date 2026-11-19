'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import {
  SUMMARY_SORT_OPTIONS,
  SUMMARY_STATUS_OPTIONS,
  hasFilters,
} from '@/lib/summary-period'
import type {
  SummaryQuery,
  SummarySort,
  SummaryStatus,
} from '@/services/daily-summary'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

/** How long typing pauses before the search is applied (one request, not
 *  one per keystroke). */
const SEARCH_DELAY_MS = 350

export interface PickOption {
  id: string
  name: string
}

/**
 * The Summary's filters, the same on both Alerts pages: search a model by
 * name, a status, a multi-pick (models on a workspace's page, workspaces on
 * the global one — for a workspace with many models), and the order. Every
 * change goes to the URL through `onChange`, which starts again on page 1.
 */
export function SummaryFilters({
  query,
  onChange,
  pick,
}: {
  query: SummaryQuery
  onChange: (patch: Partial<SummaryQuery>) => void
  pick: {
    /** "Models" or "Workspaces". */
    label: string
    field: 'modelIds' | 'workspaceIds'
    options: PickOption[]
  }
}) {
  const [text, setText] = useState(query.q ?? '')
  // Back / forward changes the URL's search under the box: follow it.
  const [seenQ, setSeenQ] = useState(query.q)
  if (seenQ !== query.q) {
    setSeenQ(query.q)
    setText(query.q ?? '')
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A pending search must not navigate after the filters are gone.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const search = (value: string) => {
    setText(value)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(
      () => onChange({ q: value.trim() || undefined }),
      SEARCH_DELAY_MS,
    )
  }
  const picked = query[pick.field]

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-56">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={text}
          onChange={e => search(e.target.value)}
          placeholder="Search model"
          aria-label="Search model"
          className="h-8 pl-8 text-sm"
        />
      </div>

      <ToggleGroup
        type="single"
        value={query.status}
        onValueChange={v => {
          if (v && v !== query.status) onChange({ status: v as SummaryStatus })
        }}
        variant="outline"
        size="sm"
        aria-label="Status"
      >
        {SUMMARY_STATUS_OPTIONS.map(o => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            className="px-3 text-xs"
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <MultiPick
        label={pick.label}
        options={pick.options}
        picked={picked}
        onPicked={ids => onChange({ [pick.field]: ids })}
      />

      <Select
        value={query.sort}
        onValueChange={v => onChange({ sort: v as SummarySort })}
      >
        <SelectTrigger className="h-8 w-40 text-xs" aria-label="Sort by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SUMMARY_SORT_OPTIONS.map(o => (
            <SelectItem key={o.value} value={o.value} className="text-xs">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {hasFilters(query) && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-xs text-muted-foreground"
          onClick={() => {
            setText('')
            if (timer.current) clearTimeout(timer.current)
            onChange({
              q: undefined,
              status: 'all',
              sort: 'open',
              modelIds: [],
              workspaceIds: [],
            })
          }}
        >
          <X className="h-3 w-3" aria-hidden="true" />
          Clear filters
        </Button>
      )}
    </div>
  )
}

function MultiPick({
  label,
  options,
  picked,
  onPicked,
}: {
  label: string
  options: PickOption[]
  picked: string[]
  onPicked: (ids: string[]) => void
}) {
  const chosen = new Set(picked)
  const toggle = (id: string) =>
    onPicked(chosen.has(id) ? picked.filter(p => p !== id) : [...picked, id])
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-xs"
          aria-label={`${label} filter`}
        >
          {picked.length > 0
            ? `${label} (${picked.length})`
            : `All ${label.toLowerCase()}`}
          <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder={`Find ${label.toLowerCase()}…`} />
          <CommandList>
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup heading={label}>
              {options.map(o => (
                <CommandItem
                  key={o.id}
                  value={`${o.name} ${o.id}`}
                  onSelect={() => toggle(o.id)}
                >
                  <Check
                    className={cn(
                      'mr-2 h-4 w-4 shrink-0',
                      chosen.has(o.id) ? 'opacity-100' : 'opacity-0',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">{o.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {picked.length > 0 && (
            <div className="border-t p-1">
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-xs text-muted-foreground"
                onClick={() => onPicked([])}
              >
                Clear {label.toLowerCase()}
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
