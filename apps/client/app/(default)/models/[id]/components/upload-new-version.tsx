import Link from 'next/link'
import { RefreshCw, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * MODEL-IMPORT-006-T02 / 008. The Retrain tab's way to bring in a model file
 * trained elsewhere as this model's next version. Opens Create Model in upload
 * mode fixed to this model (`?newVersionOf=`); nothing is saved until Save.
 */

export function newVersionHref(modelId: string, workspaceId: string): string {
  return (
    `/models/create?newVersionOf=${encodeURIComponent(modelId)}` +
    `&workspaceId=${encodeURIComponent(workspaceId)}`
  )
}

/**
 * MODEL-IMPORT-008. A model trained here can also take a file trained
 * elsewhere as its next version: retraining refits it here, this brings one
 * in. It is saved as a STAGING version and goes live only through approval and
 * promote, like any version.
 */
export function UploadNewVersionOffer({
  modelId,
  workspaceId,
}: {
  modelId: string
  workspaceId: string
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-foreground">
          Trained a better model elsewhere?
        </p>
        <p className="text-xs text-muted-foreground">
          Upload its file and reference JSON as the next version. It must
          predict the same lab tag, and is saved as staging until approved and
          promoted.
        </p>
      </div>
      <Button asChild size="sm" variant="outline" className="gap-1.5">
        <Link href={newVersionHref(modelId, workspaceId)}>
          <Upload className="h-4 w-4" aria-hidden />
          Upload a new version
        </Link>
      </Button>
    </div>
  )
}

/**
 * In place of Retrain when the live version was uploaded: it was fitted
 * somewhere else, by a pipeline the platform does not have, so it cannot be
 * retrained here. A new file is how it is improved.
 */
export function UploadedModelRetrainNotice({
  modelId,
  workspaceId,
}: {
  modelId: string
  workspaceId: string
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
      <RefreshCw className="h-10 w-10 opacity-30" aria-hidden />
      <p className="text-base font-medium">
        Uploaded models are not retrained here
      </p>
      <p className="max-w-md text-sm">
        The live version was trained outside the platform, so there is nothing
        here to refit it with. To improve it, upload a new model file as a new
        version of this model.
      </p>
      <Button asChild size="sm" className="mt-2 gap-1.5">
        <Link href={newVersionHref(modelId, workspaceId)}>
          <Upload className="h-4 w-4" aria-hidden />
          Upload a new version
        </Link>
      </Button>
    </div>
  )
}
