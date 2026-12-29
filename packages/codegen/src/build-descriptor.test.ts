import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { buildAtomic, buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import { checkContract, MAXIMUM_CONTRACT, MINIMUM_CONTRACT } from './contract'
import type { PaginatorDescriptor, PaginatorKind } from '@haddowg/json-api-client'
import type { OpenApiDocument, ParameterObject, SchemaObject } from './openapi'
import { type DocumentName, documentPath } from '../test/documents'

function loadFixture(name: DocumentName): OpenApiDocument {
  const path = documentPath(name)
  return JSON.parse(readFileSync(path, 'utf8')) as OpenApiDocument
}

const descriptor = buildDescriptor(loadFixture('music-catalog.openapi.json'))

describe('buildDescriptor (music-catalog default server)', () => {
  it('builds the albums resource precisely', () => {
    const albums = descriptor['albums']!
    expect(albums).toBeDefined()

    expect(albums.attributes).toMatchObject({
      title: 'string',
      averageRating: 'number',
      artwork: 'string',
      releasedAt: 'date-time',
      explicit: 'boolean',
      status: 'string',
      availableFrom: 'date',
      releaseInfo: 'object',
      credits: 'object',
      editions: 'array',
    })

    expect(albums.relations['artist']).toEqual({
      cardinality: 'one',
      types: ['artists'],
      pivot: false,
      // to-one: PATCH advertised -> `set`.
      mutations: { set: true },
      // the types the related read's typed `included` lists.
      included: ['albums', 'artists', 'tracks'],
      // a to-one's reads take no sort.
      sortable: [],
      // the related read filters by `name`, which the artists collection doesn't.
      filterable: ['albumTitle', 'name', 'q', 'slug'],
      // the related read takes the artists' relatedQuery.
      relatedQuery: true,
    })
    expect(albums.relations['tracks']).toEqual({
      cardinality: 'many',
      largestPage: { size: 100 },
      types: ['tracks'],
      pivot: false,
      // to-many: POST/DELETE/PATCH advertised -> add/remove/replace.
      mutations: { add: true, remove: true, replace: true },
      included: ['albums', 'artists', 'tracks', 'playlists', 'public-profiles'],
      // the related endpoint pages by number while the tracks collection offers a menu (D6a).
      paginator: 'page',
      // the related to-many GET advertises its own withCount (`_self_` + tracks' countable
      // relations) with the Countable profile.
      countable: {
        tokens: ['_self_', 'playlists'],
        profile: 'https://haddowg.github.io/json-api/profiles/countable/',
      },
      // the related read sorts by `duration` and filters by `longerThan`, which the tracks
      // collection doesn't.
      sortable: [
        'title',
        '-title',
        'trackNumber',
        '-trackNumber',
        'albumTitle',
        '-albumTitle',
        'duration',
        '-duration',
      ],
      filterable: ['albumAvailableFrom', 'explicit', 'genres', 'longerThan', 'q', 'title'],
      relatedQuery: true,
    })

    // the types an albums compound document's typed `included` lists.
    expect(albums.included).toEqual(['artists', 'albums', 'tracks', 'playlists'])

    expect(albums.clientId).toBe('forbidden')
    expect(albums.paginator).toBe('page')

    expect(albums.paths).toEqual({
      create: '/albums',
      delete: '/albums/{id}',
      fetchMany: '/albums',
      fetchOne: '/albums/{id}',
      fetchRelated: '/albums/{id}/{rel}',
      fetchRelationship: '/albums/{id}/relationships/{rel}',
      update: '/albums/{id}',
    })
  })

  it('detects a pivot to-many relation (playlists.orderedTracks)', () => {
    expect(descriptor['playlists']!.relations['orderedTracks']).toEqual({
      cardinality: 'many',
      largestPage: { size: 100 },
      types: ['tracks'],
      pivot: true,
      // the response pivot (PlaylistsOrderedTracksPivot): every field rendered, weight nullable.
      readPivot: {
        fields: { addedAt: 'date-time', position: 'integer', weight: 'integer' },
        nullable: ['weight'],
      },
      // every member of the response linkage requires meta and its pivot.
      pivotRendered: true,
      // the request pivot (PlaylistsOrderedTracksWritePivot): no read-only addedAt.
      writePivot: {
        fields: { position: 'integer', weight: 'integer' },
        required: ['position'],
      },
      mutations: { add: true, remove: true, replace: true },
      included: ['albums', 'artists', 'tracks', 'playlists', 'public-profiles'],
      paginator: 'page',
      // the related to-many GET advertises its own withCount + Countable profile.
      countable: {
        tokens: ['playlists'],
        profile: 'https://haddowg.github.io/json-api/profiles/countable/',
      },
      // the related read also sorts and filters by the pivot fields.
      sortable: [
        'title',
        '-title',
        'trackNumber',
        '-trackNumber',
        'albumTitle',
        '-albumTitle',
        'position',
        '-position',
        'weight',
        '-weight',
        'addedAt',
        '-addedAt',
      ],
      filterable: [
        'addedAt',
        'albumAvailableFrom',
        'explicit',
        'genres',
        'position',
        'q',
        'title',
        'weight',
      ],
      relatedQuery: true,
    })
  })

  it('detects a polymorphic to-many relation (libraries.items)', () => {
    const items = descriptor['libraries']!.relations['items']!
    expect(items.cardinality).toBe('many')
    expect(items.pivot).toBe(false)
    expect(items.types).toEqual(expect.arrayContaining(['tracks', 'albums', 'artists']))
  })

  it('detects a polymorphic to-one relation (favorites.favoritable)', () => {
    expect(descriptor['favorites']!.relations['favoritable']).toEqual({
      cardinality: 'one',
      types: ['tracks', 'albums', 'artists'],
      polymorphic: true,
      pivot: false,
      mutations: { set: true },
      countable: {
        tokens: ['playlists', 'tracks', 'tracklist'],
        profile: 'https://haddowg.github.io/json-api/profiles/countable/',
      },
      sortable: [],
      filterable: [],
    })
  })

  it('reads a required client-id policy (genres)', () => {
    expect(descriptor['genres']!.clientId).toBe('required')
  })

  it('omits write operations for a read-only type (charts)', () => {
    const charts = descriptor['charts']!
    expect(charts.clientId).toBe('forbidden')
    expect(charts.paths).toEqual({
      fetchMany: '/charts',
      fetchOne: '/charts/{id}',
    })
  })

  it('produces deterministic, sorted type keys', () => {
    const keys = Object.keys(descriptor)
    // oxlint-disable-next-line no-array-sort -- sorting a copy to assert the keys are already ordered
    expect(keys).toEqual([...keys].sort())
  })
})

describe('buildDescriptor — per-relation mutation verbs', () => {
  it('advertises all three verbs on a fully-mutable to-many (albums.tracks)', () => {
    expect(descriptor['albums']!.relations['tracks']!.mutations).toEqual({
      add: true,
      remove: true,
      replace: true,
    })
  })

  it('gates `replace` off a to-many whose endpoint lacks PATCH (tracks.playlists)', () => {
    // `/tracks/{id}/relationships/playlists` advertises POST + DELETE but NOT PATCH —
    // modelling the bundle's `cannotReplace`. So `add`/`remove` are present, `replace` is not.
    const playlists = descriptor['tracks']!.relations['playlists']!
    expect(playlists.cardinality).toBe('many')
    expect(playlists.mutations).toEqual({ add: true, remove: true })
    expect(playlists.mutations).not.toHaveProperty('replace')
  })

  it('advertises only `set` on a to-one relation (albums.artist)', () => {
    expect(descriptor['albums']!.relations['artist']!.mutations).toEqual({ set: true })
  })
})

describe('buildDescriptor — custom actions', () => {
  it('collects a resource-scoped, document-in/document-out action (albums.reissue)', () => {
    expect(descriptor['albums']!.actions?.['reissue']).toEqual({
      scope: 'resource',
      path: '/albums/{id}/-actions/reissue',
      input: 'document',
      output: 'document',
      // A document body/output names its resource type so the client accepts flat input and
      // materialises the response (rather than the raw wire envelope).
      inputType: 'reissues',
      outputType: 'albums',
      outputCardinality: 'one',
      // it answers with an album, so it takes the albums' relatedQuery.
      relatedQuery: true,
      // and the include paths, sparse fieldsets and withCount an album read takes.
      includable: [
        'artist',
        'artist.albums',
        'tracks',
        'tracks.album',
        'tracks.playlists',
        'tracklist',
        'tracklist.album',
        'tracklist.playlists',
      ],
      sparseFieldsets: true,
      countable: {
        tokens: ['tracks', 'tracklist'],
        profile: 'https://haddowg.github.io/json-api/profiles/countable/',
      },
      scopes: ['catalog:write'],
      // Its 200 declares the release date the album had before.
      documentMeta: {
        '200': { fields: { previousReleasedAt: 'date-time' }, nullable: ['previousReleasedAt'] },
      },
    })
  })

  it('collects a collection-scoped, meta-output action (albums.summary)', () => {
    expect(descriptor['albums']!.actions?.['summary']).toEqual({
      scope: 'collection',
      path: '/albums/-actions/summary',
      input: 'none',
      // A meta-only document ($ref MetaDocument) — the client returns its top-level `meta`.
      output: 'meta',
      readOnly: true,
    })
  })

  it('classifies a non-JSON:API body as a raw input, carrying its accepted media types (albums.artwork)', () => {
    expect(descriptor['albums']!.actions?.['artwork']).toEqual({
      scope: 'resource',
      path: '/albums/{id}/-actions/artwork',
      input: 'raw',
      // The handler returns a 204 (no JSON:API body), so the output is `none`.
      output: 'none',
      // The first accepted media type is the default Content-Type; the rest are the caller's to pick.
      contentType: 'multipart/form-data',
      inputMedia: [
        { mediaType: 'multipart/form-data', kind: 'multipart' },
        { mediaType: 'image/*', kind: 'binary' },
      ],
      idempotent: true,
      scopes: ['catalog:write', 'catalog:media'],
    })
  })

  it('omits the `actions` key entirely for a type with no custom actions', () => {
    expect(descriptor['tracks']!.actions).toBeUndefined()
  })
})

describe('buildDescriptor — non-POST + unusable action operations', () => {
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    paths: {
      '/widgets': {
        get: {
          responses: {
            '200': {
              content: {
                'application/vnd.api+json': {
                  schema: { $ref: '#/components/schemas/WidgetsCollection' },
                },
              },
            },
          },
        },
      },
      // A PATCH-only action (methods: ['PATCH']) — must be collected, carrying its method.
      '/widgets/-actions/recalculate': {
        patch: { responses: { '204': {} } },
      },
      // A path item advertising no operation at all — skipped with a warning, not collected.
      '/widgets/-actions/broken': {},
    },
    components: {
      schemas: {
        WidgetsResource: {
          type: 'object',
          properties: { type: { type: 'string', const: 'widgets' } },
        },
        WidgetsCollection: { type: 'object' },
      },
    },
  }

  it('collects a non-POST action carrying its upper-cased method', () => {
    const built = buildDescriptor(doc)
    expect(built['widgets']!.actions?.['recalculate']).toEqual({
      scope: 'collection',
      path: '/widgets/-actions/recalculate',
      method: 'PATCH',
      input: 'none',
      output: 'none',
    })
  })

  it('warns and skips an -actions path with no usable operation', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const built = buildDescriptor(doc)
      expect(built['widgets']!.actions?.['broken']).toBeUndefined()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('/widgets/-actions/broken'))
    } finally {
      warn.mockRestore()
    }
  })
})

