/** Naming the type of a query built apart from the read it is for. */
import { describe, expectTypeOf, it } from 'vitest'
import type {
  createClient,
  ListQuery,
  RelatedListQuery,
  ResourceData,
} from './generated/music-catalog.gen'

declare const client: ReturnType<typeof createClient>

/** Type-checked only: the reads in it never run. */
const typed = (_check: () => Promise<void>): void => undefined

describe('ListQuery', () => {
  it('is what the type’s list takes', () => {
    expectTypeOf<ListQuery<'albums'>>().toExtend<
      NonNullable<Parameters<typeof client.albums.list>[0]>
    >()
    const query: ListQuery<'albums'> = {
      filter: { q: 'ok' },
      sort: ['-releasedAt'],
      page: { number: 2, size: 20 },
      include: ['artist'],
    }
    // @ts-expect-error — not a sort the type advertises.
    const sort: ListQuery<'albums'> = { sort: 'nope' }
    // @ts-expect-error — not a path the type can include.
    const include: ListQuery<'albums'> = { include: ['nope'] }
    // @ts-expect-error — not a page parameter.
    const page: ListQuery<'albums'> = { page: { after: 'x' } }
    void [query, sort, include, page]
  })

  it('types an include named at the call, and a relation otherwise as unincluded', () => {
    typed(async () => {
      const query = {} as ListQuery<'albums'>
      const named = await client.albums.list({ ...query, include: ['artist'] })
      expectTypeOf(named[0]!.title).toEqualTypeOf<string>()
      expectTypeOf(named[0]!.artist!.name).toEqualTypeOf<string>()

      const plain = await client.albums.list(query)
      expectTypeOf(plain[0]!.title).toEqualTypeOf<string>()
      // @ts-expect-error — the query might include nothing, so the artist is only a reference.
      void plain[0]!.artist!.name
      expectTypeOf(plain[0]!).toExtend<ResourceData<'albums'>>()
    })
  })
})

describe('RelatedListQuery', () => {
  it('is what the relation’s related read takes', () => {
    const query: RelatedListQuery<'albums', 'tracks'> = {
      sort: 'trackNumber',
      page: { size: 50 },
    }
    // @ts-expect-error — not a sort the relation advertises.
    const sort: RelatedListQuery<'albums', 'tracks'> = { sort: 'nope' }
    void [query, sort]
    typed(async () => {
      const tracks = await client.albums.id('1').tracks.related(query)
      expectTypeOf(tracks[0]!.title).toEqualTypeOf<string>()
    })
  })
})
