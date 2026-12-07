import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { documentPath, fakeTransport, modelOf } from './test-fixtures'

/**
 * Core's contract witness from the pull request that adds partitioned pages, built by applying
 * the codegen fixture's recorded changes to the pinned witness. Read the pinned witness instead
 * once a core release carries it.
 */
function partitionedPagesWitness(): OpenApiDocument {
  const doc = JSON.parse(readFileSync(documentPath('contract-witness'), 'utf8')) as Record<
    string,
    unknown
  >
  const changes = JSON.parse(
    readFileSync(
      new URL('../../codegen/test/fixtures/contract-witness-51.graft.json', import.meta.url),
      'utf8',
    ),
  ) as { path: string[]; value: unknown }[]
  for (const { path, value } of changes) {
    let node = doc
    for (const key of path.slice(0, -1)) {
      node = node[key] as Record<string, unknown>
    }
    node[path.at(-1)!] = value
  }
  return doc as OpenApiDocument
}

const doc = partitionedPagesWitness()
const { model } = modelOf(doc)

const entry = (name: string) => model.tools.find((tool) => tool.tool.name === name)!
const inputOf = (name: string) =>
  (entry(name).tool.inputSchema as unknown as { properties: Record<string, JsonSchema> }).properties
const metaOf = (name: string) =>
  (entry(name).tool.outputSchema as unknown as { properties: { meta: JsonSchema } }).properties.meta

async function call(name: string, args: Record<string, unknown>, json: unknown) {
  const { transport, requests } = fakeTransport(() => ({ json }))
  const mcp = createJsonApiMcp({ ...modelOf(doc), transport })
  const tools = await mcp.forRequest({ context: undefined })
  return { result: await tools.callTool(name, args), requests }
}

const tag = (id: string, label: string) => ({ type: 'tags', id, attributes: { label } })

/**
 * Core stamps the partition keys a collection's page strategy offers in `x-paginator.partitions`
 * and answers a partitioning collection read `anyOf` its plain and its partitioned document. The
 * witness partitions `tags` by `label` and `articles` by `categories`.
 */
describe('generator contract 51 (partitioned pages)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(51)
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(51)
    const newer = structuredClone(doc)
    newer.info!['x-generator']!.contract = 52
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('offers partition on a list tool, naming the keys it may take', () => {
    expect(inputOf('tags_list')['partition']).toMatchObject({
      type: ['string', 'null'],
      enum: ['label', null],
    })
    expect(inputOf('articles_list')['partition']).toMatchObject({ enum: ['categories', null] })
    expect(entry('tags_list').plan.query!.partitions).toEqual(['label'])
  })

  it('offers none on a related read, which ignores page[partition]', () => {
    expect(inputOf('articles_tags_list')['partition']).toBeUndefined()
    expect(inputOf('people_list')['partition']).toBeUndefined()
  })

  it('describes meta.partitions with the strategy’s page meta, and keeps the plain meta', () => {
    const meta = metaOf('tags_list') as {
      additionalProperties: unknown
      properties: {
        partitions: { additionalProperties: { properties: Record<string, JsonSchema> } }
      }
    }
    expect(meta.additionalProperties).toEqual({})
    const partition = meta.properties.partitions.additionalProperties
    expect(partition.properties['ids']).toMatchObject({ type: 'array', items: { type: 'string' } })
    expect(partition.properties['page']).toMatchObject({ required: ['perPage', 'hasMore'] })
    expect(metaOf('articles_tags_list')).toEqual({
      type: 'object',
      description: 'The document meta, such as page totals.',
      additionalProperties: {},
    })
  })

  it('sends page[partition] beside the filter, and returns the partitions in meta', async () => {
    const partitions = {
      php: { ids: ['t1', 't2'], page: { perPage: 10, hasMore: false } },
      go: { ids: ['t2'], page: { perPage: 10, hasMore: false } },
    }
    const { result, requests } = await call(
      'tags_list',
      { filter: { label: ['php', 'go'] }, partition: 'label' },
      {
        data: [tag('t1', 'php'), tag('t2', 'go')],
        meta: { partitions },
        links: { self: 'https://api.example.com/tags' },
      },
    )
    expect(result.isError).toBeFalsy()
    const query = decodeURIComponent(requests[0]!.url.split('?')[1]!)
    expect(query).toContain('page[partition]=label')
    expect(query).toContain('filter[label][]=php&filter[label][]=go')
    expect(result.structuredContent).toMatchObject({
      data: [{ id: 't1' }, { id: 't2' }],
      links: {},
      meta: { partitions },
    })
  })

  it('refuses a partition without the filter it names, before sending', async () => {
    const { result, requests } = await call('tags_list', { partition: 'label' }, { data: [] })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('filter.label')
    expect(requests).toEqual([])
  })
})

/**
 * Components a server vendors from another server are stamped `x-remote: {owner}`. They serve no
 * operation, so they get no tools, and an output that can include them describes them like any
 * other type.
 */
describe('remote types', () => {
  const remote = JSON.parse(
    readFileSync(
      new URL('../../codegen/test/fixtures/remote-types.openapi.json', import.meta.url),
      'utf8',
    ),
  ) as OpenApiDocument
  const remoteModel = modelOf(remote, undefined, { includeDepth: null }).model

  it('gives a remote type no tools, and describes it in an output that includes it', () => {
    expect(new Set(remoteModel.tools.map((tool) => tool.tool.name))).toEqual(
      new Set(['orders_get', 'orders_list']),
    )
    const output = remoteModel.tools.find((tool) => tool.tool.name === 'orders_get')!.tool
      .outputSchema as unknown as { $defs: Record<string, { properties: Record<string, unknown> }> }
    expect(Object.keys(output.$defs['customers']!.properties)).toEqual(
      expect.arrayContaining(['id', 'type', 'name', 'tier', 'accountManager']),
    )
    expect(output.$defs['people']!.properties).toHaveProperty('email')
  })
})

/**
 * Two federated servers from core's `Federation` test fixture, merged by core's `DocumentMerger`,
 * and the marketing server's document alone, which vendors crm's `contacts` and `organisations`.
 */
describe('a federation', () => {
  const read = (name: string) =>
    JSON.parse(
      readFileSync(
        new URL(`../../codegen/test/fixtures/${name}.openapi.json`, import.meta.url),
        'utf8',
      ),
    ) as OpenApiDocument
  const toolsOf = (name: string) =>
    modelOf(read(name), undefined, { includeDepth: null }).model.tools.map((tool) => tool.tool)
  const campaignDefs = (tools: ReturnType<typeof toolsOf>) =>
    (
      tools.find((tool) => tool.name === 'campaigns_get')!.outputSchema as unknown as {
        $defs: Record<string, { properties: Record<string, unknown> }>
      }
    ).$defs

  it('gives the merged document one set of tools for each owned type', () => {
    const tools = toolsOf('federation-merged')
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'campaigns_contacts_list',
      'campaigns_get',
      'campaigns_list',
      'contacts_get',
      'contacts_list',
      'organisations_get',
      'organisations_list',
    ])
    expect(campaignDefs(tools)['contacts']!.properties).toHaveProperty('organisation')
  })

  it("gives one server's remote types no tools, and describes them in an output", () => {
    const tools = toolsOf('federation-marketing')
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'campaigns_contacts_list',
      'campaigns_get',
      'campaigns_list',
    ])
    const defs = campaignDefs(tools)
    expect(Object.keys(defs['contacts']!.properties)).toEqual(
      expect.arrayContaining(['id', 'type', 'name', 'email', 'organisation']),
    )
    expect(defs['organisations']!.properties).toHaveProperty('name')
  })
})
