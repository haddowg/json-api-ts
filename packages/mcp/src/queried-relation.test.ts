import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fakeTransport, modelOf, source } from './test-fixtures'
import type { McpCallToolResult } from './types'

/**
 * The codegen's fixture: a document with a queried `MorphToMany`, `targets.options`, whose
 * linkage only its relationship endpoint serves. A target never renders its `data`, nothing can
 * include it, and it has no related endpoint. Its sibling `reachableOptions` keeps its related
 * endpoint, and `users.companies` is an ordinary identified `MorphToMany` over the same types.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/queried-relation.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

const { model } = modelOf(doc)

const toolOf = (name: string) => model.tools.find((entry) => entry.tool.name === name)

const inputOf = (name: string): Record<string, JsonSchema> =>
  (toolOf(name)!.tool.inputSchema as JsonSchema)['properties'] as Record<string, JsonSchema>

describe('a queried MorphToMany in the tool catalogue', () => {
  it('builds every tool, skipping none', () => {
    expect(model.skipped).toEqual([])
  })

  it('gives a target its CRUD tools, the reachableOptions related read and the options linkage read', () => {
    const names = model.tools
      .map((entry) => entry.tool.name)
      .filter((name) => name.startsWith('targets_'))
    expect(new Set(names)).toEqual(
      new Set([
        'targets_create',
        'targets_delete',
        'targets_get',
        'targets_list',
        'targets_options_linkage',
        'targets_reachableOptions_list',
        'targets_update',
      ]),
    )
    expect(model.tools.map((entry) => entry.operation.path)).not.toContain('/targets/{id}/options')
  })

  it('reads a relation with a related endpoint only through it', () => {
    const ids = model.tools.map((entry) => entry.operation.operationId)
    expect(ids).not.toContain('fetchRelationship.targets.reachableOptions')
    expect(ids).not.toContain('fetchRelationship.users.companies')
    expect(model.tools.filter((entry) => entry.operation.kind === 'linkage')).toHaveLength(1)
  })

  it('offers no include on a target read', () => {
    for (const name of ['targets_get', 'targets_list']) {
      expect(inputOf(name)['include'], name).toBeUndefined()
      expect(toolOf(name)!.plan.query?.include, name).toBe(false)
    }
  })

  it("takes the related read's filter, sort and page on reachableOptions", () => {
    const input = inputOf('targets_reachableOptions_list')
    expect(Object.keys(input['filter']!['properties'] as object)).toEqual(['advertiser'])
    expect(input['sort']).toMatchObject({ items: { enum: ['label', '-label'] } })
    expect(input['pageSize']).toBeDefined()
  })

  it('keeps the ordinary MorphToMany on users as a related read and an include', () => {
    expect(toolOf('users_companies_list')).toBeDefined()
    expect(inputOf('users_get')['include']).toMatchObject({ items: { enum: ['companies'] } })
  })

  it('sends no pivot with an options member, whose write pivot takes no member', () => {
    for (const name of ['targets_create', 'targets_update']) {
      const options = inputOf(name)['options']!
      const items = options['items'] as JsonSchema
      expect(Object.keys(items['properties'] as object), name).toEqual(['type', 'id'])
      expect(options['description'], name).not.toContain('membership')
      expect(toolOf(name)!.plan.write!.fields['options']!.relation, name).not.toHaveProperty(
        'pivot',
      )
    }
  })

  it('describes a relation as possibly included only where an include path names it', () => {
    const defsOf = (name: string) =>
      (toolOf(name)!.tool.outputSchema as JsonSchema)['$defs'] as Record<string, JsonSchema>
    const relation = (name: string, type: string, rel: string) =>
      (defsOf(name)[type]!['properties'] as Record<string, JsonSchema>)[rel]!['description']
    for (const name of ['targets_get', 'targets_list']) {
      expect(relation(name, 'targets', 'reachableOptions'), name).toBe(
        'The related agencies or advertisers or publishers resources: type and id. It may be absent.',
      )
    }
    expect(relation('users_get', 'users', 'companies')).toBe(
      'The related agencies or advertisers or publishers resources: type and id, or the resources themselves when included. It may be absent unless the read includes it.',
    )
  })
})

const json = (result: McpCallToolResult): unknown =>
  JSON.parse((result.content[0] as { text: string }).text)

const linkageDocument = {
  data: [
    { type: 'agencies', id: '1', meta: { pivot: { label: 'Main' } } },
    { type: 'publishers', id: '9', meta: { pivot: { label: null }, rank: 2 } },
  ],
  links: {
    self: 'https://example.test/targets/5/relationships/options',
    next: 'https://example.test/targets/5/relationships/options?page%5Bnumber%5D=2&page%5Bsize%5D=2',
  },
  meta: { total: 3, page: { currentPage: 1, perPage: 2, total: 3 } },
}

/** A copy of the fixture, changed by `edit` before the model is built. */
function edited(edit: (doc: OpenApiDocument) => void): OpenApiDocument {
  const copy = structuredClone(doc)
  edit(copy)
  return copy
}

