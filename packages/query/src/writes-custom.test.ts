import {
  type ApiDescriptor,
  createClient,
  type MockData,
  mockResource,
  type TransportRequest,
  type TransportResponse,
} from '@haddowg/json-api-client'
import { QueryClient, QueryObserver, skipToken } from '@tanstack/query-core'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { installNormalization } from './install'
import { resourceKey } from './keys'
import { createMutationApi, jsonApiMutationOptions, runMutation } from './mutate'
import { JsonApiMutationCache } from './mutation-cache'
import { createQueryApi } from './read'
import { createJsonApiTesting } from './testing'

const BASE = 'https://music.example'

const descriptor = {
  albums: {
    attributes: { title: 'string' },
    relations: {
      tracks: {
        cardinality: 'many',
        types: ['tracks'],
        pivot: false,
        mutations: { add: true, remove: true, replace: true },
      },
    },
    paths: {
      fetchMany: '/albums',
      fetchOne: '/albums/{id}',
      fetchRelated: '/albums/{id}/{rel}',
      fetchRelationship: '/albums/{id}/relationships/{rel}',
      create: '/albums',
      update: '/albums/{id}',
      delete: '/albums/{id}',
    },
    paginator: 'page',
    largestPage: { size: 50 },
    clientId: 'forbidden',
    actions: {
      restore: {
        scope: 'resource',
        path: '/albums/{id}/-actions/restore',
        input: 'none',
        output: 'document',
        outputType: 'albums',
        outputCardinality: 'one',
      },
      reissue: {
        scope: 'resource',
        path: '/albums/{id}/-actions/reissue',
        input: 'document',
        output: 'document',
        inputType: 'albums',
        outputType: 'albums',
        outputCardinality: 'one',
      },
      hide: {
        scope: 'resource',
        path: '/albums/{id}/-actions/hide',
        input: 'none',
        output: 'none',
      },
      inspect: {
        scope: 'resource',
        path: '/albums/{id}/-actions/inspect',
        input: 'none',
        output: 'none',
        readOnly: true,
      },
      archive: {
        scope: 'collection',
        path: '/albums/-actions/archive',
        input: 'none',
        output: 'none',
        filterable: ['label'],
      },
    },
  },
  tracks: {
    attributes: { title: 'string' },
    relations: {},
    paths: {
      fetchMany: '/tracks',
      fetchOne: '/tracks/{id}',
      create: '/tracks',
      update: '/tracks/{id}',
      delete: '/tracks/{id}',
    },
    paginator: 'none',
    clientId: 'forbidden',
  },
  accounts: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/me', update: '/me' },
    paginator: 'none',
    clientId: 'forbidden',
    singleton: true,
  },
} as const satisfies ApiDescriptor

interface Attributes {
  albums: { title: string }
  tracks: { title: string }
  accounts: { name: string }
}
interface WriteAttributes {
  albums: { create: { title: string }; update: { title?: string } }
  tracks: { create: { title: string }; update: { title?: string } }
  accounts: { update: { name?: string } }
}

const album = (id: string, title: string) => ({ type: 'albums', id, attributes: { title } })
const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

function setup(route: (req: TransportRequest, path: string) => unknown) {
  const requests: string[] = []
  const bodies: unknown[] = []
  const transport = async (req: TransportRequest): Promise<TransportResponse> => {
    const path = decodeURIComponent(req.url.replace(BASE, ''))
    requests.push(`${req.method} ${path}`)
    bodies.push(
      req.body === undefined || req.body === null ? undefined : JSON.parse(String(req.body)),
    )
    const answer = route(req, path)
    return answer === undefined
      ? { status: 204, headers: {}, body: '' }
      : { status: 200, headers: {}, body: JSON.stringify(answer) }
  }
  const client = createClient<typeof descriptor, Attributes, WriteAttributes>(descriptor, {
    baseUrl: BASE,
    transport,
    atomic: { path: '/operations' },
  })
  const queryClient = new QueryClient({
    mutationCache: new JsonApiMutationCache(),
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  installNormalization(queryClient, descriptor)
  const show = async (options: { queryKey: readonly unknown[] }) => {
    const observer = new QueryObserver(queryClient, options as never)
    stops.push(observer.subscribe(() => {}))
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true))
    return () => observer.getCurrentResult().data as never
  }
  return {
    client,
    queryClient,
    requests,
    bodies,
    show,
    reads: createQueryApi(client),
    writes: createMutationApi(queryClient, client, descriptor),
  }
}

