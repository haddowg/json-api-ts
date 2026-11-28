import { describe, expect, it } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf, source } from './test-fixtures'

const { document: witness } = source('contract-witness')
const { document: baseline } = source('contract-witness-baseline')

type Schema = JsonSchema & {
  $ref?: string
  description?: string
  properties?: Record<string, Schema>
  items?: Schema
  allOf?: Schema[]
  anyOf?: Schema[]
  required?: string[]
}

const schemasOf = (doc: OpenApiDocument) =>
  (doc as unknown as { components: { schemas: Record<string, Schema> } }).components.schemas

/** The typed relations a relationship operation can answer for, in the order the server lists them. */
const TYPED_LINKAGE = [
  ['articles', 'author'],
  ['articles', 'tags'],
  ['articles', 'attachments'],
  ['articles', 'sponsors'],
  ['bookings', 'rooms'],
] as const

/**
 * The document with each pivot relation's response linkage leaving `meta` and its `pivot`
 * optional, inline or in the declared identifier meta it refs, as a server rendering the pivot
 * only on some members would describe it.
 */
function pivotOptional(doc: OpenApiDocument): OpenApiDocument {
  const copy = structuredClone(doc)
  const schemas = schemasOf(copy)
  for (const [name, schema] of Object.entries(schemas)) {
    if (!/Relationship(Document)?$/.test(name) || /(Write|Request)Relationship$/.test(name)) {
      continue
    }
    const part = schema.properties?.['data']?.items?.allOf?.find(
      (entry) => entry.properties?.['meta'] !== undefined,
    )
    const meta = part?.properties?.['meta']
    const target = meta?.$ref === undefined ? meta : schemas[meta.$ref.split('/').pop()!]
    if (part === undefined || target === undefined) {
      continue
    }
    delete part.required
    target.required = (target.required ?? []).filter((field) => field !== 'pivot')
  }
  return copy
}

/** What a model's tools take and answer with, without the stamp and the document it came from. */
function tools(doc: OpenApiDocument): unknown {
  const { tools, skipped, resourceLinks, includeDepth } = modelOf(doc).model
  return { tools, skipped, resourceLinks, includeDepth }
}

/**
 * A pivot relation's response linkage renders `meta.pivot` on every member, so its response
 * identifiers require `meta` and its `pivot`. A tool's output carries a related resource as its
 * id or the included resource, not the linkage meta, and a write still takes the pivot as an
 * optional argument, so the tools come out as they would with the pivot optional.
 */
describe('generator contract 48 (a pivot rendered on every linkage member)', () => {
  it('reads the document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(48)
    expect(createJsonApiMcp(modelOf(witness)).contract).toBe(48)
    expect(createJsonApiMcp(modelOf(baseline)).contract).toBe(48)
    const newer = structuredClone(witness)
    newer.info!['x-generator']!.contract = 49
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('builds the same tools, inputs and outputs as with the pivot optional', () => {
    expect(tools(witness)).toEqual(tools(pivotOptional(witness)))
    expect(tools(baseline)).toEqual(tools(pivotOptional(baseline)))
  })

  it('builds the same model whatever the atomic results carry', () => {
    const typed = (doc: OpenApiDocument) =>
      schemasOf(doc)['AtomicResult']!.properties!['data']!.anyOf!.filter(
        (branch) => branch.description !== undefined,
      )
    expect(typed(witness)).toHaveLength(TYPED_LINKAGE.length)
    const plain = structuredClone(witness)
    const data = schemasOf(plain)['AtomicResult']!.properties!['data']!
    data.anyOf = data.anyOf!.filter((branch) => branch.description === undefined)
    expect(typed(plain)).toHaveLength(0)
    expect(tools(witness)).toEqual(tools(plain))
    expect(modelOf(witness).model.descriptor).toEqual(modelOf(plain).model.descriptor)
  })

  it("carries the relation's mark in the descriptor the client calls through", () => {
    const relations = modelOf(witness).model.descriptor['articles']!.relations
    expect(relations['sponsors']!.pivotRendered).toBe(true)
    expect(relations['tags']!.pivotRendered).toBe(true)
    const optional = modelOf(pivotOptional(witness)).model.descriptor['articles']!.relations
    expect(optional['sponsors']!.pivotRendered).toBeUndefined()
  })
})
