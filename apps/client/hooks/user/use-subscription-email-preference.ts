'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { userNotificationService } from '@/services/user-notification'

/**
 * The "email me before my plan expires" switch. `optIn` is null until the
 * stored value arrives, so the switch never flashes a default the user did not
 * choose. A save is optimistic and rolled back, with a toast, if it fails.
 */
export function useSubscriptionEmailPreference() {
  const [optIn, setOptInState] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await userNotificationService.getPreferences()
        if (!cancelled) setOptInState(res.data.subscriptionEmailOptIn)
      } catch {
        // The switch stays disabled; nothing is lost by not showing a value.
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const setOptIn = useCallback(
    async (next: boolean) => {
      const previous = optIn
      setOptInState(next)
      setSaving(true)
      try {
        await userNotificationService.updatePreferences(next)
      } catch {
        setOptInState(previous)
        toast.error("Couldn't save your email preference")
      } finally {
        setSaving(false)
      }
    },
    [optIn],
  )

  return { optIn, saving, setOptIn }
}
