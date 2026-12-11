import { describe, expect, expectTypeOf, it } from 'vitest'
import { createClient } from './client'
import type { ApiDescriptor } from './descriptor'
import type { TransportRequest, TransportResponse } from './transport'

const BASE = 'https://api.example'
const COUNTABLE = 'https://example.test/profiles/countable/'

// `reissue` answers with the album it reissued and documents the album read's include paths,
// fieldsets and withCount, as does `remaster`, which may also answer 202; `recent` answers with a
// collection of them. `archive` answers 204 and
// `summary` with a meta-only document, so neither has a resource document to shape. `suggest`
// answers with `suggestions`, a type with no read endpoint and so no `includable` of its own.
const descriptor = {
  albums: {
    attributes: { title: 'string', status: 'string' },
    relations: {
      artist: { cardinality: 'one', types: ['artists'] },
      tracks: { cardinality: 'many', types: ['tracks'] },
    },
    paths: { fetchMany: '/albums', fetchOne: '/albums/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
    includable: ['artist', 'tracks'],
    resourceCountable: { fetchOne: { tokens: ['tracks'], profile: COUNTABLE } },
    actions: {
      reissue: {
        scope: 'resource',
        path: '/albums/{id}/-actions/reissue',
        input: 'none',
        output: 'document',
        outputType: 'albums',
        outputCardinality: 'one',
        includable: ['artist', 'tracks'],
        sparseFieldsets: true,
        countable: { tokens: ['tracks'], profile: COUNTABLE },
      },
      remaster: {
        scope: 'resource',
        path: '/albums/{id}/-actions/remaster',
        input: 'none',
        output: 'document',
        outputType: 'albums',
        outputCardinality: 'one',
        includable: ['artist', 'tracks'],
        sparseFieldsets: true,
        countable: { tokens: ['tracks'], profile: COUNTABLE },
        accepted: { jobType: 'remaster-jobs' },
      },
      recent: {
        scope: 'collection',
        path: '/albums/-actions/recent',
        method: 'GET',
        input: 'none',
        output: 'document',
        outputType: 'albums',
        outputCardinality: 'many',
        includable: ['artist', 'tracks'],
        sparseFieldsets: true,
      },
      archive: {
        scope: 'resource',
        path: '/albums/{id}/-actions/archive',
        input: 'none',
        output: 'none',
      },
      summary: {
        scope: 'collection',
        path: '/albums/-actions/summary',
        input: 'none',
        output: 'meta',
        filterable: ['status'],
      },
      suggest: {
        scope: 'collection',
        path: '/albums/-actions/suggest',
        input: 'none',
        output: 'document',
        outputType: 'suggestions',
        outputCardinality: 'one',
        includable: ['albums', 'albums.tracks'],
      },
    },
  },
  suggestions: {
    attributes: { reason: 'string' },
    relations: { albums: { cardinality: 'many', types: ['albums'] } },
    paths: {},
    paginator: 'none',
    clientId: 'forbidden',
  },
  artists: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/artists/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
  },
  tracks: {
    attributes: { title: 'string' },
    relations: {},
    paths: { fetchOne: '/tracks/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

interface Attributes {
  albums: { title: string; status: string }
  artists: { name: string }
  tracks: { title: string }
  suggestions: { reason: string }
}

function respond(body: unknown, status = 200) {
  const requests: TransportRequest[] = []
  const transport = async (req: TransportRequest): Promise<TransportResponse> => {
    requests.push(req)
    return { status, headers: {}, body: status === 204 ? '' : JSON.stringify(body) }
  }
  return {
    requests,
    client: createClient<typeof descriptor, Attributes>(descriptor, { baseUrl: BASE, transport }),
  }
}

const reissued = {
  data: {
    type: 'albums',
    id: '1',
    attributes: { title: 'OK Computer', status: 'reissued' },
    relationships: {
      artist: { data: { type: 'artists', id: '7' } },
      tracks: {
        data: [
          { type: 'tracks', id: '10' },
          { type: 'tracks', id: '11' },
        ],
        meta: { total: 2 },
      },
    },
  },
  included: [
    { type: 'tracks', id: '10', attributes: { title: 'Airbag' } },
    { type: 'tracks', id: '11', attributes: { title: 'Paranoid Android' } },
  ],
}

describe('actions answering with a resource document', () => {
  it('send include, fields and withCount in the query string as a read does', async () => {
    const { requests, client } = respond(reissued)
    await client.albums.id('1').actions.reissue({
      include: ['tracks'],
      fields: { albums: ['title', 'tracks'], tracks: ['title'] },
      withCount: ['tracks'],
    })
    expect(requests[0]!.method).toBe('POST')
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      `${BASE}/albums/1/-actions/reissue?include=tracks&fields[albums]=title,tracks&fields[tracks]=title&withCount=tracks`,
    )
    expect(requests[0]!.headers['Accept']).toBe(`application/vnd.api+json; profile="${COUNTABLE}"`)
  })

  it('negotiate no Countable profile for an empty withCount, as a read does', async () => {
    const { requests, client } = respond(reissued)
    await client.albums.id('1').actions.reissue({ withCount: [] })
    expect(requests[0]!.headers['Accept']).not.toContain('profile')
  })

  it('send them when waiting on an accepted job too, typed against the output type', async () => {
    const { requests, client } = respond(reissued)
    await client.albums
      .id('1')
      .actions.remaster({ wait: true, include: ['tracks'], fields: { tracks: ['title'] } })
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      `${BASE}/albums/1/-actions/remaster?include=tracks&fields[tracks]=title`,
    )
    // @ts-expect-error -- `label` is not a relation of an album.
    await client.albums.id('1').actions.remaster({ wait: true, include: ['label'] })
  })

  it('send no query string when the call names none', async () => {
    const { requests, client } = respond(reissued)
    await client.albums.id('1').actions.reissue()
    expect(requests[0]!.url).toBe(`${BASE}/albums/1/-actions/reissue`)
  })

  it('hydrate an included to-many from the response, typed by the include', async () => {
    const { client } = respond(reissued)
    const album = await client.albums
      .id('1')
      .actions.reissue({ include: ['tracks'], withCount: ['tracks'] })
    expectTypeOf(album.tracks[0]!.title).toEqualTypeOf<string>()
    expect(album.tracks.map((track) => track.title)).toEqual(['Airbag', 'Paranoid Android'])
    expect(album.$count('tracks')).toBe(2)
  })

  it('narrow the result by the fieldsets asked for', async () => {
    const { client } = respond({
      data: { type: 'albums', id: '1', attributes: { title: 'OK Computer' } },
    })
    const album = await client.albums.id('1').actions.reissue({ fields: { albums: ['title'] } })
    expectTypeOf(album.title).toEqualTypeOf<string>()
    expect(album.title).toBe('OK Computer')
    // @ts-expect-error -- `status` was not in the requested fieldset.
    void album.status
  })

  it('shape a collection result the same way', async () => {
    const { requests, client } = respond({
      data: [reissued.data],
      included: reissued.included,
    })
    const albums = await client.albums.actions.recent({ include: ['tracks'] })
    expectTypeOf(albums[0]!.tracks[0]!.title).toEqualTypeOf<string>()
    expect(albums[0]!.tracks[1]!.title).toBe('Paranoid Android')
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      `${BASE}/albums/-actions/recent?include=tracks`,
    )
  })

  it('type the options against the output type', async () => {
    const { client } = respond(reissued)
    // @ts-expect-error -- `label` is not a relation of an album.
    await client.albums.id('1').actions.reissue({ include: ['label'] })
    // @ts-expect-error -- `artist` is not a relation an album action counts.
    await client.albums.id('1').actions.reissue({ withCount: ['artist'] })
    // @ts-expect-error -- `recent` documents no withCount.
    await client.albums.actions.recent({ withCount: ['tracks'] })
    // @ts-expect-error -- `genre` is not a member of an album.
    await client.albums.id('1').actions.reissue({ fields: { albums: ['genre'] } })
  })
})

