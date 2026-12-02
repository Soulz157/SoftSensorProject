'use client'

import { useMemo, useState } from 'react'
import { Bookmark, Calculator, Library, Pencil } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useImportFormulaSuggestions } from '@/hooks/model/use-import-formula-suggestions'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import {
  draftProblem,
  fillFromPreset,
  formulaDrafts,
  presetEquations,
  presetLabel,
  suggestFormulas,
  usedBy,
  type FormulaDraft,
  type FormulaSuggestion,
} from '@/lib/import-formulas'
import { guessFormulaTags } from '@/lib/model-import-reference'

interface Row extends FormulaDraft {
  /** The user typed the tags; stop guessing them from the formula. */
  tagsEdited: boolean
  /** Prefilled from a suggestion the user has not changed. */
  suggested: FormulaSuggestion['source'] | null
}

/**
 * MODEL-IMPORT-018/019. Inputs the model names with a description (not a PI
 * tag), e.g. "Total feed to headers (FI001+FI003)". The model file holds no
 * formula for them, so the user gives one: arithmetic over PI tags. A saved
 * workspace formula or a feature preset for the same lab tag is prefilled
 * and labelled with where it came from; nothing is used until the user
 * applies it, and Step 3 checks the result against the model.
 */
export function CalculatedInputs({
  imp,
  workspaceId,
  names,
}: {
  imp: UseModelImportResult
  workspaceId: string
  /** Inputs needing a formula: not on the source, or already a formula. */
  names: string[]
}) {
  const reference = imp.reference
  const target = reference?.summary.target ?? ''
  const sources = useImportFormulaSuggestions(workspaceId, target)
  const suggestions = useMemo(
    () => suggestFormulas(names, target, sources.saved, sources.presets),
    [names, target, sources.saved, sources.presets],
  )
  const existing = useMemo(
    () =>
      new Map(
        (reference ? formulaDrafts(reference.reference) : []).map(d => [
          d.name,
          d,
        ]),
      ),
    [reference],
  )

  // Edits by input name; a row nobody touched shows what the reference
  // already holds, else the suggestion.
  const [edits, setEdits] = useState<Record<string, Row>>({})
  const [keep, setKeep] = useState(true)
  const [note, setNote] = useState<string | null>(null)
  // Rows whose tag list is open for editing; read-only chips otherwise.
  const [editingTags, setEditingTags] = useState<Record<string, boolean>>({})

  const rows: Row[] = names.map(name => {
    const edited = edits[name]
    if (edited) return edited
    const has = existing.get(name)
    if (has) return { ...has, tagsEdited: true, suggested: null }
    const s = suggestions.get(name)
    if (s) {
      return {
        name,
        expr: s.expr,
        tags: s.tags,
        tagsEdited: true,
        suggested: s.source,
      }
    }
    return { name, expr: '', tags: [], tagsEdited: false, suggested: null }
  })

  const update = (row: Row, patch: Partial<Row>) => {
    const next = { ...row, ...patch, suggested: null }
    if ('expr' in patch && !next.tagsEdited) {
      next.tags = guessFormulaTags(next.expr)
    }
    setEdits(e => ({ ...e, [row.name]: next }))
    setNote(null)
  }

  // MODEL-IMPORT-019. Picking from the Feature Preset Manager instead of
  // typing, the way the Manager itself lays it out: Workbook -> Unit ->
  // Configuration, then fill the inputs its equations are named after; or
  // one equation per row. Presets for this lab tag first.
  const isSameTarget = (targetY: string) =>
    targetY.trim().toLowerCase() === target.trim().toLowerCase()
  const orderedPresets = useMemo(
    () =>
      [...sources.allPresets].sort(
        (a, b) =>
          Number(isSameTarget(b.doc.target_y)) -
          Number(isSameTarget(a.doc.target_y)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isSameTarget reads only `target`
    [sources.allPresets, target],
  )
  const equations = useMemo(
    () => presetEquations(orderedPresets),
    [orderedPresets],
  )

  const usable = (p: { equationCount: number; incomplete: boolean }) =>
    p.equationCount > 0 && !p.incomplete
  const first = orderedPresets[0]
  const [pick, setPick] = useState<{
    workbookId: string
    unit: string
    configId: string
  } | null>(null)
  const defaultWorkbook = first
    ? sources.workbooks.find(w => w.summaries.some(s => s.id === first.id))
    : sources.workbooks[0]
  const workbookId = pick?.workbookId ?? defaultWorkbook?.id ?? ''
  const workbook = sources.workbooks.find(w => w.id === workbookId)
  const units = [...new Set((workbook?.summaries ?? []).map(s => s.unit))]
  const unit =
    pick?.unit ??
    (first && workbook?.summaries.some(s => s.id === first.id)
      ? first.doc.unit
      : (units[0] ?? ''))
  const configs = (workbook?.summaries ?? []).filter(s => s.unit === unit)
  const configId =
    pick?.configId ??
    (first && configs.some(c => c.id === first.id)
      ? first.id
      : (configs.find(usable)?.id ?? ''))
  const picked = orderedPresets.find(p => p.id === configId) ?? null
  const matches = picked ? fillFromPreset(names, picked) : new Map()

  const chooseWorkbook = (id: string) => {
    const w = sources.workbooks.find(x => x.id === id)
    const u = w?.summaries.find(usable)?.unit ?? w?.summaries[0]?.unit ?? ''
    const c = w?.summaries.find(s => s.unit === u && usable(s))?.id ?? ''
    setPick({ workbookId: id, unit: u, configId: c })
  }
  const chooseUnit = (u: string) => {
    const c = workbook?.summaries.find(s => s.unit === u && usable(s))?.id ?? ''
    setPick({ workbookId, unit: u, configId: c })
  }

  const fromEquation = (row: Row, key: string) => {
    const eq = equations.find(e => e.key === key)
    if (!eq) return
    setEdits(e => ({
      ...e,
      [row.name]: {
        name: row.name,
        expr: eq.formula,
        tags: eq.tags,
        tagsEdited: true,
        suggested: {
          kind: 'preset',
          presetName: eq.presetName,
          presetColumn: eq.column,
        },
      },
    }))
    setNote(null)
  }
  const fillMatching = () => {
    if (!picked) return
    setEdits(e => {
      const next = { ...e }
      for (const [name, eq] of matches) {
        next[name] = {
          name,
          expr: eq.formula,
          tags: eq.tags,
          tagsEdited: true,
          suggested: {
            kind: 'preset',
            presetName: eq.presetName,
            presetColumn: eq.column,
          },
        }
      }
      return next
    })
    setNote(
      `Filled ${matches.size} of ${names.length} from ${presetLabel(picked.doc)}. Check each one, then apply.`,
    )
  }

  const problems = rows.map(draftProblem)
  const given = rows.filter(r => r.expr.trim())
  const canApply = given.length > 0 && problems.every(p => p === null)

  const apply = async () => {
    const drafts = given.map(({ name, expr, tags }) => ({ name, expr, tags }))
    if (!imp.setFormulas(drafts)) return
    setEdits({})
    if (keep) {
      const failed = await sources.save(drafts)
      setNote(
        failed
          ? `Applied, but not saved for the next model: ${failed}`
          : `Applied and saved ${drafts.length} formula(s) for the next model.`,
      )
    } else {
      setNote(`Applied ${drafts.length} formula(s).`)
    }
  }

  if (names.length === 0) return null

  const ready = rows.filter((r, i) => r.expr.trim() && !problems[i]).length
  const busy = imp.busy !== null

  return (
    // A sub-surface of the Reference card: bg-muted, no ring (no card in a
    // card, DESIGN.md §5).
    <section
      aria-label="Calculated inputs"
      className="space-y-4 rounded-lg bg-muted/50 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Calculator
              className="h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            Calculated inputs
            <Badge
              variant="secondary"
              className="font-mono"
              aria-label={`${ready} of ${rows.length} ready`}
            >
              {ready}/{rows.length}
            </Badge>
          </h3>
          <p className="max-w-[72ch] text-xs text-muted-foreground">
            Not PI tags: inputs named by description, or the base of a lag or
            rolling input. Give each as arithmetic over PI tags (+ − × ÷,
            parentheses), e.g.{' '}
            <span className="font-mono">FI001.PV + FI003.PV</span>. Computed
            from those tags here and live.
          </p>
        </div>
      </div>

      {sources.workbooks.length > 0 && (
        <div className="space-y-1.5">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto] lg:items-end">
            <Field id="calc-workbook" label="Workbook">
              <Select
                value={workbookId}
                onValueChange={chooseWorkbook}
                disabled={busy}
              >
                <SelectTrigger
                  aria-labelledby="calc-workbook"
                  className="w-full text-xs"
                >
                  <SelectValue placeholder="Select workbook…" />
                </SelectTrigger>
                <SelectContent>
                  {sources.workbooks.map(w => (
                    <SelectItem key={w.id} value={w.id} className="text-xs">
                      {w.fileName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="calc-unit" label="Unit">
              <Select
                value={unit}
                onValueChange={chooseUnit}
                disabled={busy || units.length === 0}
              >
                <SelectTrigger
                  aria-labelledby="calc-unit"
                  className="w-full text-xs"
                >
                  <SelectValue placeholder="Select unit…" />
                </SelectTrigger>
                <SelectContent>
                  {units.map(u => (
                    <SelectItem key={u} value={u} className="text-xs">
                      {u}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="calc-config" label="Configuration">
              <Select
                value={configId}
                onValueChange={c => setPick({ workbookId, unit, configId: c })}
                disabled={busy || configs.length === 0}
              >
                <SelectTrigger
                  aria-labelledby="calc-config"
                  className="w-full text-xs"
                >
                  <SelectValue placeholder="Select No.…" />
                </SelectTrigger>
                <SelectContent>
                  {configs.map(c => (
                    <SelectItem
                      key={c.id}
                      value={c.id}
                      disabled={!usable(c)}
                      className="text-xs"
                    >
                      No.{c.configNo} — {c.targetY}
                      {!usable(c) && ' (no equations)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy || !picked || matches.size === 0}
              onClick={fillMatching}
            >
              <Library aria-hidden />
              Fill matching inputs
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {picked
              ? `${matches.size} of ${names.length} inputs match an equation in this configuration.`
              : 'Pick a configuration with equations.'}
          </p>
        </div>
      )}

      <ul className="divide-y divide-border">
        {rows.map((row, i) => {
          const id = `calc-${i}`
          const problem = problems[i]
          const bases = reference ? usedBy(reference.reference, row.name) : []
          const editing = editingTags[row.name] ?? false
          return (
            <li key={row.name} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Label
                  htmlFor={id}
                  className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]"
                >
                  {row.name}
                </Label>
                {row.suggested && (
                  <Badge variant="outline" className="gap-1">
                    {row.suggested.kind === 'saved' ? (
                      <Bookmark aria-hidden />
                    ) : (
                      <Library aria-hidden />
                    )}
                    {row.suggested.kind === 'saved'
                      ? 'Saved formula'
                      : 'From preset'}
                  </Badge>
                )}
              </div>
              {bases.length > 0 && (
                <p className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                  Base of <span className="font-mono">{bases.join(', ')}</span>
                </p>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id={id}
                  className="font-mono"
                  placeholder="Formula over PI tags"
                  value={row.expr}
                  disabled={busy}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? `${id}-problem` : undefined}
                  onChange={e => update(row, { expr: e.target.value })}
                />
                {equations.length > 0 && (
                  <Select
                    value=""
                    onValueChange={key => fromEquation(row, key)}
                    disabled={busy}
                  >
                    <SelectTrigger
                      aria-label={`Pick an equation for ${row.name}`}
                      className="w-full shrink-0 sm:w-48"
                    >
                      <SelectValue placeholder="From preset…" />
                    </SelectTrigger>
                    <SelectContent
                      align="end"
                      className="max-w-[min(36rem,calc(100vw-2rem))]"
                    >
                      {orderedPresets.map((p, gi) => (
                        <SelectGroup key={p.id}>
                          {gi > 0 && <SelectSeparator />}
                          <SelectLabel>{presetLabel(p.doc)}</SelectLabel>
                          {equations
                            .filter(eq => eq.presetId === p.id)
                            .map(eq => (
                              <SelectItem key={eq.key} value={eq.key}>
                                <span className="flex min-w-0 flex-col">
                                  <span className="truncate">{eq.column}</span>
                                  <span className="truncate font-mono text-xs text-muted-foreground">
                                    {eq.formula}
                                  </span>
                                </span>
                              </SelectItem>
                            ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground" aria-hidden>
                  Reads
                </span>
                {editing ? (
                  <Input
                    aria-label="Tags it reads"
                    className="min-w-0 flex-1 font-mono"
                    placeholder="FI001.PV, FI003.PV"
                    value={row.tags.join(', ')}
                    disabled={busy}
                    autoFocus
                    onBlur={() =>
                      setEditingTags(e => ({ ...e, [row.name]: false }))
                    }
                    onChange={e =>
                      update(row, {
                        tagsEdited: true,
                        tags: e.target.value
                          .split(',')
                          .map(t => t.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                ) : (
                  <>
                    {row.tags.length === 0 ? (
                      <span className="text-[11px] text-muted-foreground">
                        found in the formula as you type
                      </span>
                    ) : (
                      <ul
                        aria-label="Tags it reads"
                        className="flex flex-wrap gap-1"
                      >
                        {row.tags.map(t => (
                          <li key={t}>
                            <Badge variant="outline" className="font-mono">
                              {t}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit the tags ${row.name} reads`}
                      disabled={busy}
                      onClick={() =>
                        setEditingTags(e => ({ ...e, [row.name]: true }))
                      }
                    >
                      <Pencil aria-hidden />
                    </Button>
                  </>
                )}
              </div>

              {row.suggested && (
                <p className="text-[11px] text-muted-foreground">
                  {row.suggested.kind === 'saved'
                    ? 'Saved in this workspace for another model. Check it fits this one.'
                    : `"${row.suggested.presetColumn}" in ${row.suggested.presetName}. Check it fits this model, scale factors included.`}
                </p>
              )}
              {problem && (
                <p
                  id={`${id}-problem`}
                  role="alert"
                  className="text-[11px] text-destructive"
                >
                  {problem}
                </p>
              )}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <Checkbox
            id="calc-keep"
            checked={keep}
            onCheckedChange={v => setKeep(v === true)}
          />
          <Label htmlFor="calc-keep" className="text-xs font-normal">
            Save for the next model with the same input
          </Label>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canApply || busy}
          onClick={() => void apply()}
        >
          Apply formulas
        </Button>
      </div>
      {note && (
        <p role="status" className="text-[11px] text-muted-foreground">
          {note}
        </p>
      )}
    </section>
  )
}

/** A labelled control, as the Feature Preset Manager lays out its pickers. */
function Field({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span id={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  )
}
