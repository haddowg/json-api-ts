import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MAXIMUM_CONTRACT } from './contract'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fixture, modelOf } from './test-fixtures'

/**
 * The codegen's fixture: a document core projected from a server declaring every way a field can
 * take some of an enum's cases, `Status` (`draft`, `published`, `archived`, the last undescribed)
 * and the int-backed `Priority` (`1`, `2`), with keywords beside the narrowed references.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/narrowed-enums.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

type Schema = JsonSchema & {
  properties?: Record<string, Schema>
  items?: Schema
  anyOf?: Schema[]
}

const { model } = modelOf(doc)

const toolOf = (name: string, from = model) =>
  from.tools.find((entry) => entry.tool.name === name)!.tool

const inputOf = (name: string, from = model): Record<string, Schema> =>
  (toolOf(name, from).inputSchema as Schema).properties!

/** The schema an output gives an attribute of the resource it answers with. */
function outputOf(name: string, member: string, from = model): Schema {
  const defs = (toolOf(name, from).outputSchema as unknown as { $defs: Record<string, Schema> })
    .$defs
  return defs['articles']!.properties![member]!
}

/** Core's value table for `Status`, cut to the rows of `cases`, which keep the component's order. */
function table(...cases: ('draft' | 'published' | 'archived')[]): string {
  const rows = {
    draft: '| `draft` | Not yet visible to readers |',
    published: '| `published` | Live and public |',
    archived: '| `archived` |  |',
  }
  const kept = Object.entries(rows).filter(([value]) => (cases as string[]).includes(value))
  return ['| Value | Description |', '| --- | --- |', ...kept.map(([, row]) => row)].join('\n')
}

/** A narrowed `Status` input, as a write argument takes it. */
const status = (description: string, cases: unknown[], nullable = true): Schema => ({
  type: nullable ? ['string', 'null'] : 'string',
  description,
  enum: nullable ? [...cases, null] : cases,
})

/**
 * Core projects a field accepting only some of an enum component's cases as a reference to the
 * component with those cases in an `enum` beside it, and keeps any keyword the field declares
 * beside the reference. A tool's input and output schemas list just those cases, with the other
 * cases' rows left out of the enum's value table, and keep the keywords: as keywords in an output,
 * as sentences after the table in an input.
 */
