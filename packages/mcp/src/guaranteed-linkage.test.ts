import { describe, expect, it, vi } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { graftedWitness, modelOf } from './test-fixtures'

const doc = graftedWitness('guaranteed-linkage')
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const { model } = modelOf(doc)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()

const tool = (name: string) => model.tools.find((entry) => entry.tool.name === name)!.tool

/** The schema an output gives a member of the articles it answers with. */
function articleOutput(name: string, member: string): JsonSchema {
  const schema = tool(name).outputSchema as unknown as {
    $defs: Record<string, { properties: Record<string, JsonSchema> }>
  }
  return schema.$defs['articles']!.properties[member]!
}

/** A tool's output `data`. */
function dataOf(name: string): JsonSchema {
  return (tool(name).outputSchema as unknown as { properties: Record<string, JsonSchema> })
    .properties['data']!
}

/** A tool's input property. */
function inputOf(name: string, member: string): JsonSchema {
  return (tool(name).inputSchema as unknown as { properties: Record<string, JsonSchema> })
    .properties[member]!
}

const admitsNull = (schema: JsonSchema): boolean => JSON.stringify(schema).includes('"null"')

/**
 * `articles.owner` is a to-one core types without `null` on every read, while its writes still
 * take `null`.
 */
describe('a guaranteed to-one (generator contract 51)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(51)
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(51)
    const newer = structuredClone(doc) as OpenApiDocument
    newer.info!['x-generator']!.contract = 52
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('keeps the relation, marked guaranteed', () => {
    expect(warned).toEqual([])
    expect(model.descriptor['articles']!.relations['owner']).toMatchObject({
      cardinality: 'one',
      types: ['people'],
      guaranteed: true,
    })
    expect(model.tools.map((entry) => entry.tool.name)).toContain('articles_owner_get')
  })

  it('describes its reads without null', () => {
    for (const name of ['articles_get', 'articles_list']) {
      expect(admitsNull(articleOutput(name, 'owner')), name).toBe(false)
      expect(admitsNull(articleOutput(name, 'author')), name).toBe(true)
    }
    expect(admitsNull(dataOf('articles_owner_get'))).toBe(false)
    expect(admitsNull(dataOf('articles_author_get'))).toBe(true)
  })

  it('still lets a create or an update clear it', () => {
    for (const name of ['articles_create', 'articles_update']) {
      expect(admitsNull(inputOf(name, 'owner')), name).toBe(true)
    }
  })
})
