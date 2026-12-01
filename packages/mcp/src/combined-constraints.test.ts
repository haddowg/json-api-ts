import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { fixture, modelOf } from './test-fixtures'

/**
 * The codegen's fixture: a document core projected from a server whose fields repeat a
 * constraint, written as an `allOf` beside the first, an `anyOf` beside a `oneOf`, and the
 * `Status` enum (`draft`, `published`, `archived`, the last undescribed) referenced from an
 * `allOf` it shares with the other conditions. The pinned witness carries two fractional
 * `multipleOf`, `Status` beside two patterns, and two `atLeastOneOf` on a nullable field.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/combined-constraints.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

type Schema = JsonSchema & { properties?: Record<string, Schema> }

const { model } = modelOf(doc)

const inputOf = (name: string, from = model): Record<string, Schema> =>
  (from.tools.find((entry) => entry.tool.name === name)!.tool.inputSchema as Schema).properties!

/** Core's value table for `Status`, cut to the rows of `cases`. */
function table(...cases: ('draft' | 'published' | 'archived')[]): string {
  const rows = {
    draft: '| `draft` | Not yet visible to readers |',
    published: '| `published` | Live and public |',
    archived: '| `archived` |  |',
  }
  const kept = Object.entries(rows).filter(([value]) => (cases as string[]).includes(value))
  return ['| Value | Description |', '| --- | --- |', ...kept.map(([, row]) => row)].join('\n')
}

const ALL = ['draft', 'published', 'archived'] as const
const fives = 'Meets at least one of: at least 5 characters; exactly `"x"`.'
const ones = 'Meets at least one of: at most 1 characters; exactly `"yyyyy"`.'
const patterns = 'Matches the pattern `^[a-z]`. Matches the pattern `d$`.'

/** Each field's input on the create, with every condition core declares. */
const CREATE: Record<string, Schema> = {
  oneAlternative: { type: 'string', description: `At least 1 characters. ${fives}` },
  twoAlternatives: { type: 'string', description: `At least 1 characters. ${fives} ${ones}` },
  twoShapes: {
    type: 'string',
    description:
      'At least 1 characters. Meets at least one of: at most 4 characters; exactly `"zzzzz"`. Meets exactly one of: at least 3 characters; exactly `"x"`.',
  },
  twoPatterns: {
    type: 'string',
    description: 'At least 1 characters. Matches the pattern `^a`. Matches the pattern `z$`.',
  },
  nullablePatterns: {
    type: ['string', 'null'],
    description: 'Matches the pattern `^a`. Matches the pattern `z$`.',
  },
  integerMultiples: { type: 'integer', description: 'A multiple of 12.' },
  plainStatus: {
    type: 'string',
    description: `${table(...ALL)}\n\nMatches the pattern \`^[a-z]\`.`,
    enum: [...ALL],
  },
  alternativeStatus: {
    type: 'string',
    description: `${table(...ALL)}\n\nMeets at least one of: at least 6 characters; exactly \`"draft"\`. Meets at least one of: at most 5 characters; exactly \`"archived"\`.`,
    enum: [...ALL],
  },
  nullableStatus: {
    type: ['string', 'null'],
    description: `${table(...ALL)}\n\n${patterns}`,
    enum: [...ALL, null],
  },
  narrowedStatus: {
    type: 'string',
    description: `${table('draft', 'archived')}\n\n${patterns}`,
    enum: ['draft', 'archived'],
  },
  words: {
    type: 'array',
    items: {
      type: 'string',
      description: 'At least 2 characters. Matches the pattern `^a`. Matches the pattern `z$`.',
    },
    description: 'At least 1 items.',
  },
  review: {
    type: 'object',
    properties: {
      code: { type: 'string', description: `At least 1 characters. ${fives} ${ones}` },
    },
    required: ['code'],
    additionalProperties: false,
    description: 'At least 1 members.',
  },
}

/**
 * A tool input can't hold an `allOf` or a `oneOf`, and an `anyOf` there is a union of values. So
 * each condition on one value becomes a sentence after the others, an enum keeps its cases beside
 * them, and a nullable field takes `null` once.
 */
describe('combined constraints in tool inputs', () => {
  it('keeps the enum and states every condition on the create', () => {
    expect(inputOf('articles_create')).toEqual(CREATE)
  })

  it('does the same on the update, each field nullable as an optional one is', () => {
    const input = inputOf('articles_update')
    for (const [field, schema] of Object.entries(CREATE)) {
      if (field === 'review') {
        continue
      }
      const type = schema['type'] as string | string[]
      const nullable = Array.isArray(type)
        ? schema
        : {
            ...schema,
            type: [type, 'null'],
            ...(Array.isArray(schema['enum']) ? { enum: [...schema['enum'], null] } : {}),
          }
      expect(input[field], field).toEqual(nullable)
    }
  })
})

/**
 * Core's witness repeats a constraint on `weight`, `stage` and `reference`. Each is optional on
 * both writes, so each input takes `null` as an omitted value.
 */
describe('combined constraints in the pinned witness’s tool inputs', () => {
  const witness = fixture('contract-witness').model

  /** Each field's input on both writes. */
  const INPUTS: Record<string, Schema> = {
    weight: { type: ['number', 'null'], description: 'A multiple of 0.5. A multiple of 0.2.' },
    stage: {
      type: ['string', 'null'],
      description: `${table(...ALL)}\n\nMatches the pattern \`^[a-z]\`. Matches the pattern \`[a-z]$\`.`,
      enum: [...ALL, null],
    },
    reference: {
      type: ['string', 'null'],
      description:
        'Matches the pattern `^[A-Z]`. Meets at least one of: at least 4 characters; exactly `"none"`. Matches the pattern `[0-9]$`. Meets at least one of: at most 8 characters; exactly `"unassigned"`.',
    },
  }

  it('keeps the enum and states every condition on both writes', () => {
    for (const tool of ['articles_create', 'articles_update']) {
      const input = inputOf(tool, witness)
      for (const [field, schema] of Object.entries(INPUTS)) {
        expect(input[field], `${field} on ${tool}`).toEqual(schema)
      }
    }
  })
})
