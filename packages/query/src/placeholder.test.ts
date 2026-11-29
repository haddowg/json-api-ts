import {
  type ApiDescriptor,
  createClient,
  type TransportRequest,
  type TransportResponse,
} from '@haddowg/json-api-client'
import { QueryClient, QueryObserver } from '@tanstack/query-core'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { installNormalization } from './install'
import { type CachedPlaceholder, withCachedPlaceholder } from './placeholder'
import { getQueryOptions, listQueryOptions } from './read'

const BASE = 'https://music.example'

const descriptor = {
  albums: {
    attributes: { title: 'string', year: 'integer' },
    relations: {
      artist: { cardinality: 'one', types: ['artists'], pivot: false },
      tracks: { cardinality: 'many', types: ['tracks'], pivot: false },
    },
    paths: { fetchMany: '/albums', fetchOne: '/albums/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
    includable: ['artist', 'tracks'],
  },
  tracks: {
    attributes: { title: 'string' },
    relations: {},
    paths: { fetchMany: '/tracks', fetchOne: '/tracks/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
  },
  artists: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchMany: '/artists', fetchOne: '/artists/{id}' },
    paginator: 'none',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

const album = {
  type: 'albums',
  id: '1',
  attributes: { title: 'OK Computer', year: 1997 },
  relationships: {
    artist: { data: { type: 'artists', id: 'a1' } },
    tracks: { data: [{ type: 'tracks', id: 't1' }] },
  },
}
const artist = { type: 'artists', id: 'a1', attributes: { name: 'Radiohead' } }

/** A list read answers at once; a single read waits until `release()`, so its placeholder shows. */
function setup({ install = true } = {}) {
  let release = (): void => undefined
  const transport = async (req: TransportRequest): Promise<TransportResponse> => {
    const url = new URL(req.url)
    if (url.pathname !== '/albums') {
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    const included = url.searchParams.get('include') === 'artist' ? [artist] : []
    const body = { data: url.pathname === '/albums' ? [album] : album, included }
    return { status: 200, headers: {}, body: JSON.stringify(body) }
  }
  const client = createClient(descriptor, { baseUrl: BASE, transport })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (install) {
    installNormalization(queryClient, descriptor)
  }
  return { client, queryClient, release: () => release() }
}

/** What the placeholder shows, called as TanStack calls it before the read has data. */
const placeholderOf = (options: { placeholderData: CachedPlaceholder }) =>
  options.placeholderData<Record<string, unknown>>(undefined)

describe('withCachedPlaceholder', () => {
  it('shows a single read from a cached list holding what it selects', async () => {
    const s = setup()
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums', { include: ['artist'] }))
    const observer = new QueryObserver(
      s.queryClient,
      withCachedPlaceholder(
        s.queryClient,
        getQueryOptions(s.client, 'albums', '1', { include: ['artist'] }),
      ),
    )
    const unsubscribe = observer.subscribe(() => undefined)
    const result = observer.getCurrentResult()
    expect(result.isPlaceholderData).toBe(true)
    expect(result.data?.title).toBe('OK Computer')
    expect(result.data?.artist?.name).toBe('Radiohead')
    expect(Object.keys(result.data!)).toEqual(['type', 'id', 'title', 'year', 'artist', 'tracks'])
    s.release()
    await observer.refetch()
    expect(observer.getCurrentResult().isPlaceholderData).toBe(false)
    unsubscribe()
  })

  it('shows nothing when no cached copy hydrates what the read includes', async () => {
    const s = setup()
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums'))
    const options = withCachedPlaceholder(
      s.queryClient,
      getQueryOptions(s.client, 'albums', '1', { include: ['artist'] }),
    )
    expect(placeholderOf(options)).toBeUndefined()
  })

  it('keeps only the fields a sparse read selects', async () => {
    const s = setup()
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums', { include: ['artist'] }))
    const options = withCachedPlaceholder(
      s.queryClient,
      getQueryOptions(s.client, 'albums', '1', { fields: { albums: ['title'] } }),
    )
    expect({ ...(placeholderOf(options) as object) }).toEqual({
      type: 'albums',
      id: '1',
      title: 'OK Computer',
    })
  })

  it('needs the scope normalised', async () => {
    const s = setup({ install: false })
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums'))
    const options = withCachedPlaceholder(s.queryClient, getQueryOptions(s.client, 'albums', '1'))
    expect(placeholderOf(options)).toBeUndefined()
  })

  it('returns the same object until the cached copy changes', async () => {
    const s = setup()
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums'))
    const options = withCachedPlaceholder(s.queryClient, getQueryOptions(s.client, 'albums', '1'))
    const first = placeholderOf(options)
    expect(placeholderOf(options)).toBe(first)
    album.attributes.title = 'Kid A'
    await s.queryClient.fetchQuery(listQueryOptions(s.client, 'albums', { include: ['artist'] }))
    album.attributes.title = 'OK Computer'
    const next = placeholderOf(options)
    expect(next).not.toBe(first)
    expect(next?.title).toBe('Kid A')
  })

  it('leaves the read’s data type to its key and queryFn', () => {
    const s = setup()
    const read = getQueryOptions(s.client, 'albums', '1', { include: ['artist'] })
    const plain = new QueryObserver(s.queryClient, read)
    const cached = new QueryObserver(s.queryClient, withCachedPlaceholder(s.queryClient, read))
    expectTypeOf(cached.getCurrentResult().data).toEqualTypeOf(plain.getCurrentResult().data)
  })
})
