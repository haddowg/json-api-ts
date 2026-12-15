import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf, source } from './test-fixtures'

const doc = source('contract-witness').document

/**
 * Core reads a field a create requires as nullable unless it is `guaranteed()`, and stops a
 * constraint scoped to one write from narrowing the read. A read tool's output takes what the read
 * schema says, so a tag's `label` may be `null` there.
 */
describe('reads no write narrows (generator contract 53)', () => {
  it('reads both of core’s documents, and refuses one past them', () => {
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(53)
    expect(createJsonApiMcp(modelOf(source('contract-witness-baseline').document)).contract).toBe(
      53,
    )
    const newer = structuredClone(doc) as OpenApiDocument
    newer.info!['x-generator']!.contract = 54
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('lets a read tool answer with a null where the read schema allows one', () => {
    const tool = modelOf(doc).model.tools.find((entry) => entry.tool.name === 'tags_get')!.tool
    const tags = (tool.outputSchema as unknown as { $defs: Record<string, JsonSchema> }).$defs[
      'tags'
    ]!
    const label = (tags['properties'] as Record<string, JsonSchema>)['label']!
    expect(label['type']).toEqual(['string', 'null'])
  })
})
