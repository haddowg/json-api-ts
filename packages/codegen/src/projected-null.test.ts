import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument } from './openapi'
import { documentPath } from '../test/documents'

/**
 * A document core projected from a server whose nullable fields admit null through an `anyOf`
 * beside the value's own constraints, `{ type: [..., 'null'], anyOf: [{ type: 'null' }, {...}] }`,
 * because `null` would otherwise meet a `oneOf` of untyped branches, fail a `not` or miss a
 * `const`. `contact` is a discriminated oneOf of required members on an open object, `notShort` a
 * not, `alternativeNot` an anyOf beside a not, and `notIn` a not listing a value with no wrapper,
 * beside fields that keep their older shapes. The pinned witness carries a oneOf of two lengths
 * and a const.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../test/fixtures/projected-null.openapi.json', import.meta.url)),
    'utf8',
  ),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-projected-null-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Type-check a generated module against the client's source and zod, returning the error messages. */
function typecheck(code: string): string[] {
  const file = join(scratch, 'client.gen.ts')
  writeFileSync(file, code)
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    paths: {
      '@haddowg/json-api-client': [
        fileURLToPath(new URL('../../client/src/index.ts', import.meta.url)),
      ],
      zod: [dirname(createRequire(import.meta.url).resolve('zod/package.json'))],
    },
  })
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

const descriptor = buildDescriptor(doc)
const source = emit(doc, descriptor)
const warnings: string[] = []
const zodSource = emitZod(doc, descriptor, (message) => warnings.push(message))

/** The generated Zod module's input schemas, evaluated against the real zod. */
function zodSchemas(module = zodSource): { create: z.ZodType; update: z.ZodType } {
  const { outputText } = ts.transpileModule(module, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports: Record<string, unknown> = {}
  // oxlint-disable-next-line no-new-func -- evaluating generated source against the real zod
  new Function('require', 'exports', outputText)(() => ({ z }), exports)
  const schemas = exports['inputSchemas'] as Record<
    string,
    { create: z.ZodType; update: z.ZodType }
  >
  return schemas['articles']!
}

/** The member types of a generated interface by name. */
function members(name: string, code = source): Record<string, string> {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(code)
  expect(body, name).not.toBeNull()
  const out: Record<string, string> = {}
  for (const line of body![1]!.split('\n').map((entry) => entry.trim())) {
    const member = /^(\w+)\??: (.*)$/.exec(line)
    if (member !== null) {
      out[member[1]!] = member[2]!
    }
  }
  return out
}

/** Each wrapped field's type, the same on the read, the create and the update. */
const TYPES: Record<string, string> = {
  contact: 'Record<string, unknown> | null',
  notShort: 'string | null',
  alternativeNot: 'string | null',
  notIn: 'string | null',
  listed: '"a" | "b" | null',
}

/** Values each field takes, and values it refuses, as the server checks them. */
const CHECKS: Record<string, { accepts: unknown[]; refuses: unknown[] }> = {
  // Exactly one of an email or a phone member.
  contact: {
    accepts: [null, { email: 'a' }, { phone: '1', note: 'x' }],
    refuses: [{ email: 'a', phone: '1' }, {}, 'a'],
  },
  notShort: { accepts: [null, 'ab'], refuses: ['abc', 1] },
  // At least five characters or x, and not empty.
  alternativeNot: { accepts: [null, 'abcde', 'x'], refuses: ['ab', ''] },
  notIn: { accepts: [null, 'y'], refuses: ['x'] },
}

describe('nullable values behind an anyOf', () => {
  it('types each field, a const or enum behind the null branch as its literals', () => {
    for (const name of [
      'ArticlesAttributes',
      'ArticlesCreateAttributes',
      'ArticlesUpdateAttributes',
    ]) {
      const types = members(name)
      for (const [field, type] of Object.entries(TYPES)) {
        expect(types[field], `${field} on ${name}`).toBe(type)
      }
    }
  })

  it('maps every condition into the Zod schemas without warnings', () => {
    expect(warnings).toEqual([])
    const create = /export const articlesCreateSchema = [\s\S]*?\n\}\)/.exec(zodSource)![0]
    const email =
      'z.record(z.string(), z.unknown()).refine((value) => "email" in value, "Must have the \'email\' member")'
    const phone =
      'z.record(z.string(), z.unknown()).refine((value) => "phone" in value, "Must have the \'phone\' member")'
    expect(create).toContain(`contact: z.exactOptional(exactlyOne(${email}, ${phone}).nullable()),`)
    expect(create).toContain(
      'notShort: z.exactOptional(refusing(z.string(), z.string().min(3)).nullable()),',
    )
    expect(create).toContain(
      'alternativeNot: z.exactOptional(refusing(z.union([z.string().min(5), z.literal("x")]), z.string().max(0)).nullable()),',
    )
    expect(create).toContain(
      'notIn: z.exactOptional(refusing(z.string().nullable(), z.literal("x"))),',
    )
  })

  it('takes null and valid values in Zod, and refuses the rest', () => {
    const { create, update } = zodSchemas()
    for (const [field, { accepts, refuses }] of Object.entries(CHECKS)) {
      for (const schema of [create, update]) {
        for (const value of accepts) {
          expect(
            schema.safeParse({ [field]: value }).success,
            `${field} ${JSON.stringify(value)}`,
          ).toBe(true)
        }
        for (const value of refuses) {
          expect(
            schema.safeParse({ [field]: value }).success,
            `${field} ${JSON.stringify(value)}`,
          ).toBe(false)
        }
      }
    }
  })

  it('compiles the Zod module, with its helpers', () => {
    expect(zodSource).toContain('const exactlyOne = ')
    expect(zodSource).toContain('const refusing = ')
    expect(typecheck(zodSource)).toEqual([])
  })

  it('compiles to a client taking null for each wrapped field', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  await api.articles.id('a-1').update({ contact: null, notShort: null, alternativeNot: null, notIn: null })",
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})

