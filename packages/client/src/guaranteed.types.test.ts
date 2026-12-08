import { describe, expectTypeOf, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type {
  Client,
  CreateInput,
  IdentifierMember,
  ReadResult,
  ResourceDataOf,
  UpdateInput,
} from './result-types'

// A descriptor shaped like codegen output for to-ones no read renders `null` for: `owner`, which a
// write may still clear, `editor`, which no write may clear, and `subject`, a polymorphic one.
// `reviewer` is an ordinary to-one.
const map = {
  articles: {
    attributes: { title: 'string' },
    relations: {
      owner: { cardinality: 'one', types: ['people'], pivot: false, guaranteed: true },
      editor: {
        cardinality: 'one',
        types: ['people'],
        pivot: false,
        guaranteed: true,
        nonNullOn: ['create', 'update'],
      },
      subject: {
        cardinality: 'one',
        types: ['people', 'images'],
        polymorphic: true,
        pivot: false,
        guaranteed: true,
      },
      reviewer: { cardinality: 'one', types: ['people'], pivot: false },
    },
    paths: {
      fetchOne: '/articles/{id}',
      create: '/articles',
      update: '/articles/{id}',
    },
    paginator: 'page',
    clientId: 'forbidden',
    includable: ['owner', 'editor', 'subject', 'reviewer'],
  },
  people: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/people/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
  images: {
    attributes: { url: 'string' },
    relations: {},
    paths: { fetchOne: '/images/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

type Map = typeof map

interface Attributes {
  articles: { title: string }
  people: { name: string }
  images: { url: string }
}

interface WriteAttributes {
  articles: { create: { title: string }; update: { title?: string } }
}

type Article = ReadResult<Map, Attributes, 'articles', [], unknown>
type Included = ReadResult<Map, Attributes, 'articles', ['owner', 'subject', 'reviewer'], unknown>
type Handle = ReturnType<Client<Map, Attributes>['articles']['id']>

describe('a guaranteed to-one', () => {
  it('is the hydrated resource, never null, when the read includes it', () => {
    expectTypeOf<Included['owner']['name']>().toEqualTypeOf<string>()
    expectTypeOf<Included['subject']['type']>().toEqualTypeOf<'people' | 'images'>()
    expectTypeOf<null>().not.toMatchTypeOf<Included['owner']>()
    expectTypeOf<null>().toMatchTypeOf<Included['reviewer']>()
  })

  it('is an identifier or undefined when the read leaves it out', () => {
    expectTypeOf<Article['owner']>().toEqualTypeOf<IdentifierMember<'people'> | undefined>()
    expectTypeOf<Article['reviewer']>().toEqualTypeOf<
      IdentifierMember<'people'> | null | undefined
    >()
  })

  it('is never null in the plain data', () => {
    type Data = ResourceDataOf<Map, Attributes, 'articles', 'owner'>
    expectTypeOf<Data['owner']['type']>().toEqualTypeOf<'people'>()
    expectTypeOf<null>().not.toMatchTypeOf<Data['owner']>()
  })

  it('reads its related resource and its linkage without null', () => {
    type Related = Awaited<ReturnType<Handle['owner']['related']>>
    type Linkage = Awaited<ReturnType<Handle['owner']['get']>>
    expectTypeOf<Related['name']>().toEqualTypeOf<string>()
    expectTypeOf<Linkage['id']>().toEqualTypeOf<string>()
    expectTypeOf<null>().not.toMatchTypeOf<Related>()
    expectTypeOf<null>().not.toMatchTypeOf<Linkage>()
    expectTypeOf<null>().toMatchTypeOf<Awaited<ReturnType<Handle['reviewer']['related']>>>()
    expectTypeOf<null>().toMatchTypeOf<Awaited<ReturnType<Handle['reviewer']['get']>>>()
  })

  it('still takes null on a write unless the write refuses it', () => {
    const cleared: Parameters<Handle['owner']['set']>[0] = null
    const create: CreateInput<Map, WriteAttributes, 'articles'> = {
      title: 'Hello',
      owner: null,
      editor: { type: 'people', id: '1' },
    }
    const update: UpdateInput<Map, WriteAttributes, 'articles'> = {
      owner: null,
      // @ts-expect-error editor refuses null on an update
      editor: null,
    }
    void cleared
    void create
    void update
  })
})
