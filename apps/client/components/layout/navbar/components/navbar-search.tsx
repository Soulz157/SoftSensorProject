import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Brain,
  Building2,
  ChevronDown,
  ChevronUp,
  Cog,
  Factory,
  FlaskConical,
  Gauge,
  Search,
  type LucideIcon,
} from 'lucide-react'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { cn } from '@/lib/utils'
import {
  SEARCH_KIND_LABEL,
  SEARCH_KIND_ORDER,
  buildSearchIndex,
  hasSearchResults,
  searchIndex,
  type SearchItem,
  type SearchSources,
} from '@/lib/global-search'

const EQUIPMENT_ICON: Record<
  NonNullable<SearchItem['equipmentType']>,
  LucideIcon
> = {
  reactor: FlaskConical,
  machine: Cog,
  sensor: Gauge,
}

function itemIcon(item: SearchItem): LucideIcon {
  switch (item.kind) {
    case 'workspace':
      return Building2
    case 'plant':
      return Factory
    case 'model':
      return Brain
    case 'equipment':
      return item.equipmentType ? EQUIPMENT_ICON[item.equipmentType] : Cog
  }
}

interface NavbarSearchProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sources: SearchSources
  loading: boolean
  error: string | null
}

export function NavbarSearch({
  open,
  onOpenChange,
  sources,
  loading,
  error,
}: NavbarSearchProps) {
  const router = useRouter()
  const [query, setQuery] = useState('')

  const handleOpenChange = useCallback(
    (next: boolean) => {
      onOpenChange(next)
      if (!next) setQuery('')
    },
    [onOpenChange],
  )

  // ⌘K / Ctrl+K toggles the palette from anywhere in the app shell.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        handleOpenChange(!open)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, handleOpenChange])

  const index = useMemo(() => buildSearchIndex(sources), [sources])
  const results = useMemo(() => searchIndex(index, query), [index, query])
  const hasResults = hasSearchResults(results)
  const trimmed = query.trim()

  // The list hides its scrollbar, so show edge hints while there is more
  // content above / below the visible area.
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollEdges, setScrollEdges] = useState({ up: false, down: false })

  const updateScrollEdges = useCallback(() => {
    const el = listRef.current
    if (!el) return
    const up = el.scrollTop > 1
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1
    setScrollEdges(prev =>
      prev.up === up && prev.down === down ? prev : { up, down },
    )
  }, [])

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(updateScrollEdges)
    return () => cancelAnimationFrame(frame)
  }, [open, loading, results, updateScrollEdges])

  const handleSelect = (item: SearchItem) => {
    handleOpenChange(false)
    router.push(item.href)
  }

  return (
    <>
      <div className="hidden flex-1 items-center justify-center px-4 sm:flex">
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className={cn(
            'flex h-9 w-full max-w-md cursor-pointer items-center gap-2 rounded-md bg-secondary/50 px-3 text-sm text-muted-foreground',
            'transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50',
          )}
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-left">
            Search workspaces, models, equipment...
          </span>
          <kbd className="hidden rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium md:inline">
            ⌘K
          </kbd>
        </button>
      </div>

      <CommandDialog
        open={open}
        onOpenChange={handleOpenChange}
        className="sm:max-w-2xl"
        title="Search"
        description="Search workspaces, plants, equipment and models"
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search workspaces, plants, equipment, models..."
          />
          <div className="relative">
            {scrollEdges.up && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-8 items-start justify-center bg-gradient-to-b from-popover to-transparent"
              >
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              </div>
            )}
            <CommandList ref={listRef} onScroll={updateScrollEdges}>
              {loading ? (
                <div className="py-6 text-center text-sm text-muted-foreground">
                  Loading…
                </div>
              ) : (
                <>
                  {!hasResults && (
                    <CommandEmpty>
                      {trimmed
                        ? `No results for "${trimmed}"`
                        : 'Nothing to show yet'}
                    </CommandEmpty>
                  )}
                  {SEARCH_KIND_ORDER.map(kind => {
                    const items = results[kind]
                    if (!items || items.length === 0) return null
                    return (
                      <CommandGroup
                        key={kind}
                        heading={SEARCH_KIND_LABEL[kind]}
                      >
                        {items.map(item => {
                          const Icon = itemIcon(item)
                          return (
                            <CommandItem
                              key={item.key}
                              value={item.key}
                              className="my-0.5 cursor-pointer py-2"
                              onSelect={() => handleSelect(item)}
                            >
                              <Icon className="h-4 w-4 text-muted-foreground" />
                              <span className="truncate">{item.label}</span>
                              {item.sublabel && (
                                <span className="ml-auto truncate text-xs text-muted-foreground">
                                  {item.sublabel}
                                </span>
                              )}
                            </CommandItem>
                          )
                        })}
                      </CommandGroup>
                    )
                  })}
                  {error && (
                    <div className="px-3 py-2 text-xs text-muted-foreground">
                      Some results may be missing: {error}
                    </div>
                  )}
                </>
              )}
            </CommandList>
            {scrollEdges.down && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-8 items-end justify-center bg-gradient-to-t from-popover to-transparent"
              >
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </div>
            )}
          </div>
        </Command>
      </CommandDialog>
    </>
  )
}
