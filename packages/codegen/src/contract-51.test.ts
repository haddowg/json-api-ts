import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createClient,
  type ApiDescriptor,
  type Page,
  type Partition,
  type TransportRequest,
} from '@haddowg/json-api-client'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract, MAXIMUM_CONTRACT } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument } from './openapi'
import { documentPath, partitionedPagesWitness } from '../test/documents'

const witness = partitionedPagesWitness() as OpenApiDocument
const pinned = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument

const scratch = mkdtempSync(join(tmpdir(), 'json-api-partitioned-pages-'))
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
const zodSource = emitZod(witness, descriptor, () => {})

const CURSOR_KEYS = { after: 'after', before: 'before', size: 'size' }

const tag = (id: string, label: string) => ({ type: 'tags', id, attributes: { label } })

/** Each type's descriptor without its paginator. */
const withoutPaginators = (d: ApiDescriptor) =>
  Object.fromEntries(
    Object.entries(d).map(([type, { paginator: _paginator, ...rest }]) => [type, rest]),
  )

/** A collection read as the runtime returns it, without the generated client's types. */
interface LooseCollection extends ReadonlyArray<Record<string, unknown>> {
  readonly $partitions: Readonly<
    Record<string, Partition<Record<string, unknown>, Record<string, unknown>>>
  >
  readonly $page: Page
}

/** The runtime client over a descriptor built in the test, which has no literal types. */
type LooseClient = Record<
  string,
  {
    list(query?: object): Promise<LooseCollection>
    get(id: string, query?: object): Promise<Record<string, unknown>>
  }
>

/** A client over the witness answering every read with `body`, recording the requests. */
function witnessClient(body: unknown) {
  const requests: TransportRequest[] = []
  const client = createClient(descriptor, {
    baseUrl: 'https://api.example.com',
    transport: async (req) => {
      requests.push(req)
      return {
        status: 200,
        headers: { 'content-type': 'application/vnd.api+json' },
        body: JSON.stringify(body),
      }
    },
  }) as unknown as LooseClient
  return { client, requests }
}

/**
 * Core stamps the partition keys a collection's page strategy offers in `x-paginator.partitions`,
 * on each arm of a menu too, and answers a partitioning collection read `anyOf` its plain and its
 * partitioned document. The witness partitions `tags` (cursor) by `label` and `articles` (a menu
 * of page and cursor) by `categories`.
 */
