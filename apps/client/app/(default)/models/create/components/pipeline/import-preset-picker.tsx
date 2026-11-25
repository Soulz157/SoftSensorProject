'use client'

import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { FileSpreadsheet, Info, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useFeaturePresets } from '@/hooks/dataset/use-feature-presets'
import { PresetSource } from '@/app/(default)/data-studio/create/components/preset-apply-modal'
import { PresetUploadSelect } from '@/app/(default)/data-studio/create/components/preset-upload-select'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import { presetInputs, type PresetInputs } from '@/lib/model-import-setup'

interface Props {
  workspaceId: string
  imp: UseModelImportResult
}

/**
 * MODEL-IMPORT-005. Fill the upload path's tags from a feature preset: its raw
 * tags become the inputs, in the preset's order, and its lab tag the target.
 *
 * Uses the same presets as Data Studio (`useFeaturePresets`, the workspace's
 * latest workbook), but none of that wizard's state. Only tags are taken: an
 * uploaded model is given raw values, so a preset's engineered features are
 * not computed for it, and the dialog says so when the preset has any.
 */
export function ImportPresetPicker({ workspaceId, imp }: Props) {
  const {
    presets,
    currentImport,
    uploads,
    loading,
    importing,
    error,
    importWorkbook,
    selectImport,
    loadDocument,
  } = useFeaturePresets(workspaceId)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [unit, setUnit] = useState('')
  const [presetId, setPresetId] = useState('')
  const [preview, setPreview] = useState<PresetInputs | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docError, setDocError] = useState<string | null>(null)

  const units = useMemo(
    () => [...new Set(presets.map(p => p.unit))].sort(),
    [presets],
  )
  const configs = useMemo(
    () =>
      presets
        .filter(p => p.unit === unit)
        .sort((a, b) => a.configNo - b.configNo),
    [presets, unit],
  )

  async function pick(id: string) {
    setPresetId(id)
    setPreview(null)
    setDocError(null)
    setDocLoading(true)
    try {
      setPreview(presetInputs(await loadDocument(id)))
    } catch (err) {
      setDocError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not load this preset.',
      )
    } finally {
      setDocLoading(false)
    }
  }

  function clearPick() {
    setUnit('')
    setPresetId('')
    setPreview(null)
    setDocError(null)
  }

  /** Same landing as the Feature Preset Manager: the first complete preset of
   *  the new workbook, so the dialog is never left on an empty choice. */
  async function handleFile(file: File | undefined) {
    if (!file) return
    try {
      const next = await importWorkbook(file)
      toast.success(`Imported ${next.length} preset(s) from ${file.name}`)
      clearPick()
      const first = next.find(p => !p.incomplete) ?? next[0]
      if (first) {
        setUnit(first.unit)
        void pick(first.id)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Import failed')
    }
  }

  async function handleSelectImport(id: string) {
    clearPick()
    try {
      await selectImport(id)
    } catch {
      // `useFeaturePresets` already shows the failure through `error`.
    }
  }

  function apply() {
    if (!preview) return
    imp.updateSetup({
      featureTags: preview.featureTags,
      targetTag: preview.targetTag,
    })
    setOpen(false)
  }

  const hasPicks =
    imp.setup.featureTags.length > 0 || imp.setup.targetTag !== ''

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!workspaceId}
        onClick={() => setOpen(true)}
      >
        <FileSpreadsheet className="mr-2 h-3.5 w-3.5" />
        Use a feature preset
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Use a feature preset</DialogTitle>
            <DialogDescription>
              Takes the preset&apos;s raw tags as the model inputs and its lab
              tag as the target.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <PresetSource
              currentImport={currentImport}
              importing={importing}
              dragging={dragging}
              setDragging={setDragging}
              fileRef={fileRef}
              onFile={f => void handleFile(f)}
            />
            <PresetUploadSelect
              uploads={uploads}
              selectedId={currentImport?.id ?? null}
              onSelect={id => void handleSelectImport(id)}
              disabled={loading || importing}
            />

            {loading ? (
              <p className="text-xs text-muted-foreground">Loading presets…</p>
            ) : error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : presets.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No feature preset in this workspace yet. Upload a workbook
                above.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="import-preset-unit" className="text-xs">
                      Unit
                    </Label>
                    <Select
                      value={unit}
                      onValueChange={v => {
                        setUnit(v)
                        setPresetId('')
                        setPreview(null)
                      }}
                    >
                      <SelectTrigger
                        id="import-preset-unit"
                        className="h-9 text-sm"
                      >
                        <SelectValue placeholder="Pick a unit" />
                      </SelectTrigger>
                      <SelectContent>
                        {units.map(u => (
                          <SelectItem key={u} value={u}>
                            {u}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="import-preset-config" className="text-xs">
                      Config
                    </Label>
                    <Select
                      value={presetId}
                      disabled={!unit}
                      onValueChange={v => void pick(v)}
                    >
                      <SelectTrigger
                        id="import-preset-config"
                        className="h-9 text-sm"
                      >
                        <SelectValue placeholder="Pick a config" />
                      </SelectTrigger>
                      <SelectContent>
                        {configs.map(p => (
                          <SelectItem key={p.id} value={p.id}>
                            No.{p.configNo} — {p.targetY}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {docLoading && (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    Loading the preset…
                  </p>
                )}
                {docError && (
                  <p role="alert" className="text-xs text-destructive">
                    {docError}
                  </p>
                )}

                {preview && (
                  <div
                    aria-label="Preset preview"
                    className="space-y-3 rounded-xl bg-muted/40 p-3 ring-1 ring-foreground/10"
                  >
                    <div className="grid gap-1.5">
                      <p className="text-xs font-medium text-foreground">
                        Inputs ({preview.featureTags.length})
                      </p>
                      <div className="flex max-h-32 flex-wrap gap-1.5 overflow-auto">
                        {preview.featureTags.map(tag => (
                          <Badge
                            key={tag}
                            variant="secondary"
                            className="font-mono"
                          >
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="grid gap-1.5">
                      <p className="text-xs font-medium text-foreground">
                        Lab tag
                      </p>
                      <div>
                        <Badge className="font-mono">{preview.targetTag}</Badge>
                      </div>
                    </div>
                    {preview.equationCount > 0 && (
                      <p className="flex items-start gap-2 text-[11px] text-muted-foreground">
                        <Info
                          className="mt-px h-3.5 w-3.5 shrink-0"
                          aria-hidden
                        />
                        <span>
                          This preset also defines {preview.equationCount}{' '}
                          engineered feature
                          {preview.equationCount === 1 ? '' : 's'}. An uploaded
                          model is given raw tags only, so they are not
                          computed: the model must do that itself.
                        </span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter className="items-center gap-2 sm:justify-between">
            <span className="text-[11px] text-muted-foreground">
              {hasPicks ? 'Replaces the tags picked so far.' : null}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={!preview} onClick={apply}>
                Use these tags
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