const actionBody = (component: string) => ({
  required: true,
  content: {
    'application/vnd.api+json': { schema: { $ref: `#/components/schemas/${component}` } },
  },
})
const collectionGet = (component: string) => ({
  responses: {
    '200': {
      content: {
        'application/vnd.api+json': { schema: { $ref: `#/components/schemas/${component}` } },
      },
    },
  },
})
const createRequestOf = (type: string, id: SchemaObject | false): SchemaObject => ({
  type: 'object',
  properties: {
    data: {
      type: 'object',
      required: ['type'],
      properties: { type: { type: 'string', const: type }, id },
    },
  },
})
const resourceOf = (type: string): SchemaObject => ({
  type: 'object',
  properties: {
    type: { type: 'string', const: type },
    id: { type: 'string' },
    attributes: { type: 'object', properties: {} },
  },
})

describe('buildDescriptor — an action input type is not a collection', () => {
  // Each action path comes before the collection path of the type it takes as input.
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    paths: {
      '/widgets/-actions/import': {
        post: { requestBody: actionBody('PresetsCreateRequest'), responses: { '204': {} } },
      },
      '/widgets/{id}/-actions/stamp': {
        post: { requestBody: actionBody('StampsCreateRequest'), responses: { '204': {} } },
      },
      '/widgets/-actions/clone': {
        post: { requestBody: actionBody('WidgetsCreateRequest'), responses: { '204': {} } },
      },
      '/presets': { get: collectionGet('PresetsCollection') },
      '/widgets': {
        get: collectionGet('WidgetsCollection'),
        post: { requestBody: actionBody('WidgetsCreateRequest'), responses: { '201': {} } },
      },
    },
    components: {
      schemas: {
        WidgetsResource: resourceOf('widgets'),
        WidgetsCollection: { type: 'object' },
        WidgetsCreateRequest: createRequestOf('widgets', { type: 'string' }),
        PresetsResource: resourceOf('presets'),
        PresetsCollection: { type: 'object' },
        PresetsCreateRequest: createRequestOf('presets', false),
        StampsResource: resourceOf('stamps'),
        StampsCreateRequest: createRequestOf('stamps', false),
      },
    },
  }
  const built = buildDescriptor(doc)

  it('keeps the collection path of a creatable type whose action path comes first', () => {
    expect(built['widgets']!.paths).toEqual({ create: '/widgets', fetchMany: '/widgets' })
    expect(built['widgets']!.clientId).toBe('optional')
    expect(Object.keys(built['widgets']!.actions ?? {})).toEqual(['clone', 'import', 'stamp'])
  })

  it('gives a read-only action input type its GET collection and no create', () => {
    expect(built['presets']!.paths).toEqual({ fetchMany: '/presets' })
    expect(built['presets']!.actions).toBeUndefined()
    expect(built['presets']!.clientId).toBe('forbidden')
  })

  it('gives an action input type with no endpoints of its own no paths at all', () => {
    expect(built['stamps']!.paths).toEqual({})
    expect(built['stamps']!.actions).toBeUndefined()
  })

  it('still names each action input type', () => {
    expect(built['widgets']!.actions?.['import']?.inputType).toBe('presets')
    expect(built['widgets']!.actions?.['stamp']?.inputType).toBe('stamps')
    expect(built['widgets']!.actions?.['clone']?.inputType).toBe('widgets')
  })
})

