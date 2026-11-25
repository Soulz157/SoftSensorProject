'use client'

import { useEffect, useState } from 'react'
import { dataSourceService, type TagMetaItem } from '@/services/data-sources'

const DEBOUNCE_MS = 350
const PAGE_SIZE = 50

export interface ImportTagSearchResult {
  tags: TagMetaItem[]
  /** More tags match than this page shows. */
  hasMore: boolean
  loading: boolean
  error: string | null
}

const IDLE: ImportTagSearchResult = {
  tags: [],
  hasMore: false,
  loading: false,
  error: null,
}

/** What a settled request answers, so a late reply for an old query is ignored. */
interface Settled {
  key: string
  tags: TagMetaItem[]
  hasMore: boolean
  error: string | null
}

/**
 * MODEL-IMPORT-005. Search the tags of ONE data source for the upload path's
 * Step 1.
 *
 * Takes the source id directly. The Data Studio search hooks read that wizard's
 * own selected-sources atom, so reusing them here would write another flow's
 * state; this calls the same `/data-source/:id/metadata` route instead.
 *
 * Browse only: a wildcard `nameFilter` (`*` when the box is empty), first page.
 * Narrowing is by typing — a model's inputs are a handful of known tags.
 */
export function useImportTagSearch(
  sourceId: string,
  query: string,
): ImportTagSearchResult {
  const nameFilter = query.trim() === '' ? '*' : `*${query.trim()}*`
  const key = `${sourceId}|${nameFilter}`
  const [settled, setSettled] = useState<Settled | null>(null)

  useEffect(() => {
    if (!sourceId) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      dataSourceService
        .metadata(
          sourceId,
          { nameFilter, page: 1, pageSize: PAGE_SIZE },
          { signal: ctrl.signal },
        )
        .then(res => {
          if (ctrl.signal.aborted) return
          setSettled({
            key,
            tags: res.data.tags,
            hasMore: res.data.hasNext === true,
            error: null,
          })
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return
          setSettled({
            key,
            tags: [],
            hasMore: false,
            error: err instanceof Error ? err.message : 'Could not load tags.',
          })
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [sourceId, nameFilter, key])

  if (!sourceId) return IDLE
  // Derived, not set in the effect: until the reply for THIS query lands, the
  // list is empty and `loading` is true.
  if (!settled || settled.key !== key) return { ...IDLE, loading: true }
  return {
    tags: settled.tags,
    hasMore: settled.hasMore,
    loading: false,
    error: settled.error,
  }
}