describe('generator contract 51 (partitioned pages)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(MAXIMUM_CONTRACT).toBe(51)
    expect(witness.info!['x-generator']).toEqual({ contract: 51 })
    expect(checkContract(witness)).toBeUndefined()
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 52 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 51')
  })

  it('records the partition keys on the strategy, with its wire keys', () => {
    expect(descriptor['tags']!.paginator).toEqual({
      strategy: 'cursor',
      keys: CURSOR_KEYS,
      partitions: ['label'],
    })
    expect(descriptor['articles']!.paginator).toEqual({
      strategy: 'multi',
      default: 'page',
      arms: {
        page: {
          strategy: 'page',
          keys: { number: 'number', size: 'size' },
          partitions: ['categories'],
        },
        cursor: { strategy: 'cursor', keys: CURSOR_KEYS, partitions: ['categories'] },
      },
    })
  })

  it('reads every type as the plain witness does, but for the paginators', () => {
    const plain = buildDescriptor(pinned)
    expect(withoutPaginators(descriptor)).toEqual(withoutPaginators(plain))
    for (const type of Object.keys(plain)) {
      if (type !== 'tags' && type !== 'articles') {
        expect(descriptor[type]!.paginator, type).toEqual(plain[type]!.paginator)
      }
    }
    expect(descriptor['articles']!.included).toEqual(['people', 'tags'])
  })

  it('emits the partition keys in the descriptor and the new error codes', () => {
    expect(source).toMatch(/partitions: \[\s*"label"\s*\]/)
    for (const code of [
      'PAGE_PARTITION_UNRECOGNIZED',
      'PAGE_PARTITION_FILTER_MISSING',
      'PAGE_PARTITION_LIMIT_EXCEEDED',
      'PAGE_PARTITION_CURSOR_UNSUPPORTED',
    ]) {
      expect(source).toContain(`${code}: "${code}"`)
    }
  })

  it('sends page[partition] beside the filter it names', async () => {
    const { client, requests } = witnessClient({ data: [], meta: { partitions: {} } })
    await client['tags']!.list({
      filter: { label: ['php', 'go'] },
      page: { partition: 'label', size: 5 },
    })
    expect(decodeURIComponent(requests[0]!.url.split('?')[1]!).split('&')).toEqual([
      'filter[label][]=php',
      'filter[label][]=go',
      'page[partition]=label',
      'page[size]=5',
    ])
  })

  it('materialises each partition’s ids, members and page meta', async () => {
    const { client } = witnessClient({
      data: [tag('t1', 'php'), tag('t2', 'go')],
      meta: {
        partitions: {
          php: { ids: ['t1', 't2'], page: { perPage: 2, hasMore: true } },
          go: { ids: ['t2'], page: { perPage: 2, hasMore: false } },
          rust: { ids: [], page: { perPage: 2, hasMore: false } },
        },
      },
      links: { self: 'https://api.example.com/tags' },
    })
    const tags = await client['tags']!.list({
      filter: { label: ['php', 'go', 'rust'] },
      page: { partition: 'label' },
    })
    expect(tags.map((t) => t.id)).toEqual(['t1', 't2'])
    const partitions: Readonly<Record<string, Partition<unknown>>> = tags.$partitions
    expect(Object.keys(partitions)).toEqual(['php', 'go', 'rust'])
    expect(tags.$partitions['php']!.members.map((t) => t.label)).toEqual(['php', 'go'])
    expect(tags.$partitions['go']!.members[0]).toBe(tags[1])
    expect(tags.$partitions['rust']).toEqual({
      ids: [],
      members: [],
      page: { perPage: 2, hasMore: false },
    })
    expect(tags.$partitions['php']!.page.hasMore).toBe(true)
    expect(tags.$page.links).toEqual({})
    expect(Object.keys(tags)).toEqual(['0', '1'])
  })

  it('leaves $partitions off a read that does not partition', async () => {
    const { client } = witnessClient({ data: [] })
    const tags = await client['tags']!.list()
    expect('$partitions' in tags).toBe(false)
  })
})