describe('buildDescriptor — withCount (Countable) capability', () => {
  const COUNTABLE_PROFILE = 'https://haddowg.github.io/json-api/profiles/countable/'

  it('captures the count tokens and profile from a collection withCount param (albums)', () => {
    expect(descriptor['albums']!.countable).toEqual({
      tokens: ['tracks', 'tracklist'],
      profile: COUNTABLE_PROFILE,
    })
    expect(descriptor['albums']!.countable!.tokens).toContain('tracks')
    expect(descriptor['albums']!.countable!.profile).toBe(COUNTABLE_PROFILE)
  })

  it('records the withCount of the single read, the create and the update (albums)', () => {
    const counts = { tokens: ['tracks', 'tracklist'], profile: COUNTABLE_PROFILE }
    expect(descriptor['albums']!.resourceCountable).toEqual({
      fetchOne: counts,
      create: counts,
      update: counts,
    })
    expect(descriptor['genres']!.resourceCountable).toBeUndefined()
  })

  it('leaves `_self_` out of a single-resource count, and an operation without withCount out', () => {
    const withCount = (tokens: string[]) => [
      {
        name: 'withCount',
        in: 'query' as const,
        schema: { type: 'array', items: { type: 'string', enum: tokens } },
        'x-profile': COUNTABLE_PROFILE,
      },
    ]
    const synthetic: OpenApiDocument = {
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'widgets' }, id: { type: 'string' } },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
      paths: {
        '/widgets': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
        '/widgets/{id}': {
          get: { parameters: withCount(['_self_', 'gadgets']) },
          patch: {},
        },
      },
    }
    expect(buildDescriptor(synthetic)['widgets']!.resourceCountable).toEqual({
      fetchOne: { tokens: ['gadgets'], profile: COUNTABLE_PROFILE },
    })
  })

  it('omits `countable` when the collection GET lacks withCount, even if a related GET has one (artists)', () => {
    // `/artists` (the collection) has no withCount; `/artists/{id}/albums` (a related GET) does,
    // but its tokens count the related collection, NOT the `artists` collection — so `list` could
    // not legally send them. `countable` mirrors the collection GET only, so it is omitted here.
    expect(descriptor['artists']!.countable).toBeUndefined()
  })

  it('omits `countable` for a type whose read endpoints advertise no withCount (genres)', () => {
    expect(descriptor['genres']!.countable).toBeUndefined()
  })

  it('omits `countable` for a read-only type with no withCount (charts)', () => {
    expect(descriptor['charts']!.countable).toBeUndefined()
  })

  it('reads the profile from x-profile rather than hardcoding the URI', () => {
    const synthetic: OpenApiDocument = {
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'widgets' }, id: { type: 'string' } },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
      paths: {
        '/widgets': {
          get: {
            parameters: [
              {
                name: 'withCount',
                in: 'query',
                schema: { type: 'array', items: { type: 'string', enum: ['gadgets'] } },
                'x-profile': 'https://example.test/profiles/custom-count/',
              },
            ],
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
      },
    }
    expect(buildDescriptor(synthetic)['widgets']!.countable).toEqual({
      tokens: ['gadgets'],
      profile: 'https://example.test/profiles/custom-count/',
    })
  })

  it('omits `countable` when a withCount param carries no x-profile (un-negotiable)', () => {
    const synthetic: OpenApiDocument = {
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'widgets' }, id: { type: 'string' } },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
      paths: {
        '/widgets': {
          get: {
            parameters: [
              {
                name: 'withCount',
                in: 'query',
                schema: { type: 'array', items: { type: 'string', enum: ['gadgets'] } },
              },
            ],
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
      },
    }
    expect(buildDescriptor(synthetic)['widgets']!.countable).toBeUndefined()
  })
})

/** A `widgets` type whose collection and single reads take the given parameters. */
const widgetsWith = (
  collectionParams: ParameterObject[],
  itemParams: ParameterObject[],
  shared: Record<string, ParameterObject> = {},
): OpenApiDocument => ({
  components: {
    schemas: {
      WidgetsResource: {
        type: 'object',
        properties: { type: { type: 'string', const: 'widgets' }, id: { type: 'string' } },
      },
      WidgetsCollection: { type: 'object' },
    },
    parameters: shared,
  },
  paths: {
    '/widgets': {
      get: {
        parameters: collectionParams,
        responses: {
          '200': {
            content: {
              'application/vnd.api+json': {
                schema: { $ref: '#/components/schemas/WidgetsCollection' },
              },
            },
          },
        },
      },
    },
    '/widgets/{id}': { get: { parameters: itemParams, responses: {} } },
  },
})

const relatedQueryParam = (profile?: string, relations: string[] = []): ParameterObject => ({
  name: 'relatedQuery',
  in: 'query',
  style: 'deepObject',
  schema: {
    type: 'object',
    properties: Object.fromEntries(relations.map((name) => [name, { type: 'object' }])),
    additionalProperties: false,
  },
  ...(profile === undefined ? {} : { 'x-profile': profile }),
})

describe('buildDescriptor — relatedQuery (Relationship Queries) capability', () => {
  const RELATIONSHIP_QUERIES_PROFILE =
    'https://haddowg.github.io/json-api/profiles/relationship-queries/'

  it('records the operations that take relatedQuery, its relations and its profile (albums)', () => {
    expect(descriptor['albums']!.relatedQuery).toEqual({
      operations: ['fetchMany', 'fetchOne', 'create', 'update'],
      profile: RELATIONSHIP_QUERIES_PROFILE,
      relations: ['artist', 'tracks', 'tracklist'],
    })
  })

  it('omits relatedQuery for a type no operation renders with it (genres)', () => {
    expect(descriptor['genres']!.relatedQuery).toBeUndefined()
  })

  it('follows a shared parameter $ref and reads the profile from its x-profile', () => {
    const ref = { $ref: '#/components/parameters/WidgetsRelatedQuery' }
    const doc = widgetsWith([ref], [ref], {
      WidgetsRelatedQuery: relatedQueryParam('https://example.test/profiles/custom-relq/', [
        'parts',
        'owner',
      ]),
    })
    expect(buildDescriptor(doc)['widgets']!.relatedQuery).toEqual({
      operations: ['fetchMany', 'fetchOne'],
      profile: 'https://example.test/profiles/custom-relq/',
      relations: ['parts', 'owner'],
    })
  })

  it('names only the operations that advertise it', () => {
    const doc = widgetsWith([], [relatedQueryParam('https://example.test/profiles/relq/')])
    expect(buildDescriptor(doc)['widgets']!.relatedQuery).toEqual({
      operations: ['fetchOne'],
      profile: 'https://example.test/profiles/relq/',
      relations: [],
    })
  })

  it('omits relatedQuery when the parameter carries no x-profile', () => {
    const doc = widgetsWith([relatedQueryParam()], [relatedQueryParam()])
    expect(buildDescriptor(doc)['widgets']!.relatedQuery).toBeUndefined()
  })

  it('marks the related reads of monomorphic relations and leaves polymorphic ones out', () => {
    expect(descriptor['tracks']!.relations['album']!.relatedQuery).toBe(true)
    expect(descriptor['libraries']!.relations['items']!.relatedQuery).toBeUndefined()
    expect(descriptor['favorites']!.relations['favoritable']!.relatedQuery).toBeUndefined()
  })

  it('records a type rendered only by related reads and actions with no operations of its own', () => {
    const witness = buildDescriptor(loadFixture('contract-witness.json'))
    expect(witness['videos']!.actions?.['credit']).toMatchObject({
      outputType: 'credits',
      relatedQuery: true,
    })
    expect(witness['credits']!.relatedQuery).toEqual({
      operations: [],
      profile: RELATIONSHIP_QUERIES_PROFILE,
      relations: ['person'],
    })
  })
})

