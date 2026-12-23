import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fakeTransport, modelOf, source } from './test-fixtures'

/** The witness with `featured` declaring a default, which only its create schema carries. */
const doc = structuredClone(source('contract-witness').document) as OpenApiDocument & {
  components: { schemas: Record<string, { properties: Record<string, object> }> }
}
doc.info!['x-generator']!.contract = 56
Object.assign(doc.components.schemas['ArticlesCreateAttributes']!.properties['featured']!, {
  default: false,
})
const { model } = modelOf(doc)

const input = (name: string): JsonSchema =>
  model.tools.find((entry) => entry.tool.name === name)!.tool.inputSchema as JsonSchema

describe('an attribute with a default on create (generator contract 56)', () => {
  it('reads the document, and refuses one past it', () => {
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(56)
    const newer = structuredClone(doc) as OpenApiDocument
    newer.info!['x-generator']!.contract = 57
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('tells the model the default on the create tool alone', () => {
    const featured = (name: string): string =>
      JSON.stringify((input(name)['properties'] as Record<string, JsonSchema>)['featured'])
    expect(featured('articles_create')).toContain('Defaults to false.')
    expect(featured('articles_update')).not.toContain('Defaults to')
  })

  it('leaves the server to fill in an attribute the model gives as null', async () => {
    const { transport, requests } = fakeTransport(() => ({
      status: 201,
      json: { data: { type: 'articles', id: 'art-1', attributes: {} } },
    }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    await tools.callTool('articles_create', { title: 'Hello, world', featured: null })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.body).not.toContain('featured')
  })
})
