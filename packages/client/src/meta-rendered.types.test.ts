import { describe, expectTypeOf, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type { Client, ReadResult } from './result-types'

// A descriptor shaped like codegen output for relations whose linkage identifiers require `meta`,
// as a server's identifier meta resolver promising a member gives: a to-one (`owner`), a to-many
// (`followers`) and a pivot to-many whose pivot isn't required (`tracks`). `curator` declares
// identifier meta that a response may leave out.
const meta = { fields: { since: 'string' }, additional: false } as const
const map = {
  playlists: {
    attributes: { title: 'string' },
    relations: {
      owner: {
        cardinality: 'one',
        types: ['users'],
        pivot: false,
        identifierMeta: meta,
        metaRendered: true,
      },
      followers: {
        cardinality: 'many',
        types: ['users'],
        pivot: false,
        identifierMeta: meta,
        metaRendered: true,
        rendersData: true,
      },
      tracks: {
        cardinality: 'many',
        types: ['tracks'],
        pivot: true,
        readPivot: { fields: { position: 'integer' } },
        identifierMeta: meta,
        metaRendered: true,
        rendersData: true,
      },
      curator: { cardinality: 'one', types: ['users'], pivot: false, identifierMeta: meta },
    },
    paths: { fetchOne: '/playlists/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
    includable: ['owner', 'followers', 'tracks', 'curator'],
  },
  tracks: {
    attributes: { title: 'string' },
    relations: {},
    paths: { fetchOne: '/tracks/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
  users: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/users/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

type Map = typeof map

interface Attributes {
  playlists: { title: string }
  tracks: { title: string }
  users: { name: string }
}

type Playlist = ReadResult<Map, Attributes, 'playlists', [], unknown>
type Included = ReadResult<Map, Attributes, 'playlists', ['owner', 'followers'], unknown>
type Handle = ReturnType<Client<Map, Attributes>['playlists']['id']>
type Pending = { readonly $optimistic: 'pending' }
/** A member the server rendered, once no write holds it pending. */
type Confirmed<M> = Exclude<M, Pending>

describe('identifier meta rendered on every linkage member', () => {
  it('types a rendered member’s edge and its meta as present', () => {
    type Owner = Confirmed<NonNullable<Playlist['owner']>>
    expectTypeOf<Owner['$edge']['meta']['since']>().toEqualTypeOf<string>()
    type Follower = Confirmed<Playlist['followers'][number]>
    expectTypeOf<Follower['$edge']['meta']['since']>().toEqualTypeOf<string>()
    type Linkage = Confirmed<Awaited<ReturnType<Handle['followers']['get']>>[number]>
    expectTypeOf<Linkage['$edge']['meta']['since']>().toEqualTypeOf<string>()
  })

  it('types an included member’s edge as present too', () => {
    type Owner = Confirmed<NonNullable<Included['owner']>>
    expectTypeOf<Owner['$edge']['meta']['since']>().toEqualTypeOf<string>()
    type Follower = Confirmed<Included['followers'][number]>
    expectTypeOf<Follower['name']>().toEqualTypeOf<string>()
    expectTypeOf<Follower['$edge']['meta']['since']>().toEqualTypeOf<string>()
  })

  it('leaves a pending member’s edge and its declared members possibly absent', () => {
    type Follower = Extract<Playlist['followers'][number], Pending>
    expectTypeOf<undefined>().toExtend<Follower['$edge']>()
    type Meta = NonNullable<NonNullable<Follower['$edge']>['meta']>
    expectTypeOf<Meta['since']>().toEqualTypeOf<string | undefined>()
  })

  it('leaves the pivot as optional as before', () => {
    type Track = Confirmed<Playlist['tracks'][number]>
    expectTypeOf<Track['$edge']['meta']['since']>().toEqualTypeOf<string>()
    expectTypeOf<undefined>().toExtend<Track['$pivot']>()
  })

  it('leaves a relation without the flag optional', () => {
    type Curator = NonNullable<Playlist['curator']>
    expectTypeOf<undefined>().toExtend<Curator['$edge']>()
    expectTypeOf<Curator['$optimistic']>().toEqualTypeOf<'pending' | undefined>()
  })
})