describe('buildDescriptor — include/sort/filter capabilities', () => {
  it('captures the includable enum (incl. nested dotted paths) from the read params (albums)', () => {
    expect(descriptor['albums']!.includable).toEqual([
      'artist',
      'artist.albums',
      'tracks',
      'tracks.album',
      'tracks.playlists',
      'tracklist',
      'tracklist.album',
      'tracklist.playlists',
    ])
  })

  it('captures the sortable (signed) tokens from the collection GET (albums)', () => {
    expect(descriptor['albums']!.sortable).toEqual([
      'title',
      '-title',
      'releasedAt',
      '-releasedAt',
      'status',
      '-status',
    ])
  })

  it('captures the filterable keys (sorted) from the collection GET (albums)', () => {
    expect(descriptor['albums']!.filterable).toEqual([
      'artist.name',
      'q',
      'rating',
      'releasedAt',
      'title',
      'tracks',
    ])
  })

  it('leaves a non-includable relation out of `includable` (favorites)', () => {
    // favorites declares `user` and the polymorphic `favoritable`; only `user` is includable.
    expect(Object.keys(descriptor['favorites']!.relations)).toEqual(['favoritable', 'user'])
    expect(descriptor['favorites']!.includable).toEqual(['user'])
  })

  it('captures the capabilities of a type whose relation became includable (artists)', () => {
    // artists.albums is includable (and reaches deeper), and the collection GET advertises
    // its full-text `q` filter alongside `slug` and the `albumTitle` filter through albums.
    expect(descriptor['artists']!.includable).toEqual([
      'albums',
      'albums.artist',
      'albums.tracks',
      'albums.tracklist',
    ])
    expect(descriptor['artists']!.sortable).toContain('name')
    expect(descriptor['artists']!.filterable).toEqual(['albumTitle', 'q', 'slug'])
  })

  it('omits `sortable` and `filterable` when the collection advertises neither (playlists)', () => {
    expect(descriptor['playlists']!.sortable).toBeUndefined()
    expect(descriptor['playlists']!.filterable).toBeUndefined()
    // ...but `includable` is still present (playlists' relations are includable).
    expect(descriptor['playlists']!.includable).toContain('orderedTracks')
  })

  it('omits all three for a type whose reads advertise no include/sort/filter (genres)', () => {
    expect(descriptor['genres']!.includable).toBeUndefined()
    expect(descriptor['genres']!.sortable).toBeUndefined()
    expect(descriptor['genres']!.filterable).toBeUndefined()
  })
})

describe('buildAtomic — server-level atomic capability', () => {
  it('detects the /operations endpoint by its atomic ext media type', () => {
    expect(buildAtomic(loadFixture('music-catalog.openapi.json'))).toEqual({
      path: '/operations',
      scopes: ['batch'],
    })
  })

  it('detects the atomic endpoint on the admin server too', () => {
    expect(buildAtomic(loadFixture('music-catalog-admin.openapi.json'))).toEqual({
      path: '/operations',
      scopes: ['batch'],
    })
  })

  it('returns null when no endpoint declares the atomic ext media type', () => {
    const noAtomic: OpenApiDocument = {
      paths: {
        '/widgets': {
          post: {
            requestBody: { content: { 'application/vnd.api+json': { schema: {} } } },
          },
        },
      },
    }
    expect(buildAtomic(noAtomic)).toBeNull()
  })
})

describe('buildDescriptor (music-catalog admin server)', () => {
  it('builds without throwing and yields the admin type-set', () => {
    const admin = buildDescriptor(loadFixture('music-catalog-admin.openapi.json'))
    expect(Object.keys(admin)).toEqual(expect.arrayContaining(['albums', 'users']))
    // The admin server omits the public-only types.
    expect(admin['charts']).toBeUndefined()
    expect(admin['countries']).toBeUndefined()
    // `users.playlists` paginates like the `playlists` collection, so it carries no paginator
    // of its own (D6a).
    expect(admin['users']!.relations['playlists']).toEqual({
      cardinality: 'many',
      types: ['playlists'],
      pivot: false,
      largestPage: { size: 50 },
      mutations: { add: true, remove: true, replace: true },
      included: ['users', 'playlists', 'libraries', 'public-profiles', 'tracks', 'albums'],
      countable: {
        tokens: ['tracks'],
        profile: 'https://haddowg.github.io/json-api/profiles/countable/',
      },
      // the related read takes no sort and no filter.
      sortable: [],
      filterable: [],
      relatedQuery: true,
    })
  })

  it('reads the cursor-paginated users collection from its page object parameter', () => {
    const admin = buildDescriptor(loadFixture('music-catalog-admin.openapi.json'))
    expect(admin['users']!.paginator).toBe('cursor')
  })
})

describe('buildDescriptor — related collections', () => {
  it('does not mistake a related collection for a type top-level collection', () => {
    // `/parents/{id}/widgets` refs WidgetsCollection, but it is a parent-scoped related endpoint,
    // not fetchMany for `widgets`. widgets is a real registered resource with no top-level
    // collection, so it stays in the descriptor with empty paths (only a type-only stub is
    // dropped).
    const paged: ParameterObject[] = objectForm(['number', 'size'])
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/parents': { get: { parameters: paged, responses: collectionOf('ParentsCollection') } },
        '/parents/{id}/widgets': {
          get: { parameters: paged, responses: collectionOf('WidgetsCollection') },
        },
      },
      components: {
        schemas: {
          ParentsResource: {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'parents' },
              id: { type: 'string' },
              relationships: {
                type: 'object',
                properties: {
                  widgets: { $ref: '#/components/schemas/ParentsWidgetsRelationship' },
                },
              },
            },
          },
          ParentsCollection: { type: 'object' },
          ParentsWidgetsRelationship: {
            type: 'object',
            properties: {
              data: { type: 'array', items: { $ref: '#/components/schemas/WidgetsIdentifier' } },
            },
          },
          WidgetsResource: {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'widgets' },
              id: { type: 'string' },
              attributes: { type: 'object', properties: { name: { type: 'string' } } },
            },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
    }
    const built = buildDescriptor(doc)
    expect(built['parents']!.paginator).toBe('page')
    expect(built['widgets']!.paths).toEqual({})
    expect(built['widgets']!.paginator).toBe('none')
  })
})

// A to-many relationship component whose linkage refs `<IdType>Identifier` (an identifier, not a
// Resource — so the related type does not become its own descriptor entry).
const toManyRelationshipComponent = (idType: string): SchemaObject => ({
  type: 'object',
  properties: {
    data: { type: 'array', items: { $ref: `#/components/schemas/${idType}Identifier` } },
  },
})

describe('buildDescriptor — per-relation endpoint suppression', () => {
  // A `parts` relation exposes both endpoints; `gadgets` has its RELATED endpoint suppressed;
  // `labels` has its RELATIONSHIP endpoint suppressed.
  const rel = toManyRelationshipComponent
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    paths: {
      '/widgets': {
        get: {
          responses: {
            '200': {
              content: {
                'application/vnd.api+json': {
                  schema: { $ref: '#/components/schemas/WidgetsCollection' },
                },
              },
            },
          },
        },
      },
      // parts: both endpoints (relationship advertises POST -> add).
      '/widgets/{id}/parts': { get: {} },
      '/widgets/{id}/relationships/parts': { get: {}, post: {} },
      // gadgets: NO related endpoint; relationship present (PATCH -> replace).
      '/widgets/{id}/relationships/gadgets': { get: {}, patch: {} },
      // labels: NO relationship endpoint; related present.
      '/widgets/{id}/labels': { get: {} },
    },
    components: {
      schemas: {
        WidgetsResource: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'widgets' },
            relationships: {
              type: 'object',
              properties: {
                parts: { $ref: '#/components/schemas/WidgetsPartsRelationship' },
                gadgets: { $ref: '#/components/schemas/WidgetsGadgetsRelationship' },
                labels: { $ref: '#/components/schemas/WidgetsLabelsRelationship' },
              },
            },
          },
        },
        WidgetsCollection: { type: 'object' },
        WidgetsPartsRelationship: rel('Parts'),
        WidgetsGadgetsRelationship: rel('Gadgets'),
        WidgetsLabelsRelationship: rel('Labels'),
        PartsIdentifier: {
          type: 'object',
          properties: { type: { type: 'string', const: 'parts' } },
        },
        GadgetsIdentifier: {
          type: 'object',
          properties: { type: { type: 'string', const: 'gadgets' } },
        },
        LabelsIdentifier: {
          type: 'object',
          properties: { type: { type: 'string', const: 'labels' } },
        },
      },
    },
  }

  it('emits closed exposure signals so a suppressed relation cannot fail open', () => {
    const relations = buildDescriptor(doc)['widgets']!.relations
    // Fully exposed: no suppression flags, mutation verbs from the advertised methods.
    expect(relations['parts']).toEqual({
      cardinality: 'many',
      types: ['parts'],
      pivot: false,
      mutations: { add: true },
      sortable: [],
      filterable: [],
    })
    // Related endpoint suppressed -> `related: false` (gates `.related()` off).
    expect(relations['gadgets']).toEqual({
      cardinality: 'many',
      types: ['gadgets'],
      pivot: false,
      related: false,
      mutations: { replace: true },
      sortable: [],
      filterable: [],
    })
    // Relationship endpoint suppressed -> `relationship: false` + closed `mutations: {}` (no verb
    // callable), rather than an absent block that the client would read as "all verbs callable".
    expect(relations['labels']).toEqual({
      cardinality: 'many',
      types: ['labels'],
      pivot: false,
      relationship: false,
      mutations: {},
      sortable: [],
      filterable: [],
    })
  })
})

