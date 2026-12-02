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
  SelectTrigger,
  Select,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import { useDataSources } from '@/hooks/use-data-sources'
import {
  ChevronDown,
  Database,
  FileUp,
  FolderPlus,
  Layers,
  Loader2,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { DataSourceKind } from '@/lib/mock-data-sources'
import { MAX_CSV_SOURCE_BYTES } from '@/lib/csv-source'
import { dataSourceService } from '@/services/data-sources'
import type { InitDatasetWizardSeed } from '@/store/dataset-studio'
import { KIND_META } from '../create/components/add-connection-dialog'

type Origin = 'sources' | 'csv'

export function CreateDatasetDialog({
  open,
  onOpenChange,
  onConfirm,
  defaultWorkspaceId,
  lockWorkspace = false,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onConfirm: (
    name: string,
    description: string,
    workspaceId: string,
    sources: ReturnType<typeof useDataSources>['sources'],
    /** Present only when the dataset starts from a CSV file (no sources). */
    csv?: InitDatasetWizardSeed['csv'],
  ) => void
  /** Pre-selected each time the dialog opens (MODEL-FLOW-032). */
  defaultWorkspaceId?: string
  /** Create Model Step 1 lists one workspace's datasets — a dataset saved
   * into another would never appear back there, so the field is fixed. */
  lockWorkspace?: boolean
}) {
  const { workspaces } = useWorkspaces()
  const { sources } = useDataSources()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  // Seeded on the open transition, adjusted during render: the dialog stays
  // mounted while closed, so an initial `useState` value would go stale the
  // moment the caller's workspace changes.
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open && defaultWorkspaceId) setWorkspaceId(defaultWorkspaceId)
  }
  const [showSources, setShowSources] = useState(false)
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<string>>(
    new Set(),
  )
  // A dataset starts from live data sources OR from a CSV file — never needs
  // both. Choosing the file means there is no data source to pick.
  const [origin, setOrigin] = useState<Origin>('sources')
  // The file is stored as a CSV data source on Continue: every step after
  // Step 2 (EDA, features, cleaning, GOLD) runs on server artifacts, which are
  // built from a source. A copy parsed only in this tab could never reach them.
  const [csvFile, setCsvFile] = useState<File | null>(null)
  const [csvError, setCsvError] = useState('')
  const [uploading, setUploading] = useState(false)
  const csvInputRef = useRef<HTMLInputElement>(null)

  const toggleSource = (id: string) =>
    setSelectedSourceIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const pickCsv = (file: File) => {
    setCsvFile(null)
    setCsvError('')
    if (file.size > MAX_CSV_SOURCE_BYTES) {
      setCsvError('This file is over 10 GB, the largest a CSV source accepts.')
      return
    }
    setCsvFile(file)
  }

  const resetCsv = () => {
    setCsvFile(null)
    setCsvError('')
    if (csvInputRef.current) csvInputRef.current.value = ''
  }

  const needsFile = origin === 'csv' && csvFile === null

  const handleConfirm = async () => {
    if (!name.trim() || !workspaceId || needsFile || uploading) return
    if (origin === 'csv' && csvFile) {
      setUploading(true)
      setCsvError('')
      try {
        const res = await dataSourceService.createCsv({
          name: csvFile.name.replace(/\.csv$/i, '') || csvFile.name,
          workspaceId,
          file: csvFile,
        })
        onConfirm(name.trim(), description.trim(), workspaceId, [res.data])
      } catch (err) {
        // Stays open with the file chosen, so the person can fix and retry.
        setCsvError(
          err instanceof Error ? err.message : 'Could not upload this file.',
        )
        return
      } finally {
        setUploading(false)
      }
    } else {
      const selectedSources = sources.filter(s => selectedSourceIds.has(s.id))
      onConfirm(name.trim(), description.trim(), workspaceId, selectedSources)
    }
    setName('')
    setDescription('')
    setWorkspaceId('')
    setSelectedSourceIds(new Set())
    setShowSources(false)
    setOrigin('sources')
    resetCsv()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md w-full space-y-4 rounded-lg p-6 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            Create Dataset
          </DialogTitle>
          <DialogDescription>
            Name your dataset, then pick tags in the wizard. Start from data
            sources, or from a CSV file.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Dataset name */}
          <div className="space-y-1.5">
            <Label htmlFor="ds-name" className="text-xs font-medium">
              Dataset name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="ds-name"
              placeholder="e.g. Reactor Sensors Q2 2025"
              value={name}
              onChange={e => setName(e.target.value)}
              className="h-9 text-sm"
              autoFocus
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="ds-desc" className="text-xs font-medium">
              Description{' '}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            </Label>
            <Textarea
              id="ds-desc"
              placeholder="What data does this dataset contain?"
              value={description}
              onChange={e => setDescription(e.target.value)}
              className="min-h-18 resize-none text-sm"
            />
          </div>

          {/* Target workspace */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">
              Workspace <span className="text-destructive">*</span>
            </Label>
            <Select
              value={workspaceId}
              onValueChange={setWorkspaceId}
              disabled={lockWorkspace}
            >
              <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder="Select a workspace" />
              </SelectTrigger>
              <SelectContent>
                {workspaces.map(w => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Where the readings come from. A CSV file already holds them, so
              choosing it removes the data-source step entirely. */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">Start from</Label>
            <div role="group" aria-label="Start from" className="flex gap-2">
              {(
                [
                  { value: 'sources', label: 'Data sources', Icon: Database },
                  { value: 'csv', label: 'CSV file', Icon: FileUp },
                ] as const
              ).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={origin === value}
                  onClick={() => setOrigin(value)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    origin === value
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Data sources (optional) */}
          {origin === 'sources' && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">
                Data sources{' '}
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              </Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowSources(o => !o)}
                className="h-9  justify-between gap-1.5 text-sm font-normal"
              >
                <span className="flex items-center gap-2">
                  <Database className="h-3.5 w-3.5 text-muted-foreground" />
                  Select data sources
                </span>
                <span className="flex items-center gap-1.5">
                  {selectedSourceIds.size > 0 && (
                    <Badge variant="secondary" className="px-1.5">
                      {selectedSourceIds.size}
                    </Badge>
                  )}
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 text-muted-foreground transition-transform',
                      showSources && 'rotate-180',
                    )}
                  />
                </span>
              </Button>

              {showSources && (
                <div className="max-h-44 space-y-1 overflow-x-hidden overflow-y-auto rounded-lg border bg-muted/40 p-2">
                  {sources.length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                      No data sources yet. Add one from the Data Sources page.
                    </p>
                  ) : (
                    sources.map(s => {
                      const meta = KIND_META[s.type as DataSourceKind]
                      const Icon = meta?.icon ?? Database
                      const checked = selectedSourceIds.has(s.id)
                      return (
                        <label
                          key={s.id}
                          className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-background"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleSource(s.id)}
                            className="shrink-0"
                          />
                          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{s.name}</div>
                            <div
                              className="truncate text-muted-foreground"
                              title={s.host}
                            >
                              {s.host}
                            </div>
                          </div>
                          <Badge
                            variant="outline"
                            className={cn(
                              'shrink-0 px-1.5 py-0 text-[10px]',
                              s.status === 'connected'
                                ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                                : 'border-amber-500/30 text-amber-600 dark:text-amber-400',
                            )}
                          >
                            {s.status === 'connected' ? 'Online' : 'Offline'}
                          </Badge>
                        </label>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {/* CSV file */}
          {origin === 'csv' && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">
                CSV file <span className="text-destructive">*</span>
              </Label>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) pickCsv(file)
                }}
              />
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border py-5 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileUp className="h-5 w-5 text-muted-foreground" />
                {csvFile ? (
                  <>
                    <span className="font-mono text-xs text-foreground">
                      {csvFile.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatFileSize(csvFile.size)} · click to change
                    </span>
                  </>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    Click to choose a .csv file
                  </span>
                )}
              </button>
              {csvError && (
                <p role="alert" className="text-xs text-destructive">
                  {csvError}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                No data source to pick: on Continue the file (up to 10 GB) is
                stored as a CSV source in this workspace, so every step can read
                it. The first line is the header; a column named like time, date
                or timestamp is used as the time.
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!name.trim() || !workspaceId || needsFile || uploading}
            onClick={() => void handleConfirm()}
            className="gap-1.5"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderPlus className="h-3.5 w-3.5" />
            )}
            {uploading ? 'Uploading…' : 'Continue'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
