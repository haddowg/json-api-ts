import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDescriptor } from './build-descriptor'
import { checkContract, MAXIMUM_CONTRACT } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument } from './openapi'
import { documentPath } from '../test/documents'

/**
 * A document core projected from a server declaring every way a field can take some of an enum's
 * cases: `Status` (`draft`, `published`, `archived`, the last undescribed) and the int-backed
 * `Priority` (`1`, `2`), each whole and narrowed with `in()`, optional, required and nullable,
 * narrowed on one write only, beside keywords declared before and after the `in()`, as list items
 * and `each()` items, in structured list elements, nested objects and union variants, as pivot
 * fields, identifier meta, document, request and resource meta, and as filter values. A custom
 * constraint puts an `iban` format, which Zod can't check, beside a referenced and an inline enum.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../test/fixtures/narrowed-enums.openapi.json', import.meta.url)),
    'utf8',
  ),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-narrowed-enum-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Type-check a generated module against the client's source, returning the error messages. */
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
    },
  })
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

const descriptor = buildDescriptor(doc)
const source = emit(doc, descriptor)

/** The generated Zod module's input schemas, evaluated against the real zod. */
function zodSchemas(
  document: OpenApiDocument = doc,
): Record<string, { create?: z.ZodType; update: z.ZodType }> {
  const { outputText } = ts.transpileModule(
    emitZod(document, buildDescriptor(document), () => {}),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    },
  )
  const exports: Record<string, unknown> = {}
  // oxlint-disable-next-line no-new-func -- evaluating generated source against the real zod
  new Function('require', 'exports', outputText)(() => ({ z }), exports)
  return exports['inputSchemas'] as Record<string, { create?: z.ZodType; update: z.ZodType }>
}

/** The members of a generated interface by name, comments left out. */
function members(name: string, code = source): Record<string, string> {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(code)
  expect(body, name).not.toBeNull()
  const out: Record<string, string> = {}
  for (const line of body![1]!.split('\n').map((entry) => entry.trim())) {
    const member = /^(\w+)\??: (.*)$/.exec(line)
    if (member !== null) {
      out[member[1]!] = line
    }
  }
  return out
}

const read = members('ArticlesAttributes')
const create = members('ArticlesCreateAttributes')
const update = members('ArticlesUpdateAttributes')

/**
 * Each field and its type on the read, the create and the update, as the codegen emits them from
 * core's document.
 */