/**
 * Core's witness admits null through an `anyOf` beside `code`, a oneOf of two lengths with untyped
 * branches, and beside `edition`, a const.
 */
describe('nullable values behind an anyOf in the pinned witness', () => {
  const witness = JSON.parse(
    readFileSync(documentPath('contract-witness.json'), 'utf8'),
  ) as OpenApiDocument
  const witnessDescriptor = buildDescriptor(witness)
  const witnessSource = emit(witness, witnessDescriptor)
  const witnessWarnings: string[] = []
  const witnessZod = emitZod(witness, witnessDescriptor, (message) => witnessWarnings.push(message))

  /** Values each field takes on an update, and values it refuses. */
  const WITNESS_CHECKS: Record<string, { accepts: unknown[]; refuses: unknown[] }> = {
    // At most two characters or at least five, not both.
    code: { accepts: [null, 'ab', 'abcde'], refuses: ['abc', 7] },
    edition: { accepts: [null, 'first'], refuses: ['second'] },
  }

  it('types each field, the const behind the null branch as its literal', () => {
    for (const name of [
      'ArticlesAttributes',
      'ArticlesCreateAttributes',
      'ArticlesUpdateAttributes',
    ]) {
      const types = members(name, witnessSource)
      expect(types['code'], `code on ${name}`).toBe('string | null')
      expect(types['edition'], `edition on ${name}`).toBe('"first" | null')
    }
  })

  it('maps both into the Zod schemas without warnings', () => {
    expect(witnessWarnings).toEqual([])
    for (const name of ['articlesCreateSchema', 'articlesUpdateSchema']) {
      const schema = new RegExp(`export const ${name} = [\\s\\S]*?\\n\\}\\)`).exec(witnessZod)![0]
      expect(schema, name).toContain(
        'code: z.exactOptional(exactlyOne(z.string().max(2), z.string().min(5)).nullable()),',
      )
      expect(schema, name).toContain('edition: z.exactOptional(z.literal("first").nullable()),')
    }
  })

  it('takes null and valid values in Zod, and refuses the rest', () => {
    const { update } = zodSchemas(witnessZod)
    for (const [field, { accepts, refuses }] of Object.entries(WITNESS_CHECKS)) {
      for (const value of accepts) {
        expect(
          update.safeParse({ [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(true)
      }
      for (const value of refuses) {
        expect(
          update.safeParse({ [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(false)
      }
    }
  })

  it('compiles to a client typing a nullable const as its literal', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('a-1')",
      "  const edition: 'first' | null = article.edition",
      "  await api.articles.id('a-1').update({ edition: 'first' })",
      "  await api.articles.id('a-1').update({ edition: null, code: null })",
      '  // @ts-expect-error -- the const behind the null branch is the only string it takes.',
      "  await api.articles.id('a-1').update({ edition: 'second' })",
      '  // @ts-expect-error -- a const read is not any string.',
      '  const loose: "second" | null = article.edition',
      '  void [edition, loose]',
      '}',
    ]
    expect(typecheck(`${witnessSource}\n${probes.join('\n')}\n`)).toEqual([])
  })
})
