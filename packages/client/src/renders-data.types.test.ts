import { describe, expectTypeOf, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type { IdentifierMember, ReadResult } from './result-types'

// A descriptor shaped like codegen output for the contract witness's articles: `coAuthors`, a
// to-many every read renders the linkage of, `mentions`, a polymorphic one that does too, and
// `contributors`, a lazy to-many a read renders only the links of.
const map = {
  articles: {
    attributes: { title: 'string' },
    relations: {
      coAuthors: { cardinality: 'many', types: ['people'], pivot: false, rendersData: true },
      mentions: {
        cardinality: 'many',
        types: ['people', 'images'],
        polymorphic: true,
        pivot: false,
        rendersData: true,
      },
      contributors: { cardinality: 'many', types: ['people'], pivot: false },
      author: { cardinality: 'one', types: ['people'], pivot: false },
    },
    paths: { fetchOne: '/articles/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
    includable: ['coAuthors', 'mentions', 'contributors', 'author'],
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

type Article = ReadResult<Map, Attributes, 'articles', [], unknown>
type Included = ReadResult<
  Map,
  Attributes,
  'articles',
  ['coAuthors', 'mentions', 'contributors'],
  unknown
>

describe('a to-many slot on a read', () => {
  it('is a collection of hydrated members when the read includes it', () => {
    expectTypeOf<Included['contributors'][number]['name']>().toEqualTypeOf<string>()
    expectTypeOf<Included['coAuthors'][number]['name']>().toEqualTypeOf<string>()
    expectTypeOf<Included['mentions'][number]['type']>().toEqualTypeOf<'people' | 'images'>()
  })

  it('is a collection of identifiers when the read leaves out a relation that renders data', () => {
    expectTypeOf<Article['coAuthors'][number]>().toEqualTypeOf<IdentifierMember<'people'>>()
    expectTypeOf<Article['mentions'][number]['type']>().toEqualTypeOf<'people' | 'images'>()
    expectTypeOf<Article['coAuthors']['$count']>().toEqualTypeOf<number | undefined>()
  })

  it('is undefined when the read leaves out a relation that may render only links', () => {
    expectTypeOf<Article['contributors']>().toEqualTypeOf<undefined>()
  })

  it('leaves a to-one as it was', () => {
    expectTypeOf<Article['author']>().toEqualTypeOf<IdentifierMember<'people'> | null | undefined>()
  })
})