describe('buildDescriptor — drift warnings', () => {
  it('warns and drops a relationship whose linkage shape is unrecognized', () => {
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/widgets': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'widgets' },
              relationships: {
                type: 'object',
                properties: {
                  mystery: { $ref: '#/components/schemas/WidgetsMysteryRelationship' },
                },
              },
            },
          },
          WidgetsCollection: { type: 'object' },
          // An unrecognized linkage shape: `data` is neither an array, a `$ref`, nor an anyOf.
          WidgetsMysteryRelationship: { type: 'object', properties: { data: { type: 'object' } } },
        },
      },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const relations = buildDescriptor(doc)['widgets']!.relations
      expect(relations['mystery']).toBeUndefined()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('mystery'))
    } finally {
      warn.mockRestore()
    }
  })

  it('warns when a collection advertises page params matching no known paginator kind', () => {
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/widgets': {
          get: {
            parameters: [{ name: 'page[weird]', in: 'query' }],
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'widgets' } },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(buildDescriptor(doc)['widgets']!.paginator).toBe('none')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('paginator'))
    } finally {
      warn.mockRestore()
    }
  })
})

describe('buildDescriptor — synthetic stub skipping', () => {
  it('drops a type-only permissive stub, but keeps a real collection-less resource', () => {
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/widgets': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
        // widgets exposes a related endpoint for `ghost`, an unregistered related type.
        '/widgets/{id}/ghost': { get: {} },
      },
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'widgets' },
              id: { type: 'string' },
              relationships: {
                type: 'object',
                properties: { ghost: { $ref: '#/components/schemas/WidgetsGhostRelationship' } },
              },
            },
          },
          WidgetsCollection: { type: 'object' },
          WidgetsGhostRelationship: {
            type: 'object',
            properties: {
              data: { anyOf: [{ $ref: '#/components/schemas/GhostResource' }, { type: 'null' }] },
            },
          },
          // The synthetic stub: a `<Rel>Resource` carrying ONLY a `type` const, exactly what
          // core's `permissiveResourceObject` emits for an unregistered related type.
          GhostResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'ghost' } },
          },
        },
      },
    }
    const built = buildDescriptor(doc)
    // The real widgets type stays; the type-only ghost stub is NOT a phantom top-level accessor.
    expect(built['widgets']).toBeDefined()
    expect(built['ghost']).toBeUndefined()
    // The relation to the (unregistered) ghost type is still declared on the parent.
    expect(built['widgets']!.relations['ghost']?.types).toEqual(['ghost'])
  })
})

describe('buildDescriptor — cursor paginator detection', () => {
  it('detects cursor pagination from page[after]/page[before] (the CursorPaginator wire form)', () => {
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/widgets': {
          get: {
            parameters: [
              { name: 'page[after]', in: 'query' },
              { name: 'page[before]', in: 'query' },
              { name: 'page[size]', in: 'query' },
            ],
            responses: {
              '200': {
                content: {
                  'application/vnd.api+json': {
                    schema: { $ref: '#/components/schemas/WidgetsCollection' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          WidgetsResource: {
            type: 'object',
            properties: { type: { type: 'string', const: 'widgets' } },
          },
          WidgetsCollection: { type: 'object' },
        },
      },
    }
    expect(buildDescriptor(doc)['widgets']!.paginator).toBe('cursor')
  })
})

// haddowg/json-api v1 projects the page family as ONE `page` parameter (deepObject) whose
// schema properties name the members; older documents flatten it to `page[number]` etc.
const objectForm = (members: readonly string[]): ParameterObject[] =>
  members.length === 0
    ? []
    : [
        {
          name: 'page',
          in: 'query',
          style: 'deepObject',
          explode: true,
          schema: {
            type: 'object',
            properties: Object.fromEntries(members.map((m) => [m, { type: 'integer' }])),
          },
        },
      ]
const flatForm = (members: readonly string[]): ParameterObject[] =>
  members.map((m) => ({ name: `page[${m}]`, in: 'query', schema: { type: 'integer' } }))

// A 200 response whose JSON:API document refs the named `<Type>Collection` component.
const collectionOf = (component: string) => ({
  '200': {
    content: {
      'application/vnd.api+json': { schema: { $ref: `#/components/schemas/${component}` } },
    },
  },
})

const widgets = (parameters: readonly ParameterObject[]): OpenApiDocument => ({
  openapi: '3.1.0',
  paths: {
    '/widgets': {
      get: {
        parameters,
        responses: {
          '200': {
            content: {
              'application/vnd.api+json': {
                schema: { $ref: '#/components/schemas/WidgetsCollection' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      WidgetsResource: {
        type: 'object',
        properties: { type: { type: 'string', const: 'widgets' } },
      },
      WidgetsCollection: { type: 'object' },
    },
  },
})

const paginatorOf = (parameters: readonly ParameterObject[]): PaginatorDescriptor => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const kind = buildDescriptor(widgets(parameters))['widgets']!.paginator
    expect(warn).not.toHaveBeenCalled()
    return kind
  } finally {
    warn.mockRestore()
  }
}

// One MultiPaginator arm as core projects it: the child's page object plus a `kind` const.
const arm = (kind: string, members: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object',
  properties: { ...members, kind: { type: 'string', const: kind } },
  additionalProperties: false,
})

describe('buildDescriptor — paginator detection in both wire forms', () => {
  const strategies: [string, string[], PaginatorKind][] = [
    ['page', ['number', 'size'], 'page'],
    ['offset', ['offset', 'limit'], 'offset'],
    ['cursor', ['after', 'before', 'size'], 'cursor'],
    ['cursor with one bound', ['after', 'size'], 'cursor'],
    ['fixed', ['number'], 'fixed'],
    ['unpaginated', [], 'none'],
  ]

  it.each(strategies)('reads %s from the page object parameter', (_, members, kind) => {
    expect(paginatorOf(objectForm(members))).toBe(kind)
  })

  it.each(strategies)('reads %s from flattened page[...] parameters', (_, members, kind) => {
    expect(paginatorOf(flatForm(members))).toBe(kind)
  })

  it('treats a page parameter with no schema as unpaginated', () => {
    expect(paginatorOf([{ name: 'page', in: 'query' }])).toBe('none')
  })

  it.each([
    ['page object', objectForm(['number', 'limit']), 'limit, number'],
    ['flattened', flatForm(['number', 'limit']), 'limit, number'],
    ['lone unknown page object', objectForm(['weird']), 'weird'],
  ])('warns on a %s member set matching no known kind', (_, parameters, found) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(buildDescriptor(widgets(parameters))['widgets']!.paginator).toBe('none')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(found))
    } finally {
      warn.mockRestore()
    }
  })

  it('warns on a MultiPaginator menu, naming the offered kinds, rather than picking one arm', () => {
    // The default strategy is not projected, so no single kind describes the collection.
    const menu: ParameterObject = {
      name: 'page',
      in: 'query',
      style: 'deepObject',
      explode: true,
      schema: {
        oneOf: [
          arm('page', { number: { type: 'integer' }, size: { type: 'integer' } }),
          arm('cursor', { after: { type: 'string' }, before: { type: 'string' } }),
          arm('custom', { token: { type: 'string' } }),
        ],
        discriminator: { propertyName: 'kind' },
      },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(buildDescriptor(widgets([menu]))['widgets']!.paginator).toBe('none')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('menu (page | cursor | token)'))
    } finally {
      warn.mockRestore()
    }
  })

  it('detects a related endpoint paginator from the page object parameter', () => {
    const doc = widgets(objectForm(['after', 'before']))
    doc.paths!['/parents'] = {
      get: {
        responses: {
          '200': {
            content: {
              'application/vnd.api+json': {
                schema: { $ref: '#/components/schemas/ParentsCollection' },
              },
            },
          },
        },
      },
    }
    doc.paths!['/parents/{id}/widgets'] = { get: { parameters: objectForm(['number']) } }
    doc.components!.schemas!['ParentsResource'] = {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'parents' },
        relationships: {
          type: 'object',
          properties: { widgets: { $ref: '#/components/schemas/ParentsWidgetsRelationship' } },
        },
      },
    }
    doc.components!.schemas!['ParentsCollection'] = { type: 'object' }
    doc.components!.schemas!['ParentsWidgetsRelationship'] = {
      type: 'object',
      properties: {
        data: { type: 'array', items: { $ref: '#/components/schemas/WidgetsResource' } },
      },
    }
    expect(buildDescriptor(doc)['parents']!.relations['widgets']!.paginator).toBe('fixed')
  })

  it('reads the fixture flattened into page[...] parameters the same as its page object form', () => {
    // Rewrite every v1 page object parameter in the fixture into the pre-v1 flattened form.
    const v1 = loadFixture('music-catalog.openapi.json')
    const flat = structuredClone(v1)
    let rewritten = 0
    for (const item of Object.values(flat.paths ?? {})) {
      for (const op of Object.values(item)) {
        const params = op?.parameters
        const page = params?.find((p) => p.name === 'page')
        // The flattened form can't express a strategy menu, so `GET /tracks` keeps its object.
        if (op === undefined || params === undefined || page === undefined) continue
        if (page.schema?.oneOf !== undefined) continue
        rewritten++
        op.parameters = [
          ...params.filter((p) => p !== page),
          ...flatForm(Object.keys(page.schema?.properties ?? {})),
        ]
      }
    }
    expect(rewritten).toBeGreaterThan(0)

    const built = buildDescriptor(v1)
    expect(built['albums']!.paginator).toBe('page')
    // The flattened form here states no `maximum`, which is where the largest page comes from.
    const unsized = (descriptor: object): unknown =>
      JSON.parse(
        JSON.stringify(descriptor, (key, value) => (key === 'largestPage' ? undefined : value)),
      )
    expect(unsized(buildDescriptor(flat))).toEqual(unsized(built))
  })
})

