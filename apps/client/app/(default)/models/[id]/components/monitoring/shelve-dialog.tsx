'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { cn } from '@/lib/utils'
import {
  SHELVE_OPTIONS,
  type ShelveDuration,
  type ShelveScope,
} from '@/lib/model-health-timeline'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  modelName: string
  /** The open problem's category label, e.g. "Not matching lab". */
  categoryLabel: string
  submitting: boolean
  error: string | null
  onSubmit: (input: {
    duration: ShelveDuration
    reason: string
    scope: ShelveScope
  }) => void
}

/**
 * MODEL-HEALTH-V2. Silence a known issue for a fixed time. Always ends on
 * its own (at most 7 days), always says why, and by default only silences
 * the problem it is about.
 */
export function ShelveDialog({
  open,
  onOpenChange,
  modelName,
  categoryLabel,
  submitting,
  error,
  onSubmit,
}: Props) {
  const [duration, setDuration] = useState<ShelveDuration>('12h')
  const [reason, setReason] = useState('')
  const [scope, setScope] = useState<ShelveScope>('CATEGORY')
  const [tried, setTried] = useState(false)
  const missingReason = reason.trim() === ''

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next) {
          setTried(false)
          setReason('')
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={e => {
            e.preventDefault()
            setTried(true)
            if (missingReason) return
            onSubmit({ duration, reason: reason.trim(), scope })
          }}
        >
          <DialogHeader>
            <DialogTitle>Shelve this alert</DialogTitle>
            <DialogDescription>
              No new Teams, e-mail or bell alert is sent about it until the end
              time; workspace summaries may still list it as a row. The timeline
              keeps recording. If the problem is still there when it ends, you
              are alerted again.
            </DialogDescription>
          </DialogHeader>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">For how long</legend>
            <div className="flex flex-wrap gap-1.5">
              {SHELVE_OPTIONS.map(o => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={duration === o.value}
                  onClick={() => setDuration(o.value)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-sm transition-colors',
                    duration === o.value
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border hover:bg-muted',
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-1.5">
            <Label htmlFor="shelve-reason">Reason (required)</Label>
            <Input
              id="shelve-reason"
              value={reason}
              maxLength={200}
              placeholder="e.g. Lab results delayed, analyzer maintenance"
              onChange={e => setReason(e.target.value)}
              aria-invalid={tried && missingReason}
            />
            {tried && missingReason && (
              <p className="text-xs text-destructive">
                Add a reason so the team knows why it is silent.
              </p>
            )}
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">
              What to silence
            </legend>
            <RadioGroup
              value={scope}
              onValueChange={v => setScope(v as ShelveScope)}
              className="gap-2"
            >
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <RadioGroupItem value="CATEGORY" className="mt-0.5" />
                <span>
                  Only <span className="font-medium">{categoryLabel}</span>{' '}
                  alerts
                  <span className="block text-xs text-muted-foreground">
                    A frozen tag or a stopped model still alerts.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <RadioGroupItem value="ALL" className="mt-0.5" />
                <span>All alerts for {modelName}</span>
              </label>
            </RadioGroup>
          </fieldset>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Shelving…' : 'Shelve'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
