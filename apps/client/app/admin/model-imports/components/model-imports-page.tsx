'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { Badge } from '@/components/ui/badge'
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
import type {
  ApprovalFilter,
  UploadedModelRow,
} from '@/services/model-import-admin'

const FILTERS: { value: ApprovalFilter; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'all', label: 'All' },
]

const EMPTY: Record<ApprovalFilter, string> = {
  pending: 'No uploaded model is waiting for a decision.',
  approved: 'No uploaded model has been approved.',
  all: 'No model has been uploaded yet.',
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

        <Tabs
          value={approvals.filter}
          onValueChange={v => approvals.setFilter(v as ApprovalFilter)}
        >
          <TabsList>
            {FILTERS.map(f => (
              <TabsTrigger key={f.value} value={f.value}>
                {f.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {approvals.actionError && (
          <p role="alert" className="text-sm text-destructive">
            {approvals.actionError}
          </p>
        )}

        <section
          aria-label="Uploaded model files"
          className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          {approvals.error ? (
            <div className="space-y-3 p-6 text-sm">
              <p role="alert" className="text-destructive">
                {approvals.error}
              </p>
              <Button variant="outline" size="sm" onClick={approvals.refetch}>
                Try again
              </Button>
            </div>
          ) : approvals.loading ? (
            <p className="p-6 text-sm text-muted-foreground">Loading…</p>
          ) : rows && rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {EMPTY[approvals.filter]}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Uploaded by</TableHead>
                  <TableHead>Check</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Decision</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows?.map(row => (
                  <ImportRow
                    key={row.id}
                    row={row}
                    busy={approvals.busyId === row.id}
                    onApprove={() => void approvals.approve(row.id)}
                    onRevoke={() => setRevoking(row)}
                  />
                ))}
              </TableBody>
            </Table>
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
              {revoking?.fileName} will stop being served, scheduled and scored
              live, and a model already running on it will begin to fail until
              it is approved again. The withdrawal is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep approval</AlertDialogCancel>
            <AlertDialogAction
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
    <TableRow>
      <TableCell className="max-w-64">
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
        <div className="text-xs text-muted-foreground">
          {new Date(row.uploadedAt).toLocaleString()}
        </div>
      </TableCell>
      <TableCell className="max-w-56 text-xs text-muted-foreground">
        {summary ?? '—'}
      </TableCell>
      <TableCell>
        {state === 'approved' ? (
          <div>
            <Badge>Approved</Badge>
            <div className="mt-1 text-xs text-muted-foreground">
              {row.approvedBy ?? 'Unknown'}
              {row.approvedAt &&
                ` · ${new Date(row.approvedAt).toLocaleDateString()}`}
            </div>
          </div>
        ) : state === 'waiting' ? (
          <Badge variant="secondary">Waiting</Badge>
        ) : (
          <Badge variant="outline">
            {row.status === 'INVALID' ? 'Refused by check' : 'Not checked'}
          </Badge>
        )}
      </TableCell>
      <TableCell className="text-right">
        {state === 'approved' ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onRevoke}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Withdraw
          </Button>
        ) : state === 'waiting' ? (
          <Button size="sm" disabled={busy} onClick={onApprove}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Approve
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
    </TableRow>
  )
}