describe('writes.atomic', () => {
  const batch = (path: string) =>
    path === '/operations'
      ? { 'atomic:results': [{ data: album('2', 'Kid A') }, {}] }
      : path === '/albums'
        ? { data: [album('1', 'OK Computer')] }
        : { data: [] }

  it('reads again the lists and relations its operations touch, and no others', async () => {
    const t = setup((_req, path) => batch(path))
    await t.show(t.reads.albums.list())
    await t.show(t.reads.albums.related('1', 'tracks'))
    await t.show(t.reads.tracks.list())
    t.requests.length = 0

    const add = t.writes.atomic((tx, input: { title: string }) => {
      const made = tx.create({ type: 'albums', title: input.title })
      tx.rel({ type: 'albums', id: '1' }, 'tracks').add([{ type: 'tracks', id: 't1' }])
      return [made]
    })
    const [made] = await runMutation(t.queryClient, add, { title: 'Kid A' })

    expect(made.data.title).toBe('Kid A')
    expectTypeOf(made.data.title).toEqualTypeOf<string>()
    expect(t.requests).toEqual(['POST /operations', 'GET /albums', 'GET /albums/1/tracks'])
  })

  it('drops the reads of a resource it deletes, rather than refetch them into a 404', async () => {
    const t = setup((_req, path) =>
      path === '/operations'
        ? { 'atomic:results': [{}] }
        : path === '/albums'
          ? { data: [] }
          : { data: album('1', 'x') },
    )
    await t.queryClient.fetchQuery(t.reads.albums.get('1'))
    await t.show(t.reads.albums.list())
    t.requests.length = 0

    await runMutation(
      t.queryClient,
      t.writes.atomic((tx) => {
        tx.delete({ type: 'albums', id: '1' })
      }),
    )

    expect(t.queryClient.getQueryState(t.reads.albums.get('1').queryKey)).toBeUndefined()
    expect(t.requests).toEqual(['POST /operations', 'GET /albums'])
  })

  it('leaves out a relationship operation on a resource the batch itself creates', async () => {
    const t = setup((_req, path) => batch(path))
    await t.show(t.reads.albums.related('1', 'tracks'))
    t.requests.length = 0

    await runMutation(
      t.queryClient,
      t.writes.atomic((tx) => {
        const made = tx.create({ type: 'albums', title: 'Kid A' })
        tx.rel(made, 'tracks').add([{ type: 'tracks', id: 't1' }])
      }),
    )

    expect(t.requests).toEqual(['POST /operations'])
  })
})

