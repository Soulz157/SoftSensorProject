'use client'

import { useMemo } from 'react'
import { groupKnownEvents } from '@/lib/notification-event-groups'

interface Props {
  knownEvents: string[]
  selected: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}

/**
 * The channel's "which events" choice, one card per module: its title, what
 * it is for, a checkbox for the whole module (indeterminate when partly on)
 * and the individual events under it.
 */
export function NotificationEventPicker({
  knownEvents,
  selected,
  onChange,
  disabled,
}: Props) {
  const groups = useMemo(() => groupKnownEvents(knownEvents), [knownEvents])
  const on = new Set(selected)

  const setMany = (events: string[], value: boolean) => {
    const next = new Set(selected)
    for (const e of events) {
      if (value) next.add(e)
      else next.delete(e)
    }
    // Keep the server's own order.
    onChange(knownEvents.filter(e => next.has(e)))
  }

  return (
    <div className="space-y-2">
      {groups.map(group => {
        const events = group.options.map(o => o.event)
        const count = events.filter(e => on.has(e)).length
        const all = count === events.length
        const some = count > 0 && !all
        const headingId = `event-group-${group.id}`
        return (
          <fieldset
            key={group.id}
            aria-labelledby={headingId}
            className="rounded-md border border-border p-3"
          >
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={all}
                ref={el => {
                  if (el) el.indeterminate = some
                }}
                onChange={() => setMany(events, !all)}
                disabled={disabled}
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    id={headingId}
                    className="text-sm font-medium text-foreground"
                  >
                    {group.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {count} of {events.length}
                  </span>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {group.purpose}
                </span>
              </span>
            </label>
            {/* A one-event module (Daily summary) is fully controlled by
                the module checkbox above — no second, identical box. */}
            {group.options.length > 1 && (
              <div className="mt-2 space-y-1 pl-6">
                {group.options.map(option => (
                  <label
                    key={option.event}
                    className="flex cursor-pointer items-baseline gap-2 text-sm text-foreground"
                  >
                    <input
                      type="checkbox"
                      className="translate-y-0.5"
                      checked={on.has(option.event)}
                      onChange={() =>
                        setMany([option.event], !on.has(option.event))
                      }
                      disabled={disabled}
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{option.label}</span>
                      {option.note && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          {option.note}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}
