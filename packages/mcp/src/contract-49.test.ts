import { describe, expect, it } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf, source } from './test-fixtures'

const { document: witness } = source('contract-witness')

type Schema = JsonSchema & {
  type?: unknown
  properties?: Record<string, Schema>
  items?: Schema
  anyOf?: Schema[]
  required?: string[]
}

const schemasOf = (doc: OpenApiDocument) =>
  (doc as unknown as { components: { schemas: Record<string, Schema> } }).components.schemas

/** A use of an enum component that accepts only `cases`, as the projector writes one. */
const narrowed = (component: string, type: string, cases: unknown[]): Schema => ({
  type,
  enum: cases,
  allOf: [{ $ref: `#/components/schemas/${component}` }],
})

/** The same use, nullable, as a read attribute carries it: the `enum` beside a bare `$ref`. */
const nullable = (node: Schema): Schema => ({
  type: [node.type, 'null'],
  anyOf: [{ $ref: (node['allOf'] as Schema[])[0]!['$ref'], enum: node['enum'] }, { type: 'null' }],
})

/**
 * The pinned witness with fields accepting only some of an enum's cases, stamped 49: the
 * articles `status` everywhere, the integer `priority` and each of its `priorities`, and the
 * people `role` on update only, the last in the reference-beside form.
 */
function narrowedWitness(): OpenApiDocument {
  const doc = structuredClone(witness)
  doc.info!['x-generator']!.contract = 49
  const schemas = schemasOf(doc)
  const props = (name: string) => schemas[name]!.properties!
  const status = narrowed('Status', 'string', ['draft', 'published'])
  for (const write of ['ArticlesCreateAttributes', 'ArticlesUpdateAttributes']) {
    props(write)['status'] = { description: 'Publication status.', ...status }
    props(write)['priority'] = narrowed('Priority', 'integer', [2])
    props(write)['priorities']!.items = narrowed('Priority', 'integer', [1])
  }
  const read = props('ArticlesAttributes')
  read['status'] = { description: 'Publication status.', ...nullable(status) }
  read['priority'] = nullable(narrowed('Priority', 'integer', [2]))
  read['priorities']!.items = narrowed('Priority', 'integer', [1])
  props('PeopleUpdateAttributes')['role'] = {
    $ref: '#/components/schemas/Status',
    enum: ['draft', 'archived'],
  }
  return doc
}

const doc = narrowedWitness()
const { model } = modelOf(doc)

const toolOf = (name: string) => model.tools.find((entry) => entry.tool.name === name)!.tool

const inputOf = (name: string, member: string): Schema =>
  (toolOf(name).inputSchema as Schema).properties![member]!

/** The schema an output gives an attribute of the resource it answers with. */
function outputOf(name: string, type: string, member: string): Schema {
  const defs = (toolOf(name).outputSchema as unknown as { $defs: Record<string, Schema> }).$defs
  return defs[type]!.properties![member]!
}

const TABLE_HEAD = '| Value | Description |\n| --- | --- |'

/**
 * A field accepting only some of an enum component's cases carries them in an `enum` beside its
 * `$ref`. A tool's input and output schemas list just those cases, with the other cases' rows
 * left out of the enum's value table, so a model never sees a value the API refuses.
 */
describe('generator contract 49 (a field accepting some of an enum’s cases)', () => {
  it('reads the document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(49)
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(49)
    const newer = structuredClone(doc)
    newer.info!['x-generator']!.contract = 50
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('takes only the narrowed cases as a write argument', () => {
    for (const write of ['articles_create', 'articles_update']) {
      expect(inputOf(write, 'status')).toEqual({
        type: ['string', 'null'],
        description: 'Publication status.',
        enum: ['draft', 'published', null],
      })
      expect(inputOf(write, 'priority')).toEqual({ type: ['integer', 'null'], enum: [2, null] })
      expect(inputOf(write, 'priorities')).toEqual({
        type: ['array', 'null'],
        items: { type: 'integer', enum: [1] },
      })
    }
    expect(inputOf('people_update', 'role')).toEqual({
      type: ['string', 'null'],
      description: `${TABLE_HEAD}\n| \`draft\` | Not yet visible to readers |\n| \`archived\` |  |`,
      enum: ['draft', 'archived', null],
    })
    // Create carries the whole enum.
    expect(inputOf('people_create', 'role')['enum']).toEqual([
      'draft',
      'published',
      'archived',
      null,
    ])
  })

  it('answers with only the narrowed cases in the output schema', () => {
    const narrowedStatus = {
      description: `${TABLE_HEAD}\n| \`draft\` | Not yet visible to readers |\n| \`published\` | Live and public |`,
      enum: ['draft', 'published'],
      'x-enum-descriptions': ['Not yet visible to readers', 'Live and public'],
    }
    for (const tool of ['articles_get', 'articles_update']) {
      expect(outputOf(tool, 'articles', 'status')).toEqual({
        description: 'Publication status.',
        type: ['string', 'null'],
        anyOf: [narrowedStatus, { type: 'null' }],
      })
      expect(outputOf(tool, 'articles', 'priority')).toEqual({
        type: ['integer', 'null'],
        anyOf: [{ enum: [2] }, { type: 'null' }],
      })
      expect(outputOf(tool, 'articles', 'priorities')).toEqual({
        type: ['array', 'null'],
        items: { enum: [1], type: 'integer' },
      })
    }
    // The people read carries the whole enum, narrowed on update only.
    const role = outputOf('people_get', 'people', 'role')
    expect(role.anyOf![0]!['enum']).toEqual(['draft', 'published', 'archived'])
  })

  it('narrows a reference written with its enum beside it in the output', () => {
    const copy = structuredClone(doc)
    schemasOf(copy)['PeopleAttributes']!.properties!['role'] = {
      $ref: '#/components/schemas/Status',
      enum: ['archived'],
    }
    const tool = modelOf(copy).model.tools.find((entry) => entry.tool.name === 'people_get')!.tool
    const defs = (tool.outputSchema as unknown as { $defs: Record<string, Schema> }).$defs
    expect(defs['people']!.properties!['role']).toEqual({
      description: `${TABLE_HEAD}\n| \`archived\` |  |`,
      enum: ['archived'],
      'x-enum-descriptions': [''],
    })
  })
})
