import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient, type TransportRequest } from '@haddowg/json-api-client'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument } from './openapi'
import { documentPath } from '../test/documents'

/**
 * A document core projected from a server with a queried `MorphToMany`: `targets.options`, over
 * agencies, advertisers and publishers, whose linkage only its relationship endpoint serves. A
 * target renders the relationship's links and never its `data`, nothing can include it, and it has
 * no related endpoint. Its relationship read takes two declared filters, one of them (`advertiser`)
 * matching no attribute, a sort by its pivot's `label`, `page` and `withCount`, and each member
 * carries `meta.pivot.label`. Its sibling `reachableOptions` keeps its related endpoint, and
 * `users.companies` is an ordinary identified `MorphToMany` over the same types.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../test/fixtures/queried-relation.openapi.json', import.meta.url)),
    'utf8',
  ),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-queried-relation-'))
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

const warnings: string[] = []
const descriptor = buildDescriptor(doc)
const source = emit(doc, descriptor)
const zodSource = emitZod(doc, descriptor, (message) => warnings.push(message))

/** The generated Zod module's input schemas for targets, evaluated against the real zod. */
function targetSchemas(): { create: z.ZodType; update: z.ZodType } {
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
  return schemas['targets']!
}

const json = (body: unknown) => ({
  status: 200,
  headers: { 'content-type': 'application/vnd.api+json' },
  body: JSON.stringify(body),
})

interface Member {
  type: string
  id: string
  $pivot: unknown
}

/** The runtime calls these tests make; the generated client's types are checked above. */
interface TargetsClient {
  targets: {
    get(
      id: string,
    ): Promise<Record<string, unknown> & { $rel(name: string): { links?: unknown } | undefined }>
    id(id: string): {
      options: Record<string, unknown> & { get(query: unknown): Promise<Member[]> }
      reachableOptions: Record<string, unknown>
    }
  }
}

/** A client over the fixture's descriptor answering each request from `answer`. */
function clientAnswering(answer: (req: TransportRequest) => unknown) {
  const requests: TransportRequest[] = []
  const client = createClient(descriptor, {
    baseUrl: 'https://api.example',
    transport: async (req) => {
      requests.push(req)
      return json(answer(req))
    },
  }) as unknown as TargetsClient
  return { client, requests }
}

describe('a queried MorphToMany in the descriptor', () => {
  const targets = descriptor['targets']!

  it('reads the relationship endpoint, its filters, sorts, count and pivot, and no related endpoint', () => {
    expect(targets.relations['options']).toMatchObject({
      cardinality: 'many',
      types: ['agencies', 'advertisers', 'publishers'],
      polymorphic: true,
      pivot: true,
      readPivot: { fields: { label: 'string' }, nullable: ['label'] },
      pivotRendered: true,
      related: false,
      mutations: { add: true, remove: true, replace: true },
      countable: { tokens: ['_self_'] },
      sortable: ['label', '-label'],
      filterable: ['advertiser', 'search'],
    })
    expect(targets.relations['options']!.relationship).toBeUndefined()
  })

  it('records a write pivot that takes no member, so no write sends one', () => {
    expect(targets.relations['options']!.writePivot).toEqual({ fields: {} })
  })

  it('keeps the related endpoint of the sibling that exposes one', () => {
    const reachable = targets.relations['reachableOptions']!
    expect(reachable.related).toBeUndefined()
    expect(reachable).toMatchObject({ sortable: ['label', '-label'], filterable: ['advertiser'] })
    expect(targets.paths.fetchRelated).toBe('/targets/{id}/{rel}')
    expect(targets.paths.fetchRelationship).toBe('/targets/{id}/relationships/{rel}')
  })

  it('offers nothing to include on a target', () => {
    expect(targets.includable ?? []).not.toContain('options')
    expect(descriptor['users']!.includable).toEqual(['companies'])
  })

  it('leaves the ordinary MorphToMany on users with its related endpoint', () => {
    expect(descriptor['users']!.relations['companies']!.related).toBeUndefined()
  })
})

