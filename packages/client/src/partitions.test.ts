import { describe, expect, expectTypeOf, it } from 'vitest'
import { createClient } from './client'
import type { ApiDescriptor } from './descriptor'
import type { PageMeta, Partition, PageParams } from './pagination'
import type { Client } from './result-types'
import type { TransportRequest } from './transport'

const resourceMap = {
  contacts: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchMany: '/contacts' },
    paginator: {
      strategy: 'offset',
      keys: { offset: 'skip', limit: 'take' },
      partitions: ['campaign'],
    },
    clientId: 'forbidden',
    filterable: ['campaign', 'status'],
    listFilters: ['campaign'],
  },
} as const satisfies ApiDescriptor

type Map = typeof resourceMap
interface Attrs {
  contacts: { name: string }
}

function client(body: unknown) {
  const requests: TransportRequest[] = []
  const api = createClient(resourceMap, {
    baseUrl: 'https://api.example',
    transport: async (req) => {
      requests.push(req)
      return { status: 200, headers: {}, body: JSON.stringify(body) }
    },
  }) as unknown as Client<Map, Attrs>
  return { api, requests }
}

const contact = (id: string, name: string) => ({ type: 'contacts', id, attributes: { name } })

const partitioned = {
  data: [contact('c9', 'Ada'), contact('c4', 'Grace')],
  meta: {
    partitions: {
      '1': { ids: ['c9', 'c4'], page: { offset: 0, limit: 10, from: 1, to: 2, total: 42 } },
      '3': { ids: ['c4'], page: { offset: 0, limit: 10, from: 1, to: 1, total: 1 } },
      '2': { ids: [], page: { offset: 0, limit: 10, from: 0 } },
    },
  },
  links: { self: 'https://api.example/contacts' },
}

describe('partitioned pages', () => {
  it('sends page[partition] under the strategy’s other keys', async () => {
    const { api, requests } = client(partitioned)
    await api.contacts.list({
      filter: { campaign: ['1', '3', '2'] },
      page: { partition: 'campaign', take: 10 },
    })
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      'https://api.example/contacts?filter[campaign][]=1&filter[campaign][]=3&filter[campaign][]=2&page[partition]=campaign&page[take]=10',
    )
  })

  it('reads each value’s ids, members and page meta, keyed by value', async () => {
    const { api } = client(partitioned)
    const contacts = await api.contacts.list({
      filter: { campaign: ['1', '3', '2'] },
      page: { partition: 'campaign' },
    })
    expect(contacts.map((c) => c.id)).toEqual(['c9', 'c4'])
    // An object orders integer-like keys numerically, whatever order the server sent them in.
    expect(Object.keys(contacts.$partitions)).toEqual(['1', '2', '3'])
    expect(contacts.$partitions['1']!.members.map((c) => c.name)).toEqual(['Ada', 'Grace'])
    expect(contacts.$partitions['3']!.members[0]).toBe(contacts[1])
    expect(contacts.$partitions['2']).toEqual({
      ids: [],
      members: [],
      page: { offset: 0, limit: 10, from: 0 },
    })
    expect(contacts.$partitions['1']!.page.total).toBe(42)
    expect(contacts.$partitions).toBe(contacts.$partitions)
    expect(contacts.$page.meta).toBeUndefined()
    expect(contacts.$page.links).toEqual({})
  })

  it('keeps $partitions out of the enumerable members', async () => {
    const { api } = client(partitioned)
    const contacts = await api.contacts.list({
      filter: { campaign: ['1'] },
      page: { partition: 'campaign' },
    })
    expect(Object.keys(contacts)).toEqual(['0', '1'])
    expect(JSON.parse(JSON.stringify(contacts))).toHaveLength(2)
  })

  it('leaves out an id the page’s data does not carry', async () => {
    const { api } = client({
      data: [contact('c1', 'Ada')],
      meta: { partitions: { '1': { ids: ['c1', 'gone'], page: {} } } },
    })
    const contacts = await api.contacts.list({
      filter: { campaign: ['1'] },
      page: { partition: 'campaign' },
    })
    expect(contacts.$partitions['1']!.ids).toEqual(['c1', 'gone'])
    expect(contacts.$partitions['1']!.members.map((c) => c.id)).toEqual(['c1'])
  })

  it('matches ids to the members of a copy carrying the accessor', async () => {
    const { api } = client(partitioned)
    const contacts = await api.contacts.list({
      filter: { campaign: ['1'] },
      page: { partition: 'campaign' },
    })
    const copy = [contacts[1]!]
    Object.defineProperty(
      copy,
      '$partitions',
      Object.getOwnPropertyDescriptor(contacts, '$partitions')!,
    )
    const partitions = (copy as unknown as { $partitions: typeof contacts.$partitions }).$partitions
    expect(partitions['1']!.ids).toEqual(['c9', 'c4'])
    expect(partitions['1']!.members).toEqual([contacts[1]])
  })

  it('carries no $partitions on a read that does not partition', async () => {
    const { api } = client({ data: [contact('c1', 'Ada')], meta: { page: { offset: 0 } } })
    const contacts = await api.contacts.list()
    expect('$partitions' in contacts).toBe(false)
  })

  it('types the page argument, the filter it needs and each partition', async () => {
    type Params = PageParams<Map['contacts']['paginator']>
    expectTypeOf<{ partition: 'campaign'; take: 10 }>().toMatchTypeOf<Params>()
    expectTypeOf<{ skip: 20 }>().toMatchTypeOf<Params>()
    expectTypeOf<{ partition: 'status' }>().not.toMatchTypeOf<Params>()

    const { api } = client(partitioned)
    const contacts = await api.contacts.list({
      filter: { campaign: ['1'] },
      page: { partition: 'campaign' },
    })
    expectTypeOf(contacts.$partitions['1']!.page).toEqualTypeOf<PageMeta<'offset'>>()
    expectTypeOf(contacts.$partitions['1']!.members[0]!.name).toEqualTypeOf<string>()
    expectTypeOf(contacts.$partitions).toMatchTypeOf<
      Readonly<Record<string, Partition<unknown, PageMeta<'offset'>>>>
    >()

    // @ts-expect-error a partitioned read sends the filter it partitions by
    await api.contacts.list({ page: { partition: 'campaign' } }).catch(() => {})
    const plain = await api.contacts.list({ filter: { status: 'open' } })
    // @ts-expect-error only a partitioned read carries $partitions
    void plain.$partitions
  })
})
