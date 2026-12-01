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

/**
 * A document core projected from a server whose fields repeat a constraint: two `atLeastOneOf`,
 * an `anyOf` beside a `oneOf`, both on a nullable field, two patterns, two fractional
 * `multipleOf`, and the `Status` enum (`draft`, `published`, `archived`) referenced beside a second
 * pattern, a second `atLeastOneOf`, a nullable read and an `in()` narrowing, plus list items and a
 * nested object doing the same. Core writes a repeated keyword in an `allOf` beside the first, and
 * an enum reference sharing that `allOf` with the other conditions.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../test/fixtures/combined-constraints.openapi.json', import.meta.url)),
    'utf8',
  ),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-combined-constraints-'))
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
function zodSchemas(): { create: z.ZodType; update: z.ZodType } {
  const { outputText } = ts.transpileModule(zodSource, {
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

/** The members of a generated interface by name, each with the TSDoc above it. */
function members(name: string): Record<string, { type: string; doc: string }> {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(source)
  expect(body, name).not.toBeNull()
  const out: Record<string, { type: string; doc: string }> = {}
  let comment: string[] = []
  for (const line of body![1]!.split('\n').map((entry) => entry.trim())) {
    const member = /^(\w+)\??: (.*)$/.exec(line)
    if (member === null) {
      comment.push(line)
      continue
    }
    out[member[1]!] = { type: member[2]!, doc: comment.join('\n') }
    comment = []
  }
  return out
}

const read = members('ArticlesAttributes')
const create = members('ArticlesCreateAttributes')
const update = members('ArticlesUpdateAttributes')

/** Each field's type on the read, the create and the update. */
const TYPES: Record<string, [read: string, create: string, update: string]> = {
  oneAlternative: ['string', 'string', 'string'],
  twoAlternatives: ['string', 'string', 'string'],
  twoShapes: ['string', 'string', 'string'],
  nullableAlternatives: ['string | null', 'string | null', 'string | null'],
  twoPatterns: ['string', 'string', 'string'],
  nullablePatterns: ['string | null', 'string | null', 'string | null'],
  twoMultiples: ['number', 'number', 'number'],
  integerMultiples: ['number', 'number', 'number'],
  plainStatus: ['Status', 'Status', 'Status'],
  // An enum reference sharing its allOf with another condition stays the enum.
  patternedStatus: ['Status', 'Status', 'Status'],
  alternativeStatus: ['Status', 'Status', 'Status'],
  nullableStatus: ['Status | null', 'Status | null', 'Status | null'],
  narrowedStatus: [
    'Extract<Status, "draft" | "archived">',
    'Extract<Status, "draft" | "archived">',
    'Extract<Status, "draft" | "archived">',
  ],
  words: ['[string, ...string[]]', '[string, ...string[]]', '[string, ...string[]]'],
  review: ['{ code: string }', '{ code: string }', '{ code?: string }'],
}

/** A valid create, to which each Zod check adds the field it probes. */
const VALID = {
  oneAlternative: 'x',
  twoAlternatives: 'x',
  twoShapes: 'zzzzz',
  twoPatterns: 'abz',
  twoMultiples: 1.5,
  integerMultiples: 24,
  plainStatus: 'draft',
  patternedStatus: 'archived',
  alternativeStatus: 'draft',
  narrowedStatus: 'archived',
  words: ['az'],
  review: { code: 'x' },
}

/** Values each field takes, and values it refuses, as the server checks them. */
const CHECKS: Record<string, { accepts: unknown[]; refuses: unknown[] }> = {
  oneAlternative: { accepts: ['x', 'fives'], refuses: ['four'] },
  // At least five characters or x, and at most one character or yyyyy.
  twoAlternatives: { accepts: ['x', 'yyyyy'], refuses: ['fives', 'y', ''] },
  // At most four characters or zzzzz, and exactly one of at least three characters or x. No
  // value meets both, and ab meets neither.
  twoShapes: { accepts: ['zzzzz', 'abc', 'x'], refuses: ['abcde', 'ab'] },
  nullableAlternatives: { accepts: ['x', null], refuses: ['fives', 'y', 'anything'] },
  twoPatterns: { accepts: ['abz'], refuses: ['ab', 'bz'] },
  nullablePatterns: { accepts: ['az', null], refuses: ['a', 'z'] },
  twoMultiples: { accepts: [1.5, 3], refuses: [0.5, 0.3, 1] },
  integerMultiples: { accepts: [12, 24], refuses: [4, 6] },
  plainStatus: { accepts: ['archived'], refuses: ['other'] },
  // A Status starting with a lower-case letter and ending in d.
  patternedStatus: { accepts: ['archived', 'published'], refuses: ['draft', 'abcd'] },
  // At least six characters or draft, at most five characters or archived, and a Status.
  alternativeStatus: { accepts: ['draft', 'archived'], refuses: ['published', 'abcdef'] },
  nullableStatus: { accepts: ['archived', null], refuses: ['draft', 'abcd'] },
  narrowedStatus: { accepts: ['archived'], refuses: ['draft', 'published', 'abcd'] },
  words: { accepts: [['az', 'abz']], refuses: [['a'], ['ab'], []] },
  review: { accepts: [{ code: 'x' }], refuses: [{ code: 'y' }, { code: 'fives' }] },
}

/**
 * Core writes a constraint that repeats beside the first, in an `allOf`, and an `anyOf` and a
 * `oneOf` side by side. An enum reference shares that `allOf` with the other conditions.
 */