describe('a queried MorphToMany in the generated client', () => {
  it('compiles the client and the Zod module without warnings', () => {
    expect(warnings).toEqual([])
    expect(typecheck(source)).toEqual([])
    expect(typecheck(zodSource)).toEqual([])
  })

  it('types the relationship read, its members and pivot, and refuses what it does not offer', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      "type Confirmed<M> = Exclude<M, { readonly $optimistic: 'pending' }>",
      'export async function probe(): Promise<void> {',
      "  const options = api.targets.id('t-1').options",
      '  const linkage = await options.get({',
      "    filter: { search: 'acme', advertiser: 'adv-1' },",
      "    sort: ['-label'],",
      '    page: { number: 2, size: 10 },',
      "    withCount: ['_self_'],",
      '  })',
      '  type Member = Confirmed<(typeof linkage)[number]>',
      "  const types: Same<Member['type'], 'agencies' | 'advertisers' | 'publishers'> = true",
      "  const label: Same<Member['$pivot']['label'], string | null> = true",
      '  void types',
      '  void label',
      '  // @ts-expect-error the relationship read declares no such filter',
      "  await options.get({ filter: { name: 'x' } })",
      '  // @ts-expect-error the relationship read sorts by label only',
      "  await options.get({ sort: ['name'] })",
      '  // @ts-expect-error options has no related endpoint',
      '  await options.related()',
      "  await api.targets.id('t-1').reachableOptions.related({ filter: { advertiser: 'adv-1' } })",
      '  // @ts-expect-error a target includes nothing',
      "  await api.targets.get('t-1', { include: ['options'] })",
      "  await api.users.get('u-1', { include: ['companies'] })",
      "  await options.add([{ type: 'agencies', id: 'a-1' }])",
      '  // @ts-expect-error options takes no write pivot',
      "  await options.add([{ type: 'agencies', id: 'a-1', $pivot: { label: 'x' } }])",
      '  // @ts-expect-error not even an empty one',
      "  await options.replace([{ type: 'publishers', id: 'p-1', $pivot: {} }])",
      "  await api.targets.id('t-1').update({",
      '    // @ts-expect-error nor in an update input',
      "    options: [{ type: 'advertisers', id: 'adv-1', $pivot: { label: 'x' } }],",
      '  })',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('takes each member type in a write input, and refuses another type', () => {
    const { create, update } = targetSchemas()
    for (const schema of [create, update]) {
      for (const type of ['agencies', 'advertisers', 'publishers']) {
        expect(schema.safeParse({ options: [{ type, id: '1' }] }).success, type).toBe(true)
      }
      expect(schema.safeParse({ options: [{ type: 'users', id: '1' }] }).success).toBe(false)
    }
  })

  it('refuses any $pivot on options, whose write pivot takes no member', () => {
    const { create, update } = targetSchemas()
    for (const schema of [create, update]) {
      for (const $pivot of [{ label: 'x' }, {}]) {
        const input = { options: [{ type: 'agencies', id: '1', $pivot }] }
        expect(schema.safeParse(input).success, JSON.stringify($pivot)).toBe(false)
      }
    }
    expect(source).not.toContain('interface TargetsOptionsWritePivot')
  })
})

describe('a queried MorphToMany at runtime', () => {
  it('leaves the slot on a target read empty, with its links on $rel', async () => {
    const { client } = clientAnswering(() => ({
      data: {
        type: 'targets',
        id: 't-1',
        attributes: { name: 'North' },
        relationships: {
          options: { links: { self: '/targets/t-1/relationships/options' } },
          reachableOptions: { links: { related: '/targets/t-1/reachableOptions' } },
        },
      },
    }))
    const target = await client.targets.get('t-1')
    expect(target['options']).toBeUndefined()
    expect(target.$rel('options')?.links).toEqual({ self: '/targets/t-1/relationships/options' })
  })

  it('reads the linkage, with each pivot, from the relationship endpoint', async () => {
    const { client, requests } = clientAnswering(() => ({
      data: [
        { type: 'advertisers', id: 'adv-1', meta: { pivot: { label: 'Acme' } } },
        { type: 'publishers', id: 'pub-1', meta: { pivot: { label: null } } },
      ],
      meta: { total: 2 },
    }))
    const linkage = await client.targets.id('t-1').options.get({
      filter: { search: 'acme', advertiser: 'adv-1' },
      sort: ['-label'],
      page: { number: 2, size: 10 },
      withCount: ['_self_'],
    })
    expect(linkage.map((member) => [member.type, member.id, member.$pivot])).toEqual([
      ['advertisers', 'adv-1', { label: 'Acme' }],
      ['publishers', 'pub-1', { label: null }],
    ])
    const url = new URL(requests[0]!.url)
    expect(url.pathname).toBe('/targets/t-1/relationships/options')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      'filter[search]': 'acme',
      'filter[advertiser]': 'adv-1',
      sort: '-label',
      'page[number]': '2',
      'page[size]': '10',
      withCount: '_self_',
    })
  })

  it('has no related read for options', () => {
    const { client } = clientAnswering(() => ({ data: [] }))
    expect(client.targets.id('t-1').options['related']).toBeUndefined()
    expect(typeof client.targets.id('t-1').reachableOptions['related']).toBe('function')
  })
})

/**
 * The pinned contract witness carries a queried `MorphToMany` too: `articles.citations`, over
 * people and images, with no related endpoint and a relationship read that takes `page`.
 */
describe('a queried MorphToMany in the pinned witness', () => {
  const witness = JSON.parse(
    readFileSync(documentPath('contract-witness.json'), 'utf8'),
  ) as OpenApiDocument
  const witnessDescriptor = buildDescriptor(witness)
  const articles = witnessDescriptor['articles']!

  it('reads the relationship endpoint and no related endpoint, and never renders its data', () => {
    expect(articles.relations['citations']).toMatchObject({
      cardinality: 'many',
      types: ['people', 'images'],
      polymorphic: true,
      related: false,
      mutations: { add: true, remove: true, replace: true },
      sortable: [],
      filterable: [],
    })
    expect(articles.relations['citations']!.rendersData).toBeUndefined()
    expect(articles.includable ?? []).not.toContain('citations')
  })

  it('types the slot undefined and reads the members through the relationship read', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      'export async function probe(): Promise<void> {',
      "  const article = await api.articles.get('art-1')",
      '  const slot: Same<typeof article.citations, undefined> = true',
      "  const linkage = await api.articles.id('art-1').rel('citations').get({ page: { number: 2 } })",
      "  const types: Same<(typeof linkage)[number]['type'], 'people' | 'images'> = true",
      '  void [slot, types]',
      '  // @ts-expect-error citations has no related endpoint',
      "  await api.articles.id('art-1').rel('citations').related()",
      '  // @ts-expect-error nothing includes citations',
      "  await api.articles.get('art-1', { include: ['citations'] })",
      '}',
    ]
    const source = emit(witness, witnessDescriptor)
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})
