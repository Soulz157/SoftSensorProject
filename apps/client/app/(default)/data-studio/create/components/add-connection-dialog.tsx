'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Server,
  Database,
  FileUp,
  Globe,
  CheckCircle2,
  XCircle,
  Loader2,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { dataSourceService } from '@/services/data-sources'
import { MAX_CSV_SOURCE_BYTES } from '@/lib/csv-source'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import type {
  SavedDataSource,
  DataSourceKind,
  DataSourceConfig,
} from '@/lib/mock-data-sources'

export const KIND_META: Record<
  DataSourceKind,
  { icon: LucideIcon; label: string; placeholder: string }
> = {
  aveva: {
    icon: Server,
    label: 'PI / AVEVA',
    placeholder: 'PI Web API · AVEVA / OSIsoft',
  },
  sql: {
    icon: Database,
    label: 'SQL Database',
    placeholder: 'PostgreSQL · SQL Server · MySQL',
  },
  csv: {
    icon: FileUp,
    label: 'CSV Upload',
    placeholder: '.csv up to 10 GB · comma-delimited',
  },
  api: {
    icon: Globe,
    label: 'API Gateway',
    placeholder: 'REST · GraphQL · Webhook',
  },
}

const ALL_KINDS = Object.keys(KIND_META) as DataSourceKind[]

interface NewSourceForm {
  name: string
  type: DataSourceKind
  host: string
  username: string
  password: string
  dbName: string
  config: DataSourceConfig
  /** null = private to the creator. */
  workspaceId: string | null
}

/** Radix Select has no empty value — this stands for "not shared". */
const PRIVATE_VALUE = '__private__'

const EMPTY_FORM: NewSourceForm = {
  name: '',
  type: 'aveva',
  host: '',
  username: '',
  password: '',
  dbName: '',
  config: {},
  workspaceId: null,
}

type TestState = 'idle' | 'testing' | 'ok' | 'failed'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (source: SavedDataSource) => void
  /** When set, dialog runs in edit mode against this id */
  sourceId?: string
  /** Pre-fills form fields in edit mode */
  initialData?: {
    name: string
    type: DataSourceKind
    host: string
    username: string
    dbName: string
    config?: DataSourceConfig | null
    workspaceId?: string | null
  }
}

