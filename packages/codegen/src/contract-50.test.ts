import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDescriptor } from './build-descriptor'
import { checkContract, MAXIMUM_CONTRACT } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const witness = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument
const baseline = JSON.parse(
  readFileSync(documentPath('contract-witness-baseline.json'), 'utf8'),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-rendered-linkage-'))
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

const descriptor = buildDescriptor(witness)
const source = emit(witness, descriptor)
const warnings: string[] = []
const zodSource = emitZod(witness, descriptor, (message) => warnings.push(message))

/** The generated Zod module's input schemas for articles, evaluated against the real zod. */
function articleSchemas(): { create: z.ZodType; update: z.ZodType } {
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

/** Whether a relationship component requires `data`. */
function requiresData(doc: OpenApiDocument, type: string, relation: string): boolean {
  const schemas = doc.components!.schemas!
  const resource = Object.entries(schemas).find(
    ([name, schema]) =>
      name.endsWith('Resource') &&
      (schema.properties?.['type'] as SchemaObject | undefined)?.const === type,
  )![1]
  const ref = (
    (resource.properties!['relationships'] as SchemaObject).properties![relation] as SchemaObject
  ).$ref!
  return schemas[ref.split('/').at(-1)!]!.required?.includes('data') === true
}

/**
 * Core marks a to-many whose linkage every read renders with `required: ["data"]` on its
 * relationship component: `articles.coAuthors`, which always loads its data, and
 * `articles.mentions`, an identified MorphToMany. The descriptor records each as `rendersData`,
 * and a read that doesn't include a to-many without the flag types its slot `undefined`.
 */
describe('generator contract 50 (a to-many that always renders its linkage)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(50)
    expect(witness.info!['x-generator']).toEqual({ contract: 50 })
    expect(checkContract(witness)).toBeUndefined()
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 51 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 50')
  })

  it('marks the to-manys whose relationship component requires data', () => {
    const relations = descriptor['articles']!.relations
    expect(relations['coAuthors']).toMatchObject({ cardinality: 'many', rendersData: true })
    expect(relations['mentions']).toMatchObject({
      cardinality: 'many',
      types: ['people', 'images'],
      polymorphic: true,
      rendersData: true,
    })
    for (const lazy of ['tags', 'contributors', 'attachments', 'sponsors', 'gallery']) {
      expect(relations[lazy]!.rendersData, lazy).toBeUndefined()
    }
  })

  it('marks exactly the readable to-manys whose component requires data, and no to-one', () => {
    for (const [type, resource] of Object.entries(descriptor)) {
      for (const [name, relation] of Object.entries(resource.relations)) {
        if (relation.writeOnly === true || relation.cardinality === 'one') {
          expect(relation.rendersData, `${type}.${name}`).toBeUndefined()
          continue
        }
        expect(relation.rendersData === true, `${type}.${name}`).toBe(
          requiresData(witness, type, name),
        )
      }
    }
  })

  it('marks nothing in the baseline witness, which carries no marker', () => {
    for (const resource of Object.values(buildDescriptor(baseline))) {
      for (const relation of Object.values(resource.relations)) {
        expect(relation.rendersData).toBeUndefined()
      }
    }
  })

  it('emits the flag in the descriptor', () => {
    expect(source).toMatch(/coAuthors: \{[^}]*rendersData: true/)
  })
})

describe('a to-many slot in the generated client', () => {
  it('compiles the client and the Zod module', () => {
    expect(typecheck(source)).toEqual([])
    expect(typecheck(zodSource)).toEqual([])
  })

  it('types a marked to-many as identifiers and any other as undefined unless included', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('art-1')",
      "  const coAuthors: Same<(typeof article.coAuthors)[number]['type'], 'people'> = true",
      "  const mentions: Same<(typeof article.mentions)[number]['type'], 'people' | 'images'> = true",
      '  const contributors: Same<typeof article.contributors, undefined> = true',
      '  const tags: Same<typeof article.tags, undefined> = true',
      '  article.coAuthors.map((author) => author.id)',
      '  // @ts-expect-error a lazy to-many the read leaves out renders no data',
      '  article.contributors.map((person) => person.id)',
      "  const withTags = await api.articles.get('art-1', { include: ['tags'] })",
      '  withTags.tags.map((tag) => tag.id)',
      "  const linkage = await api.articles.id('art-1').rel('contributors').get()",
      '  linkage.map((person) => person.id)',
      '  void [coAuthors, mentions, contributors, tags]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('takes a marked to-many in a create or update input, optional as before', () => {
    expect(warnings).toEqual([])
    const { create, update } = articleSchemas()
    const coAuthors = [{ type: 'people', id: 'per-1' }]
    const mentions = [
      { type: 'people', id: 'per-1' },
      { type: 'images', id: 'img-1' },
    ]
    expect(update.safeParse({}).success).toBe(true)
    expect(update.safeParse({ coAuthors, mentions }).success).toBe(true)
    expect(update.safeParse({ coAuthors: [] }).success).toBe(true)
    expect(update.safeParse({ coAuthors: null }).success).toBe(false)
    const created = create.safeParse({ coAuthors, mentions })
    expect(created.error?.issues.map((issue) => issue.path[0]) ?? []).not.toContain('coAuthors')
    expect(created.error?.issues.map((issue) => issue.path[0]) ?? []).not.toContain('mentions')
  })
})
