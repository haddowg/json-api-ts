import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDescriptor } from './build-descriptor'
import { EXACTLY_ONE, emitZod, REFUSING, ZodMapper } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const COMPONENTS: Record<string, SchemaObject> = {
  Status: { enum: ['draft', 'published'] },
  Priority: { enum: [1, 2] },
  Stage: { type: ['string', 'null'], enum: ['draft', 'published', null] },
  Reviewer: {
    type: 'object',
    properties: { name: { type: 'string', minLength: 1 } },
    required: ['name'],
    additionalProperties: false,
  },
  Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } },
}

/** The mapped expression, the Zod schema it evaluates to, and the warnings it raised. */
function map(schema: SchemaObject): { source: string; schema: z.ZodType; warnings: string[] } {
  const warnings: string[] = []
  const source = new ZodMapper(COMPONENTS, (message) => warnings.push(message)).map(schema, 'field')
  const { outputText } = ts.transpileModule(`${EXACTLY_ONE}\n${REFUSING}\nreturn ${source}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  })
  // oxlint-disable-next-line no-new-func -- evaluating generated source against the real zod
  const built = new Function('z', 'nonEmpty', outputText)(z, (item: z.ZodType) =>
    z.tuple([item], item),
  ) as z.ZodType
  return { source, schema: built, warnings }
}

const accepts = (schema: SchemaObject, value: unknown): boolean =>
  map(schema).schema.safeParse(value).success

describe('ZodMapper', () => {
  it('maps string length, pattern and format', () => {
    const name = { type: 'string', minLength: 2, maxLength: 4, pattern: '^[a-z]+$' }
    expect(map(name).source).toBe('z.string().min(2).max(4).regex(new RegExp("^[a-z]+$", \'u\'))')
    expect(accepts(name, 'abc')).toBe(true)
    expect(accepts(name, 'a')).toBe(false)
    expect(accepts(name, 'abcde')).toBe(false)
    expect(accepts(name, 'AB')).toBe(false)

    expect(accepts({ type: 'string', format: 'email' }, 'ada@example.com')).toBe(true)
    expect(accepts({ type: 'string', format: 'email' }, 'ada')).toBe(false)
    expect(accepts({ type: 'string', format: 'uri' }, 'https://example.com')).toBe(true)
    expect(accepts({ type: 'string', format: 'uri' }, 'not a uri')).toBe(false)
    expect(accepts({ type: 'string', format: 'date' }, '2024-01-01')).toBe(true)
    expect(accepts({ type: 'string', format: 'date' }, '2024-13-01')).toBe(false)
    const dateTime = { type: 'string', format: 'date-time' }
    expect(accepts(dateTime, '1969-09-26T00:00:00+00:00')).toBe(true)
    expect(accepts(dateTime, '1969-09-26T00:00:00Z')).toBe(true)
    expect(accepts(dateTime, '1969-09-26')).toBe(false)
    expect(
      accepts({ type: 'string', format: 'uuid' }, '5f1d7c2e-8a4b-4e6f-9c3d-2b1a0e9f8d7c'),
    ).toBe(true)
  })

  it('skips a format with no Zod mapping, with a warning', () => {
    const { source, warnings } = map({ type: 'string', format: 'iban' })
    expect(source).toBe('z.string()')
    expect(warnings).toEqual([expect.stringContaining('field has format "iban"')])
  })

  it('skips a pattern JavaScript cannot compile, with a warning, instead of throwing', () => {
    const { source, warnings } = map({ type: 'string', minLength: 1, pattern: '(?<' })
    expect(source).toBe('z.string().min(1)')
    expect(warnings).toEqual([expect.stringContaining("pattern JavaScript can't compile")])
  })

  it('compiles a pattern without the u flag when only that works', () => {
    expect(map({ type: 'string', pattern: '\\-' }).source).toBe(
      'z.string().regex(new RegExp("\\\\-"))',
    )
  })

  it('skips a keyword with no Zod mapping, with a warning', () => {
    const { source, warnings } = map({ type: 'string', contentSchema: { type: 'string' } })
    expect(source).toBe('z.string()')
    expect(warnings).toEqual([expect.stringContaining('field uses "contentSchema"')])
  })

  it('refuses a value the schema of a not accepts, the not taking the type without null', () => {
    const short = { type: ['string', 'null'], not: { minLength: 3 } }
    expect(map(short).source).toBe('refusing(z.string().nullable(), z.string().min(3))')
    expect(map(short).warnings).toEqual([])
    expect(accepts(short, 'ab')).toBe(true)
    expect(accepts(short, null)).toBe(true)
    expect(accepts(short, 'abc')).toBe(false)
    expect(accepts(short, 1)).toBe(false)

    const notX = { type: 'string', not: { const: 'x' } }
    expect(map(notX).source).toBe('refusing(z.string(), z.literal("x"))')
    expect(accepts(notX, 'y')).toBe(true)
    expect(accepts(notX, 'x')).toBe(false)

    // Beside inline cases the not takes their type, and refuses some of them.
    const cases = { enum: ['a', 'bb', 'ccc'], not: { maxLength: 1 } }
    expect(map(cases).source).toBe('refusing(z.enum(["a", "bb", "ccc"]), z.string().max(1))')
    expect(accepts(cases, 'bb')).toBe(true)
    expect(accepts(cases, 'a')).toBe(false)
    expect(accepts(cases, 'ccc')).toBe(true)

    // Behind a nullable anyOf, as a server writes a nullable value with a not.
    const wrapped = {
      type: ['string', 'null'],
      anyOf: [{ type: 'null' }, { not: { minLength: 3 } }],
    }
    expect(map(wrapped).source).toBe('refusing(z.string(), z.string().min(3)).nullable()')
    expect(accepts(wrapped, null)).toBe(true)
    expect(accepts(wrapped, 'ab')).toBe(true)
    expect(accepts(wrapped, 'abc')).toBe(false)

    // Beside an enum reference the not refuses the cases it lists.
    expect(map({ $ref: '#/components/schemas/Status', not: { enum: ['draft'] } }).source).toBe(
      'refusing(z.enum(["draft", "published"]), z.literal("draft"))',
    )
  })

  it('skips a not with a warning when Zod would skip a keyword of its schema', () => {
    const format = map({ type: 'string', not: { format: 'iban', minLength: 3 } })
    expect(format.source).toBe('z.string()')
    expect(format.warnings).toContain(
      'zod: field uses "not", which has no Zod mapping; the schema skips it.',
    )
    // With no type to give it, the not's schema would refuse every value.
    const untyped = map({ not: { minLength: 3 } })
    expect(untyped.source).toBe('z.unknown()')
    expect(untyped.warnings).toEqual([
      'zod: field uses "not", which has no Zod mapping; the schema skips it.',
    ])
  })

  it('ignores annotations and x- extensions', () => {
    const { warnings } = map({
      type: 'string',
      description: 'd',
      examples: ['a'],
      default: 'a',
      deprecated: true,
      'x-anything': 1,
    })
    expect(warnings).toEqual([])
  })

  it('maps number bounds, multipleOf and integer', () => {
    const rating = { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 }
    expect(map(rating).source).toBe('z.number().gt(0).lt(10)')
    expect(accepts(rating, 0)).toBe(false)
    expect(accepts(rating, 9.5)).toBe(true)
    const count = { type: 'integer', minimum: 0, maximum: 100, multipleOf: 10 }
    expect(map(count).source).toBe('z.int().gte(0).lte(100).multipleOf(10)')
    expect(accepts(count, 20)).toBe(true)
    expect(accepts(count, 25)).toBe(false)
    expect(accepts(count, 1.5)).toBe(false)
    expect(accepts(count, 110)).toBe(false)
  })

  it('reads a draft-4 boolean exclusiveMinimum against minimum', () => {
    expect(map({ type: 'number', minimum: 1, exclusiveMinimum: true }).source).toBe(
      'z.number().gt(1)',
    )
  })

  it('maps nullable types and type lists', () => {
    expect(map({ type: ['string', 'null'] }).source).toBe('z.string().nullable()')
    expect(map({ type: ['string', 'integer', 'boolean'] }).source).toBe(
      'z.union([z.string(), z.int(), z.boolean()])',
    )
    expect(map({ type: 'null' }).source).toBe('z.null()')
  })

  it('maps enum and const', () => {
    expect(map({ type: 'string', enum: ['a', 'b'] }).source).toBe('z.enum(["a", "b"])')
    expect(map({ enum: [1, 'two', null] }).source).toBe('z.literal([1, "two"]).nullable()')
    expect(map({ type: 'string', const: 'vinyl' }).source).toBe('z.literal("vinyl")')
    expect(accepts({ const: true }, true)).toBe(true)
    expect(accepts({ const: true }, false)).toBe(false)
  })

  it('expands a $ref, with the keywords beside it applied on top', () => {
    expect(map({ $ref: '#/components/schemas/Status' }).source).toBe(
      'z.enum(["draft", "published"])',
    )
    expect(map({ $ref: '#/components/schemas/Priority', type: 'integer' }).source).toBe(
      'z.literal([1, 2])',
    )
    expect(map({ $ref: '#/components/schemas/Reviewer' }).source).toBe(
      'z.strictObject({ name: z.string().min(1) })',
    )
  })

  it('intersects an enum $ref with the keywords beside it that rule out values', () => {
    const status = '#/components/schemas/Status'
    const priority = '#/components/schemas/Priority'
    expect(map({ $ref: status, enum: ['draft'], minLength: 6 }).source).toBe(
      'z.intersection(z.string().min(6), z.literal("draft"))',
    )
    expect(accepts({ $ref: status, enum: ['draft'], minLength: 6 }, 'draft')).toBe(false)
    expect(map({ $ref: status, pattern: '^p' }).source).toBe(
      'z.intersection(z.string().regex(new RegExp("^p", \'u\')), z.enum(["draft", "published"]))',
    )
    expect(accepts({ $ref: status, pattern: '^p' }, 'published')).toBe(true)
    expect(accepts({ $ref: status, pattern: '^p' }, 'draft')).toBe(false)
    expect(map({ $ref: priority, minimum: 2, maximum: 2 }).source).toBe(
      'z.intersection(z.int().gte(2).lte(2), z.literal([1, 2]))',
    )
    expect(accepts({ $ref: priority, minimum: 2, maximum: 2 }, 2)).toBe(true)
    expect(accepts({ $ref: priority, minimum: 2, maximum: 2 }, 1)).toBe(false)
    const atLeastOneOf = { $ref: status, anyOf: [{ minLength: 10 }, { maxLength: 5 }] }
    expect(map(atLeastOneOf).source).toBe(
      'z.intersection(z.union([z.string().min(10), z.string().max(5)]), z.enum(["draft", "published"]))',
    )
    expect(accepts(atLeastOneOf, 'draft')).toBe(true)
    expect(accepts(atLeastOneOf, 'published')).toBe(false)
    expect(map({ $ref: status, enum: [] }).source).toBe('z.never()')
    // The keywords don't apply to a null case, so null stays outside the intersection.
    const stage = { $ref: '#/components/schemas/Stage', minLength: 6 }
    expect(map(stage).source).toBe(
      'z.intersection(z.string().min(6), z.enum(["draft", "published"])).nullable()',
    )
    expect(accepts(stage, null)).toBe(true)
    expect(accepts(stage, 'draft')).toBe(false)
  })

  it('intersects an inline enum or const with the keywords beside it that rule out values', () => {
    const short = { type: 'string', enum: ['ab', 'c'], minLength: 2 }
    expect(map(short).source).toBe('z.intersection(z.string().min(2), z.enum(["ab", "c"]))')
    expect(accepts(short, 'ab')).toBe(true)
    expect(accepts(short, 'c')).toBe(false)

    const nullableShort = { type: ['string', 'null'], enum: ['ab', 'c', null], minLength: 2 }
    expect(map(nullableShort).source).toBe(
      'z.intersection(z.string().min(2), z.enum(["ab", "c"])).nullable()',
    )
    expect(accepts(nullableShort, null)).toBe(true)
    expect(accepts(nullableShort, 'ab')).toBe(true)
    expect(accepts(nullableShort, 'c')).toBe(false)

    const single = { type: 'string', enum: ['c'], minLength: 2 }
    expect(map(single).source).toBe('z.intersection(z.string().min(2), z.literal("c"))')
    expect(accepts(single, 'c')).toBe(false)
    const constant = { type: 'string', const: 'vinyl', pattern: '^v' }
    expect(map(constant).source).toBe(
      'z.intersection(z.string().regex(new RegExp("^v", \'u\')), z.literal("vinyl"))',
    )
    expect(accepts({ type: 'string', const: 'cd', pattern: '^v' }, 'cd')).toBe(false)

    const levels = { type: 'integer', enum: [1, 2, 3], minimum: 2, multipleOf: 3 }
    expect(map(levels).source).toBe(
      'z.intersection(z.int().gte(2).multipleOf(3), z.literal([1, 2, 3]))',
    )
    expect(accepts(levels, 3)).toBe(true)
    expect(accepts(levels, 2)).toBe(false)
    // With no type declared, the checks take the cases' type.
    expect(map({ enum: [1, 2], maximum: 1 }).source).toBe(
      'z.intersection(z.int().lte(1), z.literal([1, 2]))',
    )

    const either = {
      type: 'string',
      enum: ['draft', 'archive'],
      anyOf: [{ minLength: 8 }, { maxLength: 5 }],
    }
    expect(map(either).source).toBe(
      'z.intersection(z.union([z.string().min(8), z.string().max(5)]), z.enum(["draft", "archive"]))',
    )
    expect(accepts(either, 'draft')).toBe(true)
    expect(accepts(either, 'archive')).toBe(false)

    const list = { type: 'array', items: short }
    expect(map(list).source).toBe('z.array(z.intersection(z.string().min(2), z.enum(["ab", "c"])))')
    expect(accepts(list, ['ab'])).toBe(true)
    expect(accepts(list, ['ab', 'c'])).toBe(false)
    const nested = {
      type: 'object',
      properties: { inner: { type: 'object', properties: { code: short }, required: ['code'] } },
      required: ['inner'],
    }
    expect(accepts(nested, { inner: { code: 'ab' } })).toBe(true)
    expect(accepts(nested, { inner: { code: 'c' } })).toBe(false)
  })

  it('maps an inline enum as before when nothing beside it rules out a value', () => {
    expect(map({ type: 'string', enum: ['ab', 'c'], description: 'x' }).source).toBe(
      'z.enum(["ab", "c"])',
    )
    // Length keywords don't apply to integers, so they check nothing.
    expect(map({ type: 'integer', enum: [1, 2], minLength: 2 }).source).toBe('z.literal([1, 2])')
    // A number's format checks nothing in Zod either, as on a plain number.
    expect(map({ type: 'integer', enum: [1, 2], format: 'int32' })).toMatchObject({
      source: 'z.literal([1, 2])',
      warnings: [],
    })
  })

  it('skips a format with no Zod mapping beside an enum with a warning, inline or referenced', () => {
    const warning = 'zod: field has format "iban", which has no Zod mapping; the schema skips it.'
    expect(map({ type: 'string', enum: ['ab'], format: 'iban' })).toMatchObject({
      source: 'z.literal("ab")',
      warnings: [warning],
    })
    expect(map({ $ref: '#/components/schemas/Status', format: 'iban' })).toMatchObject({
      source: 'z.enum(["draft", "published"])',
      warnings: [warning],
    })
    expect(
      map({ $ref: '#/components/schemas/Status', enum: ['draft'], format: 'iban', minLength: 2 }),
    ).toMatchObject({
      source: 'z.intersection(z.string().min(2), z.literal("draft"))',
      warnings: [warning],
    })
    expect(map({ type: 'string', const: 'ab', format: 'iban' }).warnings).toEqual([warning])
  })

  it('stops at a self-referential $ref with a warning', () => {
    const { source, warnings } = map({ $ref: '#/components/schemas/Node' })
    expect(source).toBe('z.looseObject({ child: z.exactOptional(z.unknown()) })')
    expect(warnings).toEqual([expect.stringContaining('refers to Node inside itself')])
  })

  it('maps arrays: items, bounds and uniqueness', () => {
    const tags = { type: 'array', items: { type: 'string' }, maxItems: 2, uniqueItems: true }
    expect(accepts(tags, ['a', 'b'])).toBe(true)
    expect(accepts(tags, ['a', 'b', 'c'])).toBe(false)
    expect(accepts(tags, ['a', 'a'])).toBe(false)
    expect(accepts(tags, [1])).toBe(false)

    const nonEmpty = { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 3 }
    expect(map(nonEmpty).source).toBe(
      'nonEmpty(z.string()).check(z.minLength(2)).check(z.maxLength(3))',
    )
    expect(accepts(nonEmpty, [])).toBe(false)
    expect(accepts(nonEmpty, ['a'])).toBe(false)
    expect(accepts(nonEmpty, ['a', 'b'])).toBe(true)
    expect(accepts(nonEmpty, ['a', 'b', 'c', 'd'])).toBe(false)
  })

  it('maps objects by their required members and additionalProperties', () => {
    const closed = {
      type: 'object',
      properties: { street: { type: 'string' }, city: { type: 'string' } },
      required: ['street'],
      additionalProperties: false,
    }
    expect(map(closed).source).toBe(
      'z.strictObject({ street: z.string(), city: z.exactOptional(z.string()) })',
    )
    expect(accepts(closed, { street: 'Main' })).toBe(true)
    expect(accepts(closed, { city: 'Leeds' })).toBe(false)
    expect(accepts(closed, { street: 'Main', zip: '1' })).toBe(false)

    const open = { type: 'object', properties: { a: { type: 'string' } } }
    expect(map(open).source).toBe('z.looseObject({ a: z.exactOptional(z.string()) })')
    expect(map({ type: 'object', additionalProperties: { type: 'string' } }).source).toBe(
      'z.record(z.string(), z.string())',
    )
    expect(map({ type: 'object' }).source).toBe('z.record(z.string(), z.unknown())')
    const row = {
      type: 'object',
      properties: { Key: { type: 'string' } },
      required: ['Key'],
      additionalProperties: { type: ['string', 'null'] },
      maxProperties: 2,
    }
    expect(accepts(row, { Key: 'k', other: null })).toBe(true)
    expect(accepts(row, { Key: 'k', other: 1 })).toBe(false)
    expect(accepts(row, { Key: 'k', a: 'a', b: 'b' })).toBe(false)
  })

  it('maps a oneOf with a discriminator to a discriminated union, nullable by its null branch', () => {
    const format = {
      oneOf: [
        {
          type: 'object',
          properties: { medium: { type: 'string', const: 'cd' }, discs: { type: 'integer' } },
          required: ['medium', 'discs'],
          additionalProperties: false,
        },
        {
          type: 'object',
          properties: { medium: { type: 'string', const: 'digital' } },
          required: ['medium'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
      discriminator: { propertyName: 'medium' },
    }
    const { source, schema } = map(format)
    expect(source).toMatch(/^z\.discriminatedUnion\("medium", \[.*\]\)\.nullable\(\)$/)
    expect(schema.safeParse({ medium: 'cd', discs: 2 }).success).toBe(true)
    expect(schema.safeParse(null).success).toBe(true)
    expect(schema.safeParse({ medium: 'cd' }).error?.issues.map((i) => i.path)).toEqual([['discs']])
  })

  it('maps any other oneOf or anyOf to a union, giving untyped branches the parent type', () => {
    expect(map({ oneOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] }).source).toBe(
      'z.union([z.string(), z.int().gte(0)])',
    )
    expect(map({ type: 'string', anyOf: [{ minLength: 3 }, { format: 'email' }] }).source).toBe(
      'z.union([z.string().min(3), z.email()])',
    )
  })

  it('makes a oneOf of constraints exclusive, refusing a value that meets several branches', () => {
    // abc meets both branches, xyz and ab one each, and b neither.
    const branches = [{ minLength: 3 }, { pattern: '^a' }]
    const exclusive = { type: 'string', oneOf: branches }
    expect(map(exclusive).source).toBe(
      'exactlyOne(z.string().min(3), z.string().regex(new RegExp("^a", \'u\')))',
    )
    expect(accepts(exclusive, 'xyz')).toBe(true)
    expect(accepts(exclusive, 'ab')).toBe(true)
    expect(accepts(exclusive, 'abc')).toBe(false)
    expect(accepts(exclusive, 'b')).toBe(false)
    expect(
      map(exclusive)
        .schema.safeParse('abc')
        .error?.issues.map((i) => i.message),
    ).toEqual(['Must meet exactly one of the oneOf constraints, not several'])

    const multiples = { type: 'integer', oneOf: [{ multipleOf: 2 }, { multipleOf: 3 }] }
    expect(accepts(multiples, 4)).toBe(true)
    expect(accepts(multiples, 9)).toBe(true)
    expect(accepts(multiples, 6)).toBe(false)
    expect(accepts(multiples, 5)).toBe(false)
  })

  it('keeps an exclusive oneOf inside an intersection, a nullable field, enum cases and list items', () => {
    const intersected = {
      type: 'string',
      maxLength: 4,
      oneOf: [{ minLength: 3 }, { pattern: '^a' }],
    }
    expect(map(intersected).source).toBe(
      'z.intersection(z.string().max(4), exactlyOne(z.string().min(3), z.string().regex(new RegExp("^a", \'u\'))))',
    )
    expect(accepts(intersected, 'xyz')).toBe(true)
    expect(accepts(intersected, 'abc')).toBe(false)
    expect(accepts(intersected, 'xyzab')).toBe(false)
    expect(accepts(intersected, 'b')).toBe(false)

    const nullableType = { type: ['string', 'null'], oneOf: [{ minLength: 3 }, { pattern: '^a' }] }
    expect(map(nullableType).source).toBe(
      'exactlyOne(z.string().min(3), z.string().regex(new RegExp("^a", \'u\'))).nullable()',
    )
    const nullableBranch = {
      type: ['string', 'null'],
      anyOf: [{ type: 'null' }, { oneOf: [{ minLength: 3 }, { pattern: '^a' }] }],
    }
    for (const nullableField of [nullableType, nullableBranch]) {
      expect(accepts(nullableField, null)).toBe(true)
      expect(accepts(nullableField, 'xyz')).toBe(true)
      expect(accepts(nullableField, 'abc')).toBe(false)
      expect(accepts(nullableField, 'b')).toBe(false)
    }

    const cases = {
      type: 'string',
      enum: ['abc', 'xyz', 'ab', 'b'],
      oneOf: [{ minLength: 3 }, { pattern: '^a' }],
    }
    expect(accepts(cases, 'xyz')).toBe(true)
    expect(accepts(cases, 'ab')).toBe(true)
    expect(accepts(cases, 'abc')).toBe(false)
    expect(accepts(cases, 'b')).toBe(false)
    expect(accepts(cases, 'xyzw')).toBe(false)

    const list = {
      type: 'array',
      items: { type: 'string', oneOf: [{ minLength: 3 }, { pattern: '^a' }] },
    }
    expect(accepts(list, ['xyz', 'ab'])).toBe(true)
    expect(accepts(list, ['xyz', 'abc'])).toBe(false)
    expect(accepts(list, ['b'])).toBe(false)
  })

  it('keeps a oneOf of constraints a union, with a warning, when Zod skips a branch', () => {
    const { source, warnings } = map({
      type: 'string',
      oneOf: [{ format: 'iban' }, { minLength: 3 }],
    })
    expect(source).toBe('z.union([z.string(), z.string().min(3)])')
    expect(warnings).toContain(
      "zod: field.oneOf has branches Zod can't tell apart; the schema accepts a value meeting more than one of them.",
    )
  })

  it('makes a oneOf of object constraints exclusive, checking the members each requires', () => {
    const contact = {
      type: ['object', 'null'],
      additionalProperties: {},
      anyOf: [
        { type: 'null' },
        {
          oneOf: [{ required: ['email'] }, { required: ['phone'] }],
          discriminator: { propertyName: 'kind' },
        },
      ],
    }
    const { source, warnings } = map(contact)
    expect(warnings).toEqual([])
    expect(source).toBe(
      'exactlyOne(z.record(z.string(), z.unknown()).refine((value) => "email" in value, "Must have the \'email\' member"), z.record(z.string(), z.unknown()).refine((value) => "phone" in value, "Must have the \'phone\' member")).nullable()',
    )
    expect(accepts(contact, null)).toBe(true)
    expect(accepts(contact, { email: 'a' })).toBe(true)
    expect(accepts(contact, { phone: '1', note: 'x' })).toBe(true)
    expect(accepts(contact, { email: 'a', phone: '1' })).toBe(false)
    expect(accepts(contact, {})).toBe(false)

    const sized = {
      type: 'object',
      oneOf: [{ maxProperties: 1 }, { properties: { a: { type: 'string' } }, required: ['a'] }],
    }
    expect(accepts(sized, { b: 1 })).toBe(true)
    expect(accepts(sized, { a: 'x', b: 1 })).toBe(true)
    expect(accepts(sized, { a: 'x' })).toBe(false)
    expect(accepts(sized, { b: 1, c: 2 })).toBe(false)
  })

  it("intersects allOf members, and the node's own keywords beside a combinator", () => {
    const dimensions = {
      allOf: [
        { type: 'object', properties: { w: { type: 'number' } }, required: ['w'] },
        { type: 'object', properties: { d: { type: 'number' } } },
      ],
    }
    expect(accepts(dimensions, { w: 1, d: 2 })).toBe(true)
    expect(accepts(dimensions, { d: 2 })).toBe(false)
    expect(map({ type: 'string', maxLength: 3, anyOf: [{ minLength: 1 }] }).source).toBe(
      'z.intersection(z.string().max(3), z.string().min(1))',
    )
  })
})

const load = (name: 'music-catalog.openapi.json' | 'contract-witness.json'): OpenApiDocument =>
  JSON.parse(readFileSync(documentPath(name), 'utf8')) as OpenApiDocument

describe('emitZod', () => {
  it('emits a header, the zod import, a schema per write and the inputSchemas map', () => {
    const doc = load('music-catalog.openapi.json')
    const warnings: string[] = []
    const source = emitZod(doc, buildDescriptor(doc), (message) => warnings.push(message))
    expect(source).toContain('AUTO-GENERATED by @haddowg/json-api-codegen')
    expect(source).toContain("import { z } from 'zod'")
    expect(source).toContain('export const albumsCreateSchema = z.object({')
    expect(source).toContain(
      '  albums: { create: albumsCreateSchema, update: albumsUpdateSchema },',
    )
    // A singleton has no create, and its update carries the resource id.
    expect(source).toContain('  accounts: { update: accountsUpdateSchema },')
    expect(source).toMatch(
      /export const accountsUpdateSchema = z\.object\(\{[^]*?\n {2}id: z\.string\(\),/,
    )
    expect(warnings).toEqual([])
  })

  it('types id on create by the client-id policy', () => {
    const doc = load('music-catalog.openapi.json')
    const source = emitZod(doc, buildDescriptor(doc), () => {})
    const block = (name: string): string =>
      new RegExp(`export const ${name} = z\\.object\\(\\{[^]*?\\n\\}\\)`).exec(source)![0]
    expect(block('albumsCreateSchema')).toContain('id: z.exactOptional(z.never())')
  })

  it('requires, and refuses null and empty for, a relation as each write does', () => {
    const doc = load('contract-witness.json')
    const source = emitZod(doc, buildDescriptor(doc), () => {})
    const block = (name: string): string =>
      new RegExp(`export const ${name} = z\\.object\\(\\{[^]*?\\n\\}\\)`).exec(source)![0]
    // people.company is required on create and refuses null on both, but relates to no declared type.
    expect(block('peopleCreateSchema')).toContain('  company: z.never(),')
    expect(block('peopleUpdateSchema')).toContain('  company: z.exactOptional(z.never()),')
    expect(block('tagsCreateSchema')).toContain('  articles: nonEmpty(tagsRefs["articles"]),')
    expect(block('tagsUpdateSchema')).toContain(
      '  articles: z.exactOptional(z.array(tagsRefs["articles"])),',
    )
    expect(source).toContain('const nonEmpty = <T extends z.ZodType>(item: T) =>')
  })

  it('maps $pivot and $meta from their schemas, and $pivot from the descriptor when inlined', () => {
    const doc = load('music-catalog.openapi.json')
    const source = emitZod(doc, buildDescriptor(doc), () => {})
    const pivot = 'z.strictObject({ position: z.int().gte(1), weight: z.exactOptional(z.int()) })'
    expect(source).toContain(`$pivot: z.exactOptional(${pivot})`)
    expect(source).toContain(
      '$meta: z.exactOptional(z.strictObject({ editorNote: z.exactOptional(z.string().max(500)) })),',
    )
    // An older document inlines the write pivot, so only the descriptor's hints describe it.
    const older = load('music-catalog.openapi.json')
    const schemas = older.components!.schemas!
    const write = schemas['PlaylistsOrderedTracksWriteRelationship']!
    const meta = (write.properties!['data'] as SchemaObject).items as SchemaObject
    const narrowing = meta.allOf![1]!.properties!['meta'] as SchemaObject
    narrowing.properties!['pivot'] = schemas['PlaylistsOrderedTracksWritePivot']!
    const inlined = emitZod(older, buildDescriptor(older), () => {})
    expect(inlined).not.toContain(pivot)
    expect(inlined).toContain(
      '$pivot: z.exactOptional(z.strictObject({ position: z.int(), weight: z.exactOptional(z.int()) }))',
    )
  })

  it('maps the contract witness without warnings', () => {
    const doc = load('contract-witness.json')
    const warnings: string[] = []
    emitZod(doc, buildDescriptor(doc), (message) => warnings.push(message))
    expect(warnings).toEqual([])
  })
})