describe('generator contract 49 (a field accepting some of an enum’s cases)', () => {
  it('reads core’s document, and refuses one past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(49)
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(49)
    const newer = structuredClone(doc)
    newer.info!['x-generator']!.contract = 50
    expect(() => createJsonApiMcp(modelOf(newer))).toThrow('newer than this package reads')
  })

  it('takes only the narrowed cases as a write argument', () => {
    for (const tool of ['articles_create', 'articles_update']) {
      const input = inputOf(tool)
      expect(input['stage']).toEqual(status(table('draft', 'published'), ['published', 'draft']))
      expect(input['stageNullable']).toEqual(status(table('draft'), ['draft']))
      expect(input['priorityHigh']).toEqual({ type: ['integer', 'null'], enum: [2, null] })
      expect(input['statuses']).toEqual({
        type: ['array', 'null'],
        items: { type: 'string', description: table('published'), enum: ['published'] },
      })
      expect(input['priorities']).toEqual({
        type: ['array', 'null'],
        items: { type: 'integer', enum: [1] },
      })
      expect(input['history']!.items!.properties!['status']).toEqual(
        status(table('draft'), ['draft'], false),
      )
      expect(input['review']!.properties!['inner']!.properties!['level']!.enum).toContain(2)
      expect(input['review']!.properties!['inner']!.properties!['level']!.enum).not.toContain(1)
      expect(input['block']!.anyOf![0]!.properties!['status']!.enum).toContain('published')
      expect(input['block']!.anyOf![0]!.properties!['status']!.enum).not.toContain('draft')
      // A whole enum keeps every case and its whole table.
      expect(input['status']).toEqual(
        status(table('draft', 'published', 'archived'), ['draft', 'published', 'archived']),
      )
      expect(input['priority']).toEqual({ type: ['integer', 'null'], enum: [1, 2, null] })
    }
  })

  it('narrows each write by its own schema', () => {
    expect(inputOf('articles_create')['reviewStage']!.enum).toEqual([
      'draft',
      'published',
      'archived',
    ])
    expect(inputOf('articles_update')['reviewStage']).toEqual(
      status(table('archived'), ['archived']),
    )
    expect(inputOf('articles_create')['draftStage']).toEqual(
      status(table('draft'), ['draft'], false),
    )
    expect(inputOf('articles_update')['draftStage']!.enum).toEqual([
      'draft',
      'published',
      'archived',
      null,
    ])
    expect(inputOf('articles_update')['priorityLowOnUpdate']).toEqual({
      type: ['integer', 'null'],
      enum: [1, null],
    })
  })

  it('keeps each keyword beside the reference as a sentence after the value table', () => {
    for (const tool of ['articles_create', 'articles_update']) {
      const input = inputOf(tool)
      const minimum = `${table('draft', 'published')}\n\nAt least 2 characters.`
      expect(input['nullableMin']).toEqual(status(minimum, ['draft', 'published']))
      expect(input['patterned']).toEqual(
        status(`${table('draft')}\n\nAt most 9 characters. Matches the pattern \`^[a-z]+$\`.`, [
          'draft',
        ]),
      )
      expect(input['formatted']).toEqual({
        ...status(table('draft', 'published'), ['draft', 'published']),
        format: 'uuid',
      })
      expect(input['either']).toEqual(
        status(
          `${table('draft', 'archived')}\n\nMeets at least one of: at least 8 characters; at most 5 characters.`,
          ['draft', 'archived'],
        ),
      )
      expect(input['priorityBoundedHigh']).toEqual({
        type: ['integer', 'null'],
        description: 'Between 1 and 2.',
        enum: [2, null],
      })
      expect(input['keyedStatuses']!.items).toEqual(
        status(`${table('draft')}\n\nBetween 2 and 9 characters.`, ['draft'], false),
      )
      // A whole enum keeps every case beside its keywords, less the cases a `not` refuses.
      expect(input['wholeKeywords']).toEqual(
        status(
          `${table('draft', 'published', 'archived')}\n\nAt most 9 characters. Matches the pattern \`^[a-z]+$\`.`,
          ['draft', 'published', 'archived'],
        ),
      )
      expect(input['denied']).toEqual(status(table('draft', 'published'), ['draft', 'published']))
    }
  })

  it('narrows a pivot argument and the request meta', () => {
    const create = inputOf('articles_create')
    const pivot = create['sponsors']!.items!.properties!['pivot']!
    expect(pivot.properties!['tier']).toEqual(
      status(
        `${table('draft', 'published')}\n\nAt least 2 characters.`,
        ['published', 'draft'],
        false,
      ),
    )
    expect(pivot.properties!['rank']).toEqual({ type: ['integer', 'null'], enum: [1, null] })
    expect(create['meta']!.properties!['intent']).toEqual(
      status(table('published'), ['published'], false),
    )
  })

  it('takes only the narrowed cases as a filter value, the table after the filter’s sentence', () => {
    const filter = inputOf('articles_list')['filter']!.properties!
    expect(filter['status']).toEqual(
      status(`Filter the collection by \`status\`.\n\n${table('draft')}`, ['draft']),
    )
    expect(filter['priority']).toEqual({
      type: ['integer', 'null'],
      enum: [2, null],
      description: 'Filter the collection by `priority`.',
    })
    expect(filter['stage']).toEqual(
      status(
        `Filter the collection by \`stage\`.\n\n${table('draft', 'published')}\n\nAt least 2 characters.`,
        ['draft', 'published'],
      ),
    )
    expect(filter['anyStatus']!.enum).toEqual(['draft', 'published', 'archived', null])
  })

  it('answers with only the narrowed cases, keeping the keywords beside them', () => {
    const descriptions = {
      draft: 'Not yet visible to readers',
      published: 'Live and public',
      archived: '',
    }
    const narrowed = (...cases: ('draft' | 'published' | 'archived')[]) => ({
      description: table(...cases),
      enum: cases,
      'x-enum-descriptions': cases.map((value) => descriptions[value]),
    })
    for (const tool of ['articles_get', 'articles_list', 'articles_update']) {
      expect(outputOf(tool, 'stage')).toEqual({
        type: ['string', 'null'],
        anyOf: [narrowed('published', 'draft'), { type: 'null' }],
      })
      expect(outputOf(tool, 'stageRequired')).toEqual({
        ...narrowed('draft', 'published'),
        type: 'string',
      })
      expect(outputOf(tool, 'nullableMin')).toEqual({
        type: ['string', 'null'],
        anyOf: [{ ...narrowed('draft', 'published'), minLength: 2 }, { type: 'null' }],
      })
      expect(outputOf(tool, 'either')).toEqual({
        type: ['string', 'null'],
        anyOf: [
          { ...narrowed('draft', 'archived'), anyOf: [{ minLength: 8 }, { maxLength: 5 }] },
          { type: 'null' },
        ],
      })
      expect(outputOf(tool, 'priorityHigh')).toEqual({
        type: ['integer', 'null'],
        anyOf: [{ enum: [2] }, { type: 'null' }],
      })
      expect(outputOf(tool, 'priorityBoundedHigh')).toEqual({
        type: ['integer', 'null'],
        anyOf: [{ enum: [2], minimum: 1, maximum: 2 }, { type: 'null' }],
      })
      expect(outputOf(tool, 'keyedStatuses').items).toEqual({
        ...narrowed('draft'),
        type: 'string',
        minLength: 2,
        maxLength: 9,
      })
      expect(outputOf(tool, 'review').properties!['state']).toEqual({
        ...narrowed('archived'),
        type: 'string',
      })
      // A whole enum keeps every case.
      expect(outputOf(tool, 'status').anyOf![0]!.enum).toEqual(['draft', 'published', 'archived'])
    }
    const meta = (toolOf('articles_list').outputSchema as Schema).properties!['meta']!
    expect(meta.properties!['mode']).toEqual({ ...narrowed('draft'), type: 'string' })
  })

  it('requires the resource meta a write requires, and leaves the rest nullable', () => {
    const create = toolOf('articles_create').inputSchema as unknown as Schema & {
      required: string[]
    }
    const update = toolOf('articles_update').inputSchema as unknown as Schema & {
      required: string[]
    }
    expect(create.properties!['resourceMeta']!.type).toBe('object')
    expect(create.properties!['resourceMeta']!.required).toEqual(['origin', 'channel'])
    expect(update.properties!['resourceMeta']!.type).toEqual(['object', 'null'])
    expect(create.required).toContain('resourceMeta')
    expect(create.properties!['meta']!.required).toEqual(['intent'])
    expect(update.properties!['meta']!.required).toEqual(['reason', 'note'])
    expect(update.properties!['meta']!.properties!['note']!.type).toEqual(['string', 'null'])
  })
})

/**
 * Core's witness narrows `reviewStatus` to `published` and `draft` of its `Status`, with a length
 * beside the reference.
 */
describe('generator contract 49 in the pinned witness', () => {
  const witness = fixture('contract-witness').model

  it('reads the witness', () => {
    expect(witness.contract).toBe(49)
  })

  it('takes only the narrowed cases as a write argument, the length after the table', () => {
    for (const tool of ['articles_create', 'articles_update']) {
      expect(inputOf(tool, witness)['reviewStatus'], tool).toEqual(
        status(`${table('draft', 'published')}\n\nAt least 5 characters.`, ['published', 'draft']),
      )
    }
  })

  it('answers with only the narrowed cases, keeping the length beside them', () => {
    for (const tool of ['articles_get', 'articles_list', 'articles_update']) {
      expect(outputOf(tool, 'reviewStatus', witness), tool).toEqual({
        type: ['string', 'null'],
        anyOf: [
          {
            description: table('draft', 'published'),
            enum: ['published', 'draft'],
            'x-enum-descriptions': ['Live and public', 'Not yet visible to readers'],
            minLength: 5,
          },
          { type: 'null' },
        ],
      })
    }
  })
})
