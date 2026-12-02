'use client'

import { useState } from 'react'
import { CalendarClock, Info } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CalendarDateTimePicker } from '@/components/calendar-date-time-picker'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'

const INTERVALS = ['1m', '5m', '15m', '1h'] as const

const pad2 = (n: number) => String(n).padStart(2, '0')
/** Local wall-clock `yyyy-MM-ddTHH:mm`, the form the date pickers use. */
function stamp(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * MODEL-IMPORT-023. The reference file names the model's tags (and maybe its
 * ranges) but no evaluation period. Rather than refusing it, the user picks
 * the period to CHECK the model on: the platform reads the tags from PI over
 * it and scores the model against the lab values in it. The period is for
 * that test only; it is not the model's training range.
 */
export function CheckPeriodSection({ imp }: { imp: UseModelImportResult }) {
  const pending = imp.pendingPeriod
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [interval, setInterval] = useState<string>('1h')
  const [bounds] = useState(() => {
    const now = new Date()
    const earliest = new Date(now)
    earliest.setFullYear(now.getFullYear() - 10)
    return { min: stamp(earliest), max: stamp(now) }
  })
  if (!pending) return null
  const disabled = imp.busy !== null

  return (
    <section
      aria-label="Check period"
      className="space-y-4 rounded-lg bg-muted/50 p-4"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <CalendarClock
          className="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        Check period
        <Badge variant="outline">Needed</Badge>
      </h3>

      <div role="note" className="flex items-start gap-2 text-xs">
        <Info
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <div className="max-w-[72ch] space-y-1">
          <p className="text-foreground">
            <span className="font-mono [overflow-wrap:anywhere]">
              {pending.fileName}
            </span>{' '}
            gives no evaluation period. Pick one to{' '}
            <span className="font-medium">test the model</span> before you save
            it.
          </p>
          <p className="text-muted-foreground">
            The platform reads the model&apos;s {pending.inputCount} input
            tag(s) and <span className="font-mono">{pending.target}</span> from
            PI over this period and scores the model against the lab values in
            it. It is used for the check only. Choose a span the model was not
            trained on, with lab samples in it (up to 366 days).
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="check-period-start" className="text-xs">
            Check from
          </Label>
          <CalendarDateTimePicker
            id="check-period-start"
            label="Check from"
            value={start}
            onChange={setStart}
            dataBounds={bounds}
            allowed={{ min: bounds.min, max: end || bounds.max }}
            defaultTime="00:00"
            resetTimeOnDayPick
            disabled={disabled}
            className="w-full"
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="check-period-end" className="text-xs">
            Check to
          </Label>
          <CalendarDateTimePicker
            id="check-period-end"
            label="Check to"
            value={end}
            onChange={setEnd}
            dataBounds={bounds}
            allowed={{ min: start || bounds.min, max: bounds.max }}
            defaultTime="23:59"
            resetTimeOnDayPick
            disabled={disabled}
            className="w-full"
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <span id="check-period-interval" className="text-xs font-medium">
            Interval
          </span>
          {pending.interval ? (
            <p className="flex h-8 items-center font-mono text-xs text-muted-foreground">
              {pending.interval} (from the file)
            </p>
          ) : (
            <Select
              value={interval}
              onValueChange={setInterval}
              disabled={disabled}
            >
              <SelectTrigger
                aria-labelledby="check-period-interval"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVALS.map(i => (
                  <SelectItem key={i} value={i}>
                    {i}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!start || !end || disabled}
        onClick={() => imp.applyCheckPeriod(start, end, interval)}
      >
        Use this period
      </Button>
    </section>
  )
}
