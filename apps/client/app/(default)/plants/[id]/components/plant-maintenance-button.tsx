'use client'

import { useCallback, useEffect, useState } from 'react'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { Pause } from 'lucide-react'
import { SILENCED_STYLE } from '@/lib/health-status-style'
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
import {
  notificationFeedService,
  type PlantMaintenanceWindow,
} from '@/services/notification'

const when = (iso: string) => format(new Date(iso), 'd MMM yyyy HH:mm')

/** `<input type="datetime-local">` value for a Date, in local time. */
function localInput(d: Date): string {
  return format(d, "yyyy-MM-dd'T'HH:mm")
}

interface Loaded {
  canManage: boolean
  windows: PlantMaintenanceWindow[]
  /** When the list was read — "active" is judged against it. */
  at: number
}

/**
 * MODEL-HEALTH-V2. A planned plant shutdown: while it is active, no Teams,
 * e-mail or bell alert goes out for any model on this plant. Every window
 * has an end (at most 30 days) and a reason; the timeline keeps recording.
 */
export function PlantMaintenanceButton({
  plantId,
  plantName,
}: {
  plantId: string
  plantName: string
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [open, setOpen] = useState(false)
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [bump, setBump] = useState(0)
  const reload = useCallback(() => setBump(n => n + 1), [])

  useEffect(() => {
    let cancelled = false
    notificationFeedService
      .listMaintenance(plantId)
      .then(res => {
        if (!cancelled) setLoaded({ ...res.data, at: Date.now() })
      })
      .catch(() => {
        if (!cancelled)
          setLoaded({ canManage: false, windows: [], at: Date.now() })
      })
    return () => {
      cancelled = true
    }
  }, [plantId, bump])

  if (!loaded) return null
  const active = loaded.windows.find(
    w =>
      Date.parse(w.startsAt) <= loaded.at && Date.parse(w.endsAt) > loaded.at,
  )
  if (!loaded.canManage && !active) return null

  const openDialog = () => {
    const start = new Date()
    setStartsAt(localInput(start))
    setEndsAt(localInput(new Date(start.getTime() + 24 * 3_600_000)))
    setReason('')
    setError(null)
    setOpen(true)
  }

  const submit = async () => {
    if (!reason.trim()) {
      setError('Add a reason so the team knows why alerts are paused.')
      return
    }
    const start = new Date(startsAt)
    const end = new Date(endsAt)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError('Pick a start and an end.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await notificationFeedService.planMaintenance(plantId, {
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        reason: reason.trim(),
      })
      toast.success('Maintenance planned')
      setOpen(false)
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not plan it.')
    } finally {
      setBusy(false)
    }
  }

  const endWindow = async (w: PlantMaintenanceWindow) => {
    setBusy(true)
    try {
      await notificationFeedService.endMaintenance(plantId, w.id)
      toast.success('Maintenance ended. Alerts are back on.')
      reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not end it.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className={
          active ? `h-8 gap-1.5 ${SILENCED_STYLE.chip}` : 'h-8 gap-1.5'
        }
        onClick={() => (loaded.canManage ? openDialog() : setOpen(true))}
      >
        <Pause className="h-4 w-4" />
        {active
          ? `Maintenance until ${format(new Date(active.endsAt), 'd MMM HH:mm')}`
          : 'Plan maintenance'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Maintenance · {plantName}</DialogTitle>
            <DialogDescription>
              While a window is active, no new Teams, e-mail or bell alert goes
              out for any model on this plant; workspace summaries may still
              list them as rows. The timeline keeps recording, and a model still
              in trouble when the window ends alerts once.
            </DialogDescription>
          </DialogHeader>

          {loaded.windows.length > 0 && (
            <ul className="grid gap-2">
              {loaded.windows.map(w => (
                <li
                  key={w.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 text-sm"
                >
                  <span>
                    <span className="font-medium">
                      {when(w.startsAt)} → {when(w.endsAt)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {w.reason} · set by {w.by}
                    </span>
                  </span>
                  {loaded.canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 text-xs"
                      disabled={busy}
                      onClick={() => void endWindow(w)}
                    >
                      {Date.parse(w.startsAt) > loaded.at
                        ? 'Cancel'
                        : 'End now'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {loaded.canManage && (
            <form
              className="grid gap-3"
              onSubmit={e => {
                e.preventDefault()
                void submit()
              }}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="mw-start">Starts</Label>
                  <Input
                    id="mw-start"
                    type="datetime-local"
                    value={startsAt}
                    onChange={e => setStartsAt(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="mw-end">Ends</Label>
                  <Input
                    id="mw-end"
                    type="datetime-local"
                    value={endsAt}
                    onChange={e => setEndsAt(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mw-reason">Reason (required)</Label>
                <Input
                  id="mw-reason"
                  value={reason}
                  maxLength={200}
                  placeholder="e.g. Turnaround, Area 100"
                  onChange={e => setReason(e.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Up to 30 days long, starting within the next 30 days.
              </p>
              {error && <p className="text-xs text-destructive">{error}</p>}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpen(false)}
                >
                  Close
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Saving…' : 'Plan maintenance'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