describe('writes.<type>.actions', () => {
  /** A server whose actions give `answer`, which its reads then agree with. */
  const albums = (answer: { data: ReturnType<typeof album> } | undefined) => {
    let stored = album('1', 'x')
    return setup((req, path) => {
      if (req.method === 'POST') {
        stored = answer?.data ?? stored
        return answer
      }
      return { data: path.startsWith('/albums/1') ? stored : [stored] }
    })
  }

  it('patches what the action answers with, and reads its type’s lists again by default', async () => {
    const t = albums({ data: album('1', 'Restored') })
    const one = await t.show(t.reads.albums.get('1'))
    await t.show(t.reads.albums.list())
    await t.show(t.reads.tracks.list())
    t.requests.length = 0
    const restore = t.writes.albums.id('1').actions.restore()

    const restored = await runMutation(t.queryClient, restore)

    expectTypeOf(restored.title).toEqualTypeOf<string>()
    expect(restored.title).toBe('Restored')
    expect((one() as { title: string }).title).toBe('Restored')
    expect(t.requests).toEqual(['POST /albums/1/-actions/restore', 'GET /albums'])
    expect(restore.mutationKey).toEqual(['albums', 'action', '1', 'restore'])
  })

  it('reads the resource again too when the answer isn’t it', async () => {
    const t = albums(undefined)
    await t.show(t.reads.albums.get('1'))
    t.requests.length = 0

    await runMutation(t.queryClient, t.writes.albums.id('1').actions.hide())

    expect(t.requests).toEqual(['POST /albums/1/-actions/hide', 'GET /albums/1'])
  })

  it('invalidates exactly what it is given, and nothing for false or a read-only action', async () => {
    const t = albums(undefined)
    await t.show(t.reads.albums.list())
    await t.show(t.reads.albums.get('1'))
    await t.show(t.reads.tracks.list())
    const sends = async (options: object) => {
      t.requests.length = 0
      await runMutation(t.queryClient, options as ReturnType<typeof one.hide>)
      return t.requests.slice(1)
    }
    const one = t.writes.albums.id('1').actions

    expect(await sends(one.hide({ invalidates: ['tracks'] }))).toEqual(['GET /tracks'])
    expect(await sends(one.hide({ invalidates: [resourceKey('albums', '1')] }))).toEqual([
      'GET /albums/1',
    ])
    expect(await sends(one.hide({ invalidates: () => ['tracks', 'albums'] }))).toEqual([
      'GET /albums',
      'GET /tracks',
    ])
    expect(await sends(one.hide({ invalidates: false }))).toEqual([])
    expect(await sends(one.inspect())).toEqual([])
    expect(await sends(one.inspect({ invalidates: ['tracks'] }))).toEqual(['GET /tracks'])
  })

  it('takes the action’s body as its variables, and the call’s options beside `invalidates`', async () => {
    const t = albums({ data: album('1', 'Again') })

    await runMutation(t.queryClient, t.writes.albums.id('1').actions.reissue(), { title: 'Again' })
    expect(t.bodies[0]).toMatchObject({ data: { attributes: { title: 'Again' } } })

    await runMutation(
      t.queryClient,
      t.writes.albums.actions.archive({ filter: { label: 'XL' }, invalidates: false }),
    )
    expect(t.requests[1]).toBe('POST /albums/-actions/archive?filter[label]=XL')

    // Types only.
    const types = () => {
      const { actions } = t.writes.albums.id('1')
      // @ts-expect-error -- reissue takes a body.
      void runMutation(t.queryClient, actions.reissue())
      // @ts-expect-error -- restore is a resource's action, not the type's.
      t.writes.albums.actions.restore()
      // @ts-expect-error -- no such type.
      actions.restore({ invalidates: ['almubs'] })
      // @ts-expect-error -- no such filter.
      t.writes.albums.actions.archive({ filter: { lable: 'XL' } })
    }
    expect(types).toBeTypeOf('function')
  })

  it('keeps two scopes’ caches apart', async () => {
    const t = albums(undefined)
    const scoped = { scope: 'admin' }
    installNormalization(t.queryClient, descriptor, scoped)
    await t.show(t.reads.albums.list())
    await t.show(createQueryApi(t.client, scoped).albums.list())
    t.requests.length = 0

    const writes = createMutationApi(t.queryClient, t.client, descriptor, scoped)
    await runMutation(t.queryClient, writes.albums.id('1').actions.hide())

    expect(t.requests).toEqual(['POST /albums/1/-actions/hide', 'GET /albums'])
  })
})

describe('jsonApiMutationOptions', () => {
  it('takes type names in `invalidates` too, and invalidates nothing by default', async () => {
    const t = setup(() => ({ data: [] }))
    await t.show(t.reads.albums.list())
    t.requests.length = 0
    const mutationFn = async () => undefined

    await runMutation(t.queryClient, jsonApiMutationOptions<undefined, void>({ mutationFn }))
    expect(t.requests).toEqual([])
    await runMutation(
      t.queryClient,
      jsonApiMutationOptions<undefined, void>({ mutationFn, invalidates: ['albums'] }),
    )
    expect(t.requests).toEqual(['GET /albums'])
  })
})