describe('an action whose output type has no read endpoint', () => {
  it('take the include paths the action lists', async () => {
    const { requests, client } = respond({
      data: {
        type: 'suggestions',
        id: 's1',
        attributes: { reason: 'similar' },
        relationships: { albums: { data: [{ type: 'albums', id: '1' }] } },
      },
      included: [
        {
          ...reissued.data,
          relationships: { tracks: reissued.data.relationships.tracks },
        },
        ...reissued.included,
      ],
    })
    const suggestion = await client.albums.actions.suggest({ include: ['albums.tracks'] })
    expectTypeOf(suggestion.albums[0]!.tracks[0]!.title).toEqualTypeOf<string>()
    expect(suggestion.albums[0]!.tracks[1]!.title).toBe('Paranoid Android')
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      `${BASE}/albums/-actions/suggest?include=albums.tracks`,
    )
    // @ts-expect-error -- `artist` is not a path the action lists.
    await client.albums.actions.suggest({ include: ['albums.artist'] })
  })
})

describe('actions answering with no resource document', () => {
  it('take no include or fields', async () => {
    const { client } = respond(undefined, 204)
    // @ts-expect-error -- an action answering 204 takes no options at all.
    await client.albums.id('1').actions.archive({ include: ['tracks'] })
    const summary = respond({ meta: { total: 3 } }).client
    // @ts-expect-error -- a meta-only action has no resource document to include into.
    await summary.albums.actions.summary({ include: ['tracks'] })
    // @ts-expect-error -- nor any fieldsets to narrow.
    await summary.albums.actions.summary({ fields: { albums: ['title'] } })
  })
})