describe('the linkage read of a relation with no related endpoint', () => {
  const linkage = toolOf('targets_options_linkage')!

  it('is a read-only tool over the relationship endpoint', () => {
    expect(linkage.operation).toMatchObject({
      operationId: 'fetchRelationship.targets.options',
      kind: 'linkage',
      type: 'targets',
      relation: 'options',
      method: 'GET',
      path: '/targets/{id}/relationships/options',
    })
    expect(linkage.tool.annotations).toEqual({ readOnlyHint: true })
    expect(linkage.tool.title).toBe('Fetch the options relationship of a target')
    expect(linkage.result).toBe('collection')
  })

  it("takes the parent id and the endpoint's filters, sort, page size, page link and count", () => {
    const input = inputOf('targets_options_linkage')
    expect(Object.keys(input).sort()).toEqual(
      ['filter', 'id', 'pageLink', 'pageSize', 'sort', 'withCount'].sort(),
    )
    expect(Object.keys(input['filter']!['properties'] as object).sort()).toEqual([
      'advertiser',
      'search',
    ])
    expect(input['sort']).toMatchObject({ items: { enum: ['label', '-label'] } })
    expect(linkage.plan.query).toMatchObject({ paginated: true, sort: true, include: false })
  })

  it('outputs each member as type and id with its pivot', () => {
    const output = linkage.tool.outputSchema as JsonSchema
    const props = output['properties'] as Record<string, JsonSchema>
    expect(output['required']).toEqual(['data', 'links'])
    const item = props['data']!['items'] as JsonSchema
    expect(item['required']).toEqual(['type', 'id', 'pivot'])
    const members = item['properties'] as Record<string, JsonSchema>
    expect(members['type']).toEqual({
      type: 'string',
      enum: ['agencies', 'advertisers', 'publishers'],
    })
    expect(members['pivot']).toMatchObject({
      type: 'object',
      properties: { label: { type: ['string', 'null'] } },
      required: ['label'],
    })
    expect(props['links']).toBeDefined()
  })

  it('sends the query and returns the identifiers, their pivots, the links and the meta', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: linkageDocument }))
    const mcp = createJsonApiMcp({ model, transport })
    const tools = await mcp.forRequest({ context: undefined })
    const result = await tools.callTool('targets_options_linkage', {
      id: '5',
      filter: { search: 'ma', advertiser: null },
      sort: ['-label'],
      pageSize: 2,
      withCount: true,
      pageLink: null,
    })
    expect(result.isError).toBeUndefined()
    const url = new URL(requests[0]!.url)
    expect(url.pathname).toBe('/targets/5/relationships/options')
    expect(url.searchParams.get('filter[search]')).toBe('ma')
    expect(url.searchParams.has('filter[advertiser]')).toBe(false)
    expect(url.searchParams.get('sort')).toBe('-label')
    expect(url.searchParams.get('page[size]')).toBe('2')
    expect(url.searchParams.get('withCount')).toBe('_self_')
    expect(String(requests[0]!.headers['Accept'] ?? requests[0]!.headers['accept'])).toContain(
      'countable',
    )
    const expected = {
      data: [
        { type: 'agencies', id: '1', pivot: { label: 'Main' } },
        { type: 'publishers', id: '9', pivot: { label: null }, meta: { rank: 2 } },
      ],
      links: { next: linkageDocument.links.next },
      meta: linkageDocument.meta,
    }
    expect(result.structuredContent).toEqual(expected)
    expect(json(result)).toEqual(expected)
  })

  it('follows a page link back to the relationship endpoint', async () => {
    const { transport, requests } = fakeTransport(() => ({
      json: { data: [{ type: 'advertisers', id: '3', meta: { pivot: { label: 'Last' } } }] },
    }))
    const mcp = createJsonApiMcp({ model, transport })
    const tools = await mcp.forRequest({ context: undefined })
    const result = await tools.callTool('targets_options_linkage', {
      id: '5',
      pageLink: linkageDocument.links.next,
    })
    expect(requests[0]!.url).toBe(linkageDocument.links.next)
    expect(result.structuredContent).toEqual({
      data: [{ type: 'advertisers', id: '3', pivot: { label: 'Last' } }],
      links: {},
    })
    const elsewhere = await tools.callTool('targets_options_linkage', {
      id: '5',
      pageLink: 'https://example.test/targets/5/reachableOptions',
    })
    expect(elsewhere.isError).toBe(true)
    expect(requests).toHaveLength(1)
  })

  it('takes an x-mcp rename, and is left out by x-mcp false', () => {
    const renamed = modelOf(
      edited((copy) => {
        copy.paths!['/targets/{id}/relationships/options']!.get!['x-mcp'] = {
          name: 'target_options',
        }
      }),
    ).model
    const names = renamed.tools.map((entry) => entry.tool.name)
    expect(names).toContain('target_options')
    expect(names).not.toContain('targets_options_linkage')

    const hidden = modelOf(
      edited((copy) => {
        copy.paths!['/targets/{id}/relationships/options']!.get!['x-mcp'] = false
      }),
    ).model
    expect(hidden.tools.map((entry) => entry.tool.name)).not.toContain('targets_options_linkage')
    expect(hidden.skipped).toEqual([
      { operationId: 'fetchRelationship.targets.options', reason: 'excluded by x-mcp' },
    ])
  })

  it('needs the scopes its operation lists', async () => {
    const secured = edited((copy) => {
      copy.components!.securitySchemes = {
        oauth2: {
          type: 'oauth2',
          flows: {
            clientCredentials: {
              tokenUrl: 'https://example.test/token',
              scopes: { 'targets:read': 'Read targets' },
            },
          },
        },
      }
      copy.paths!['/targets/{id}/relationships/options']!.get!.security = [
        { oauth2: ['targets:read'] },
      ]
    })
    const mcp = createJsonApiMcp(modelOf(secured))
    const op = mcp.operations.find((entry) => entry.toolName === 'targets_options_linkage')!
    expect(op.scopes).toEqual(['targets:read'])
    const without = await mcp.forRequest({ grantedScopes: [], context: undefined })
    expect(without.tools.map((tool) => tool.name)).not.toContain('targets_options_linkage')
    const granted = await mcp.forRequest({ grantedScopes: ['targets:read'], context: undefined })
    expect(granted.tools.map((tool) => tool.name)).toContain('targets_options_linkage')
  })

  it('reads a to-one as one identifier or null', async () => {
    const { document } = source('music-catalog')
    const copy = structuredClone(document) as OpenApiDocument
    delete copy.paths!['/albums/{id}/artist']
    const built = modelOf(copy).model
    const names = built.tools.map((entry) => entry.tool.name)
    expect(names).toContain('albums_artist_linkage')
    expect(names).not.toContain('albums_artist_get')
    expect(names).not.toContain('albums_tracks_linkage')
    const entry = built.tools.find((t) => t.tool.name === 'albums_artist_linkage')!
    expect(entry.result).toBe('item')
    const data = (entry.tool.outputSchema!['properties'] as Record<string, JsonSchema>)['data']!
    expect(data['anyOf']).toEqual([
      expect.objectContaining({ required: ['type', 'id'] }),
      { type: 'null' },
    ])

    const { transport } = fakeTransport(() => ({
      json: { data: { type: 'artists', id: '7' }, meta: { cached: true } },
    }))
    const tools = await createJsonApiMcp({ model: built, transport }).forRequest({
      context: undefined,
    })
    const result = await tools.callTool('albums_artist_linkage', { id: '1' })
    expect(result.structuredContent).toEqual({
      data: { type: 'artists', id: '7' },
      meta: { cached: true },
    })
  })
})

