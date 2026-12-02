import type { ReferenceFeature, ReferenceFile } from '@/services/model-import'
import type { PresetDocument } from '@/lib/feature-preset'
import {
  formulaProblem,
  guessFormulaTags,
  parseReferenceText,
  type ParsedReference,
} from '@/lib/model-import-reference'

/**
 * MODEL-IMPORT-018/019. Calculated inputs ("Tag Cal") for an uploaded model:
 * an input the model names with a description, e.g. "Total feed to headers
 * (FI001+FI003)", is not a PI tag, and the model file holds no formula for
 * it. The user gives one on the upload page; these are the pure parts.
 * No React, no fetching.
 */

/** One formula as the user edits it. */
export interface FormulaDraft {
  /** The model input it computes, exactly as the model names it. */
  name: string
  expr: string
  tags: string[]
}

/** Where a suggested formula came from, shown so the user checks it. */
export type SuggestionSource =
  | { kind: 'saved' }
  | { kind: 'preset'; presetName: string; presetColumn: string }

export interface FormulaSuggestion extends FormulaDraft {
  source: SuggestionSource
}

/** A saved workspace formula as the API returns it. */
export interface SavedFormula {
  name: string
  expr: string
  tags: string[]
}

/** Lower-case, every run of non-alphanumerics one "_": "Header#1" and
 *  "Header_1" meet. */
export function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/**
 * Suggestions for the inputs that need a formula.
 *
 * - A formula saved in this workspace under exactly this input name.
 * - Else an equation of a feature preset for the SAME lab tag whose column
 *   name matches once both are slugged ("Spgr in feed Header#1" ~
 *   "Spgr_in_feed_Header_1").
 *
 * Never a fuzzy match: "CKB draw ratio per total feed (x100, POC2026)" and the
 * preset's "CKB_ratio_per_total_feed" are different numbers (x100), so it is
 * left for the user. Every suggestion is shown with where it came from and is
 * used only when the user applies it.
 */
export function suggestFormulas(
  names: readonly string[],
  target: string,
  saved: readonly SavedFormula[],
  presets: readonly PresetDocument[],
): Map<string, FormulaSuggestion> {
  const out = new Map<string, FormulaSuggestion>()
  const savedByName = new Map(saved.map(f => [f.name, f]))
  const sameTarget = presets.filter(
    p => p.target_y.trim().toLowerCase() === target.trim().toLowerCase(),
  )
  for (const name of names) {
    const s = savedByName.get(name)
    if (s) {
      out.set(name, {
        name,
        expr: s.expr,
        tags: [...s.tags],
        source: { kind: 'saved' },
      })
      continue
    }
    const key = slug(name)
    for (const preset of sameTarget) {
      const eq = preset.features.find(
        f => f.type === 'equation' && f.formula && slug(f.name) === key,
      )
      if (eq?.formula) {
        out.set(name, {
          name,
          expr: eq.formula,
          tags: eq.required_base_tags.length
            ? [...eq.required_base_tags]
            : guessFormulaTags(eq.formula),
          source: {
            kind: 'preset',
            presetName: presetLabel(preset),
            presetColumn: eq.name,
          },
        })
        break
      }
    }
  }
  return out
}

/** A PI point name: ends in a point suffix (.PV, .CPV, .MV, .SV, .OP,
 *  .lab/.Lab, or any short ".XX" attribute) and has no spaces. A missing name
 *  like this is a tag to fix, not something to calculate. */
export function looksLikePiPoint(name: string): boolean {
  return !/\s/.test(name) && /\.[A-Za-z]{1,4}$/.test(name)
}

/** The engineered inputs computed from `name`, for a hint beside a
 *  calculated base tag. */
export function usedBy(reference: ReferenceFile, name: string): string[] {
  return (reference.features ?? []).flatMap(f =>
    f.kind !== 'formula' &&
    (f.tag === name || (f.tags ?? []).includes(name)) &&
    f.output
      ? [f.output]
      : [],
  )
}

/** The formula as a reference-file step. */
export function toFormulaFeature(d: FormulaDraft): ReferenceFeature {
  return {
    kind: 'formula',
    output: d.name,
    expr: d.expr.trim(),
    tags: d.tags,
  }
}

/** Why this draft cannot be applied, or null. Blank = not given yet. */
export function draftProblem(d: FormulaDraft): string | null {
  if (!d.expr.trim()) return null
  return formulaProblem(toFormulaFeature(d))
}

/**
 * The reference with these formulas as recipe steps, checked by the same
 * rules as an uploaded file. A formula replaces any step producing the same
 * input; drafts left blank are ignored.
 */
export function withFormulas(
  reference: ReferenceFile,
  fileName: string,
  drafts: readonly FormulaDraft[],
): ParsedReference {
  const given = drafts.filter(d => d.expr.trim())
  const names = new Set(given.map(d => d.name))
  const kept = (reference.features ?? []).filter(
    f => !(f.output && names.has(f.output.trim())),
  )
  // Formulas first: a lag or rolling mean of a calculated base tag reads the
  // formula's column, and the recipe runs in order.
  const features = [...given.map(toFormulaFeature), ...kept]
  const { features: _old, ...rest } = reference
  void _old
  const doc = features.length ? { ...rest, features } : rest
  return parseReferenceText(JSON.stringify(doc), fileName)
}

/** The formulas a reference already carries, as drafts to edit. */
export function formulaDrafts(reference: ReferenceFile): FormulaDraft[] {
  return (reference.features ?? []).flatMap(f =>
    f.kind === 'formula' && f.output
      ? [{ name: f.output, expr: f.expr ?? '', tags: [...(f.tags ?? [])] }]
      : [],
  )
}

/** A feature preset loaded for picking: its row id (unique, where the
 *  document's `preset_id` slug repeats across workbooks), the workbook it
 *  came from, and its document. */
export interface LoadedPreset {
  id: string
  workbook: string
  doc: PresetDocument
}

/** How the Feature Preset Manager names a preset: "S-204 · No.1 — S204FBP.lab". */
export function presetLabel(doc: PresetDocument): string {
  return `${doc.unit} · No.${doc.config_no} — ${doc.target_y}`
}

/** One equation of a feature preset, as offered for picking by hand. */
export interface PresetEquation {
  /** Stable key: preset row id + column. */
  key: string
  presetId: string
  presetName: string
  workbook: string
  targetY: string
  column: string
  formula: string
  tags: string[]
}

/** Every equation of these presets, in preset order. */
export function presetEquations(
  presets: readonly LoadedPreset[],
): PresetEquation[] {
  return presets.flatMap(({ id, workbook, doc }) =>
    doc.features.flatMap(f =>
      f.type === 'equation' && f.formula
        ? [
            {
              key: `${id}::${f.name}`,
              presetId: id,
              presetName: presetLabel(doc),
              workbook,
              targetY: doc.target_y,
              column: f.name,
              formula: f.formula,
              tags: f.required_base_tags.length
                ? [...f.required_base_tags]
                : guessFormulaTags(f.formula),
            },
          ]
        : [],
    ),
  )
}

/** The equations of ONE preset matching these names once slugged: "fill
 *  matching inputs". Names it has no equation for are left out. */
export function fillFromPreset(
  names: readonly string[],
  preset: LoadedPreset,
): Map<string, PresetEquation> {
  const eqs = presetEquations([preset])
  const out = new Map<string, PresetEquation>()
  for (const name of names) {
    const hit = eqs.find(e => slug(e.column) === slug(name))
    if (hit) out.set(name, hit)
  }
  return out
}
