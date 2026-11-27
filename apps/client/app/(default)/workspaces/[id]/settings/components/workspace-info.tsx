'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Building2, ImagePlus, Loader2 } from 'lucide-react'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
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

import { cn } from '@/lib/utils'
import { WorkspaceQuota } from '@/components/workspace/workspace-quota'
import { workspaceService } from '@/services/workspace'
import { useUpdateWorkspace } from '@/hooks/workspace/use-update-workspace'
import { useDeleteWorkspace } from '@/hooks/workspace/use-delete-workspace'
import { useWorkspaceMembers } from '@/hooks/workspace/use-workspace-members'
import { LeaveWorkspaceButton } from '@/components/workspace/leave-workspace-button'
import { leaveBlockedReason } from '@/lib/workspace-leave'
import { workspaceIcons, workspaceColors } from '@/store/workspace'
import type { Workspace, WorkspaceDetail } from '@/types'

const inputClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:bg-muted/50 disabled:text-muted-foreground'

interface WorkspaceInfoProps {
  // Omit `description` from the Workspace half: WorkspaceDetail types it as
  // `string | null`, but `Partial<Workspace>` re-narrows it to `string | undefined`,
  // and the intersection of those is `never` (TS2322).
  workspace:
    | (WorkspaceDetail & Partial<Omit<Workspace, 'description'>>)
    | null
    | undefined
  loading: boolean
}

