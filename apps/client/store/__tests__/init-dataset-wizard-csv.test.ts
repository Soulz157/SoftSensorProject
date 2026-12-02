import { describe, it, expect } from 'vitest'
import { createStore } from 'jotai'
import {
  dwCsvDatasetAtom,
  dwCsvFileNameAtom,
  dwCsvUploadTagsAtom,
  dwFetchRequiredAtom,
  dwSelectedSourcesAtom,
  initDatasetWizardAtom,
} from '../dataset-studio'
import type { Dataset } from '@/lib/preprocessing'

const DATASET: Dataset = {
  tags: ['TI-1'],
  rows: [
    {
      timestamp: '2026-01-01T00:00:00.000Z',
      cells: { 'TI-1': { value: 1.5, status: 'Good' } },
    },
  ],
}

const base = { name: 'd', description: '', workspaceId: 'w1', sources: [] }

// A dataset started from a CSV file in the Create Dataset dialog seeds the same
// atoms the Step-1 "Upload CSV" button fills, with no data source.
describe('initDatasetWizardAtom — csv seed', () => {
  it('seeds the csv atoms and needs no fetch', () => {
    const store = createStore()

    store.set(initDatasetWizardAtom, {
      ...base,
      csv: { dataset: DATASET, fileName: 'readings.csv' },
    })

    expect(store.get(dwCsvDatasetAtom)).toBe(DATASET)
    expect(store.get(dwCsvFileNameAtom)).toBe('readings.csv')
    expect(store.get(dwCsvUploadTagsAtom)).toEqual(['TI-1'])
    expect(store.get(dwSelectedSourcesAtom)).toEqual([])
    expect(store.get(dwFetchRequiredAtom)).toBe(false)
  })

  it('a start without a file clears the previous run’s file', () => {
    const store = createStore()
    store.set(initDatasetWizardAtom, {
      ...base,
      csv: { dataset: DATASET, fileName: 'readings.csv' },
    })

    store.set(initDatasetWizardAtom, base)

    expect(store.get(dwCsvDatasetAtom).rows).toEqual([])
    expect(store.get(dwCsvFileNameAtom)).toBe('')
    expect(store.get(dwCsvUploadTagsAtom)).toEqual([])
  })
})
