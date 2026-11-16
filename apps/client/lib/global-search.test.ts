import { describe, expect, it } from 'vitest'
import {
  buildSearchIndex,
  hasSearchResults,
  searchIndex,
  type SearchSources,
} from './global-search'

const sources: SearchSources = {
  workspaces: [
    { id: 'ws-1', name: 'Repco North', description: 'Main refinery' },
    { id: 'ws-2', name: 'Repco South', description: undefined },
  ],
  plantsByWorkspaceId: {
    'ws-1': [{ id: 'plant-a', workspaceId: 'ws-1', name: 'Distillation' }],
    'ws-2': [],
  },
  equipmentListByWorkspaceId: {
    'ws-1': [
      {
        id: 'node-1',
        workspaceId: 'ws-1',
        planId: 'plant-a',
        data: {
          name: 'Reactor R-101',
          type: 'reactor',
          status: 'normal',
          x: 0,
          y: 0,
        },
      },
      {
        id: 'node-2',
        workspaceId: 'ws-1',
        planId: 'plant-a',
        data: {
          name: 'Pump P-7',
          type: 'machine',
          status: 'normal',
          x: 0,
          y: 0,
        },
      },
    ],
  },
  models: [
    {
      id: 'model-1',
      name: 'Reactor Temp',
      workspaceId: 'ws-1',
      workspaceName: 'Repco North',
    },
    {
      id: 'model-2',
      name: 'Pump Vibration',
      workspaceId: 'ws-1',
      workspaceName: 'Repco North',
    },
  ],
}

describe('buildSearchIndex', () => {
  const items = buildSearchIndex(sources)
  const byKey = new Map(items.map(i => [i.key, i]))

  it('links each kind to its real page', () => {
    expect(byKey.get('workspace:ws-1')?.href).toBe('/plants/ws-1')
    expect(byKey.get('plant:plant-a')?.href).toBe('/plants/ws-1?planId=plant-a')
    expect(byKey.get('equipment:node-1')?.href).toBe(
      '/plants/ws-1?nodeId=node-1',
    )
    expect(byKey.get('model:model-1')?.href).toBe('/models/model-1')
  })

  it('sets the location sublabel', () => {
    expect(byKey.get('equipment:node-1')?.sublabel).toBe(
      'Distillation · Repco North',
    )
    expect(byKey.get('plant:plant-a')?.sublabel).toBe('Repco North')
    expect(byKey.get('model:model-1')?.sublabel).toBe('Repco North')
    expect(byKey.get('workspace:ws-2')?.sublabel).toBe('')
  })

  it('keeps the equipment type for the icon', () => {
    expect(byKey.get('equipment:node-2')?.equipmentType).toBe('machine')
  })
})

describe('searchIndex', () => {
  const items = buildSearchIndex(sources)

  it('returns only workspaces for an empty query', () => {
    const results = searchIndex(items, '   ')
    expect(Object.keys(results)).toEqual(['workspace'])
    expect(results.workspace).toHaveLength(2)
  })

  it('matches case-insensitively across kinds, grouped by kind', () => {
    const results = searchIndex(items, 'REACTOR')
    expect(results.equipment?.map(i => i.key)).toEqual(['equipment:node-1'])
    expect(results.model?.map(i => i.key)).toEqual(['model:model-1'])
    expect(results.workspace).toBeUndefined()
  })

  it('requires every token to match label or sublabel', () => {
    const results = searchIndex(items, 'pump north')
    expect(results.equipment?.map(i => i.key)).toEqual(['equipment:node-2'])
    expect(results.model?.map(i => i.key)).toEqual(['model:model-2'])
    expect(hasSearchResults(searchIndex(items, 'pump south'))).toBe(false)
  })

  it('ranks label prefix above label substring above sublabel', () => {
    const ranked = buildSearchIndex({
      workspaces: [],
      plantsByWorkspaceId: {},
      equipmentListByWorkspaceId: {},
      models: [
        {
          id: 'm-sub',
          name: 'Other',
          workspaceId: 'w',
          workspaceName: 'Temp Plant',
        },
        {
          id: 'm-contains',
          name: 'Reactor Temp',
          workspaceId: 'w',
          workspaceName: 'X',
        },
        {
          id: 'm-prefix',
          name: 'Temp Predictor',
          workspaceId: 'w',
          workspaceName: 'X',
        },
      ],
    })
    expect(searchIndex(ranked, 'temp').model?.map(i => i.key)).toEqual([
      'model:m-prefix',
      'model:m-contains',
      'model:m-sub',
    ])
  })

  it('caps each group', () => {
    const many = buildSearchIndex({
      workspaces: [],
      plantsByWorkspaceId: {},
      equipmentListByWorkspaceId: {},
      models: Array.from({ length: 10 }, (_, i) => ({
        id: `m-${i}`,
        name: `Model ${i}`,
        workspaceId: 'w',
        workspaceName: 'W',
      })),
    })
    expect(searchIndex(many, 'model', 4).model).toHaveLength(4)
  })

  it('returns nothing for an empty index', () => {
    expect(hasSearchResults(searchIndex([], ''))).toBe(false)
  })
})