describe('a partitioned read in the generated client', () => {
  it('compiles the client and the Zod module', () => {
    expect(typecheck(source)).toEqual([])
    expect(typecheck(zodSource)).toEqual([])
  })

  it('types the page argument, the filter it needs and $partitions', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      'export async function probe(): Promise<void> {',
      "  const tags = await api.tags.list({ filter: { label: ['php'] }, page: { partition: 'label', size: 5 } })",
      "  const php = tags.$partitions['php']",
      '  if (php === undefined) return',
      '  const ids: Same<typeof php.ids, readonly string[]> = true',
      '  const label: string = php.members[0]!.label',
      '  const page: Same<typeof php.page, { perPage: number; from?: string; to?: string; hasMore: boolean }> = true',
      "  const articles = await api.articles.list({ filter: { categories: ['news'] }, page: { partition: 'categories', number: 2 } })",
      "  const current: number = articles.$partitions['news']!.page.currentPage",
      "  const byCursor = await api.articles.list({ filter: { categories: ['news'] }, page: { kind: 'cursor', partition: 'categories' } })",
      "  const more: boolean = byCursor.$partitions['news']!.page.hasMore",
      '  // @ts-expect-error a partitioned read sends the filter it partitions by',
      "  await api.tags.list({ page: { partition: 'label' } })",
      '  // @ts-expect-error the filter must carry the partition key',
      "  await api.tags.list({ filter: { color: 'red' }, page: { partition: 'label' } })",
      '  // @ts-expect-error tags partition only by label',
      "  await api.tags.list({ filter: { label: ['php'] }, page: { partition: 'color' } })",
      "  // @ts-expect-error a cursor can't page a partitioned read",
      "  await api.tags.list({ filter: { label: ['php'] }, page: { partition: 'label', after: 'c1' } })",
      '  const plain = await api.tags.list()',
      '  // @ts-expect-error only a partitioned read carries $partitions',
      '  void plain.$partitions',
      "  const related = await api.articles.id('art-1').rel('tags').get()",
      '  void related',
      '  void [ids, label, page, current, more]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })
})

/**
 * A server vendors another server's types and stamps their components `x-remote: {owner}`. It
 * serves no operation for them, and relations to them project like relations to a related-only
 * type. The hand-written document has a local `orders` with a relation to a remote `customers`,
 * whose relation reaches a remote `people`.
 */
describe('remote types', () => {
  const remote = JSON.parse(
    readFileSync(new URL('../test/fixtures/remote-types.openapi.json', import.meta.url), 'utf8'),
  ) as OpenApiDocument
  const remoteDescriptor = buildDescriptor(remote)
  const remoteSource = emit(remote, remoteDescriptor)

  it('reads the document without a warning', () => {
    expect(checkContract(remote)).toBeUndefined()
  })

  it('reads a remote type as an ordinary type with no paths', () => {
    expect(remoteDescriptor['customers']).toMatchObject({
      attributes: { name: 'string', tier: 'string' },
      relations: { accountManager: { cardinality: 'one', types: ['people'] } },
      paths: {},
      paginator: 'none',
      nullable: ['tier'],
    })
    expect(remoteDescriptor['people']).toMatchObject({ attributes: { email: 'email' }, paths: {} })
    expect(remoteDescriptor['orders']!.relations['customer']).toMatchObject({
      cardinality: 'one',
      types: ['customers'],
    })
    expect(remoteDescriptor['orders']!.included).toEqual(['customers', 'people'])
  })

  it('types and materialises an included remote resource', async () => {
    expect(typecheck(remoteSource)).toEqual([])
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const order = await api.orders.get('o1', { include: ['customer.accountManager'] })",
      '  const name: string = order.customer!.name',
      "  const tier: 'gold' | 'silver' | null = order.customer!.tier",
      '  const email: string = order.customer!.accountManager!.email',
      '  void [name, tier, email]',
      '}',
    ]
    expect(typecheck(`${remoteSource}\n${probes.join('\n')}\n`)).toEqual([])

    const client = createClient(remoteDescriptor, {
      baseUrl: 'https://api.example.com',
      transport: async () => ({
        status: 200,
        headers: {},
        body: JSON.stringify({
          data: {
            type: 'orders',
            id: 'o1',
            attributes: { total: 3 },
            relationships: { customer: { data: { type: 'customers', id: 'c1' } } },
          },
          included: [
            {
              type: 'customers',
              id: 'c1',
              attributes: { name: 'Ada', tier: 'gold' },
              relationships: { accountManager: { data: { type: 'people', id: 'p1' } } },
            },
            { type: 'people', id: 'p1', attributes: { email: 'grace@example.com' } },
          ],
        }),
      }),
    }) as unknown as LooseClient
    const order = (await client['orders']!.get('o1', {
      include: ['customer.accountManager'],
    })) as { customer: { name: string; accountManager: { email: string } } }
    expect(order.customer.name).toBe('Ada')
    expect(order.customer.accountManager.email).toBe('grace@example.com')
  })
})

/**
 * Two federated servers from core's `Federation` test fixture: `crm` owns `contacts` and
 * `organisations` and vendors `campaigns`, and `marketing` owns `campaigns` and vendors the other
 * two. The marketing document is what a consumer of marketing alone generates from. Both fixtures
 * come from core's `tests/Remote/Fixture/Federation.php`: `marketingDocument()`, and
 * `DocumentMerger::merge()` over it and `crmDocument(importedCampaigns())`.
 */
