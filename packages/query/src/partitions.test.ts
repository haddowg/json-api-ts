import {
  type ApiDescriptor,
  createClient,
  type PageMeta,
  type TransportRequest,
} from '@haddowg/json-api-client'
import { QueryClient } from '@tanstack/query-core'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { createQueryApi } from './read'

const descriptor = {
  tags: {
    attributes: { label: 'string' },
    relations: {},
    paths: { fetchMany: '/tags' },
    paginator: {
      strategy: 'cursor',
      keys: { after: 'after', before: 'before', size: 'size' },
      partitions: ['label'],
    },
    clientId: 'forbidden',
    filterable: ['label'],
    listFilters: ['label'],
  },
} as const satisfies ApiDescriptor

describe('a partitioned list through the query bindings', () => {
  it('keys the read by its partition and carries $partitions', async () => {
    const requests: TransportRequest[] = []
    const client = createClient(descriptor, {
      baseUrl: 'https://api.example',
      transport: async (req) => {
        requests.push(req)
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: [{ type: 'tags', id: 't1', attributes: { label: 'php' } }],
            meta: {
              partitions: {
                php: { ids: ['t1'], page: { perPage: 10, hasMore: false } },
                go: { ids: [], page: { perPage: 10, hasMore: false } },
              },
            },
          }),
        }
      },
    })
    const api = createQueryApi(client)
    const options = api.tags.list({
      filter: { label: ['php', 'go'] },
      page: { partition: 'label' },
    })
    expect(JSON.stringify(options.queryKey)).toContain('"partition":"label"')
    const tags = await new QueryClient().fetchQuery(options)
    expect(decodeURIComponent(requests[0]!.url)).toContain('page[partition]=label')
    expect(tags.$partitions['php']!.members.map((tag) => tag.label)).toEqual(['php'])
    expect(tags.$partitions['go']!.ids).toEqual([])
    expectTypeOf(tags.$partitions['php']!.page).toEqualTypeOf<PageMeta<'cursor'>>()
    expectTypeOf(tags.$partitions['php']!.members[0]!).toEqualTypeOf(tags[0]!)
  })
})
