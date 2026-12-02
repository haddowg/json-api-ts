import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { documentPath, modelOf } from './test-fixtures'

const doc = JSON.parse(readFileSync(documentPath('contract-witness'), 'utf8')) as OpenApiDocument
const { model } = modelOf(doc)

/** The schema an output gives a member of the articles it answers with. */
function outputOf(tool: string, member: string): JsonSchema & { description?: string } {
  const schema = model.tools.find((entry) => entry.tool.name === tool)!.tool.outputSchema as unknown
  return (schema as { $defs: Record<string, { properties: Record<string, JsonSchema> }> }).$defs[
    'articles'
  ]!.properties[member]!
}

const MAY_BE_ABSENT = 'It may be absent'

/**
 * `articles.coAuthors` and the identified MorphToMany `articles.mentions` render their linkage on
 * every read, and every other to-many renders only its links unless the read includes it.
 */
describe('generator contract 50 (a to-many that always renders its linkage)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(50)
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(50)
    const newer = structuredClone(doc)
    newer.info!['x-generator']!.contract = 51
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('carries the flag in the descriptor the runtime calls through', () => {
    const relations = model.descriptor['articles']!.relations
    expect(relations['coAuthors']!.rendersData).toBe(true)
    expect(relations['mentions']!.rendersData).toBe(true)
    expect(relations['contributors']!.rendersData).toBeUndefined()
  })

  it('says a to-many that may render only links can be absent from a result', () => {
    for (const tool of ['articles_get', 'articles_list']) {
      for (const name of ['coAuthors', 'mentions']) {
        expect(outputOf(tool, name).description, `${tool} ${name}`).not.toContain(MAY_BE_ABSENT)
      }
      for (const name of ['contributors', 'tags']) {
        expect(outputOf(tool, name).description, `${tool} ${name}`).toContain(MAY_BE_ABSENT)
      }
    }
  })

  it('requires no relation in a result, since a fieldset can leave any out', () => {
    const schema = model.tools.find((entry) => entry.tool.name === 'articles_get')!.tool
      .outputSchema as unknown as { $defs: Record<string, { required: string[] }> }
    expect(schema.$defs['articles']!.required).toEqual(['id', 'type'])
  })
})