describe('a federation', () => {
  const read = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`../test/fixtures/${name}.openapi.json`, import.meta.url), 'utf8'),
    ) as OpenApiDocument
  const merged = read('federation-merged')
  const mergedDescriptor = buildDescriptor(merged)
  const mergedSource = emit(merged, mergedDescriptor)
  const marketing = read('federation-marketing')
  const marketingDescriptor = buildDescriptor(marketing)
  const marketingSource = emit(marketing, marketingDescriptor)

  /** A campaign whose lead and contacts, and their organisation, are crm's types. */
  const campaign = {
    data: {
      type: 'campaigns',
      id: 'm1',
      attributes: { name: 'Spring' },
      relationships: {
        lead: { data: { type: 'contacts', id: 'k1' } },
        contacts: { data: [{ type: 'contacts', id: 'k1' }] },
      },
    },
    included: [
      {
        type: 'contacts',
        id: 'k1',
        attributes: { name: 'Ada', email: 'ada@example.com' },
        relationships: { organisation: { data: { type: 'organisations', id: 'o1' } } },
      },
      { type: 'organisations', id: 'o1', attributes: { name: 'Analytical Engines' } },
    ],
  }

  async function readCampaign(d: ApiDescriptor) {
    const client = createClient(d, {
      baseUrl: 'https://api.example.com',
      transport: async () => ({ status: 200, headers: {}, body: JSON.stringify(campaign) }),
    }) as unknown as LooseClient
    return (await client['campaigns']!.get('m1', {
      include: ['lead.organisation', 'contacts'],
    })) as {
      lead: { name: string; email: string; organisation: { name: string } }
      contacts: readonly { id: string }[]
    }
  }

  const probes = [
    "const api = createClient({ baseUrl: 'https://api.example' })",
    'export async function probe(): Promise<void> {',
    "  const campaign = await api.campaigns.get('m1', { include: ['lead.organisation', 'contacts.campaign'] })",
    '  const email: string | null = campaign.lead!.email',
    '  const organisation: string | null = campaign.lead!.organisation!.name',
    '  const back: string | null = campaign.contacts[0]!.campaign!.name',
    '  void [email, organisation, back]',
    '}',
  ]

  it('reads both documents without a warning', () => {
    expect(checkContract(merged)).toBeUndefined()
    expect(checkContract(marketing)).toBeUndefined()
  })

  it('merges into one owned definition of each type', () => {
    const schemas = merged.components!.schemas! as Record<string, Record<string, unknown>>
    expect(Object.values(schemas).filter((schema) => 'x-remote' in schema)).toEqual([])
    expect(Object.keys(mergedDescriptor).sort()).toEqual(['campaigns', 'contacts', 'organisations'])
    expect(typecheck(mergedSource)).toEqual([])
  })

  it("gives a type remote in one input and owned in the other the owner's shape", () => {
    expect(mergedDescriptor['contacts']).toMatchObject({
      attributes: { name: 'string', email: 'string' },
      paths: { fetchMany: '/contacts', fetchOne: '/contacts/{id}' },
      paginator: 'page',
      filterable: ['id', 'name', 'targetedBy'],
      scopes: { fetchCollection: ['contacts:list'], fetchOne: ['contacts:read'] },
      included: ['organisations', 'campaigns'],
    })
    expect(mergedDescriptor['campaigns']).toMatchObject({
      paths: { fetchMany: '/campaigns', fetchOne: '/campaigns/{id}' },
      included: ['contacts', 'organisations', 'campaigns'],
    })
  })

  it('types and materialises includes across the boundary in the merged document', async () => {
    expect(typecheck(`${mergedSource}\n${probes.join('\n')}\n`)).toEqual([])
    const got = await readCampaign(mergedDescriptor)
    expect(got.lead.email).toBe('ada@example.com')
    expect(got.lead.organisation.name).toBe('Analytical Engines')
    expect(got.contacts.map((contact) => contact.id)).toEqual(['k1'])
  })

  it("reads one server's x-remote types as ordinary types with no operations", async () => {
    for (const type of ['contacts', 'organisations']) {
      expect(marketingDescriptor[type]).toMatchObject({ paths: {}, paginator: 'none' })
    }
    expect(marketingDescriptor['contacts']).toMatchObject({
      attributes: { name: 'string', email: 'string' },
      relations: { organisation: { cardinality: 'one', types: ['organisations'] } },
    })
    expect(marketingDescriptor['campaigns']!.included).toEqual([
      'contacts',
      'organisations',
      'campaigns',
    ])
    expect(typecheck(`${marketingSource}\n${probes.join('\n')}\n`)).toEqual([])
    const got = await readCampaign(marketingDescriptor)
    expect(got.lead.organisation.name).toBe('Analytical Engines')
  })
})