describe('buildDescriptor — the largest page', () => {
  const int = { type: 'integer' }
  const sized = { type: 'integer', maximum: 50 }
  const largestPage = (schema: SchemaObject) =>
    buildDescriptor(
      widgets([{ name: 'page', in: 'query', style: 'deepObject', explode: true, schema }]),
    )['widgets']!.largestPage

  it.each([
    ['page', { number: int, size: sized }, {}, { size: 50 }],
    ['offset', { offset: int, limit: sized }, {}, { limit: 50 }],
    ['cursor', { after: int, before: int, size: sized }, {}, { size: 50 }],
    ['page', { p: int, per: sized }, { number: 'p', size: 'per' }, { per: 50 }],
    ['page', { number: int, size: int }, {}, undefined],
    ['fixed', { number: sized }, {}, undefined],
  ])(
    'takes a %s strategy’s from the maximum of its size member',
    (strategy, properties, keys, out) => {
      expect(
        largestPage({ type: 'object', properties, 'x-paginator': { strategy, keys } }),
      ).toEqual(out)
    },
  )

  it('takes a menu’s from its default arm, naming the arm', () => {
    expect(
      largestPage({
        oneOf: [
          arm('page', { number: int, size: { type: 'integer', maximum: 20 } }),
          arm('offset', { offset: int, limit: sized }),
        ],
        'x-paginator': { strategy: 'multi', default: 'offset' },
      }),
    ).toEqual({ kind: 'offset', limit: 50 })
  })
})

// A `page` object parameter carrying an x-paginator stamp.
const stamped = (
  properties: Record<string, SchemaObject>,
  stamp: Record<string, unknown>,
): ParameterObject[] => [
  {
    name: 'page',
    in: 'query',
    style: 'deepObject',
    explode: true,
    schema: { type: 'object', properties, 'x-paginator': stamp },
  },
]
describe('buildDescriptor — x-paginator stamp (contract 3)', () => {
  const int = { type: 'integer' }
  const str = { type: 'string' }

  // Every strategy with its roles renamed: the stamp decides the keys.
  it.each([
    ['page', { p: int, per: int }, { number: 'p', size: 'per' }],
    ['offset', { skip: int, take: int }, { offset: 'skip', limit: 'take' }],
    [
      'cursor',
      { after: str, before: str, n: int },
      { after: 'after', before: 'before', size: 'n' },
    ],
    ['fixed', { pg: int }, { number: 'pg' }],
  ])('reads a %s strategy with renamed keys', (strategy, properties, keys) => {
    expect(paginatorOf(stamped(properties, { strategy, keys }))).toEqual({ strategy, keys })
  })

  it('collapses a stamp with canonical keys to the bare kind', () => {
    const keys = { number: 'number', size: 'size' }
    expect(paginatorOf(stamped({ number: int, size: int }, { strategy: 'page', keys }))).toBe(
      'page',
    )
  })

  it('lets the stamp decide over the member names', () => {
    // Names alone read a lone `number` as fixed; the stamp says page.
    const params = stamped(
      { number: int },
      { strategy: 'page', keys: { number: 'number', size: 'size' } },
    )
    expect(paginatorOf(params)).toBe('page')
  })

  it('reads a MultiPaginator menu: each arm by its kind const, plus the default', () => {
    const menu: ParameterObject = {
      name: 'page',
      in: 'query',
      style: 'deepObject',
      explode: true,
      schema: {
        oneOf: [
          {
            ...arm('numbered', { p: int, size: int }),
            'x-paginator': { strategy: 'page', keys: { number: 'p', size: 'size' } },
          },
          {
            ...arm('stream', { after: str, before: str, size: int }),
            'x-paginator': {
              strategy: 'cursor',
              keys: { after: 'after', before: 'before', size: 'size' },
            },
          },
          // A custom child that stamps nothing falls back to name inference.
          arm('chunks', { offset: int, limit: int }),
        ],
        discriminator: { propertyName: 'kind' },
        'x-paginator': { strategy: 'multi', default: 'stream' },
      },
    }
    expect(paginatorOf([menu])).toEqual({
      strategy: 'multi',
      default: 'stream',
      arms: {
        numbered: { strategy: 'page', keys: { number: 'p', size: 'size' } },
        stream: 'cursor',
        chunks: 'offset',
      },
    })
  })

  const warned = (parameters: ParameterObject[]): [PaginatorDescriptor, string[]] => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const paginator = buildDescriptor(widgets(parameters))['widgets']!.paginator
      return [paginator, warn.mock.calls.map(([message]) => String(message))]
    } finally {
      warn.mockRestore()
    }
  }

  it('warns and generates unpaginated for a strategy it does not know', () => {
    const [paginator, warnings] = warned(stamped({ token: str }, { strategy: 'keyset' }))
    expect(paginator).toBe('none')
    expect(warnings).toEqual([
      expect.stringContaining('strategy "keyset" this codegen does not know'),
    ])
  })

  it('leaves an unknown arm out of a menu and keeps the rest', () => {
    const menu: ParameterObject = {
      name: 'page',
      in: 'query',
      schema: {
        oneOf: [
          { ...arm('page', { number: int, size: int }), 'x-paginator': { strategy: 'page' } },
          { ...arm('keys', { token: str }), 'x-paginator': { strategy: 'keyset' } },
        ],
        'x-paginator': { strategy: 'multi', default: 'page' },
      },
    }
    const [paginator, warnings] = warned([menu])
    expect(paginator).toEqual({ strategy: 'multi', default: 'page', arms: { page: 'page' } })
    expect(warnings).toEqual([expect.stringContaining('menu arm "keys"')])
  })

  it('warns and generates unpaginated when the default is not a generated arm', () => {
    const menu: ParameterObject = {
      name: 'page',
      in: 'query',
      schema: {
        oneOf: [
          { ...arm('page', { number: int, size: int }), 'x-paginator': { strategy: 'page' } },
        ],
        'x-paginator': { strategy: 'multi', default: 'cursor' },
      },
    }
    const [paginator, warnings] = warned([menu])
    expect(paginator).toBe('none')
    expect(warnings).toEqual([
      expect.stringContaining('default "cursor" is not one of its generated arms'),
    ])
  })

  it('falls back to canonical names without a stamp, so a renamed key warns', () => {
    const [paginator, warnings] = warned(objectForm(['p', 'size']))
    expect(paginator).toBe('none')
    expect(warnings).toEqual([expect.stringContaining('members p, size')])
  })
})

