import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useRouter } from 'next/navigation'
import { Command as CommandPrimitive } from 'cmdk'
import {
  Brain,
  Building2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Cog,
  CornerDownLeft,
  Factory,
  FlaskConical,
  Gauge,
  Search,
  SearchX,
  type LucideIcon,
} from 'lucide-react'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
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
  const [query, setQueryState] = useState('')
  // cmdk always keeps one row selected (the first, after every keystroke),
  // which shadcn paints grey. Show that selection only while the user is
  // moving with the arrow keys; otherwise rows only light up on hover.
  const [keyboardNav, setKeyboardNav] = useState(false)
  const setQuery = useCallback((next: string) => {
    setQueryState(next)
    setKeyboardNav(false)
  }, [])

  const handleOpenChange = useCallback(
    (next: boolean) => {
      onOpenChange(next)
      if (!next) setQuery('')
    },
    [onOpenChange, setQuery],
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

  const resultCount = SEARCH_KIND_ORDER.reduce(
    (n, kind) => n + (results[kind]?.length ?? 0),
    0,
  )

  // The palette only: its trigger lives in the sidebar (and a navbar icon on
  // small screens), both opening it through `globalSearchOpenAtom`.
  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      // Floating layer: card ring + the ambient shadow (DESIGN.md §Elevation).
      className="gap-0 ring-1 ring-foreground/10 shadow-[0_4px_24px_rgba(0,0,0,0.08)] sm:max-w-2xl dark:shadow-[0_4px_24px_rgba(0,0,0,0.32)]"
      title="Search"
      description="Search workspaces, plants, equipment and models"
    >
      <Command
        shouldFilter={false}
        className="p-0"
        data-keyboard={keyboardNav || undefined}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setKeyboardNav(true)
        }}
        onPointerMove={() => {
          if (keyboardNav) setKeyboardNav(false)
        }}
      >
        {/* A full-width search row instead of the inset pill: the input is
            the dialog's header. */}
        <div className="flex h-12 items-center gap-3 border-b border-border px-4">
          <Search
            aria-hidden
            className="h-4 w-4 shrink-0 text-muted-foreground"
          />
          <CommandPrimitive.Input
            value={query}
            onValueChange={setQuery}
            placeholder="Search workspaces, plants, equipment, models…"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Kbd>Esc</Kbd>
        </div>

        <div className="relative">
          {scrollEdges.up && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-8 items-start justify-center bg-gradient-to-b from-popover to-transparent"
            >
              <ChevronUp className="h-4 w-4 text-muted-foreground" />
            </div>
          )}
          <CommandList
            ref={listRef}
            onScroll={updateScrollEdges}
            className="max-h-[min(60vh,26rem)] scroll-py-2 p-2"
          >
            {loading ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"
              >
                <Spinner />
                Loading…
              </div>
            ) : (
              <>
                {!hasResults && (
                  <CommandEmpty className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground">
                    <SearchX aria-hidden className="h-10 w-10 opacity-30" />
                    <p className="text-base font-medium">
                      {trimmed
                        ? `No results for “${trimmed}”`
                        : 'Nothing to search yet'}
                    </p>
                    <p className="text-sm">
                      {trimmed
                        ? 'Try a workspace, plant, equipment or model name.'
                        : 'Workspaces, plants, equipment and models show up here.'}
                    </p>
                  </CommandEmpty>
                )}
                {SEARCH_KIND_ORDER.map(kind => {
                  const items = results[kind]
                  if (!items || items.length === 0) return null
                  return (
                    <CommandGroup
                      key={kind}
                      heading={
                        <span className="flex items-center justify-between">
                          {SEARCH_KIND_LABEL[kind]}
                          <span className="font-mono tabular-nums">
                            {items.length}
                          </span>
                        </span>
                      }
                      className="p-0 pb-2 last:pb-0"
                    >
                      {items.map(item => {
                        const Icon = itemIcon(item)
                        return (
                          <CommandItem
                            key={item.key}
                            value={item.key}
                            // Drop the shadcn item's trailing check icon: nothing here is checkable.
                            className="group cursor-pointer gap-3 rounded-lg p-2 hover:bg-muted data-selected:bg-transparent in-data-[keyboard=true]:data-selected:bg-muted [&>svg:last-child]:hidden"
                            onSelect={() => handleSelect(item)}
                          >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center text-muted-foreground group-hover:text-primary in-data-[keyboard=true]:group-data-[selected=true]:text-primary">
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm font-medium text-foreground">
                                {item.label}
                              </span>
                              {item.sublabel && (
                                <span className="truncate text-xs text-muted-foreground">
                                  {item.sublabel}
                                </span>
                              )}
                            </span>
                            <CornerDownLeft
                              aria-hidden
                              className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 in-data-[keyboard=true]:group-data-[selected=true]:opacity-100"
                            />
                          </CommandItem>
                        )
                      })}
                    </CommandGroup>
                  )
                })}
                {error && (
                  <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
                    <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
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

        <div className="flex h-10 items-center gap-4 border-t border-border bg-muted/40 px-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            Navigate
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd>
            Open
          </span>
          <span className="hidden items-center gap-1.5 sm:flex">
            <Kbd>Esc</Kbd>
            Close
          </span>
          {!loading && hasResults && (
            <span className="ml-auto font-mono tabular-nums">
              {resultCount} {resultCount === 1 ? 'result' : 'results'}
            </span>
          )}
        </div>
      </Command>
    </CommandDialog>
  )
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-background px-1 font-sans text-[11px] font-medium text-muted-foreground">
      {children}
    </kbd>
  )
}
