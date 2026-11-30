import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract, MAXIMUM_CONTRACT } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const witness = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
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

/** A use of an enum component that accepts only `cases`, as the projector writes one. */
const narrowed = (component: string, type: string, cases: unknown[]): SchemaObject =>
  ({ type, enum: cases, allOf: [{ $ref: `#/components/schemas/${component}` }] }) as SchemaObject

/** The same use, nullable, as a read attribute carries it: the `enum` beside a bare `$ref`. */
const nullable = (node: SchemaObject): SchemaObject =>
  ({
    type: [node.type, 'null'],
    anyOf: [{ $ref: node.allOf![0]!.$ref, enum: node.enum }, { type: 'null' }],
  }) as SchemaObject

/**
 * The pinned witness with fields accepting only some of an enum's cases, stamped 49:
 * - `articles.status` takes `draft` or `published` on every read and write;
 * - `articles.priority`, an integer enum, takes `2` only;
 * - each of `articles.priorities` takes `1` only;
 * - the nested `articles.address.state` takes `published` only;
 * - `people.role` takes `draft` or `archived` on update only, and every case on read and create;
 * - the tags linkage's identifier meta `state` takes `published` only;
 * - `articles.reviewStatus` takes `published` or `draft`, as core's own witness declares it.
 * `articles.level` keeps its whole-enum string branch.
 */
function narrowedWitness(): OpenApiDocument {
  const doc = structuredClone(witness)
  doc.info!['x-generator'] = { contract: 49 }
  const schemas = doc.components!.schemas!
  const props = (name: string) => schemas[name]!.properties!
  const status = narrowed('Status', 'string', ['draft', 'published'])
  const priority = narrowed('Priority', 'integer', [2])
  const state = narrowed('Status', 'string', ['published'])
  for (const write of ['ArticlesCreateAttributes', 'ArticlesUpdateAttributes']) {
    props(write)['status'] = { description: 'Publication status.', ...status }
    props(write)['priority'] = priority
    ;(props(write)['priorities'] as SchemaObject).items = narrowed('Priority', 'integer', [1])
    ;(props(write)['address'] as SchemaObject).properties!['state'] = state
  }
  const read = props('ArticlesAttributes')
  read['status'] = { description: 'Publication status.', ...nullable(status) }
  read['priority'] = nullable(priority)
  ;(read['priorities'] as SchemaObject).items = narrowed('Priority', 'integer', [1])
  const address = read['address'] as SchemaObject
  address.properties!['state'] = nullable(state)
  address.required = [...(address.required ?? []), 'state']
  props('PeopleUpdateAttributes')['role'] = narrowed('Status', 'string', ['draft', 'archived'])
  // Core's own witness field, as core main projects it.
  const review = narrowed('Status', 'string', ['published', 'draft'])
  props('ArticlesCreateAttributes')['reviewStatus'] = review
  props('ArticlesUpdateAttributes')['reviewStatus'] = review
  read['reviewStatus'] = nullable(review)
  const articles = schemas['ArticlesAttributes']!
  articles.required = [...(articles.required ?? []), 'reviewStatus']
  props('ArticlesTagsIdentifierMeta')['state'] = state
  return doc
}

const doc = narrowedWitness()
const source = emit(doc, buildDescriptor(doc))

/** The members of a generated interface, one line each. */
function members(name: string): string[] {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(source)
  expect(body, name).not.toBeNull()
  return body![1]!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('/**') && !line.startsWith('*'))
}

/**
 * A field accepting only some of an enum component's cases carries them in an `enum` beside the
 * `$ref`. The codegen types it as the named enum narrowed to those cases, so the type still names
 * the enum, and the Zod schemas and the descriptor's literal values take the same cases.
 */
