import { describe, expect, it } from 'vitest'
import { writeInput } from './call'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fakeTransport, graftedWitness, modelOf, source } from './test-fixtures'

const doc = graftedWitness('54-clear-only-linkage')
const { model } = modelOf(doc)

const tool = (name: string) => model.tools.find((entry) => entry.tool.name === name)!
const argument = (name: string, property: string): JsonSchema | undefined =>
  (tool(name).tool.inputSchema['properties'] as Record<string, JsonSchema>)[property]

/**
 * Core's witness gives `people` three to-ones. An update may clear `mentor` and `sponsor` but
 * never point them at another person, so its request narrows their linkage to `null`. An update
 * may re-point `manager` but never clear it. The update tool offers what the request takes: the
 * two clear-only relations through `clear` alone, and an id for `manager`.
 */
describe('to-ones an update may only clear (generator contract 54)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(54)
    // No relation of the baseline witness is clear-only, so it keeps the baseline stamp.
    expect(createJsonApiMcp(modelOf(source('contract-witness-baseline').document)).contract).toBe(
      53,
    )
    const newer = structuredClone(doc) as OpenApiDocument
    newer.info!['x-generator']!.contract = 55
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('offers a clear-only relation only through clear, which says why', () => {
    const properties = tool('people_update').tool.inputSchema['properties'] as object
    expect(properties).not.toHaveProperty('mentor')
    expect(properties).not.toHaveProperty('sponsor')
    const clear = argument('people_update', 'clear')!
    expect((clear['items'] as JsonSchema)['enum']).toEqual(
      expect.arrayContaining(['mentor', 'sponsor']),
    )
    expect(clear['description']).toBe(
      "Fields to set to null. Every other argument left null keeps its current value. The `mentor` and `sponsor` relationships have no arguments of their own: an update can clear them here, and can't point them at another resource.",
    )
    expect(tool('people_update').plan.write!.fields).not.toHaveProperty('mentor')
    expect(tool('people_update').plan.write!.clearable).toEqual(
      expect.arrayContaining(['mentor', 'sponsor']),
    )
  })

  it('says nothing of clear-only relations on a tool that has none', () => {
    expect(argument('articles_update', 'clear')!['description']).toBe(
      'Fields to set to null. Every other argument left null keeps its current value.',
    )
  })

  it('takes an id and no clearing for a relation an update may only re-point', () => {
    expect(argument('people_update', 'manager')).toMatchObject({ type: ['string', 'null'] })
    const clear = argument('people_update', 'clear')!
    expect((clear['items'] as JsonSchema)['enum']).not.toContain('manager')
  })

  it('takes an id for all three on a create', () => {
    for (const name of ['mentor', 'sponsor', 'manager']) {
      expect(argument('people_create', name)).toEqual({
        type: ['string', 'null'],
        description: `The ${name} relationship: the id of the related \`people\` resource.`,
      })
    }
  })

  it('clears through `clear`, sending null for the relation', async () => {
    const plan = tool('people_update').plan.write!
    expect(writeInput({ clear: ['mentor'] }, plan)).toEqual({ mentor: null })

    const { transport, requests } = fakeTransport(() => ({
      json: { data: { type: 'people', id: 'per-1', attributes: { name: 'Ada', role: null } } },
    }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const args = Object.fromEntries(
      Object.keys(tool('people_update').tool.inputSchema['properties'] as object).map((key) => [
        key,
        null,
      ]),
    )
    const cleared = await tools.callTool('people_update', {
      ...args,
      id: 'per-1',
      clear: ['mentor'],
    })
    expect(cleared.isError).not.toBe(true)
    expect(requests).toHaveLength(1)
    expect(JSON.parse(requests[0]!.body as string)).toEqual({
      data: { type: 'people', id: 'per-1', relationships: { mentor: { data: null } } },
    })
  })

  it('leaves a clear-only relation off a tool that has a field called clear', () => {
    const clashing = structuredClone(doc) as OpenApiDocument
    const attributes = clashing.components!.schemas!['PeopleUpdateAttributes'] as JsonSchema
    ;(attributes['properties'] as Record<string, JsonSchema>)['clear'] = { type: 'boolean' }
    const built = modelOf(clashing).model.tools.find(
      (entry) => entry.tool.name === 'people_update',
    )!
    const properties = built.tool.inputSchema['properties'] as Record<string, JsonSchema>
    expect(properties).not.toHaveProperty('mentor')
    expect(properties['clear']).toMatchObject({ type: ['boolean', 'null'] })
    expect(built.plan.write!.clearable).toEqual([])
    expect(JSON.stringify(built.tool)).not.toContain('point them at another resource')
  })
})
