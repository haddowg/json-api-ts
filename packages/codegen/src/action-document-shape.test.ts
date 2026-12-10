import { readFileSync } from 'node:fs'
import type { ApiDescriptor, TransportRequest } from '@haddowg/json-api-client'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { createClient as createCatalogClient } from '../test/generated/music-catalog.client.gen'
import { buildDescriptor } from './build-descriptor'
import type { OpenApiDocument } from './openapi'
import { documentPath, type DocumentName } from '../test/documents'

const read = (name: DocumentName): OpenApiDocument =>
  JSON.parse(readFileSync(documentPath(name), 'utf8')) as OpenApiDocument

type Json = Record<string, unknown>

/**
 * Every custom action operation, read straight from the JSON: its `include` enum, whether it takes
 * any `fields[<type>]`, and its `withCount` tokens.
 */
function oracle(doc: OpenApiDocument) {
  const out = new Map<string, { include?: string[]; fields: boolean; withCount?: string[] }>()
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    if (!path.includes('/-actions/')) continue
    for (const [method, op] of Object.entries(item as Record<string, Json>)) {
      const params = ((op['parameters'] as Json[] | undefined) ?? []).filter(
        (p) => p['in'] === 'query',
      )
      const enumOf = (name: string) =>
        (
          (params.find((p) => p['name'] === name)?.['schema'] as Json | undefined)?.['items'] as
            | Json
            | undefined
        )?.['enum'] as string[] | undefined
      const include = enumOf('include')
      const withCount = enumOf('withCount')?.filter((token) => token !== '_self_')
      out.set(`${method.toUpperCase()} ${path}`, {
        ...(include === undefined || include.length === 0 ? {} : { include }),
        fields: params.some((p) => /^fields\[.+\]$/.test(String(p['name']))),
        ...(withCount === undefined || withCount.length === 0 ? {} : { withCount }),
      })
    }
  }
  return out
}

/** What the descriptor records for each action, keyed as {@link oracle} keys it. */
function recorded(descriptor: ApiDescriptor) {
  const out = new Map<string, { include?: string[]; fields: boolean; withCount?: string[] }>()
  for (const spec of Object.values(descriptor)) {
    for (const action of Object.values(spec.actions ?? {})) {
      out.set(`${action.method ?? 'POST'} ${action.path}`, {
        ...(action.includable === undefined ? {} : { include: [...action.includable] }),
        fields: action.sparseFieldsets === true,
        ...(action.countable === undefined ? {} : { withCount: [...action.countable.tokens] }),
      })
    }
  }
  return out
}

describe.each<DocumentName>(['music-catalog.openapi.json', 'contract-witness.json'])(
  'the actions of %s',
  (name) => {
    const doc = read(name)
    const descriptor = buildDescriptor(doc)

    it('record the include paths, fieldsets and withCount each documents', () => {
      const expected = oracle(doc)
      const actual = recorded(descriptor)
      for (const [key, shape] of actual) {
        expect(expected.get(key), key).toEqual(shape)
      }
    })

    it('carry them only on an action answering with a resource document', () => {
      for (const spec of Object.values(descriptor)) {
        for (const action of Object.values(spec.actions ?? {})) {
          if (
            action.includable !== undefined ||
            action.sparseFieldsets === true ||
            action.countable !== undefined
          ) {
            expect(action.output, action.path).toBe('document')
            expect(action.outputType, action.path).toBeDefined()
          }
        }
      }
    })
  },
)

function recording(body: unknown) {
  const requests: TransportRequest[] = []
  const transport = async (req: TransportRequest) => {
    requests.push(req)
    return { status: 200, headers: {}, body: JSON.stringify(body) }
  }
  return { requests, transport }
}

describe('the generated client', () => {
  it('sends an action the include and fields it documents and hydrates what it includes', async () => {
    const { requests, transport } = recording({
      data: {
        type: 'albums',
        id: '1',
        attributes: { title: 'OK Computer' },
        relationships: { tracks: { data: [{ type: 'tracks', id: '10' }] } },
      },
      included: [{ type: 'tracks', id: '10', attributes: { title: 'Airbag' } }],
    })
    const client = createCatalogClient({ baseUrl: 'https://api.example.com', transport })
    const album = await client.albums
      .id('1')
      .actions.reissue(
        { releasedAt: '2026-01-01T00:00:00+00:00' },
        { include: ['tracks'], fields: { albums: ['title', 'tracks'] } },
      )
    expect(decodeURIComponent(requests[0]!.url)).toBe(
      'https://api.example.com/albums/1/-actions/reissue?include=tracks&fields[albums]=title,tracks',
    )
    expectTypeOf(album.tracks[0]!.title).toEqualTypeOf<string>()
    expect(album.tracks[0]!.title).toBe('Airbag')
  })

  it('refuses them on an action with no resource document', async () => {
    const { transport } = recording({ meta: {} })
    const client = createCatalogClient({ baseUrl: 'https://api.example.com', transport })
    // @ts-expect-error -- a meta-only action has no resource document to shape.
    await client.albums.actions.summary({ include: ['tracks'] })
    await client.albums.id('1').actions.reissue(
      { releasedAt: '2026-01-01T00:00:00+00:00' },
      // @ts-expect-error -- `label` is not an album include path.
      { include: ['label'] },
    )
  })
})
