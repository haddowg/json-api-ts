import { describe, expectTypeOf, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type { Client, CreateInput, PivotInput, UpdateInput, WritePivotOf } from './result-types'

// `rankedTracks` renders a pivot no write may set, its `writePivot` closed with no field.
// `taggedTracks` has a pivot and no `writePivot` at all, as a hand-written descriptor may.
const map = {
  playlists: {
    attributes: { title: 'string' },
    relations: {
      rankedTracks: {
        cardinality: 'many',
        types: ['tracks'],
        pivot: true,
        readPivot: { fields: { rank: 'integer' } },
        writePivot: { fields: {} },
        mutations: { add: true, remove: true, replace: true },
      },
      taggedTracks: {
        cardinality: 'many',
        types: ['tracks'],
        pivot: true,
        mutations: { add: true, remove: true, replace: true },
      },
    },
    paths: {
      create: '/playlists',
      fetchOne: '/playlists/{id}',
      update: '/playlists/{id}',
      fetchRelated: '/playlists/{id}/{rel}',
      fetchRelationship: '/playlists/{id}/relationships/{rel}',
    },
    paginator: 'page',
    clientId: 'forbidden',
  },
  tracks: {
    attributes: { title: 'string' },
    relations: {},
    paths: { fetchOne: '/tracks/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

type Map = typeof map

interface Attributes {
  playlists: { title: string }
  tracks: { title: string }
}

interface WriteAttributes {
  playlists: { create: { title: string }; update: { title?: string } }
}

type Handle = ReturnType<Client<Map, Attributes, WriteAttributes>['playlists']['id']>

describe('a write pivot taking no member', () => {
  it('types the pivot a write sends as never', () => {
    expectTypeOf<WritePivotOf<Map, 'playlists', 'rankedTracks'>>().toBeNever()
  })

  it('refuses a $pivot on a relationship write, even an empty one', () => {
    const plain: Parameters<Handle['rankedTracks']['add']>[0] = [{ type: 'tracks', id: '1' }]
    const sent: Parameters<Handle['rankedTracks']['add']>[0] = [
      // @ts-expect-error no write may send a pivot for rankedTracks
      { type: 'tracks', id: '1', $pivot: { rank: 1 } },
    ]
    const empty: Parameters<Handle['rankedTracks']['replace']>[0] = [
      // @ts-expect-error not even an empty one
      { type: 'tracks', id: '1', $pivot: {} },
    ]
    void plain
    void sent
    void empty
  })

  it('refuses a $pivot in a create or update input', () => {
    const create: CreateInput<Map, WriteAttributes, 'playlists'> = {
      title: 'Mix',
      // @ts-expect-error no write may send a pivot for rankedTracks
      rankedTracks: [{ type: 'tracks', id: '1', $pivot: { rank: 1 } }],
    }
    const update: UpdateInput<Map, WriteAttributes, 'playlists'> = {
      rankedTracks: [{ type: 'tracks', id: '1' }],
    }
    void create
    void update
  })

  it('leaves the pivot open where the descriptor has no writePivot', () => {
    expectTypeOf<WritePivotOf<Map, 'playlists', 'taggedTracks'>>().toEqualTypeOf<PivotInput>()
    const add: Parameters<Handle['taggedTracks']['add']>[0] = [
      { type: 'tracks', id: '1', $pivot: { anything: 'goes' } },
    ]
    void add
  })
})
