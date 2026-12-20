import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fakeTransport, modelOf, source } from './test-fixtures'

const doc = source('contract-witness').document
const { model } = modelOf(doc)

const tool = (name: string) => model.tools.find((entry) => entry.tool.name === name)!

/**
 * Core's witness has two types whose resource objects render no `self` link: `receipts`, which
 * serves a single read and opts out of the link, and `reactions`, which only has a create
 * endpoint and so no URL for the link to name. Each resource schema refers to an open
 * `<Type>ResourceLinks` naming no `self`. A tool's result never carried `self`, which is a generic
 * link, so their tools read as any other and a result has no `links` when the type names none.
 */
describe('a type with paths and no self link (generator contract 55)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(55)
    // No type of the baseline witness opts out of its self link, so it keeps the baseline stamp.
    expect(createJsonApiMcp(modelOf(source('contract-witness-baseline').document)).contract).toBe(
      54,
    )
    const newer = structuredClone(doc) as OpenApiDocument
    newer.info!['x-generator']!.contract = 56
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('builds the create tool, the type’s only one', () => {
    const reactions = model.tools.filter((entry) => entry.operation.type === 'reactions')
    expect(reactions.map((entry) => entry.tool.name)).toEqual(['reactions_create'])
    expect(tool('reactions_create').tool.inputSchema).toEqual({
      type: 'object',
      properties: { emoji: { type: 'string', description: 'At least 1 characters.' } },
      required: ['emoji'],
      additionalProperties: false,
    })
  })

  it('builds the get tool of receipts, the type’s only one', () => {
    const receipts = model.tools.filter((entry) => entry.operation.type === 'receipts')
    expect(receipts.map((entry) => entry.tool.name)).toEqual(['receipts_get'])
    expect(model.resourceLinks).not.toHaveProperty('receipts')
    const output = tool('receipts_get').tool.outputSchema as JsonSchema
    const receipt = (output['$defs'] as Record<string, JsonSchema>)['receipts']!
    expect(Object.keys(receipt['properties'] as object)).toEqual(['id', 'type', 'reference'])
    expect(receipt['required']).toEqual(['id', 'type'])
  })

  it('returns a receipt as the server sent it, with no links', async () => {
    const { transport, requests } = fakeTransport(() => ({
      json: { data: { type: 'receipts', id: 'rec-1', attributes: { reference: 'R-1001' } } },
    }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const result = await tools.callTool('receipts_get', { id: 'rec-1' })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({
      data: { id: 'rec-1', type: 'receipts', reference: 'R-1001' },
    })
    expect(new URL(requests[0]!.url).pathname).toMatch(/\/receipts\/rec-1$/)
  })

  it('names no links for reactions, and describes a result without them', () => {
    expect(model.resourceLinks).not.toHaveProperty('reactions')
    const output = tool('reactions_create').tool.outputSchema as JsonSchema
    const reaction = (output['$defs'] as Record<string, JsonSchema>)['reactions']!
    expect(Object.keys(reaction['properties'] as object)).toEqual(['id', 'type', 'emoji'])
    expect(reaction['required']).toEqual(['id', 'type'])
  })

  it('builds the same tools as with the link rendered', () => {
    const rendered = structuredClone(doc) as OpenApiDocument & {
      components: { schemas: Record<string, { properties: Record<string, unknown> }> }
    }
    for (const base of ['Reactions', 'Receipts']) {
      rendered.components.schemas[`${base}Resource`]!.properties['links'] = {
        $ref: '#/components/schemas/ResourceLinks',
      }
      delete rendered.components.schemas[`${base}ResourceLinks`]
    }
    const other = modelOf(rendered).model
    expect(other.tools).toEqual(model.tools)
    expect(other.resourceLinks).toEqual(model.resourceLinks)
  })

  it('returns the created reaction as the server sent it, with no links', async () => {
    const { transport, requests } = fakeTransport(() => ({
      status: 201,
      json: { data: { type: 'reactions', id: 'rea-1', attributes: { emoji: '+1' } } },
    }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const result = await tools.callTool('reactions_create', { emoji: '+1' })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({
      data: { id: 'rea-1', type: 'reactions', emoji: '+1' },
    })
    expect(JSON.parse(requests[0]!.body!)).toEqual({
      data: { type: 'reactions', attributes: { emoji: '+1' } },
    })
  })
})