describe('generator contract 49 (a field accepting some of an enum’s cases)', () => {
  it('reads the document without a warning, and warns past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(49)
    expect(checkContract(doc)).toBeUndefined()
    const newer = { ...doc, info: { ...doc.info!, 'x-generator': { contract: 50 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 49')
  })

  it('types a narrowed read attribute as the named enum narrowed, nullable as declared', () => {
    const read = members('ArticlesAttributes')
    expect(read).toContain('status: Extract<Status, "draft" | "published"> | null')
    expect(read).toContain('priority: Extract<Priority, 2> | null')
    expect(read).toContain('priorities: Extract<Priority, 1>[] | null')
    expect(read).toContain('level: Status | number | null')
    expect(read).toContain('reviewStatus: Extract<Status, "published" | "draft"> | null')
    expect(read.find((line) => line.startsWith('address:'))).toBe(
      'address: { street: string; city: string | null; state: Extract<Status, "published"> | null } | null',
    )
  })

  it('types each write with the narrowing its own schema carries', () => {
    for (const write of ['ArticlesCreateAttributes', 'ArticlesUpdateAttributes']) {
      const lines = members(write)
      expect(lines).toContain('status?: Extract<Status, "draft" | "published">')
      expect(lines).toContain('priority?: Extract<Priority, 2>')
      expect(lines).toContain('priorities?: Extract<Priority, 1>[]')
      expect(lines).toContain('reviewStatus?: Extract<Status, "published" | "draft">')
      expect(lines.find((line) => line.startsWith('address?:'))).toContain(
        'state?: Extract<Status, "published">',
      )
    }
    expect(members('PeopleAttributes')).toContain('role: Status | null')
    expect(members('PeopleCreateAttributes')).toContain('role?: Status')
    expect(members('PeopleUpdateAttributes')).toContain(
      'role?: Extract<Status, "draft" | "archived">',
    )
  })

  it('keeps the enum alias whole', () => {
    expect(source).toContain('export type Status = "draft" | "published" | "archived"')
    expect(source).toContain('export type Priority = 1 | 2')
  })

  it('lists only the narrowed cases among the descriptor literal values', () => {
    const meta = buildDescriptor(doc)['articles']!.relations['tags']!.identifierMeta!
    expect(meta.fields['state']).toBe('string')
    expect(meta.values).toEqual({ state: ['published'] })
  })

  it('validates only the narrowed cases in the Zod schemas', () => {
    const zod = emitZod(doc, buildDescriptor(doc), () => {})
    const update = /export const peopleUpdateSchema = [\s\S]*?\n\}\)/.exec(zod)![0]
    expect(update).toContain('role: z.exactOptional(z.enum(["draft", "archived"]))')
    const create = /export const peopleCreateSchema = [\s\S]*?\n\}\)/.exec(zod)![0]
    expect(create).toContain('z.enum(["draft", "published", "archived"])')
    const articles = /export const articlesUpdateSchema = [\s\S]*?\n\}\)/.exec(zod)![0]
    expect(articles).toContain('status: z.exactOptional(z.enum(["draft", "published"]))')
    expect(articles).toContain('priority: z.exactOptional(z.literal(2))')
  })

  it('compiles to a client refusing a case the field excludes', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('a-1')",
      '  const status: Status | null = article.status',
      '  if (article.status !== null) {',
      '    // @ts-expect-error -- the read status is never archived.',
      "    const archived: typeof article.status = 'archived'",
      '    void archived',
      '  }',
      "  await api.articles.id('a-1').update({ status: 'draft', priority: 2, priorities: [1] })",
      "  // @ts-expect-error -- an article's status can't be set to archived.",
      "  await api.articles.id('a-1').update({ status: 'archived' })",
      '  // @ts-expect-error -- an article takes priority 2 only.',
      "  await api.articles.id('a-1').update({ priority: 1 })",
      '  // @ts-expect-error -- each of the priorities is 1.',
      "  await api.articles.id('a-1').update({ priorities: [2] })",
      "  await api.articles.id('a-1').update({ address: { street: 'High St', state: 'published' } })",
      '  // @ts-expect-error -- the nested state is published only.',
      "  await api.articles.id('a-1').update({ address: { street: 'High St', state: 'draft' } })",
      "  const created: PeopleCreateAttributes = { name: 'Ada', role: 'published' }",
      "  const updated: PeopleUpdateAttributes = { role: 'archived' }",
      "  // @ts-expect-error -- a person's role can't be updated to published.",
      "  const refused: PeopleUpdateAttributes = { role: 'published' }",
      '  void [status, created, updated, refused]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})
