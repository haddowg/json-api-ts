import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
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

const scratch = mkdtempSync(join(tmpdir(), 'json-api-guaranteed-linkage-'))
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

/** Build a descriptor, returning it with the warnings the codegen logged. */
function described(doc: OpenApiDocument): {
  descriptor: ReturnType<typeof buildDescriptor>
  warned: string[]
} {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const descriptor = buildDescriptor(doc)
    return { descriptor, warned: warn.mock.calls.map((call) => String(call[0])) }
  } finally {
    warn.mockRestore()
  }
}

const { descriptor, warned } = described(witness)
const source = emit(witness, descriptor)
const zodWarnings: string[] = []
const zodSource = emitZod(witness, descriptor, (message) => zodWarnings.push(message))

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

/** Every to-one relationship component, by name, and its linkage `data`. */
function toOneComponents(doc: OpenApiDocument): [string, SchemaObject][] {
  return Object.entries(doc.components!.schemas!).flatMap(([name, schema]) => {
    const data = schema.properties?.['data'] as SchemaObject | undefined
    return name.endsWith('Relationship') && data !== undefined && data.type !== 'array'
      ? [[name, data] as [string, SchemaObject]]
      : []
  })
}

/** The document with every to-one relationship component's `null` branch dropped. */
function withoutNullLinkage(doc: OpenApiDocument): OpenApiDocument {
  const copy = structuredClone(doc)
  for (const [, data] of toOneComponents(copy)) {
    if (Array.isArray(data.anyOf)) {
      const [identifier] = data.anyOf.filter((branch) => branch.type !== 'null')
      delete data.anyOf
      Object.assign(data, identifier)
    }
  }
  return copy
}

/**
 * Core drops the `null` from every read linkage of a to-one declared `guaranteed()`: the
 * witness's `articles.owner` reads as the identifier alone, while its create, update and
 * relationship writes reference request shapes of their own that still take `null`.
 */
describe('a guaranteed to-one (generator contract 51)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(51)
    expect(witness.info!['x-generator']).toEqual({ contract: 51 })
    expect(checkContract(witness)).toBeUndefined()
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 52 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 51')
  })

  it('keeps the relation and marks it guaranteed', () => {
    expect(warned).toEqual([])
    const relations = descriptor['articles']!.relations
    expect(relations['owner']).toMatchObject({
      cardinality: 'one',
      types: ['people'],
      pivot: false,
      guaranteed: true,
      mutations: { set: true },
    })
    expect(relations['author']!.guaranteed).toBeUndefined()
  })

  it('marks exactly the to-ones whose read linkage has no null branch', () => {
    const guaranteed = new Set(
      toOneComponents(witness)
        .filter(([, data]) => !Array.isArray(data.anyOf))
        .map(([name]) => name),
    )
    expect(guaranteed).toEqual(new Set(['ArticlesOwnerRelationship']))
    for (const [type, resource] of Object.entries(descriptor)) {
      for (const [name, relation] of Object.entries(resource.relations)) {
        expect(relation.guaranteed === true, `${type}.${name}`).toBe(
          type === 'articles' && name === 'owner',
        )
      }
    }
  })

  it('reads every to-one shape core emits without its null branch', () => {
    const plain = withoutNullLinkage(witness)
    // A polymorphic to-one whose identifiers declare meta: an `allOf` over the `oneOf`.
    const subject = plain.components!.schemas!['ArticlesSubjectRelationship']!
    subject.properties!['data'] = {
      allOf: [
        subject.properties!['data'] as SchemaObject,
        {
          type: 'object',
          properties: { meta: { $ref: '#/components/schemas/ArticlesAuthorIdentifierMeta' } },
          required: ['meta'],
        },
      ],
    }
    const { descriptor: stripped, warned: strippedWarnings } = described(plain)
    expect(strippedWarnings).toEqual([])
    for (const [type, resource] of Object.entries(descriptor)) {
      for (const [name, relation] of Object.entries(resource.relations)) {
        if (relation.cardinality !== 'one' || relation.writeOnly === true) {
          continue
        }
        const { guaranteed, identifierMeta, metaRendered, ...rest } =
          stripped[type]!.relations[name]!
        expect(guaranteed, `${type}.${name}`).toBe(true)
        const { guaranteed: _, identifierMeta: __, metaRendered: ___, ...before } = relation
        expect(rest, `${type}.${name}`).toEqual(before)
        if (name !== 'subject') {
          expect(identifierMeta, `${type}.${name}`).toEqual(relation.identifierMeta)
          expect(metaRendered, `${type}.${name}`).toEqual(relation.metaRendered)
        }
      }
    }
    const subjectRelation = stripped['articles']!.relations['subject']!
    expect(subjectRelation).toMatchObject({
      types: ['people'],
      polymorphic: true,
      metaRendered: true,
    })
    expect(subjectRelation.identifierMeta).toEqual(
      descriptor['articles']!.relations['author']!.identifierMeta,
    )
  })

  it('leaves a write-only relation unmarked, as no read renders it', () => {
    const plain = withoutNullLinkage(witness)
    for (const resource of Object.values(buildDescriptor(plain))) {
      for (const relation of Object.values(resource.relations)) {
        if (relation.writeOnly === true) {
          expect(relation.guaranteed).toBeUndefined()
        }
      }
    }
  })

  it('emits the flag in the descriptor', () => {
    expect(source).toMatch(/owner: \{[^}]*guaranteed: true/)
  })
})

describe('a guaranteed to-one in the generated client', () => {
  it('compiles the client and the Zod module', () => {
    expect(typecheck(source)).toEqual([])
    expect(typecheck(zodSource)).toEqual([])
  })

  it('types its reads without null', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('art-1')",
      "  const excluded: Same<NonNullable<typeof article.owner>['type'], 'people'> = true",
      '  const noNull: Same<Extract<typeof article.owner, null>, never> = true',
      '  // @ts-expect-error a read that leaves it out may render only its links',
      '  article.owner.id',
      "  const handle = api.articles.id('art-1')",
      "  const related = await handle.rel('owner').related()",
      '  const relatedId: string = related.id',
      "  const linkage = await handle.rel('owner').get()",
      '  const linkageId: string = linkage.id',
      "  const author = await handle.rel('author').get()",
      '  // @ts-expect-error an ordinary to-one may be null',
      '  author.id',
      "  await handle.rel('owner').set(null)",
      '  void [excluded, noNull, relatedId, linkageId]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('still takes null on a create or update, as its write shape does', () => {
    expect(zodWarnings).toEqual([])
    const { update } = articleSchemas()
    expect(update.safeParse({ owner: null }).success).toBe(true)
    expect(update.safeParse({ owner: { type: 'people', id: 'per-1' } }).success).toBe(true)
    expect(descriptor['articles']!.relations['owner']!.nonNullOn).toBeUndefined()
  })
})