describe('reads.all', () => {
  const FIRST = '/albums?page[size]=50'
  const NEXT = '/albums?page[number]=2&page[size]=50'
  const pages = (path: string) =>
    path.includes('page[number]=2')
      ? { data: [album('2', 'Kid A')] }
      : { data: [album('1', 'OK Computer')], links: { next: BASE + NEXT } }

  it('reads every page, the largest served, into one array writes keep up to date', async () => {
    const t = setup((req, path) =>
      req.method === 'PATCH'
        ? { data: album('2', 'Amnesiac') }
        : req.method === 'DELETE'
          ? undefined
          : pages(path),
    )
    const all = t.reads.albums.all()
    const shown = await t.show(all)
    const titles = () => (shown() as { title: string }[]).map((a) => a.title)
    expect(titles()).toEqual(['OK Computer', 'Kid A'])
    expect(t.requests).toEqual([`GET ${FIRST}`, `GET ${NEXT}`])
    expect(all.queryKey).toEqual(['albums', 'fetchMany', '$all'])
    expectTypeOf(t.queryClient.getQueryData(all.queryKey)![0]!.title).toEqualTypeOf<string>()

    t.requests.length = 0
    await runMutation(t.queryClient, t.writes.albums.id('2').update(), { title: 'Amnesiac' })
    expect(titles()).toEqual(['OK Computer', 'Amnesiac'])
    expect(t.requests).toEqual(['PATCH /albums/2'])

    await runMutation(t.queryClient, t.writes.albums.id('9').delete())
    expect(t.requests.slice(2)).toEqual([`GET ${FIRST}`, `GET ${NEXT}`])
  })

  it('places an optimistic create, and rolls it back', async () => {
    const t = setup((req, path) => {
      if (req.method === 'POST') {
        throw new Error('offline')
      }
      return pages(path)
    })
    const shown = await t.show(t.reads.albums.all())
    const seen: string[][] = []
    const stop = t.queryClient.getQueryCache().subscribe(() => {
      seen.push((shown() as { title: string }[]).map((a) => a.title))
    })
    await expect(
      runMutation(t.queryClient, t.writes.albums.create({ optimistic: { into: () => 'end' } }), {
        title: 'Amnesiac',
      }),
    ).rejects.toThrow('offline')
    stop()

    expect(seen).toContainEqual(['OK Computer', 'Kid A', 'Amnesiac'])
    expect((shown() as { title: string }[]).map((a) => a.title)).toEqual(['OK Computer', 'Kid A'])
  })

  it('keeps a size it is given', async () => {
    const t = setup((_req, path) => pages(path))
    await t.queryClient.fetchQuery(t.reads.albums.all({ page: { size: 5 } }))
    expect(t.requests[0]).toBe('GET /albums?page[size]=5')
  })

  it('fails past maxPages, and not on a collection that fits it exactly', async () => {
    const t = setup((_req, path) => pages(path))
    await expect(t.queryClient.fetchQuery(t.reads.albums.all({}, { maxPages: 1 }))).rejects.toThrow(
      'albums has more than the 1 page maxPages allows',
    )
    expect(t.requests).toHaveLength(1)
    t.queryClient.clear()
    expect(await t.queryClient.fetchQuery(t.reads.albums.all({}, { maxPages: 2 }))).toHaveLength(2)
  })

  it('shows an empty collection as empty, without reading it twice', async () => {
    const t = setup(() => ({ data: [] }))
    expect((await t.show(t.reads.albums.all()))()).toEqual([])
    expect(t.requests).toHaveLength(1)
  })

  it('skips with skipToken, and is absent where nothing paginates', () => {
    const t = setup(() => undefined)
    expect(t.reads.albums.all(skipToken).queryFn).toBe(skipToken)
    expect(t.reads.albums.relatedAll('1', 'tracks' as never).queryKey).toEqual([
      'albums',
      'fetchRelated',
      '1',
      'tracks',
      '$all',
    ])
    // @ts-expect-error -- tracks don't paginate, so `list` has them all.
    expect(t.reads.tracks.all).toBeTypeOf('function')
  })
})

