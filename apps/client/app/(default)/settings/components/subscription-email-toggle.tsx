'use client'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSubscriptionEmailPreference } from '@/hooks/user/use-subscription-email-preference'

/**
 * Opt-out for the subscription-expiry email. Only the email is optional: the
 * notice in the bell is always shown.
 */
export function SubscriptionEmailToggle() {
  const { optIn, saving, setOptIn } = useSubscriptionEmailPreference()

  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
      <div className="min-w-0 space-y-1">
        <Label
          htmlFor="subscription-email-toggle"
          className="text-sm font-medium"
        >
          Email me before my plan expires
        </Label>
        <p className="text-xs text-muted-foreground">
          We email you 30, 7 and 1 day before your plan ends, and when it ends.
          The notice in the bell is always shown.
        </p>
      </div>
      <Switch
        id="subscription-email-toggle"
        checked={optIn ?? false}
        disabled={optIn === null || saving}
        onCheckedChange={next => void setOptIn(next)}
      />
    </div>
  )
}