const FIELDS: Record<string, [read: string, create: string, update: string]> = {
  // Whole enums stay the named type.
  status: ['Status | null', 'Status', 'Status'],
  statusRequired: ['Status', 'Status', 'Status'],
  priority: ['Priority | null', 'Priority', 'Priority'],
  stageEvery: ['Status | null', 'Status', 'Status'],
  allStatuses: ['Status[] | null', 'Status[]', 'Status[]'],
  // Narrowed, optional, required and nullable.
  stage: [
    'Extract<Status, "published" | "draft"> | null',
    'Extract<Status, "published" | "draft">',
    'Extract<Status, "published" | "draft">',
  ],
  stageRequired: [
    'Extract<Status, "draft" | "published">',
    'Extract<Status, "draft" | "published">',
    'Extract<Status, "draft" | "published">',
  ],
  stageNullable: [
    'Extract<Status, "draft"> | null',
    'Extract<Status, "draft"> | null',
    'Extract<Status, "draft"> | null',
  ],
  // Narrowed on one write only.
  reviewStage: ['Status', 'Status', 'Extract<Status, "archived">'],
  draftStage: ['Status', 'Extract<Status, "draft">', 'Status'],
  priorityLowOnUpdate: ['Priority | null', 'Priority', 'Extract<Priority, 1>'],
  // Keywords beside the reference. The witness's reviewStatus carries a length beside it.
  patterned: [
    'Extract<Status, "draft"> | null',
    'Extract<Status, "draft">',
    'Extract<Status, "draft">',
  ],
  formatted: [
    'Extract<Status, "draft" | "published"> | null',
    'Extract<Status, "draft" | "published">',
    'Extract<Status, "draft" | "published">',
  ],
  either: [
    'Extract<Status, "draft" | "archived"> | null',
    'Extract<Status, "draft" | "archived">',
    'Extract<Status, "draft" | "archived">',
  ],
  nullableMin: [
    'Extract<Status, "draft" | "published"> | null',
    'Extract<Status, "draft" | "published"> | null',
    'Extract<Status, "draft" | "published"> | null',
  ],
  wholeKeywords: ['Status | null', 'Status', 'Status'],
  // A `not` refusing some cases leaves the rest.
  denied: [
    'Extract<Status, "draft" | "published"> | null',
    'Extract<Status, "draft" | "published">',
    'Extract<Status, "draft" | "published">',
  ],
  nullableMinWhole: ['Status | null', 'Status | null', 'Status | null'],
  // A format Zod can't check beside the cases.
  ibanStage: [
    'Extract<Status, "draft"> | null',
    'Extract<Status, "draft">',
    'Extract<Status, "draft">',
  ],
  ibanCode: ['"GB82" | "DE89" | null', '"GB82" | "DE89"', '"GB82" | "DE89"'],
  // Int-backed.
  priorityHigh: ['Extract<Priority, 2> | null', 'Extract<Priority, 2>', 'Extract<Priority, 2>'],
  priorityBounded: ['Priority', 'Priority', 'Priority'],
  priorityBoundedHigh: [
    'Extract<Priority, 2> | null',
    'Extract<Priority, 2>',
    'Extract<Priority, 2>',
  ],
  // Plain values with no enum component.
  mood: ['"calm" | "busy" | null', '"calm" | "busy"', '"calm" | "busy"'],
  // List items.
  statuses: [
    'Extract<Status, "published">[] | null',
    'Extract<Status, "published">[]',
    'Extract<Status, "published">[]',
  ],
  priorities: ['Extract<Priority, 1>[] | null', 'Extract<Priority, 1>[]', 'Extract<Priority, 1>[]'],
  keyedStatuses: [
    'Extract<Status, "draft">[] | null',
    'Extract<Status, "draft">[]',
    'Extract<Status, "draft">[]',
  ],
  // Structured list elements, nested objects and union variants.
  history: [
    '{ status: Extract<Status, "draft">; priority: Extract<Priority, 1> | null; whole: Status | null }[] | null',
    '{ status: Extract<Status, "draft">; priority?: Extract<Priority, 1>; whole?: Status }[]',
    '{ status: Extract<Status, "draft">; priority?: Extract<Priority, 1>; whole?: Status }[]',
  ],
  review: [
    '{ state: Extract<Status, "archived">; maybe: Extract<Status, "published" | "draft"> | null; whole: Status | null; inner: { level: Extract<Priority, 2> } | null } | null',
    '{ state: Extract<Status, "archived">; maybe?: Extract<Status, "published" | "draft"> | null; whole?: Status; inner?: { level: Extract<Priority, 2> } }',
    '{ state?: Extract<Status, "archived">; maybe?: Extract<Status, "published" | "draft"> | null; whole?: Status; inner?: { level?: Extract<Priority, 2> } }',
  ],
  block: [
    '{ status: Extract<Status, "published">; kind: "note" } | { status: Status; kind: "memo" } | null',
    '{ status: Extract<Status, "published">; kind: "note" } | { status: Status; kind: "memo" }',
    '{ status?: Extract<Status, "published">; kind: "note" } | { status?: Status; kind: "memo" }',
  ],
}

/**
 * Core projects a field accepting only some of an enum component's cases as a reference to the
 * component with those cases in an `enum` beside it, and keeps any keyword the field declares
 * beside the reference too. The codegen types such a field as the named enum narrowed with
 * `Extract`, whatever else sits beside the reference, and the Zod schemas and the descriptor's
 * literal values take the same cases.
 */