export function AddConnectionDialog({
  open,
  onOpenChange,
  onSave,
  sourceId,
  initialData,
}: Props) {
  const isEdit = Boolean(sourceId)
  const [saving, setSaving] = useState(false)
  // A CSV source is its file: chosen here, stored by the server on save.
  const csvInputRef = useRef<HTMLInputElement>(null)
  const [csvFile, setCsvFile] = useState<File | null>(null)
  const [csvTimeColumn, setCsvTimeColumn] = useState('')
  const [saveError, setSaveError] = useState('')
  const [form, setForm] = useState<NewSourceForm>(() => {
    if (isEdit && initialData) {
      return {
        ...initialData,
        password: '',
        config: initialData.config ?? {},
        workspaceId: initialData.workspaceId ?? null,
      }
    }
    return EMPTY_FORM
  })
  const [testState, setTestState] = useState<TestState>('idle')
  const [testMessage, setTestMessage] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  // The workspace list is already loaded app-wide (sidebar); read it without
  // firing another request every time this dialog mounts.
  const { workspaces } = useWorkspaces({ enabled: false })

  // Re-seed the form whenever the dialog opens. The useState initializer only
  // runs on first mount, but this dialog instance is persistently mounted and
  // reused across sources (open toggled by the parent), so without this the
  // edit form would keep showing stale/blank values. Key off the open edge +
  // sourceId (stable per source) — not initialData's per-render identity.
  // Adjusted during render (React's "storing information from previous
  // renders" pattern) rather than in an effect, so the dialog never paints a
  // frame of the previous source's values.
  const [seededFor, setSeededFor] = useState({ open, sourceId })
  if (seededFor.open !== open || seededFor.sourceId !== sourceId) {
    setSeededFor({ open, sourceId })
    if (open) reseed()
  }
  function reseed() {
    setForm(
      isEdit && initialData
        ? {
            ...initialData,
            password: '',
            config: initialData.config ?? {},
            workspaceId: initialData.workspaceId ?? null,
          }
        : EMPTY_FORM,
    )
    setCsvFile(null)
    setCsvTimeColumn('')
    setSaveError('')
    setTestState('idle')
    setTestMessage('')
    setConfirmOpen(false)
  }

  const chooseCsv = (file: File | null) => {
    setSaveError('')
    if (file && file.size > MAX_CSV_SOURCE_BYTES) {
      setCsvFile(null)
      setSaveError('This file is over 10 GB. Split it or trim the date range.')
      return
    }
    setCsvFile(file)
  }

  const setConfig = (patch: Partial<DataSourceConfig>) => {
    setForm(f => ({ ...f, config: { ...f.config, ...patch } }))
    setTestState('idle')
  }

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next)
  }

  const testConnection = async () => {
    setTestState('testing')
    setTestMessage('')
    try {
      const res = await dataSourceService.testAdHoc({
        type: form.type,
        host: form.host.trim(),
        username: form.username.trim(),
        password: form.password,
        dbName: form.dbName.trim(),
        config: form.config,
      })
      setTestState(res.data.ok ? 'ok' : 'failed')
      setTestMessage(res.data.message)
    } catch (err) {
      setTestState('failed')
      setTestMessage(
        err instanceof Error ? err.message : 'Connection test failed.',
      )
    }
  }

  // A new CSV source needs its file; an existing one may be renamed without
  // choosing a new one.
  const formValid = isEdit
    ? form.name.trim() !== ''
    : form.name.trim() !== '' &&
      (form.type === 'csv'
        ? csvFile !== null
        : form.host.trim() !== '' &&
          form.username.trim() !== '' &&
          form.password.trim() !== '')

  /** Save a CSV source: the file goes to the server, which stores and reads it. */
  const saveCsv = async () => {
    const name = form.name.trim()
    const timestampColumn = csvTimeColumn.trim() || undefined
    try {
      let saved: SavedDataSource
      if (isEdit && sourceId) {
        // Name / sharing first (the only fields a CSV source lets you change),
        // then the file, so a refused file leaves the rename in place.
        const renamed = await dataSourceService.update(sourceId, {
          name,
          workspaceId: form.workspaceId,
        })
        saved = renamed.data
        if (csvFile) {
          saved = (
            await dataSourceService.replaceCsv(sourceId, {
              file: csvFile,
              timestampColumn,
            })
          ).data
        }
      } else if (csvFile) {
        saved = (
          await dataSourceService.createCsv({
            name,
            workspaceId: form.workspaceId,
            timestampColumn,
            file: csvFile,
          })
        ).data
      } else {
        return
      }
      onSave(saved)
      const warnings = saved.config?.warnings ?? []
      if (warnings.length > 0) toast.warning(warnings.join(' '))
      onOpenChange(false)
    } catch (err) {
      // The server's reason, verbatim: "no data rows", "duplicate column
      // names", "not UTF-8" — the person can act on these.
      setSaveError(err instanceof Error ? err.message : 'Upload failed.')
    }
  }

  const save = async () => {
    setSaving(true)
    setSaveError('')
    try {
      if (form.type === 'csv') {
        await saveCsv()
        return
      }
      if (isEdit && sourceId) {
        const res = await dataSourceService.update(sourceId, {
          name: form.name.trim(),
          type: form.type,
          host: form.host.trim(),
          username: form.username.trim(),
          dbName: form.dbName.trim(),
          config: form.config,
          workspaceId: form.workspaceId,
          ...(form.password.trim() !== '' && {
            password: form.password.trim(),
          }),
        })
        onSave(res.data)
      } else {
        const res = await dataSourceService.create({
          name: form.name.trim(),
          type: form.type,
          host: form.host.trim(),
          username: form.username.trim(),
          password: form.password.trim(),
          dbName: form.dbName.trim(),
          config: form.config,
          workspaceId: form.workspaceId,
        })
        onSave(res.data)
      }
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? 'Edit Connection' : 'Add Data Connection'}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="mp-fp-name">Connection name</Label>
              <Input
                id="mp-fp-name"
                placeholder="e.g. Main Plant Historian"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                autoComplete="off"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="mp-fp-workspace">Share with workspace</Label>
              <Select
                value={form.workspaceId ?? PRIVATE_VALUE}
                onValueChange={v =>
                  setForm(f => ({
                    ...f,
                    workspaceId: v === PRIVATE_VALUE ? null : v,
                  }))
                }
              >
                <SelectTrigger id="mp-fp-workspace" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PRIVATE_VALUE}>Only me</SelectItem>
                  {workspaces.map(w => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Workspace members can use this connection to browse tags and
                pull data. Only you can edit or delete it.
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label>Source type</Label>
              <div className="flex flex-wrap gap-2">
                {ALL_KINDS.map(kind => {
                  const { icon: Icon, label } = KIND_META[kind]
                  const active = form.type === kind
                  // The server will not turn a source into a CSV one or back
                  // (a CSV source IS its file), so editing locks that choice.
                  const locked =
                    isEdit && (kind === 'csv') !== (form.type === 'csv')
                  return (
                    <button
                      key={kind}
                      type="button"
                      disabled={locked}
                      onClick={() => {
                        setForm(f => ({ ...f, type: kind }))
                        setTestState('idle')
                        setSaveError('')
                      }}
                      className={cn(
                        'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        'disabled:cursor-not-allowed disabled:opacity-50',
                        active
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:bg-muted',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
            {form.type === 'csv' ? (
              <div className="grid gap-3">
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={e => chooseCsv(e.target.files?.[0] ?? null)}
                />
                {isEdit && (
                  <CsvFileSummary config={initialData?.config ?? null} />
                )}
                <button
                  type="button"
                  onClick={() => {
                    const input = csvInputRef.current
                    if (!input) return
                    // Cleared first, so choosing the SAME file again (after a
                    // refusal, say) still fires onChange.
                    input.value = ''
                    input.click()
                  }}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border py-6 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FileUp className="h-5 w-5 text-muted-foreground" />
                  {csvFile ? (
                    <span className="font-mono text-xs text-foreground">
                      {csvFile.name}
                    </span>
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {isEdit
                        ? 'Click to choose a replacement .csv file'
                        : 'Click to choose a .csv file'}
                    </span>
                  )}
                </button>
                <div className="grid gap-1.5">
                  <Label htmlFor="mp-fp-csv-time">
                    Time column{' '}
                    <span className="text-muted-foreground">
                      (optional, detected if empty)
                    </span>
                  </Label>
                  <Input
                    id="mp-fp-csv-time"
                    placeholder="e.g. timestamp"
                    value={csvTimeColumn}
                    onChange={e => setCsvTimeColumn(e.target.value)}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    UTF-8, header on the first line, up to 10 GB. A large file
                    can take several minutes to upload: keep this tab open.
                    Times without a zone are read as Bangkok local time.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="mp-fp-host">Host</Label>
                  <Input
                    id="mp-fp-host"
                    placeholder={KIND_META[form.type].placeholder}
                    value={form.host}
                    onChange={e =>
                      setForm(f => ({ ...f, host: e.target.value }))
                    }
                    autoComplete="off"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="mp-fp-username">Username</Label>
                    <Input
                      id="mp-fp-username"
                      placeholder="e.g. admin"
                      value={form.username}
                      onChange={e =>
                        setForm(f => ({ ...f, username: e.target.value }))
                      }
                      autoComplete="username"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="mp-fp-password">Password</Label>
                    <Input
                      id="mp-fp-password"
                      type="password"
                      placeholder={
                        isEdit ? 'Leave blank to keep current' : '••••••••'
                      }
                      value={form.password}
                      onChange={e =>
                        setForm(f => ({ ...f, password: e.target.value }))
                      }
                      autoComplete="current-password"
                    />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="mp-fp-dbname">
                    Database name{' '}
                    <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <Input
                    id="mp-fp-dbname"
                    placeholder="e.g. plant_db"
                    value={form.dbName}
                    onChange={e =>
                      setForm(f => ({ ...f, dbName: e.target.value }))
                    }
                    autoComplete="off"
                  />
                </div>

                {form.type === 'sql' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="grid gap-1.5">
                      <Label htmlFor="mp-fp-driver">Driver</Label>
                      <select
                        id="mp-fp-driver"
                        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        value={form.config.driver ?? 'postgres'}
                        onChange={e => setConfig({ driver: e.target.value })}
                      >
                        <option value="postgres">PostgreSQL</option>
                        <option value="mysql">MySQL</option>
                        <option value="mariadb">MariaDB</option>
                      </select>
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="mp-fp-port">Port</Label>
                      <Input
                        id="mp-fp-port"
                        type="number"
                        placeholder="5432"
                        value={form.config.port ?? ''}
                        onChange={e =>
                          setConfig({
                            port: e.target.value
                              ? Number(e.target.value)
                              : undefined,
                          })
                        }
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="mp-fp-schema">
                        Schema{' '}
                        <span className="text-muted-foreground">(opt.)</span>
                      </Label>
                      <Input
                        id="mp-fp-schema"
                        placeholder="public"
                        value={form.config.schema ?? ''}
                        onChange={e => setConfig({ schema: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {form.type === 'api' && (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <Label htmlFor="mp-fp-baseurl">
                          Base URL{' '}
                          <span className="text-muted-foreground">
                            (defaults to host)
                          </span>
                        </Label>
                        <Input
                          id="mp-fp-baseurl"
                          placeholder="https://api.example.com"
                          value={form.config.baseUrl ?? ''}
                          onChange={e => setConfig({ baseUrl: e.target.value })}
                          autoComplete="off"
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="mp-fp-endpoint">Endpoint path</Label>
                        <Input
                          id="mp-fp-endpoint"
                          placeholder="/v1/readings"
                          value={form.config.endpoint ?? ''}
                          onChange={e =>
                            setConfig({ endpoint: e.target.value })
                          }
                          autoComplete="off"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <Label htmlFor="mp-fp-method">Method</Label>
                        <select
                          id="mp-fp-method"
                          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          value={form.config.method ?? 'GET'}
                          onChange={e => setConfig({ method: e.target.value })}
                        >
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                        </select>
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="mp-fp-auth">Auth</Label>
                        <select
                          id="mp-fp-auth"
                          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          value={form.config.authType ?? 'none'}
                          onChange={e =>
                            setConfig({ authType: e.target.value })
                          }
                        >
                          <option value="none">None</option>
                          <option value="basic">Basic (user/pass)</option>
                          <option value="bearer">Bearer token</option>
                          <option value="api_key">API key</option>
                        </select>
                      </div>
                    </div>
                    {form.config.authType === 'api_key' && (
                      <div className="grid gap-1.5">
                        <Label htmlFor="mp-fp-apikeyname">API key name</Label>
                        <Input
                          id="mp-fp-apikeyname"
                          placeholder="X-API-Key"
                          value={form.config.apiKeyName ?? ''}
                          onChange={e =>
                            setConfig({ apiKeyName: e.target.value })
                          }
                          autoComplete="off"
                        />
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      The secret above is the{' '}
                      {form.config.authType === 'bearer'
                        ? 'bearer token'
                        : form.config.authType === 'api_key'
                          ? 'API key value'
                          : 'password'}
                      .
                    </p>
                  </>
                )}
              </>
            )}
          </div>
          {saveError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="wrap-break-word">{saveError}</span>
            </div>
          )}
          {testState !== 'idle' && form.type !== 'csv' && (
            <div
              className={cn(
                'flex items-start gap-2 rounded-md px-3 py-2 text-xs',
                testState === 'ok' &&
                  'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                testState === 'failed' && 'bg-destructive/10 text-destructive',
                testState === 'testing' && 'bg-muted text-muted-foreground',
              )}
            >
              {testState === 'testing' && (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />
              )}
              {testState === 'ok' && (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              {testState === 'failed' && (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="wrap-break-word">
                {testState === 'testing'
                  ? 'Testing connection…'
                  : testMessage ||
                    (testState === 'ok'
                      ? 'Connection successful.'
                      : 'Connection failed.')}
              </span>
            </div>
          )}
          <DialogFooter>
            {form.type !== 'csv' && (
              <Button
                type="button"
                variant="outline"
                className="sm:mr-auto"
                disabled={testState === 'testing' || saving}
                onClick={() => void testConnection()}
              >
                {testState === 'testing' ? 'Testing…' : 'Test Connection'}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!formValid || saving}
              onClick={() => (isEdit ? setConfirmOpen(true) : void save())}
            >
              {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Save & Connect'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace connection details?</AlertDialogTitle>
            <AlertDialogDescription>
              {form.type === 'csv'
                ? `This renames “${form.name || 'connection'}” and, if you chose a file, replaces the stored one. Datasets already built from the old file keep their data.`
                : `This overwrites the saved “${form.name || 'connection'}” with the values above. Leaving the password blank keeps the current secret; entering a new one replaces it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={() => {
                setConfirmOpen(false)
                void save()
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** What the server holds for a CSV source today, shown above "replace". */
function CsvFileSummary({ config }: { config: DataSourceConfig | null }) {
  const columns = config?.columns ?? []
  if (columns.length === 0) {
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-3 text-xs"
      >
        <FileUp className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">
            This CSV connection has no file yet
          </p>
          <p className="text-muted-foreground">
            It was saved before files were kept. Choose one below to give it
            tags and data.
          </p>
        </div>
      </div>
    )
  }
  const span =
    config?.from && config?.to
      ? ` · ${config.from.slice(0, 10)} to ${config.to.slice(0, 10)}`
      : ''
  return (
    <div className="space-y-0.5 rounded-xl border border-border bg-muted/40 p-3 text-xs">
      <p className="font-mono font-medium text-foreground">
        {config?.fileName ?? 'data.csv'}
      </p>
      <p className="text-muted-foreground">
        {columns.length} columns · {(config?.rowCount ?? 0).toLocaleString()}{' '}
        rows{span}
      </p>
    </div>
  )
}
