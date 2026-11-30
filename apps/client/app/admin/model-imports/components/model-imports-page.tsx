'use client'

import { useState } from 'react'
import {
  AlertCircle,
  CircleDashed,
  Clock,
  FileBox,
  Loader2,
  ShieldCheck,
  ShieldOff,
  XCircle,
} from 'lucide-react'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { Badge } from '@/components/ui/badge'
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
} from '@/components/ui/alert-dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useModelImportApprovals } from '@/hooks/admin/use-model-import-approvals'
import { formatBytes } from '@/lib/model-import-setup'
import {
  approvalSegments,
  checkSummary,
  decisionState,
  shortChecksum,
} from '@/lib/model-import-admin'
import { cn } from '@/lib/utils'
import type {
  ApprovalFilter,
  UploadedModelRow,
} from '@/services/model-import-admin'

const FILTERS: { value: ApprovalFilter; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'all', label: 'All' },
]

const EMPTY: Record<ApprovalFilter, { title: string; hint: string }> = {
  pending: {
    title: 'No uploaded model is waiting for a decision.',
    hint: 'A file appears here once its check has passed.',
  },
  approved: {
    title: 'No uploaded model has been approved.',
    hint: 'Approve a file under Waiting to let it run.',
  },
  all: {
    title: 'No model has been uploaded yet.',
    hint: 'Files users upload from outside the platform appear here.',
  },
}

const COLUMNS = 6

