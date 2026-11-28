import { describe, expect, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type { EdgeEnvelope, ResourceEnvelope } from './materialise'
import { mockCollection, mockDocument, mockResource } from './mock'

const descriptor = {
  playlists: {
    attributes: { title: 'string' },
    relations: {
      owner: { cardinality: 'one', types: ['users'], pivot: false },
      tracks: {
        cardinality: 'many',
        types: ['tracks'],
        pivot: true,
        readPivot: { fields: { position: 'integer' } },
        pivotRendered: true,
      },
    },
    paths: {},
    paginator: 'page',
    clientId: 'forbidden',
  },
  tracks: {
    attributes: { title: 'string' },
    relations: { album: { cardinality: 'one', types: ['albums'], pivot: false } },
    paths: {},
    paginator: 'page',
    clientId: 'forbidden',
  },
  albums: {
    attributes: { title: 'string' },
    relations: { tracks: { cardinality: 'many', types: ['tracks'], pivot: false } },
    paths: {},
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

type View = Record<string, unknown> & ResourceEnvelope
type Member = View & EdgeEnvelope

const playlist = {
  type: 'playlists',
  id: 'p1',
  title: 'Road trip',
  owner: { type: 'users', id: 'u1' },
  tracks: [
    {
      type: 'tracks',
      id: 't1',
      title: 'Airbag',
      album: { type: 'albums', id: 'a1', title: 'OK Computer' },
      $pivot: { position: 2 },
    },
    { type: 'tracks', id: 't2', $pivot: { position: 1 } },
  ],
}

describe('mockDocument', () => {
  it('puts nested resources in included and each $pivot on its linkage meta', () => {
    expect(mockDocument(descriptor, playlist)).toEqual({
      data: {
        type: 'playlists',
        id: 'p1',
        attributes: { title: 'Road trip' },
        relationships: {
          owner: { data: { type: 'users', id: 'u1' } },
          tracks: {
            data: [
              { type: 'tracks', id: 't1', meta: { pivot: { position: 2 } } },
              { type: 'tracks', id: 't2', meta: { pivot: { position: 1 } } },
            ],
          },
        },
      },
      included: [
        {
          type: 'tracks',
          id: 't1',
          attributes: { title: 'Airbag' },
          relationships: { album: { data: { type: 'albums', id: 'a1' } } },
        },
        { type: 'albums', id: 'a1', attributes: { title: 'OK Computer' } },
      ],
    })
  })

  it('keeps a resource that recurs once, and the primary out of included', () => {
    const album = {
      type: 'albums',
      id: 'a1',
      title: 'OK Computer',
      tracks: [{ type: 'tracks', id: 't1', title: 'Airbag', album: { type: 'albums', id: 'a1' } }],
    }
    const doc = mockDocument(descriptor, album)
    expect(doc.included).toEqual([
      {
        type: 'tracks',
        id: 't1',
        attributes: { title: 'Airbag' },
        relationships: { album: { data: { type: 'albums', id: 'a1' } } },
      },
    ])
  })
})

describe('mockResource', () => {
  const view = mockResource(descriptor, playlist) as View

  it('hydrates the nested data and leaves identifiers as identifiers', () => {
    const tracks = view['tracks'] as Member[]
    expect(tracks[0]!['title']).toBe('Airbag')
    expect((tracks[0]!['album'] as View)['title']).toBe('OK Computer')
    expect(Object.keys(tracks[1]!)).toEqual(['type', 'id', 'meta'])
    expect(view['owner']).toEqual({ type: 'users', id: 'u1' })
  })

  it("reads each member's pivot through $pivot and $edge", () => {
    const tracks = view['tracks'] as Member[]
    expect(tracks[0]!.$pivot).toEqual({ position: 2 })
    expect(tracks[1]!.$edge?.meta).toEqual({ pivot: { position: 1 } })
  })

  it('round-trips a materialised view', () => {
    const again = mockResource(descriptor, view as never) as View
    expect((again['tracks'] as Member[])[0]!.$pivot).toEqual({ position: 2 })
    expect(JSON.stringify(again)).toBe(JSON.stringify(view))
  })

  it('has no next page to follow', async () => {
    await expect((view['tracks'] as { $next(): Promise<unknown> }).$next()).resolves.toBeUndefined()
  })
})

describe('mockCollection', () => {
  it('materialises a list, empty included', () => {
    const list = mockCollection(descriptor, 'albums', []) as unknown[] & { $page: unknown }
    expect(list).toEqual([])
    expect(list.$page).toBeDefined()
  })
})