const contractDoc = (contract?: number): OpenApiDocument => ({
  openapi: '3.1.0',
  info: contract === undefined ? {} : { 'x-generator': { contract } },
})

describe('checkContract', () => {
  it('passes a document within the supported range, or with no contract', () => {
    expect(checkContract(contractDoc())).toBeUndefined()
    expect(checkContract(contractDoc(MINIMUM_CONTRACT))).toBeUndefined()
    expect(checkContract(contractDoc(MAXIMUM_CONTRACT))).toBeUndefined()
    expect(MINIMUM_CONTRACT).toBe(24)
    expect(MAXIMUM_CONTRACT).toBe(56)
  })

  it('warns about a newer contract and rejects an older one', () => {
    expect(checkContract(contractDoc(57))).toContain(
      'declares contract 57 and this codegen reads up to 56',
    )
    // A document from before error shapes describes its codes in a way this codegen no longer reads.
    expect(() => checkContract(contractDoc(23))).toThrow('predates what this codegen reads')
    expect(() => checkContract(contractDoc(0))).toThrow('predates what this codegen reads')
  })
})

describe('buildDescriptor — per-relation paginator divergence (D6a)', () => {
  // `widgets` is cursor-paginated at its top-level collection; `parents.widgets` is a to-many
  // related endpoint that paginates by PAGE — a divergence. `parents.mirror` is a second to-many
  // related endpoint that agrees with `widgets` (cursor), and must NOT carry a per-relation kind.
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    paths: {
      '/widgets': {
        get: {
          parameters: [
            { name: 'page[after]', in: 'query' },
            { name: 'page[before]', in: 'query' },
          ],
          responses: {
            '200': {
              content: {
                'application/vnd.api+json': {
                  schema: { $ref: '#/components/schemas/WidgetsCollection' },
                },
              },
            },
          },
        },
      },
      '/parents': {
        get: {
          responses: {
            '200': {
              content: {
                'application/vnd.api+json': {
                  schema: { $ref: '#/components/schemas/ParentsCollection' },
                },
              },
            },
          },
        },
      },
      // The related endpoint paginates by PAGE — diverging from widgets' cursor collection.
      '/parents/{id}/widgets': {
        get: {
          parameters: [
            { name: 'page[number]', in: 'query' },
            { name: 'page[size]', in: 'query' },
          ],
        },
      },
      // This related endpoint agrees with widgets' collection (cursor).
      '/parents/{id}/mirror': {
        get: {
          parameters: [
            { name: 'page[after]', in: 'query' },
            { name: 'page[before]', in: 'query' },
          ],
        },
      },
    },
    components: {
      schemas: {
        WidgetsResource: {
          type: 'object',
          properties: { type: { type: 'string', const: 'widgets' } },
        },
        WidgetsCollection: { type: 'object' },
        ParentsResource: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'parents' },
            relationships: {
              type: 'object',
              properties: {
                widgets: { $ref: '#/components/schemas/ParentsWidgetsRelationship' },
                mirror: { $ref: '#/components/schemas/ParentsWidgetsRelationship' },
              },
            },
          },
        },
        ParentsCollection: { type: 'object' },
        ParentsWidgetsRelationship: {
          type: 'object',
          properties: {
            data: { type: 'array', items: { $ref: '#/components/schemas/WidgetsResource' } },
          },
        },
      },
    },
  }

  it('carries a per-relation paginator kind when it diverges from the related type', () => {
    const built = buildDescriptor(doc)
    // The related endpoint (page) diverges from the widgets collection (cursor) -> carried.
    expect(built['parents']!.relations['widgets']?.paginator).toBe('page')
  })

  it('omits the per-relation paginator when it agrees with the related type', () => {
    const built = buildDescriptor(doc)
    // `mirror` is cursor too, matching widgets' collection -> nothing to carry (fallback resolves it).
    expect(built['parents']!.relations['mirror']?.paginator).toBeUndefined()
    // The related type itself is cursor.
    expect(built['widgets']!.paginator).toBe('cursor')
  })
})

