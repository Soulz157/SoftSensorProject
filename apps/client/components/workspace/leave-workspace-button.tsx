'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { workspaceService } from '@/services/workspace'

interface Props {
  workspaceId: string
  workspaceName: string
  /** The caller's own member row. */
  memberId: string
  /** Why leaving is not allowed (e.g. the only Owner), or null. */
  blockedReason: string | null
  /** `button` for the Danger Zone, `item` for a compact row action. */
  variant?: 'button' | 'item'
}

/**
 * Leave a workspace you are a member of. Confirms in an in-page dialog, then
 * removes your own membership (the backend logs it as MEMBER_LEFT and, for the
 * primary owner, hands the workspace to another Owner) and returns to the
 * workspace list, since this workspace is no longer reachable.
 */
export function LeaveWorkspaceButton({
  workspaceId,
  workspaceName,
  memberId,
  blockedReason,
  variant = 'button',
}: Props) {
  const router = useRouter()
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    try {
      await workspaceService.removeMember(workspaceId, memberId)
      toast.success(`You left ${workspaceName}`)
      router.push('/workspaces')
      router.refresh()
    } catch (err: unknown) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Could not leave the workspace.',
      )
      setLeaving(false)
    }
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant={variant === 'item' ? 'ghost' : 'outline'}
          size="sm"
          disabled={leaving || blockedReason !== null}
          title={blockedReason ?? undefined}
          className={
            variant === 'item'
              ? 'h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive'
              : 'gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive'
          }
        >
          {leaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <LogOut className="h-3.5 w-3.5" aria-hidden />
          )}
          {leaving ? 'Leaving…' : 'Leave workspace'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave workspace?</AlertDialogTitle>
          <AlertDialogDescription>
            You will lose access to <strong>{workspaceName}</strong>: its
            models, datasets and notifications. What you created stays in the
            workspace. To come back, an Owner has to invite you again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => void leave()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