export function WorkspaceInfo({ workspace, loading }: WorkspaceInfoProps) {
  const router = useRouter()
  const { data: session } = useSession()
  const { updateWorkspace, isUpdating } = useUpdateWorkspace()
  const { deleteWorkspace, isDeleting } = useDeleteWorkspace()

  const [draftName, setDraftName] = useState<string | null>(null)
  const [draftIcon, setDraftIcon] = useState<string | null>(null)
  const [draftColor, setDraftColor] = useState<string | null>(null)

  const name = draftName ?? workspace?.name ?? ''
  const icon = draftIcon ?? workspace?.icon ?? ''
  const color = draftColor ?? workspace?.color ?? ''

  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null)
  const [pendingThumbnail, setPendingThumbnail] = useState<File | null>(null)
  const [isUploadingThumbnail, setIsUploadingThumbnail] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const isOwner = session?.user?.id === workspace?.ownerId
  // Leave workspace: every member, from their own member row.
  const { members, currentMember } = useWorkspaceMembers(
    workspace?.id ?? '',
    session?.user?.id,
  )
  const leaveReason = leaveBlockedReason(
    members,
    currentMember,
    workspace?.ownerId,
  )

  const saveWorkspace = async () => {
    if (!workspace?.id) return
    const result = await updateWorkspace(workspace.id, {
      name,
      icon,
      color,
    })
    if (result.success) {
      setDraftName(null)
      setDraftIcon(null)
      setDraftColor(null)
      toast.success('Workspace updated')
    } else {
      toast.error(result.error ?? 'Failed to update workspace')
    }
  }

  const handleDeleteWorkspace = async () => {
    if (!workspace?.id) return
    const result = await deleteWorkspace(workspace.id)
    if (result.success) {
      toast.success('Workspace deleted')
      router.push('/workspaces')
    } else {
      toast.error(result.error ?? 'Failed to delete workspace')
    }
  }

  const handleThumbnailSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be under 5 MB')
      return
    }
    setPendingThumbnail(file)
    setThumbnailPreview(URL.createObjectURL(file))
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Only image files are allowed')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be under 5 MB')
      return
    }
    setPendingThumbnail(file)
    setThumbnailPreview(URL.createObjectURL(file))
  }

  const handleThumbnailUpload = async () => {
    if (!pendingThumbnail || !workspace?.id) return
    setIsUploadingThumbnail(true)
    try {
      await workspaceService.uploadWorkspaceThumbnail(
        workspace.id,
        pendingThumbnail,
      )
      setPendingThumbnail(null)
      toast.success('Thumbnail uploaded')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setIsUploadingThumbnail(false)
    }
  }

  // --- Visual Helpers ---
  const selectedColor =
    workspaceColors.find(c => c.id === color)?.bg ?? 'bg-primary'
  const SelectedIcon =
    workspaceIcons.find(i => i.id === icon)?.icon ?? Building2

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[500px] w-full rounded-xl" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">
            Workspace Details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Preview Icon */}
          <div className="flex items-center gap-4">
            <div
              className={cn(
                'flex h-14 w-14 items-center justify-center rounded-xl shadow',
                selectedColor,
              )}
            >
              <SelectedIcon className="h-7 w-7 text-white" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">
                {name || 'Workspace Name'}
              </p>
              <p className="text-xs text-muted-foreground">
                Workspace icon preview
              </p>
            </div>
          </div>

          {/* Name Input */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground">
              Workspace Name
            </label>
            <input
              className={inputClass}
              value={name}
              onChange={e => setDraftName(e.target.value)}
            />
          </div>

          {/* Workspace ID Input (Disabled) */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground">
              Workspace ID
            </label>
            <input
              className={inputClass}
              value={workspace?.id ?? ''}
              disabled
              readOnly
            />
          </div>

          {/* Icon Selector */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">Icon</label>
            <div className="flex flex-wrap gap-2">
              {workspaceIcons.map(({ id, label, icon: IconComponent }) => (
                <button
                  key={id}
                  title={label}
                  onClick={() => setDraftIcon(id)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-md border-2 transition-all',
                    icon === id
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground',
                  )}
                >
                  <IconComponent className="h-4 w-4" />
                </button>
              ))}
            </div>
          </div>

          {/* Color Selector */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">Color</label>
            <div className="flex gap-2 py-2">
              {workspaceColors.map(({ id, bg }) => (
                <button
                  key={id}
                  onClick={() => setDraftColor(id)}
                  className={cn(
                    'h-8 w-8 rounded-full transition-all',
                    bg,
                    color === id
                      ? 'scale-110 ring-2 ring-foreground ring-offset-2'
                      : 'opacity-70 hover:scale-105 hover:opacity-100',
                  )}
                />
              ))}
            </div>
          </div>

          {/* Thumbnail Drag & Drop */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">
              Thumbnail
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={handleThumbnailSelect}
            />
            <div
              className={cn(
                'group relative cursor-pointer overflow-hidden rounded-xl border-2 border-dashed transition-colors',
                dragOver
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50',
              )}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
            >
              {(thumbnailPreview ?? workspace?.thumbnailUrl) ? (
                <>
                  <Image
                    src={
                      thumbnailPreview ??
                      `${process.env.NEXT_PUBLIC_API_URL}${workspace?.thumbnailUrl}`
                    }
                    alt="Workspace thumbnail"
                    width={256}
                    height={256}
                    className="h-36 w-full object-cover"
                    unoptimized={true}
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
                    <Badge
                      variant="secondary"
                      className="opacity-0 transition-opacity group-hover:opacity-100"
                    >
                      Replace
                    </Badge>
                  </div>
                  {isUploadingThumbnail && (
                    <div className="absolute inset-0 flex flex-col justify-end bg-black/40">
                      <Progress
                        value={undefined}
                        className="m-2 h-1.5 w-[calc(100%-16px)] bg-white/20"
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="flex h-36 flex-col items-center justify-center gap-2">
                  <ImagePlus
                    className={cn(
                      'h-7 w-7 transition-colors',
                      dragOver ? 'text-primary' : 'text-muted-foreground',
                    )}
                  />
                  <p className="text-xs text-muted-foreground">
                    {dragOver ? 'Drop to upload' : 'Click or drag image here'}
                  </p>
                  <p className="text-[10px] text-muted-foreground/60">
                    JPEG, PNG, WebP · max 5 MB
                  </p>
                </div>
              )}
            </div>
            {pendingThumbnail && (
              <div className="flex items-center justify-between">
                <p className="truncate text-xs text-muted-foreground">
                  {pendingThumbnail.name}
                </p>
                <Button
                  type="button"
                  size="sm"
                  disabled={isUploadingThumbnail}
                  onClick={handleThumbnailUpload}
                  className="ml-2 gap-1.5"
                >
                  {isUploadingThumbnail && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Upload
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Save Button */}
      <div className="flex justify-end">
        <Button
          onClick={saveWorkspace}
          disabled={isUpdating}
          className="min-w-32 gap-2"
        >
          {isUpdating ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>

      {/* MODEL-SERVE-040. Read-only: the cap is the owner's subscription, or an
          admin's override. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">
            Usage &amp; Limits
          </CardTitle>
        </CardHeader>
        <CardContent>
          <WorkspaceQuota
            quota={workspace?.quota}
            owner={workspace?.owner}
            loading={loading}
          />
        </CardContent>
      </Card>

      {/* Danger Zone: Leave for every member, Delete for the Owner. */}
      {(isOwner || currentMember) && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-destructive">
              Danger Zone
            </CardTitle>
          </CardHeader>
          {currentMember && workspace?.id && (
            <CardContent className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Leave this workspace
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {leaveReason ??
                    'You lose access to its models, datasets and notifications.'}
                </p>
              </div>
              <LeaveWorkspaceButton
                workspaceId={workspace.id}
                workspaceName={workspace.name}
                memberId={currentMember.id}
                blockedReason={leaveReason}
              />
            </CardContent>
          )}
          {isOwner && (
            <CardContent className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Delete this workspace
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Permanently remove this workspace and all its data.
                </p>
              </div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" size="sm" disabled={isDeleting}>
                    {isDeleting ? 'Deleting...' : 'Delete Workspace'}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete workspace?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will permanently delete{' '}
                      <strong>{workspace?.name}</strong> and all its data. This
                      action cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={handleDeleteWorkspace}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </CardContent>
          )}
        </Card>
      )}
    </div>
  )
}