describe('buildDescriptor — generator contract 5', () => {
  const relationship: SchemaObject = {
    type: 'object',
    properties: {
      data: {
        anyOf: [{ $ref: '#/components/schemas/PeopleResourceIdentifier' }, { type: 'null' }],
      },
    },
  }
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    paths: {
      '/articles': {
        post: {
          requestBody: {
            content: {
              'application/vnd.api+json': {
                schema: { $ref: '#/components/schemas/ArticlesCreateRequest' },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        ArticleStatus: { type: 'string', enum: ['draft', 'live'] },
        ArticlesResource: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'articles' },
            id: { type: 'string' },
            attributes: { $ref: '#/components/schemas/ArticlesAttributes' },
            relationships: {
              type: 'object',
              properties: { author: { $ref: '#/components/schemas/ArticlesAuthorRelationship' } },
            },
          },
        },
        ArticlesAttributes: {
          type: 'object',
          properties: {
            status: {
              anyOf: [{ $ref: '#/components/schemas/ArticleStatus' }, { type: 'null' }],
            },
          },
        },
        PeopleResourceIdentifier: {
          type: 'object',
          properties: { type: { type: 'string', const: 'people' }, id: { type: 'string' } },
        },
        ArticlesAuthorRelationship: relationship,
        ArticlesReviewerRelationship: relationship,
        ArticlesCreateRequest: {
          type: 'object',
          properties: {
            data: {
              type: 'object',
              properties: {
                type: { type: 'string', const: 'articles' },
                relationships: {
                  type: 'object',
                  properties: {
                    author: { $ref: '#/components/schemas/ArticlesAuthorRelationship' },
                    reviewer: { $ref: '#/components/schemas/ArticlesReviewerRelationship' },
                  },
                },
              },
            },
          },
        },
      },
    },
  }

  it('hints a nullable enum by its value branch', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(buildDescriptor(doc)['articles']!.attributes).toEqual({ status: 'string' })
    warn.mockRestore()
  })

  it('types a nullable enum as the enum or null', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(emit(doc, buildDescriptor(doc))).toContain('  status: ArticleStatus | null\n')
    warn.mockRestore()
  })

  it('marks a relation the write bodies accept but the resource never renders write-only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const articles = buildDescriptor(doc)['articles']!
    expect(articles.relations['reviewer']).toEqual({
      cardinality: 'one',
      types: ['people'],
      pivot: false,
      writeOnly: true,
      // this document publishes no relation endpoints at all, so no read to sort or filter
      related: false,
      relationship: false,
      mutations: {},
      sortable: [],
      filterable: [],
    })
    expect(articles.relations['author']!.writeOnly).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

const ref = (name: string): SchemaObject => ({ $ref: `#/components/schemas/${name}` })

const identifier = (type: string): SchemaObject => ({
  type: 'object',
  properties: { type: { type: 'string', const: type }, id: { type: 'string' } },
})

describe('buildDescriptor — generator contract 8', () => {
  const body = (name: string) => ({
    content: { 'application/vnd.api+json': { schema: ref(name) } },
  })
  const toOne = (target: string): SchemaObject => ({
    type: 'object',
    properties: { data: { anyOf: [ref(target), { type: 'null' }] } },
  })
  const pivotLinkage = (pivot: string): SchemaObject => ({
    type: 'object',
    properties: {
      data: {
        type: 'array',
        items: {
          allOf: [
            ref('TagsResourceIdentifier'),
            {
              type: 'object',
              properties: { meta: { type: 'object', properties: { pivot: ref(pivot) } } },
            },
          ],
        },
      },
    },
  })
  const writeRelationships: SchemaObject = {
    type: 'object',
    properties: {
      publisher: ref('ArticlesPublisherRelationship'),
      reviewer: { $ref: '#/components/schemas/ArticlesReviewerRelationship', writeOnly: true },
      tags: ref('ArticlesTagsWriteRelationship'),
    },
  }
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    info: { 'x-generator': { contract: 8 } },
    paths: {
      '/articles': {
        post: { operationId: 'create.articles', requestBody: body('ArticlesCreateRequest') },
      },
      '/articles/{id}': {
        get: { operationId: 'fetchOne.articles' },
        patch: { operationId: 'update.articles', requestBody: body('ArticlesUpdateRequest') },
      },
      '/articles/{id}/published-by': { get: { operationId: 'fetchRelated.articles.publisher' } },
      '/articles/{id}/relationships/published-by': {
        get: { operationId: 'fetchRelationship.articles.publisher' },
        patch: { operationId: 'updateRelationship.articles.publisher' },
      },
      '/articles/{id}/relationships/reviewer': {
        patch: { operationId: 'updateRelationship.articles.reviewer' },
      },
      '/articles/{id}/tags': { get: { operationId: 'fetchRelated.articles.tags' } },
      '/articles/{id}/relationships/tags': {
        get: { operationId: 'fetchRelationship.articles.tags' },
        post: {
          operationId: 'addRelationship.articles.tags',
          requestBody: body('ArticlesTagsRelationshipRequest'),
        },
      },
    },
    components: {
      schemas: {
        ArticlesResource: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'articles' },
            id: { type: 'string' },
            relationships: {
              type: 'object',
              properties: {
                publisher: ref('ArticlesPublisherRelationship'),
                tags: ref('ArticlesTagsRelationship'),
              },
            },
          },
        },
        PeopleResourceIdentifier: identifier('people'),
        TagsResourceIdentifier: identifier('tags'),
        ArticlesPublisherRelationship: toOne('PeopleResourceIdentifier'),
        ArticlesReviewerRelationship: toOne('PeopleResourceIdentifier'),
        ArticlesTagsRelationship: pivotLinkage('ArticlesTagsPivot'),
        ArticlesTagsWriteRelationship: pivotLinkage('ArticlesTagsWritePivot'),
        ArticlesTagsRelationshipRequest: pivotLinkage('ArticlesTagsWritePivot'),
        ArticlesTagsPivot: {
          type: 'object',
          properties: {
            rank: { type: 'integer' },
            note: { type: ['string', 'null'] },
            taggedAt: { type: 'string', format: 'date-time' },
          },
          required: ['rank', 'note', 'taggedAt'],
        },
        ArticlesTagsWritePivot: {
          type: 'object',
          properties: { rank: { type: 'integer' }, note: { type: 'string' } },
          required: ['rank'],
        },
        ArticlesCreateRequest: {
          type: 'object',
          properties: {
            data: {
              type: 'object',
              properties: {
                type: { type: 'string', const: 'articles' },
                relationships: writeRelationships,
              },
            },
          },
        },
        ArticlesUpdateRequest: {
          type: 'object',
          properties: {
            data: {
              type: 'object',
              properties: {
                type: { type: 'string', const: 'articles' },
                id: { type: 'string' },
                relationships: writeRelationships,
              },
            },
          },
        },
      },
    },
  }
  const articles = buildDescriptor(doc)['articles']!

  it('reaches a renamed relation through the paths its operationIds name', () => {
    expect(articles.relations['publisher']).toEqual({
      cardinality: 'one',
      types: ['people'],
      pivot: false,
      uriField: 'published-by',
      mutations: { set: true },
      sortable: [],
      filterable: [],
    })
    expect(articles.paths['fetchRelated']).toBe('/articles/{id}/{rel}')
  })

  it('keeps a relation marked writeOnly in the write bodies, without reads', () => {
    expect(articles.relations['reviewer']).toEqual({
      cardinality: 'one',
      types: ['people'],
      pivot: false,
      writeOnly: true,
      related: false,
      mutations: { set: true },
      sortable: [],
      filterable: [],
    })
  })

  it('types the response pivot and the request pivot from their own components', () => {
    const tags = articles.relations['tags']!
    expect(tags.readPivot).toEqual({
      fields: { note: 'string', rank: 'integer', taggedAt: 'date-time' },
      nullable: ['note'],
    })
    expect(tags.writePivot).toEqual({
      fields: { note: 'string', rank: 'integer' },
      required: ['rank'],
    })
    expect(tags.mutations).toEqual({ add: true })
  })

  it('emits the renamed segment and the write-only flag into the resource map', () => {
    const source = emit(doc, buildDescriptor(doc))
    expect(source).toContain('uriField: "published-by"')
    expect(source).toContain('writeOnly: true')
  })
})

describe('buildDescriptor — a pivot before generator contract 8', () => {
  const pivotLinkage: SchemaObject = {
    type: 'object',
    properties: {
      data: {
        type: 'array',
        items: {
          allOf: [
            { $ref: '#/components/schemas/TagsResourceIdentifier' },
            {
              type: 'object',
              properties: {
                meta: {
                  type: 'object',
                  properties: {
                    pivot: {
                      type: 'object',
                      properties: {
                        rank: { type: 'integer' },
                        taggedAt: { type: 'string', format: 'date-time', readOnly: true },
                      },
                      required: ['rank'],
                    },
                  },
                },
              },
            },
          ],
        },
      },
    },
  }
  const doc: OpenApiDocument = {
    openapi: '3.1.0',
    components: {
      schemas: {
        ArticlesResource: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'articles' },
            id: { type: 'string' },
            relationships: {
              type: 'object',
              properties: { tags: { $ref: '#/components/schemas/ArticlesTagsRelationship' } },
            },
          },
        },
        TagsResourceIdentifier: {
          type: 'object',
          properties: { type: { type: 'string', const: 'tags' }, id: { type: 'string' } },
        },
        ArticlesTagsRelationship: pivotLinkage,
      },
    },
  }

  it('reads every shared field as rendered and drops read-only fields from writes', () => {
    const tags = buildDescriptor(doc)['articles']!.relations['tags']!
    expect(tags.readPivot).toEqual({ fields: { rank: 'integer', taggedAt: 'date-time' } })
    expect(tags.writePivot).toEqual({ fields: { rank: 'integer' } })
  })
})