/** `yyyy-MM-dd HH:mm`, local: one fixed shape so a column of times lines up. */
function stamp(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * Admin: which uploaded model files may run. Loading an uploaded file runs its
 * author's code, so nothing here is one click away from a mistake: approving
 * shows who uploaded what and its checksum, and withdrawing an approval asks
 * first because it stops a live model.
 */
export function ModelImportsPageClient() {
  const approvals = useModelImportApprovals()
  const [revoking, setRevoking] = useState<UploadedModelRow | null>(null)
  const rows = approvals.rows
  const empty = EMPTY[approvals.filter]

  return (
    <div className="flex flex-1 overflow-auto bg-background p-6 md:p-8">
      <div className="mx-auto w-full max-w-7xl space-y-6">
        <AdminPageHeader
          crumb="Uploaded models"
          title="Uploaded models"
          description="Model files users uploaded from outside the platform. A file only runs, is scheduled or is scored live after you approve it."
          segments={approvalSegments(rows)}
          summaryTestId="model-imports-summary"
        />

        <section
          aria-labelledby="model-imports-files"
          className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-3 p-4 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h2 id="model-imports-files" className="text-base font-medium">
                Uploaded model files
              </h2>
              <p className="text-xs text-muted-foreground">
                {rows === null
                  ? 'Loading files…'
                  : `${rows.length} file${rows.length === 1 ? '' : 's'} in this view`}
              </p>
            </div>
            <Tabs
              value={approvals.filter}
              onValueChange={v => approvals.setFilter(v as ApprovalFilter)}
            >
              <TabsList>
                {FILTERS.map(f => (
                  <TabsTrigger
                    key={f.value}
                    value={f.value}
                    className="group/tab cursor-pointer px-3 data-[state=active]:bg-primary data-[state=active]:shadow-sm"
                  >
                    {/* The label carries the active colour itself: the
                        generated trigger's dark text colour otherwise wins
                        over an override on the trigger. */}
                    <span className="group-data-[state=active]/tab:text-primary-foreground">
                      {f.label}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          {approvals.actionError && (
            <p
              role="alert"
              className="mx-4 mb-3 flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {approvals.actionError}
            </p>
          )}

          {approvals.error ? (
            <div className="flex flex-col items-center gap-3 border-t border-border px-4 py-12 text-center">
              <AlertCircle
                className="h-8 w-8 text-destructive opacity-60"
                aria-hidden
              />
              <p role="alert" className="text-sm text-destructive">
                {approvals.error}
              </p>
              <Button variant="outline" size="sm" onClick={approvals.refetch}>
                Try again
              </Button>
            </div>
          ) : rows && rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 border-t border-border px-4 py-16 text-center text-muted-foreground">
              <FileBox className="h-10 w-10 opacity-30" aria-hidden />
              <p className="text-base font-medium">{empty.title}</p>
              <p className="text-sm">{empty.hint}</p>
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30 hover:bg-muted/30">
                    <TableHead className="px-4">File</TableHead>
                    <TableHead>Model</TableHead>
                    <TableHead>Uploaded by</TableHead>
                    <TableHead>Check</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="px-4 text-right">Decision</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {approvals.loading || rows === null ? (
                    <RowsSkeleton />
                  ) : (
                    rows.map(row => (
                      <ImportRow
                        key={row.id}
                        row={row}
                        busy={approvals.busyId === row.id}
                        onApprove={() => void approvals.approve(row.id)}
                        onRevoke={() => setRevoking(row)}
                      />
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      </div>

      <AlertDialog
        open={revoking !== null}
        onOpenChange={open => {
          if (!open) setRevoking(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw this approval?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-mono [overflow-wrap:anywhere]">
                {revoking?.fileName}
              </span>{' '}
              will stop being served, scheduled and scored live, and a model
              already running on it will begin to fail until it is approved
              again. The withdrawal is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep approval</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (revoking) void approvals.revoke(revoking.id)
                setRevoking(null)
              }}
            >
              Withdraw approval
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function RowsSkeleton() {
  return (
    <>
      {Array.from({ length: 4 }, (_, i) => (
        <TableRow key={i} aria-hidden>
          {Array.from({ length: COLUMNS }, (_, j) => (
            <TableCell key={j} className={cn(j === 0 && 'px-4')}>
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-1.5 h-3 w-20" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

/**
 * The file's place in the approval flow, with an icon AND a label so it never
 * rests on colour alone. Approval is not an operating state, so it does not
 * borrow the green/amber/red reserved for those (DESIGN.md): approved takes
 * the primary signal, a refused check the error token.
 */
function StatusBadge({ row }: { row: UploadedModelRow }) {
  const state = decisionState(row)
  if (state === 'approved') {
    return (
      <div className="space-y-1">
        <Badge className="gap-1">
          <ShieldCheck aria-hidden />
          Approved
        </Badge>
        <p className="text-xs text-muted-foreground">
          {row.approvedBy ?? 'Unknown'}
          {row.approvedAt && (
            <span className="tabular-nums">
              {' '}
              · {stamp(row.approvedAt).slice(0, 10)}
            </span>
          )}
        </p>
      </div>
    )
  }
  if (state === 'waiting') {
    return (
      <Badge variant="secondary" className="gap-1">
        <Clock aria-hidden />
        Waiting
      </Badge>
    )
  }
  return row.status === 'INVALID' ? (
    <Badge variant="destructive" className="gap-1">
      <XCircle aria-hidden />
      Refused by check
    </Badge>
  ) : (
    <Badge variant="outline" className="gap-1 text-muted-foreground">
      <CircleDashed aria-hidden />
      Not checked
    </Badge>
  )
}

function ImportRow({
  row,
  busy,
  onApprove,
  onRevoke,
}: {
  row: UploadedModelRow
  busy: boolean
  onApprove: () => void
  onRevoke: () => void
}) {
  const state = decisionState(row)
  const summary = checkSummary(row.validation)

  return (
    <TableRow className="align-top">
      <TableCell className="max-w-64 min-w-48 px-4">
        <div className="truncate font-medium" title={row.fileName}>
          {row.fileName}
        </div>
        <div className="font-mono text-xs text-muted-foreground">
          {formatBytes(row.sizeBytes)} · {shortChecksum(row.checksum)}
        </div>
      </TableCell>
      <TableCell className="max-w-48">
        <div className="truncate">{row.draft.name ?? 'Untitled draft'}</div>
        <div className="truncate text-xs text-muted-foreground">
          {row.draft.workspace.name}
        </div>
      </TableCell>
      <TableCell>
        <div>{row.uploadedBy}</div>
        <div className="text-xs tabular-nums text-muted-foreground">
          {stamp(row.uploadedAt)}
        </div>
      </TableCell>
      <TableCell
        className={cn(
          'min-w-56 max-w-72 whitespace-normal text-xs',
          row.status === 'INVALID'
            ? 'text-destructive'
            : 'text-muted-foreground',
        )}
      >
        {summary ?? '—'}
      </TableCell>
      <TableCell>
        <StatusBadge row={row} />
      </TableCell>
      <TableCell className="px-4 text-right">
        {state === 'approved' ? (
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={onRevoke}
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <ShieldOff aria-hidden />
            )}
            Withdraw
          </Button>
        ) : state === 'waiting' ? (
          // A repeated row action: outline, never a primary per row (one
          // primary per view, DESIGN_SYSTEM §7).
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onApprove}
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <ShieldCheck aria-hidden />
            )}
            Approve
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
    </TableRow>
  )
}