describe('a relation its resource never renders', () => {
  const OPTIONS = '/targets/{id}/relationships/options'
  const REACHABLE = '/targets/{id}/relationships/reachableOptions'
  const REACHABLE_RELATED = '/targets/{id}/reachableOptions'
  const USUAL = /^The related agencies or advertisers or publishers resources: type and id\./

  /** The fixture with `x-mcp` set on the GET of each path given. */
  const marked = (marks: Record<string, unknown>) => {
    const copy = structuredClone(doc)
    for (const [path, value] of Object.entries(marks)) {
      copy.paths![path]!.get!['x-mcp'] = value
    }
    return modelOf(copy).model
  }
  const relationOf = (built: typeof model, tool: string, rel: string) => {
    const defs = (
      built.tools.find((entry) => entry.tool.name === tool)!.tool.outputSchema as JsonSchema
    )['$defs'] as Record<string, JsonSchema>
    return (defs['targets']!['properties'] as Record<string, JsonSchema>)[rel]!
  }
  const names = (built: typeof model) => built.tools.map((entry) => entry.tool.name)

  it('gets no pointer from a document that does not mark it', () => {
    expect(relationOf(model, 'targets_get', 'options')['description']).toMatch(USUAL)
  })

  it('points a parent read to the linkage tool, where the relationship read is marked', () => {
    const built = marked({ [OPTIONS]: { parentLinkage: false } })
    for (const tool of ['targets_get', 'targets_list', 'targets_create', 'targets_update']) {
      const options = relationOf(built, tool, 'options')
      expect(options['description'], tool).toBe(
        'Not rendered here. Read it with the `targets_options_linkage` tool.',
      )
      expect(options['type'], tool).toBe('array')
    }
    expect(names(built)).toContain('targets_options_linkage')
    expect(relationOf(built, 'targets_get', 'reachableOptions')['description']).toMatch(USUAL)
  })

  it('names the tool x-mcp renames, and points nowhere when x-mcp hides it', () => {
    const renamed = marked({ [OPTIONS]: { parentLinkage: false, name: 'target_options' } })
    expect(relationOf(renamed, 'targets_get', 'options')['description']).toBe(
      'Not rendered here. Read it with the `target_options` tool.',
    )
    expect(
      relationOf(marked({ [OPTIONS]: false }), 'targets_get', 'options')['description'],
    ).toMatch(USUAL)
  })

  it('gives no pointer where the author sets parentLinkage true', () => {
    const built = marked({ [OPTIONS]: { parentLinkage: true } })
    expect(relationOf(built, 'targets_get', 'options')['description']).toMatch(USUAL)
    expect(names(built)).toContain('targets_options_linkage')
  })

  it('points to the related list tool of a relation with a related endpoint', () => {
    for (const marks of [
      { [REACHABLE_RELATED]: { parentLinkage: false } },
      { [REACHABLE]: { parentLinkage: false } },
    ]) {
      const built = marked(marks)
      expect(relationOf(built, 'targets_get', 'reachableOptions')['description']).toBe(
        'Not rendered here. Read it with the `targets_reachableOptions_list` tool.',
      )
      expect(names(built)).not.toContain('targets_reachableOptions_linkage')
    }
    const renamed = marked({
      [REACHABLE]: { parentLinkage: false },
      [REACHABLE_RELATED]: { name: 'target_reach' },
    })
    expect(relationOf(renamed, 'targets_get', 'reachableOptions')['description']).toBe(
      'Not rendered here. Read it with the `target_reach` tool.',
    )
    const hidden = marked({ [REACHABLE]: { parentLinkage: false }, [REACHABLE_RELATED]: false })
    expect(relationOf(hidden, 'targets_get', 'reachableOptions')['description']).toMatch(USUAL)
  })

  it('still ignores the rest of x-mcp on a relationship read that is not a tool', () => {
    const built = marked({ [REACHABLE]: { parentLinkage: false, name: 42, title: 'ignored' } })
    expect(names(built)).not.toContain('targets_reachableOptions_linkage')
    expect(built.skipped).toEqual([])
    expect(relationOf(built, 'targets_get', 'reachableOptions')['description']).toBe(
      'Not rendered here. Read it with the `targets_reachableOptions_list` tool.',
    )
  })
})

/**
 * The pinned contract witness marks its queried `MorphToMany`, `articles.citations`, with `x-mcp`
 * `parentLinkage: false` on its relationship read.
 */
describe('a queried MorphToMany in the pinned witness', () => {
  const witness = modelOf(source('contract-witness').document).model
  const names = witness.tools.map((entry) => entry.tool.name)
  const citationsOf = (tool: string) => {
    const defs = (
      witness.tools.find((entry) => entry.tool.name === tool)!.tool.outputSchema as JsonSchema
    )['$defs'] as Record<string, JsonSchema>
    return (defs['articles']!['properties'] as Record<string, JsonSchema>)['citations']!
  }

  it('reads citations through a linkage tool, with no related list', () => {
    expect(names).toContain('articles_citations_linkage')
    expect(names).not.toContain('articles_citations_list')
  })

  it('points articles_get and articles_list at the linkage tool', () => {
    for (const tool of ['articles_get', 'articles_list']) {
      expect(citationsOf(tool)['description'], tool).toBe(
        'Not rendered here. Read it with the `articles_citations_linkage` tool.',
      )
    }
  })
})
