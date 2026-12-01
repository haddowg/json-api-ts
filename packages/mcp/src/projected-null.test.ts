import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf } from './test-fixtures'

/**
 * The codegen's fixture: a document core projected from a server whose nullable fields admit null
 * through an `anyOf` beside the value's own constraints, such as a oneOf of lengths, a discriminated
 * oneOf of required members, a not and a const, plus a not listing a value with no wrapper.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/projected-null.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

const { model } = modelOf(doc)

const inputOf = (name: string): Record<string, JsonSchema> =>
  (model.tools.find((entry) => entry.tool.name === name)!.tool.inputSchema as JsonSchema)[
    'properties'
  ] as Record<string, JsonSchema>

/** Each field's input, the same on the create and the update since each is nullable. */
const INPUTS: Record<string, JsonSchema> = {
  code: {
    type: ['string', 'null'],
    description: 'Meets exactly one of: at most 2 characters; at least 5 characters.',
  },
  contact: {
    type: ['string', 'null'],
    description:
      'Meets exactly one of: has the `email` member; has the `phone` member. Send the value as JSON text.',
  },
  notShort: { type: ['string', 'null'], description: 'Must not meet: at least 3 characters.' },
  fixed: { type: ['string', 'null'], enum: ['fixed', null] },
  alternativeNot: {
    type: ['string', 'null'],
    description:
      'Meets at least one of: at least 5 characters; exactly `"x"`. Must not meet: at most 0 characters.',
  },
  notIn: { type: ['string', 'null'], description: 'Must not be `"x"`.' },
}

describe('nullable values behind an anyOf in tool inputs', () => {
  it('keeps a const as its value and states every condition, a not among them', () => {
    for (const tool of ['articles_create', 'articles_update']) {
      const input = inputOf(tool)
      for (const [field, schema] of Object.entries(INPUTS)) {
        expect(input[field], `${field} on ${tool}`).toEqual(schema)
      }
    }
  })
})
