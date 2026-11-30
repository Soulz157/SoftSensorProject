'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { featurePresetService } from '@/services/feature-preset'
import type { PresetDocument, PresetSummary } from '@/lib/feature-preset'
import type { LoadedPreset, SavedFormula } from '@/lib/import-formulas'

/** One workbook as the Feature Preset Manager lists it: its newest upload. */
export interface PresetWorkbook {
  id: string
  fileName: string
  createdAt: string
  /** Every configuration, including those with no equation (shown disabled). */
  summaries: PresetSummary[]
}

export interface ImportFormulaSources {
  saved: SavedFormula[]
  workbooks: PresetWorkbook[]
  /** Documents of every preset that has an equation, across all workbooks. */
  allPresets: LoadedPreset[]
  /** Those for this lab tag, for the automatic suggestions. */
  presets: PresetDocument[]
  loading: boolean
  /** Keep formulas for the next model; resolves to an error message or null. */
  save: (formulas: SavedFormula[]) => Promise<string | null>
}

/**
 * MODEL-IMPORT-018/019. What can suggest a formula for an uploaded model's
 * calculated inputs: formulas saved in the workspace, and the equations of
 * the feature presets in EVERY workbook uploaded to the Feature Preset
 * Manager (the newest upload of each). A read failure only means no
 * suggestions, never a blocked page.
 */
export function useImportFormulaSuggestions(
  workspaceId: string,
  target: string,
): ImportFormulaSources {
  const [saved, setSaved] = useState<SavedFormula[]>([])
  const [workbooks, setWorkbooks] = useState<PresetWorkbook[]>([])
  const [allPresets, setAllPresets] = useState<LoadedPreset[]>([])
  const [loading, setLoading] = useState(false)

  const loadSaved = useCallback(async () => {
    if (!workspaceId) return
    try {
      setSaved((await featurePresetService.listFormulas(workspaceId)).data)
    } catch {
      setSaved([])
    }
  }, [workspaceId])

  useEffect(() => {
    if (!workspaceId) return
    let live = true
    void (async () => {
      setLoading(true)
      try {
        const [formulas, books] = await Promise.allSettled([
          featurePresetService.listFormulas(workspaceId),
          featurePresetService.listWorkbooks(workspaceId),
        ])
        if (!live) return
        setSaved(formulas.status === 'fulfilled' ? formulas.value.data : [])
        const listed: PresetWorkbook[] =
          books.status === 'fulfilled'
            ? books.value.data.map(w => ({
                id: w.import.id,
                fileName: w.import.fileName,
                createdAt: w.import.createdAt,
                summaries: w.presets,
              }))
            : []
        setWorkbooks(listed)
        // Only presets with an equation have something to pick.
        const wanted = listed.flatMap(w =>
          w.summaries
            .filter(p => p.equationCount > 0 && !p.incomplete)
            .map(p => ({ id: p.id, workbook: w.fileName })),
        )
        const docs = await Promise.allSettled(
          wanted.map(p => featurePresetService.getDocument(p.id)),
        )
        if (!live) return
        setAllPresets(
          docs.flatMap((d, i) => {
            const meta = wanted[i]
            return d.status === 'fulfilled' && meta
              ? [{ ...meta, doc: d.value.data }]
              : []
          }),
        )
      } finally {
        if (live) setLoading(false)
      }
    })()
    return () => {
      live = false
    }
  }, [workspaceId])

  const save = useCallback(
    async (formulas: SavedFormula[]) => {
      try {
        await featurePresetService.saveFormulas(workspaceId, formulas)
        await loadSaved()
        return null
      } catch (err: unknown) {
        return err instanceof Error && err.message
          ? err.message
          : 'The formulas could not be saved.'
      }
    },
    [workspaceId, loadSaved],
  )

  const presets = useMemo(() => {
    const t = target.trim().toLowerCase()
    return allPresets
      .filter(p => p.doc.target_y.trim().toLowerCase() === t)
      .map(p => p.doc)
  }, [allPresets, target])

  return { saved, workbooks, allPresets, presets, loading, save }
}