describe('combined constraints', () => {
  it('types each field on the read, the create and the update', () => {
    for (const [field, [onRead, onCreate, onUpdate]] of Object.entries(TYPES)) {
      expect(read[field]?.type, `${field} on read`).toBe(onRead)
      expect(create[field]?.type, `${field} on create`).toBe(onCreate)
      expect(update[field]?.type, `${field} on update`).toBe(onUpdate)
    }
  })

  it('tags every repeated keyword, and none of the alternatives', () => {
    const tags = (field: string) =>
      create[field]!.doc.split('\n').flatMap((line) => /@\w+ .*?(?= \*\/|$)/.exec(line) ?? [])
    expect(tags('twoPatterns')).toEqual(['@pattern `^a`', '@pattern `z$`', '@minLength 1'])
    expect(tags('nullablePatterns')).toEqual(['@pattern `^a`', '@pattern `z$`'])
    expect(tags('patternedStatus')).toEqual(['@pattern `^[a-z]`', '@pattern `d$`'])
    expect(tags('twoMultiples')).toEqual(['@multipleOf 0.5', '@multipleOf 0.3'])
    // A length an alternative constraint names isn't one the value must meet.
    expect(tags('alternativeStatus')).toEqual([])
    expect(tags('twoShapes')).toEqual(['@minLength 1'])
  })

  it('maps every condition into the Zod schemas', () => {
    expect(warnings).toEqual([])
    const schema = (name: string) =>
      new RegExp(`export const ${name} = [\\s\\S]*?\\n\\}\\)`).exec(zodSource)![0]
    const createSchema = schema('articlesCreateSchema')
    const status = 'z.enum(["draft", "published", "archived"])'
    const lower = 'z.string().regex(new RegExp("^[a-z]", \'u\'))'
    const endsD = 'z.string().regex(new RegExp("d$", \'u\'))'
    const fives = 'z.union([z.string().min(5), z.literal("x")])'
    const ones = 'z.union([z.string().max(1), z.literal("yyyyy")])'
    expect(createSchema).toContain(
      `twoAlternatives: z.intersection(z.intersection(z.string().min(1), ${fives}), ${ones}),`,
    )
    expect(createSchema).toContain(
      'twoShapes: z.intersection(z.intersection(z.string().min(1), z.union([z.string().max(4), z.literal("zzzzz")])), exactlyOne(z.string().min(3), z.literal("x"))),',
    )
    expect(createSchema).toContain(
      `nullableAlternatives: z.exactOptional(z.intersection(${fives}, ${ones}).nullable()),`,
    )
    expect(createSchema).toContain(
      `patternedStatus: z.intersection(z.intersection(${lower}, ${endsD}), ${status}),`,
    )
    expect(createSchema).toContain(
      `alternativeStatus: z.intersection(z.intersection(z.union([z.string().min(6), z.literal("draft")]), z.union([z.string().max(5), z.literal("archived")])), ${status}),`,
    )
    expect(createSchema).toContain(
      `nullableStatus: z.exactOptional(z.intersection(z.intersection(${lower}, ${endsD}), ${status}).nullable()),`,
    )
    expect(createSchema).toContain(
      `narrowedStatus: z.intersection(z.intersection(${lower}, ${endsD}), z.enum(["draft", "archived"])),`,
    )
    expect(createSchema).toContain(
      'twoMultiples: z.intersection(z.number().multipleOf(0.5), z.number().multipleOf(0.3)),',
    )
  })

  it('refuses in Zod what any of the conditions refuses', () => {
    const { create: onCreate, update: onUpdate } = zodSchemas()
    expect(onCreate.safeParse(VALID).success).toBe(true)
    for (const [field, { accepts, refuses }] of Object.entries(CHECKS)) {
      for (const value of accepts) {
        expect(
          onCreate.safeParse({ ...VALID, [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(true)
        expect(
          onUpdate.safeParse({ [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(true)
      }
      for (const value of refuses) {
        expect(
          onCreate.safeParse({ ...VALID, [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(false)
        expect(
          onUpdate.safeParse({ [field]: value }).success,
          `${field} ${JSON.stringify(value)}`,
        ).toBe(false)
      }
    }
  })

  it('compiles the Zod module, with its exactlyOne helper', () => {
    expect(zodSource).toContain('const exactlyOne = ')
    expect(typecheck(zodSource)).toEqual([])
  })

  it('compiles to a client typing an enum beside its conditions as the enum', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('a-1')",
      '  const statuses: Status[] = [article.patternedStatus, article.alternativeStatus]',
      '  const nullable: Status | null = article.nullableStatus',
      "  await api.articles.id('a-1').update({ patternedStatus: 'draft', alternativeStatus: 'archived', nullableStatus: null, narrowedStatus: 'draft' })",
      '  // @ts-expect-error -- a second pattern beside the enum keeps it the enum.',
      "  await api.articles.id('a-1').update({ patternedStatus: 'other' })",
      '  // @ts-expect-error -- an alternative constraint beside the enum keeps it the enum.',
      "  await api.articles.id('a-1').update({ alternativeStatus: 'other' })",
      '  // @ts-expect-error -- the nullable read is still the enum.',
      "  await api.articles.id('a-1').update({ nullableStatus: 'other' })",
      '  // @ts-expect-error -- the in() keeps draft and archived only.',
      "  await api.articles.id('a-1').update({ narrowedStatus: 'published' })",
      '  void [statuses, nullable]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})