describe('reads.compose', () => {
  const answer = (path: string) =>
    path === '/operations'
      ? { 'atomic:results': [{ data: album('1', 'New') }] }
      : path === '/albums'
        ? { data: [album('1', 'New')] }
        : path.startsWith('/tracks')
          ? { data: { type: 'tracks', id: 't1', attributes: { title: 'x' } } }
          : { data: album('1', 'New') }

  it('gives its function the client and params, and types its result', async () => {
    const t = setup((_req, path) => answer(path))
    const titles = t.reads.compose('titles', {
      params: { prefix: '> ' },
      invalidatedBy: ['albums'],
      queryFn: async ({ client, params, signal }) =>
        (await client.albums.list({ signal })).map((a) => params.prefix + a.title),
    })
    const data = await t.queryClient.fetchQuery(titles)
    expectTypeOf(data).toEqualTypeOf<string[]>()
    expect(data).toEqual(['> New'])
    expect(titles.queryKey).toEqual([
      '$composed',
      { types: ['albums'] },
      'titles',
      { params: { prefix: '> ' } },
    ])
    // Types only.
    const types = () =>
      // @ts-expect-error -- no such type.
      t.reads.compose('x', { invalidatedBy: ['almubs'], queryFn: async () => 1 })
    expect(types).toBeTypeOf('function')
  })

  it('reads again after every kind of write to a type it names, and no other', async () => {
    const t = setup((_req, path) => answer(path))
    let runs = 0
    const count = await t.show(
      t.reads.compose('count', { invalidatedBy: ['albums'], queryFn: async () => ++runs }),
    )
    const { queryClient, writes } = t

    await runMutation(queryClient, writes.albums.id('1').update(), { title: 'New' })
    expect(count()).toBe(2)
    await runMutation(
      queryClient,
      writes.atomic((tx) => {
        tx.update({ type: 'albums', id: '1', title: 'New' })
      }),
    )
    expect(count()).toBe(3)
    await runMutation(queryClient, writes.albums.id('1').actions.restore())
    expect(count()).toBe(4)

    await runMutation(queryClient, writes.tracks.create(), { title: 'x' })
    await runMutation(queryClient, writes.albums.id('1').actions.restore({ invalidates: false }))
    expect(count()).toBe(4)
  })

  it('skips with skipToken for its params', () => {
    const t = setup(() => undefined)
    const id = undefined as string | undefined
    const skipped = t.reads.compose('n', {
      params: id ?? skipToken,
      invalidatedBy: ['albums'],
      queryFn: async ({ params }) => params.length,
    })
    expect(skipped.queryFn).toBe(skipToken)
  })

  it('reports two functions sharing a name and types, and not one composed again', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { reads } = setup(() => undefined)
    const one = (invalidatedBy: ('albums' | 'tracks')[]) =>
      reads.compose('n', { invalidatedBy, queryFn: async () => 1 })
    one(['albums'])
    one(['albums'])
    reads.compose('n', { invalidatedBy: ['tracks'], queryFn: async () => 2 })
    expect(error).not.toHaveBeenCalled()

    reads.compose('n', { invalidatedBy: ['albums'], queryFn: async () => 2 })
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('two different reads are composed as "n" from albums'),
    )
    error.mockRestore()
  })
})

describe('createJsonApiTesting', () => {
  it('reads and writes over a fake with only the methods the test calls', async () => {
    const get = vi
      .fn()
      .mockResolvedValue(
        mockResource(descriptor, { type: 'albums', id: '1', title: 'a' } as MockData),
      )
    const me = vi
      .fn()
      .mockResolvedValue(
        mockResource(descriptor, { type: 'accounts', id: '7', name: 'Thom' } as MockData),
      )
    const update = vi
      .fn()
      .mockResolvedValue(
        mockResource(descriptor, { type: 'albums', id: '1', title: 'b' } as MockData),
      )
    const api = createJsonApiTesting(descriptor, {
      albums: { get, id: () => ({ update }) },
      accounts: { get: me },
    })

    // Neither accessor says which is the singleton; the descriptor does.
    await api.queryClient.fetchQuery(api.reads.albums.get('1'))
    expect(get).toHaveBeenLastCalledWith('1', expect.anything())
    await api.queryClient.fetchQuery(api.reads.accounts.get())
    expect(me).toHaveBeenLastCalledWith({ signal: expect.anything() })

    await runMutation(api.queryClient, api.writes.albums.id('1').update(), { title: 'b' })
    expect(update.mock.calls).toEqual([[{ title: 'b' }]])
    expect(api.queryClient.getQueryData(api.reads.albums.get('1').queryKey)).toMatchObject({
      title: 'b',
    })
  })

  it('types its factories by a client type it is given', () => {
    const { client } = setup(() => undefined)
    const api = createJsonApiTesting<typeof client>(descriptor)
    const { queryKey } = api.reads.albums.get('1')
    const title = () => api.queryClient.getQueryData(queryKey)!.title
    expectTypeOf(title).returns.toEqualTypeOf<string>()
    // @ts-expect-error -- no such action.
    expect(api.writes.albums.id('1').actions.burn).toBeUndefined()
  })
})