describe('generator contract 49 (a field accepting some of an enum’s cases)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(49)
    expect(doc.info!['x-generator']).toEqual({ contract: 49 })
    expect(checkContract(doc)).toBeUndefined()
    const newer = { ...doc, info: { ...doc.info!, 'x-generator': { contract: 50 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 49')
  })

  it('types every field on the read, the create and the update as core narrows it', () => {
    for (const [field, [onRead, onCreate, onUpdate]] of Object.entries(FIELDS)) {
      expect(read[field], `read ${field}`).toBe(`${field}: ${onRead}`)
      expect(create[field], `create ${field}`).toMatch(
        new RegExp(`^${field}\\??: ${escape(onCreate)}$`),
      )
      expect(update[field], `update ${field}`).toBe(`${field}?: ${onUpdate}`)
    }
    expect(new Set(Object.keys(read))).toEqual(new Set(Object.keys(FIELDS)))
  })

  it('keeps each enum alias whole', () => {
    expect(source).toContain('export type Status = "draft" | "published" | "archived"')
    expect(source).toContain('export type Priority = 1 | 2')
  })

  it('lists only the narrowed cases among the descriptor’s literal values', () => {
    const articles = descriptor['articles']!
    const tags = articles.relations['tags']!
    expect(tags.readPivot!.values).toEqual({
      state: ['published'],
      weight: [2],
      whole: ['draft', 'published', 'archived'],
    })
    expect(tags.writePivot!.values).toEqual(tags.readPivot!.values)
    expect(tags.identifierMeta!.values).toEqual({ source: ['draft', 'archived'] })
    expect(articles.relations['sponsors']!.writePivot!.values).toEqual({
      tier: ['published', 'draft'],
      rank: [1],
    })
    expect(articles.documentMeta!['fetchMany']!.values).toEqual({ mode: ['draft'] })
    expect(articles.documentMeta!['fetchOne']!.values).toEqual({
      mode: ['draft', 'published', 'archived'],
    })
    expect(articles.requestMeta!['create']!.values).toEqual({ intent: ['published'] })
  })

  it('records which request and resource meta members a write requires', () => {
    const articles = descriptor['articles']!
    // Every member is required, which a descriptor records by leaving out the list.
    expect(articles.requestMeta).toEqual({
      create: { fields: { intent: 'string' }, values: { intent: ['published'] } },
      update: {
        fields: { note: 'string', reason: 'string' },
        required: ['reason'],
        values: { reason: ['archived'] },
      },
    })
    expect(articles.resourceMeta!.create!.required).toEqual(['origin'])
    expect(articles.resourceMeta!.update!.required).toEqual([])
  })

  it('hints an int-backed enum as an integer', () => {
    const articles = descriptor['articles']!
    for (const field of ['priority', 'priorityHigh', 'priorityBounded', 'priorityBoundedHigh']) {
      expect(articles.attributes[field], field).toBe('integer')
    }
    expect(articles.relations['tags']!.readPivot!.fields['weight']).toBe('integer')
    expect(articles.attributes['stage']).toBe('string')
  })

  it('validates the narrowed cases and the keywords beside them in the Zod schemas', () => {
    const warnings: string[] = []
    const zod = emitZod(doc, descriptor, (message) => warnings.push(message))
    const schema = (name: string) =>
      new RegExp(`export const ${name} = [\\s\\S]*?\\n\\}\\)`).exec(zod)![0]
    const createSchema = schema('articlesCreateSchema')
    const updateSchema = schema('articlesUpdateSchema')
    const between = 'z.int().gte(1).lte(2)'
    const lowerWord = 'z.string().max(9).regex(new RegExp("^[a-z]+$", \'u\'))'
    for (const write of [createSchema, updateSchema]) {
      expect(write).toContain('stage: z.exactOptional(z.enum(["published", "draft"]))')
      expect(write).toContain(
        `patterned: z.exactOptional(z.intersection(${lowerWord}, z.literal("draft")))`,
      )
      expect(write).toContain(
        'either: z.exactOptional(z.intersection(z.union([z.string().min(8), z.string().max(5)]), z.enum(["draft", "archived"])))',
      )
      expect(write).toContain(
        'formatted: z.exactOptional(z.intersection(z.uuid(), z.enum(["draft", "published"])))',
      )
      expect(write).toContain(
        'nullableMin: z.exactOptional(z.intersection(z.string().min(2), z.enum(["draft", "published"])).nullable())',
      )
      expect(write).toContain(
        `priorityBoundedHigh: z.exactOptional(z.intersection(${between}, z.literal(2)))`,
      )
      expect(write).toContain(
        'keyedStatuses: z.exactOptional(z.array(z.intersection(z.string().min(2).max(9), z.literal("draft"))))',
      )
      expect(write).toContain(
        `wholeKeywords: z.exactOptional(z.intersection(${lowerWord}, z.enum(["draft", "published", "archived"])))`,
      )
      expect(write).toContain('denied: z.exactOptional(z.enum(["draft", "published"]))')
    }
    expect(createSchema).toContain(`priorityBounded: z.intersection(${between}, z.literal([1, 2]))`)
    expect(createSchema).toContain('draftStage: z.literal("draft")')
    expect(createSchema).toContain('reviewStage: z.enum(["draft", "published", "archived"])')
    expect(updateSchema).toContain('reviewStage: z.exactOptional(z.literal("archived"))')
    expect(updateSchema).toContain('priorityLowOnUpdate: z.exactOptional(z.literal(1))')
    // The pivot and the resource meta map from their schemas, keywords and all.
    expect(zod).toContain(
      '$pivot: z.exactOptional(z.strictObject({ tier: z.intersection(z.string().min(2), z.enum(["published", "draft"])), rank: z.exactOptional(z.literal(1)) }))',
    )
    const origin = 'z.intersection(z.string().min(3), z.enum(["draft", "published"]))'
    expect(createSchema).toContain(
      `$meta: z.strictObject({ origin: ${origin}, channel: z.exactOptional(z.string().max(5)) }),`,
    )
    expect(updateSchema).toContain(
      `$meta: z.exactOptional(z.strictObject({ origin: z.exactOptional(${origin}), channel: z.exactOptional(z.string().max(5)) })),`,
    )
    // A format Zod can't check leaves the cases alone, with a warning, inline or referenced.
    expect(createSchema).toContain('ibanStage: z.exactOptional(z.literal("draft"))')
    expect(createSchema).toContain('ibanCode: z.exactOptional(z.enum(["GB82", "DE89"]))')
    expect(warnings).toEqual(
      ['articlesCreateSchema', 'articlesUpdateSchema'].flatMap((name) =>
        ['ibanCode', 'ibanStage'].map(
          (field) =>
            `zod: ${name}.${field} has format "iban", which has no Zod mapping; the schema skips it.`,
        ),
      ),
    )
  })

  it('refuses in Zod a resource meta or pivot the keywords refuse', () => {
    const { create, update } = zodSchemas()['articles']!
    const required = {
      statusRequired: 'archived',
      stageRequired: 'draft',
      reviewStage: 'published',
      draftStage: 'draft',
      priorityBounded: 1,
    }
    const accepts = (schema: z.ZodType, input: Record<string, unknown>) =>
      schema.safeParse(input).success
    expect(accepts(create!, { ...required, $meta: { origin: 'draft' } })).toBe(true)
    expect(accepts(create!, required)).toBe(false)
    expect(accepts(create!, { ...required, $meta: { origin: 'archived' } })).toBe(false)
    expect(accepts(create!, { ...required, $meta: { origin: 'draft', channel: 'social' } })).toBe(
      false,
    )
    expect(accepts(create!, { ...required, $meta: { origin: 'draft', other: 1 } })).toBe(false)
    expect(accepts(update, {})).toBe(true)
    expect(accepts(update, { $meta: { channel: 'web' } })).toBe(true)
    const sponsor = (pivot: Record<string, unknown>) =>
      accepts(update, { sponsors: [{ type: 'people', id: 'p-1', $pivot: pivot }] })
    expect(sponsor({ tier: 'draft', rank: 1 })).toBe(true)
    expect(sponsor({ tier: 'archived' })).toBe(false)
    expect(sponsor({ rank: 1 })).toBe(false)
  })

  it('refuses in Zod what a keyword beside the reference refuses', () => {
    const update = zodSchemas()['articles']!.update
    const accepts = (attributes: Record<string, unknown>) => update.safeParse(attributes).success
    expect(accepts({ wholeKeywords: 'archived', priorityBounded: 2 })).toBe(true)
    expect(accepts({ denied: 'published' })).toBe(true)
    expect(accepts({ denied: 'archived' })).toBe(false)
    expect(accepts({ either: 'draft', nullableMin: null })).toBe(true)
    // No case of Status is a uuid, so the field takes none of them.
    expect(accepts({ formatted: 'draft' })).toBe(false)
    expect(accepts({ priorityBoundedHigh: 2 })).toBe(true)
    expect(accepts({ priorityBoundedHigh: 1 })).toBe(false)
  })

  it('compiles to a client refusing a case a field excludes', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('a-1')",
      "  const reason = { meta: { reason: 'archived' } } as const",
      '  const whole: Status | null = article.nullableMin',
      '  if (article.stage !== null) {',
      '    // @ts-expect-error -- the read stage is never archived.',
      "    const archived: typeof article.stage = 'archived'",
      '    void archived',
      '  }',
      "  await api.articles.id('a-1').update({ stage: 'draft', nullableMin: 'published', either: 'archived', priorityBoundedHigh: 2, reviewStage: 'archived' }, reason)",
      "  // @ts-expect-error -- a keyword beside the reference doesn't widen it.",
      "  await api.articles.id('a-1').update({ nullableMin: 'archived' }, reason)",
      '  // @ts-expect-error -- an alternative constraint keeps the narrowing.',
      "  await api.articles.id('a-1').update({ either: 'published' }, reason)",
      '  // @ts-expect-error -- bounds beside the int enum keep it narrowed to 2.',
      "  await api.articles.id('a-1').update({ priorityBoundedHigh: 1 }, reason)",
      "  await api.articles.id('a-1').update({ denied: 'published' }, reason)",
      '  // @ts-expect-error -- the not beside the reference refuses archived.',
      "  await api.articles.id('a-1').update({ denied: 'archived' }, reason)",
      '  if (article.denied !== null) {',
      '    // @ts-expect-error -- the read denied is never archived.',
      "    const refusedCase: typeof article.denied = 'archived'",
      '    const named: Status = article.denied',
      '    void [refusedCase, named]',
      '  }',
      '  // @ts-expect-error -- the update takes archived only.',
      "  await api.articles.id('a-1').update({ reviewStage: 'draft' }, reason)",
      '  // @ts-expect-error -- each keyed status is draft.',
      "  await api.articles.id('a-1').update({ keyedStatuses: ['published'] }, reason)",
      '  // @ts-expect-error -- a history entry is a draft.',
      "  await api.articles.id('a-1').update({ history: [{ status: 'published' }] }, reason)",
      '  // @ts-expect-error -- the nested level is 2.',
      "  await api.articles.id('a-1').update({ review: { inner: { level: 1 } } }, reason)",
      "  const pivot: WritePivot<'articles', 'sponsors'> = { tier: 'draft', rank: 1 }",
      "  // @ts-expect-error -- a sponsor's tier is never archived.",
      "  const refused: WritePivot<'articles', 'sponsors'> = { tier: 'archived' }",
      "  const created: ArticlesCreateAttributes = { statusRequired: 'archived', stageRequired: 'draft', reviewStage: 'published', draftStage: 'draft', priorityBounded: 1 }",
      '  void [whole, pivot, refused, created]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('compiles to a client requiring the meta members a write requires', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      "const fields = { statusRequired: 'archived', stageRequired: 'draft', reviewStage: 'published', draftStage: 'draft', priorityBounded: 1 } as const",
      "const input = { ...fields, $meta: { origin: 'draft' } } as const",
      'export async function probe(): Promise<void> {',
      "  await api.articles.create(input, { meta: { intent: 'published' } })",
      '  // @ts-expect-error -- the create must send its meta.',
      '  await api.articles.create(input)',
      '  // @ts-expect-error -- the create meta requires its intent.',
      '  await api.articles.create(input, { meta: {} })',
      '  // @ts-expect-error -- the intent is published.',
      "  await api.articles.create(input, { meta: { intent: 'draft' } })",
      '  // @ts-expect-error -- the create must send its resource meta.',
      "  await api.articles.create(fields, { meta: { intent: 'published' } })",
      '  // @ts-expect-error -- the create resource meta requires its origin.',
      "  await api.articles.create({ ...fields, $meta: { channel: 'web' } }, { meta: { intent: 'published' } })",
      "  await api.articles.id('a-1').update({}, { meta: { reason: 'archived', note: 'late' } })",
      "  await api.articles.id('a-1').update({ $meta: { channel: 'web' } }, { meta: { reason: 'archived' } })",
      '  // @ts-expect-error -- the update must send its meta.',
      "  await api.articles.id('a-1').update({})",
      '  // @ts-expect-error -- the update meta requires its reason.',
      "  await api.articles.id('a-1').update({}, { meta: { note: 'late' } })",
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})

/**
 * Core's witness narrows `reviewStatus` to `published` and `draft` of its `Status` and keeps a
 * length beside the reference, read nullable and written as the narrowed cases alone.
 */
describe('generator contract 49 in the pinned witness', () => {
  const witness = JSON.parse(
    readFileSync(documentPath('contract-witness.json'), 'utf8'),
  ) as OpenApiDocument
  const witnessSource = emit(witness, buildDescriptor(witness))

  it('reads the witness without a warning', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 49 })
    expect(checkContract(witness)).toBeUndefined()
  })

  it('types the narrowed field with a keyword beside it on the read and both writes', () => {
    const narrowed = 'Extract<Status, "published" | "draft">'
    expect(members('ArticlesAttributes', witnessSource)['reviewStatus']).toBe(
      `reviewStatus: ${narrowed} | null`,
    )
    for (const write of ['ArticlesCreateAttributes', 'ArticlesUpdateAttributes']) {
      expect(members(write, witnessSource)['reviewStatus'], write).toBe(
        `reviewStatus?: ${narrowed}`,
      )
    }
  })

  it('checks the cases and the length in the Zod schemas', () => {
    const zod = emitZod(witness, buildDescriptor(witness), () => {})
    for (const name of ['articlesCreateSchema', 'articlesUpdateSchema']) {
      const schema = new RegExp(`export const ${name} = [\\s\\S]*?\\n\\}\\)`).exec(zod)![0]
      expect(schema, name).toContain(
        'reviewStatus: z.exactOptional(z.intersection(z.string().min(5), z.enum(["published", "draft"]))),',
      )
    }
    const witnessUpdate = zodSchemas(witness)['articles']!.update
    const accepts = (value: unknown) => witnessUpdate.safeParse({ reviewStatus: value }).success
    expect(accepts('published')).toBe(true)
    expect(accepts('draft')).toBe(true)
    expect(accepts('archived')).toBe(false)
    expect(accepts(null)).toBe(false)
  })

  it('compiles to a client refusing a case the field leaves out', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('a-1')",
      '  const whole: Status | null = article.reviewStatus',
      "  await api.articles.id('a-1').update({ reviewStatus: 'draft' })",
      "  // @ts-expect-error -- the length beside the reference doesn't widen it.",
      "  await api.articles.id('a-1').update({ reviewStatus: 'archived' })",
      '  if (article.reviewStatus !== null) {',
      '    // @ts-expect-error -- the read reviewStatus is never archived.',
      "    const archived: typeof article.reviewStatus = 'archived'",
      '    void archived',
      '  }',
      '  void whole',
      '}',
    ]
    expect(typecheck(`${witnessSource}\n${probes.join('\n')}\n`)).toEqual([])
  })
})

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
