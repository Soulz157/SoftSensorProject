'use client'

import { useCallback, useMemo, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { getSourceTagCatalog, type MockTagRow } from '@/lib/mock-readings'
import { csvSourceColumns, MAX_CSV_SOURCE_BYTES } from '@/lib/csv-source'
import { dataSourceService } from '@/services/data-sources'
import {
  dwSelectedSourcesAtom,
  dwSelectedTagKeysAtom,
  dwCsvUploadTagsAtom,
  dwWorkspaceIdAtom,
} from '@/store/dataset-studio'
import { mpSelectedSavedSourceIdsAtom } from '@/store/model-pipeline'
import { sourceIdOf, tagNameOf } from './use-dataset-tag-metadata'
import type { UseDatasetPipelineNavResult } from './use-dataset-pipeline-nav'

export type CsvUploadState =
  | { status: 'idle' }
  | { status: 'uploading'; fileName: string }
  | { status: 'error'; message: string }

export interface DatasetTagRow {
  id: string
  tagName: string
  originalName: string
  dataSource: string
  status: 'good' | 'bad'
  errorReason?: string
  sourceId: string | null
}

/**
 * @param tagsBySource Real PI tag names keyed by source id (from
 * `useDatasetTagMetadata`). When a source has them, rows are built from those
 * names so `originalName` matches the metadata map keys. A CSV source lists the
 * columns of its stored file. Any other source without tags contributes no rows
 * (only the demo seed ids keep their hand-authored list): SQL/REST cannot list
 * tags here yet, and inventing names for them would offer tags that no fetch
 * can return.
 */
export function useDatasetTagTable(
  nav: UseDatasetPipelineNavResult,
  tagsBySource: Map<string, string[]> = new Map(),
) {
  const [sources, setSelectedSources] = useAtom(dwSelectedSourcesAtom)
  const setSelectedSourceIds = useSetAtom(mpSelectedSavedSourceIdsAtom)
  const workspaceId = useAtomValue(dwWorkspaceIdAtom)
  const [csvUpload, setCsvUpload] = useState<CsvUploadState>({ status: 'idle' })
  const selectedKeys = useAtomValue(dwSelectedTagKeysAtom)
  const csvUploadTags = useAtomValue(dwCsvUploadTagsAtom)
  // Tags left over from a file uploaded before Upload CSV made a source.
  const setCsvUploadTags = useSetAtom(dwCsvUploadTagsAtom)
  const removedTags = nav.removedTags
  const editedTags = nav.editedTags
  const insertedTags = nav.insertedTags


  const rows = useMemo((): DatasetTagRow[] => {
    const result: DatasetTagRow[] = []
    const seen = new Set<string>()

    for (const source of sources) {
      // Real PI tags when the metadata call returned any; a CSV source's own
      // columns (the server read them from its stored file); otherwise only a
      // demo seed source's catalogue, and nothing for every other source.
      const piTags = tagsBySource.get(source.id)
      const csvTags = csvSourceColumns(source)
      const mockTags: MockTagRow[] =
        piTags && piTags.length > 0
          ? piTags.map(tagName => ({ tagName, status: 'good' as const }))
          : csvTags
            ? csvTags.map(tagName => ({ tagName, status: 'good' as const }))
            : getSourceTagCatalog(source.id)

      for (const mock of mockTags) {
        if (removedTags.includes(mock.tagName) || seen.has(mock.tagName))
          continue
        seen.add(mock.tagName)
        const tagName = editedTags[mock.tagName] ?? mock.tagName
        result.push({
          id: `${source.id}::${mock.tagName}`,
          tagName,
          originalName: mock.tagName,
          dataSource: source.name,
          status: mock.status,
          errorReason: mock.errorReason,
          sourceId: source.id,
        })
      }
    }

    for (const tag of csvUploadTags) {
      if (removedTags.includes(tag) || seen.has(tag)) continue
      seen.add(tag)
      const tagName = editedTags[tag] ?? tag
      result.push({
        id: `csv::${tag}`,
        tagName,
        originalName: tag,
        dataSource: 'CSV Upload',
        status: 'good',
        sourceId: null,
      })
    }

    for (const tag of insertedTags) {
      if (removedTags.includes(tag) || seen.has(tag)) continue
      seen.add(tag)
      const tagName = editedTags[tag] ?? tag
      result.push({
        id: `manual::${tag}`,
        tagName,
        originalName: tag,
        dataSource: 'Manual',
        status: 'good',
        sourceId: null,
      })
    }

    // A tag selected by name (e.g. a preset match, resolved directly against
    // PI) may not be on the currently loaded catalog page for its source —
    // metadata browsing is paginated, name resolution is not. Without this, a
    // matched tag becomes selected but the table renders no row for it.
    for (const key of selectedKeys) {
      const sourceId = sourceIdOf(key)
      if (sourceId === 'manual') continue
      const originalName = tagNameOf(key)
      if (seen.has(originalName)) continue
      const source = sources.find(s => s.id === sourceId)
      if (!source) continue
      seen.add(originalName)
      result.push({
        id: key,
        tagName: editedTags[originalName] ?? originalName,
        originalName,
        dataSource: source.name,
        status: 'good',
        sourceId,
      })
    }

    return result
  }, [
    sources,
    selectedKeys,
    tagsBySource,
    csvUploadTags,
    removedTags,
    editedTags,
    insertedTags,
  ])

  const addRow = useCallback((): string => {
    const placeholder = `new-tag-${Date.now()}`
    nav.insertTag(placeholder)
    return `manual::${placeholder}`
  }, [nav])

  const deleteRow = useCallback(
    (row: DatasetTagRow) => {
      nav.setTagConstant(row.tagName, null)
      if (row.dataSource === 'Manual') {
        nav.removeInsertedTag(row.originalName)
      } else if (row.dataSource === 'CSV Upload') {
        setCsvUploadTags(prev => prev.filter(t => t !== row.originalName))
      } else {
        nav.removeTag(row.originalName)
      }
    },
    [nav, setCsvUploadTags],
  )

  const renameRow = useCallback(
    (row: DatasetTagRow, newName: string) => {
      const trimmed = newName.trim()
      if (!trimmed || trimmed === row.originalName) return
      if (row.dataSource === 'Manual') {
        nav.removeInsertedTag(row.originalName)
        nav.insertTag(trimmed)
      } else {
        nav.setEditedTag(row.originalName, trimmed)
      }
      const existing = nav.tagConstants[row.tagName]
      if (existing !== undefined && trimmed !== row.tagName) {
        nav.setTagConstant(trimmed, existing)
        nav.setTagConstant(row.tagName, null)
      }
    },
    [nav],
  )

  const isConstantEditable = useCallback(
    (row: DatasetTagRow) =>
      row.dataSource === 'Manual' || row.dataSource === 'CSV Upload',
    [],
  )

  const getConstant = useCallback(
    (row: DatasetTagRow): number | undefined => nav.tagConstants[row.tagName],
    [nav.tagConstants],
  )

  const setConstant = useCallback(
    (row: DatasetTagRow, value: number | null) => {
      nav.setTagConstant(row.tagName, value)
    },
    [nav],
  )

  /**
   * Upload CSV: store the file as a CSV data source and select it, exactly as
   * if it had been added from the source picker. Every step after Step 2 (EDA,
   * features, cleaning, GOLD) runs on server artifacts built from a source, so
   * a file parsed only in this tab could never reach them. Its tags are then
   * the stored file's columns, and Step 2 reads its rows from the server.
   */
  const uploadCompare = useCallback(
    async (file: File) => {
      if (file.size > MAX_CSV_SOURCE_BYTES) {
        setCsvUpload({
          status: 'error',
          message: 'This file is over 10 GB, the largest a CSV source accepts.',
        })
        return
      }
      setCsvUpload({ status: 'uploading', fileName: file.name })
      try {
        const res = await dataSourceService.createCsv({
          name: file.name.replace(/\.csv$/i, '') || file.name,
          workspaceId: workspaceId || null,
          file,
        })
        const created = res.data
        setSelectedSources(prev => [
          ...prev.filter(s => s.id !== created.id),
          created,
        ])
        setSelectedSourceIds(prev =>
          prev.includes(created.id) ? prev : [...prev, created.id],
        )
        // New rows source: whatever Step 2 fetched before no longer applies.
        nav.resetFetch()
        setCsvUpload({ status: 'idle' })
      } catch (err) {
        setCsvUpload({
          status: 'error',
          message:
            err instanceof Error ? err.message : 'Could not upload this file.',
        })
      }
    },
    [workspaceId, setSelectedSources, setSelectedSourceIds, nav],
  )

  return {
    rows,
    /** Upload CSV progress: idle, uploading, or the server's reason. */
    csvUpload,
    addRow,
    deleteRow,
    renameRow,
    uploadCompare,
    isConstantEditable,
    getConstant,
    setConstant,
  }
}
