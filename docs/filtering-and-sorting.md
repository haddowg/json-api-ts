# Filtering and sorting

Collection reads accept a typed `filter` object and a `sort` string. Both are narrowed at compile time to exactly what the server advertises for that type — so a filter key or sort field the API does not support is a type error, not a runtime `400`.

## Sorting a collection

Pass `sort` on a `list(...)` call. The value is a comma list of signed field names: a bare name sorts ascending, a `-` prefix sorts descending. The classic case is "newest first":

```ts
const albums = await client.albums.list({
  sort: '-releasedAt',
})
```

`sort` is typed against the type's advertised sort tokens. For the catalogue's `albums`, that union is `title | -title | releasedAt | -releasedAt | status | -status`, so `sort: '-releasedAt'` type-checks while `sort: 'plays'` does not. You can also pass a tuple to sort by several fields in priority order:

```ts
await client.albums.list({ sort: ['-releasedAt', 'title'] })
```

The runtime joins a tuple with `,` on the wire (`sort=-releasedAt,title`).

### Sort families

A server can accept a whole family of sort keys by prefix, such as `value.<cap>` where the caps are data and can't be listed. The OpenAPI document lists each family under the `sort` parameter's `x-sort-families`, and the codegen copies them into the descriptor as `sortFamilies`. Each family adds two template literal types to the type's sort union, `` `value.${string}` `` and `` `-value.${string}` ``, beside the fixed keys:

```ts
const cap = 'energy'
await client.tracks.list({ sort: [`-value.${cap}`, 'title'] })
```

The type checks the prefix and the dot, so `valu.energy` and a bare `value` don't compile. It doesn't check the suffix. The descriptor carries each family's `suffixPattern`, the regular expression the server matches the suffix against, if you want to check a key yourself before sending it. A key that fails it comes back as the server's `400`.

A template literal only keeps its type where TypeScript reads it against the sort union, as in the call above. One built earlier into a plain variable or a returned object widens to `string`, so build it at the call, or type the variable as `SortToken<ResourceMap, 'tracks'>`. `SortToken` comes from `@haddowg/json-api-client` and `ResourceMap` from the generated module.

### Deprecated filters and sorts

A server can mark a filter, a filter family, a sort key or a sort family deprecated. It still accepts them, so they stay in the filter and sort types and compile as before. A member of a string literal union can't carry TSDoc, so your editor won't strike one through. The generated `resourceMap` names them in the TSDoc on the type's `filterable`, `filterFamilies`, `sortable` and `sortFamilies` entries instead. See [deprecation](codegen.md#deprecation).

### What the descriptor says about filters and sorts

The server can describe its sorts and filter families, give a family an example, and give a filter a default. The codegen writes these into the TSDoc of the same `resourceMap` entries, since the union members can't hold it:

- `sortable` lists what each described key orders by, from the `sort` parameter's `x-sort-descriptions`. A key reads the same in either direction.
- Each entry of `sortFamilies` and `filterFamilies` carries its family's description, and a filter family's example becomes an `@example` holding the key and value as you'd pass them in `filter`.
- `filterable` names each filter's default, the `default` of its `filter[<key>]` schema, such as "The `language` filter defaults to `"en"`." The server applies it when a read doesn't send the filter, so the client sends nothing for it.

```ts
/**
 * What each sort orders by, in either direction:
 * - `title`: Alphabetical by title.
 */
sortable: ["title", "-title", "wordCount", "-wordCount"],
filterFamilies: [
  /**
   * Matches a custom field value.
   *
   * @example {"value.cap":["10","20"]}
   */
  { prefix: "value", suffixPattern: ".+", list: true },
],
```

A collection action that takes filters gets the same TSDoc on its own `filterable` and `filterFamilies`, and so does a relation that records its own sorts and filters.

!!! note "No sorting advertised? `sort` is a compile error."
    If a type advertises no `sortable` set (the OpenAPI document declares no sort parameter), its `sort` value is typed `never` — the key cannot be supplied at all. That is a compile-time mirror of the server's `400 SORTING_UNSUPPORTED`. In the example app, `playlists` advertises no sort, so [BrowsePage.tsx](../examples/spotify-clone/src/pages/BrowsePage.tsx) lists them without a `sort`.

## Filtering a collection

Pass `filter` as an object keyed by the type's advertised filter params. The keys are narrowed; values stay `unknown` (value shapes and operators vary per filter).

```ts
const albums = await client.albums.list({
  filter: { title: 'OK' },
  sort: '-releasedAt',
})
```

Here `filter.title` is valid because `albums` advertises `title` (alongside `q`, `releasedAt`, `artist.name`, `rating`, `tracks`). A key the server does not advertise — `filter: { colour: 'blue' }` — fails to compile.

!!! note "No filters advertised? `filter` is a compile error."
    Just like `sort`, a type with no `filterable` set types its `filter` as `never`. Supplying one is rejected at compile time — the static twin of `400 FILTERING_UNRECOGNIZED`.

### List filters

A filter the server declares with `acceptsList()` takes a list of values, and the OpenAPI document gives it a `filter[<key>][]` parameter marked `x-filter-list`. The codegen lists those keys in the descriptor as `listFilters`. The filter's value is a list of strings, numbers or booleans, and the client sends each member's string form once, so a member may hold a comma:

```ts
await client.reports.list({ filter: { columns: ['last,first', 'email'] } })
// GET /reports?filter[columns][]=last%2Cfirst&filter[columns][]=email

// A WhereSet filter takes a list of booleans: both values match every favorite.
await client.favorites.list({ filter: { dated: [true, false] } })
// GET /favorites?filter[dated][]=true&filter[dated][]=false
```

A `WhereMorph` filter on a polymorphic relation takes an object naming the type and, optionally, the ids. It goes out as nested keys, its ids comma-joined:

```ts
await client.favorites.list({ filter: { favoritable: { type: 'tracks', id: ['1', '2'] } } })
// GET /favorites?filter[favoritable][type]=tracks&filter[favoritable][id]=1%2C2
```

Every other filter keeps its `unknown` value, and an array value for it is still joined with `,`.

### Filter families

A server can accept a whole family of filter keys by prefix, such as `value.<cap>` where the caps are data. The OpenAPI document lists each family under the `filter` parameter's `x-filter-families`, and the codegen copies them into the descriptor as `filterFamilies`. Each family adds a `` `value.${string}` `` key to the type's `filter` object. Its value is a `string`, or `readonly string[]` for a family whose filters take a list, which the client sends as `filter[value.<cap>][]` once per member:

```ts
await client.campaigns.list({ filter: { 'value.cap': ['a,b', 'c'], 'meta.colour': 'red' } })
```

As with sort families, the type checks the prefix and the dot but not the suffix. The descriptor carries each family's `suffixPattern` if you want to check a key before sending it; a key the server doesn't recognise comes back as its `400`. A collection action that takes its type's filters takes its list filters and families too.

### Free-text search with `filter[q]`

The catalogue exposes a full-text `q` filter on `albums`, `artists`, and `tracks`. The example [SearchPage.tsx](../examples/spotify-clone/src/pages/SearchPage.tsx) drives one text box into `filter[q]` across all three typed reads at once:

```ts
const q = term.trim()
// Keep the key ABSENT when the term is empty (the read query is
// exactOptionalPropertyTypes, so an explicit `undefined` is rejected).
const qFilter = q ? { filter: { q } } : {}

const albumsQuery = useQuery(
  reads.albums.list({ ...qFilter, sort: '-releasedAt', include: ['artist'] }),
)
const artistsQuery = useQuery(reads.artists.list({ ...qFilter, sort: 'name' }))
const tracksQuery = useQuery(reads.tracks.list({ ...qFilter, include: ['album'] }))
```

An empty term simply omits `filter`, so the reads return the full catalogue.

!!! tip "Spread optional query keys, don't set them to `undefined`."
    The read-query types are `exactOptionalPropertyTypes` — an explicit `filter: undefined` is a type error. Build the optional part conditionally (`const qFilter = q ? { filter: { q } } : {}`) and spread it, as `SearchPage` does.

## Relationship queries

A request can filter and sort a relationship's members through `relatedQuery` (the Relationship Queries profile). It's there wherever the server documents it, which is every operation answering with resources of one type: `list` and `get`, `create` and `update`, the `.related()` read of a relation over one type, and a custom action answering with a resource. Each entry is keyed by a relation of the type being answered with, and takes a `filter` and, on a to-many, a `sort`:

```ts
const runs = await client['campaign-template-runs'].list({
  withCount: ['items'],
  relatedQuery: { items: { filter: { state: 'failed' } } },
})

runs[0]!.$count('items') // number: the run's failed items
```

The server applies the entry wherever it renders that relationship: its linkage, its `included` members and its `withCount` total. So the count above is the failed items, not all of them. See [counting relationships](pagination.md#counting-relationships-with-withcount) for `$count`.

The keys are the relations the server's `<Type>RelatedQuery` parameter lists for that type, which are its relations over one type that a response renders. A relation you can't `include` is still a key. A dotted path, a polymorphic relation, a write-only relation and a `sort` on a to-one all fail to compile, because the server answers each with `400 QUERY_PARAM_UNRECOGNIZED`.

The other operations take the same object, keyed by the relations of whatever type they answer with:

```ts
// A write: keyed by the album's relations.
await client.albums.id('1').update(patch, { relatedQuery: { tracks: { sort: 'trackNumber' } } })

// A related read: keyed by the related type's relations, here a track's.
await client.albums.id('1').tracks.related({ relatedQuery: { album: { filter: { q: 'live' } } } })

// An action answering with an album: keyed by the album's relations.
await client.albums.id('1').actions.reissue(input, { relatedQuery: { artist: { filter: { q: 'x' } } } })
```

A relationship read (`.get()` on a relation) answers with linkage, so it takes no `relatedQuery`, and neither does the related read of a polymorphic relation.

An entry's `filter` and `sort` are typed the way that relation's own `.related()` read types them. Where the descriptor records the relation's own `filterable` and `sortable`, they're narrowed to those keys and a key the relation doesn't take fails to compile. The codegen records them for a relation whose related read sorts or filters differently from its related type's collection read. A relation whose reads take no filter records an empty `filterable`, so its entry takes no `filter`, and a relation with no read records both. Where nothing is recorded, the relation takes its related type's collection filters and sorts.

On the wire each entry becomes `relatedQuery[<relation>][filter][<key>]=<value>` and `relatedQuery[<relation>][sort]=<tokens>`, with a list value sent as the primary `filter` sends it. Whenever an entry is sent, the client adds the profile URI from the descriptor to `Accept`, after the Countable one when `withCount` is set too:

```
GET /campaign-template-runs?withCount=items&relatedQuery[items][filter][state]=failed
Accept: application/vnd.api+json; profile="…/countable/ …/relationship-queries/"
```

A write or an action names the profile in `Accept` only. It shapes the response, so `Content-Type` stays plain `application/vnd.api+json`.

## Naming a query type

Code that builds a query apart from the call, such as a table turning its state into one, can name
its type with the generated `ListQuery<Type>`:

```ts
import type { ListQuery } from './generated/music-catalog.gen'

const albumsQuery = (search: string, page: number): ListQuery<'albums'> => ({
  filter: { q: search },
  sort: '-releasedAt',
  page: { number: page, size: 20 },
})

const albums = await client.albums.list({ ...albumsQuery('ok', 1), include: ['artist'] })
albums[0]?.artist?.name
```

Name the `include` at the call, as here. A `ListQuery` could hold any include, so a read given one
that sets it types each relation as unincluded. Its `fields` don't narrow the result either: every
attribute is typed as present, whichever ones it asks for.

`RelatedListQuery<Type, Relation>` is the same for a relation's related read:

```ts
import type { RelatedListQuery } from './generated/music-catalog.gen'

const query: RelatedListQuery<'albums', 'tracks'> = { sort: 'trackNumber', page: { size: 50 } }
const tracks = await client.albums.id('1').tracks.related(query)
```

## How the wire is serialised

The runtime serialises the flat `filter`/`sort` into JSON:API's bracketed query families deterministically, so URLs are stable (good for caching). A `filter` object becomes `filter[key]=value`; a `sort` tuple joins with `,`:

```
GET /albums?filter[title]=OK&sort=-releasedAt
```

Only values are percent-encoded; bracketed keys stay literal. Array filter values join with `,`, except a [list filter's](#list-filters), which goes out once per member as `filter[key][]=…`, and a structured value (a `Range`/`DateRange` `{ min, max }`) is expanded into nested bracketed keys (`filter[key][min]=…`) to match the server's deepObject shape.

??? note "Going deeper: how the codegen narrows these types"
    The codegen reads the OpenAPI document your backend emits and records, per type, the exact `sortable` and `filterable` string arrays into the generated descriptor (see [the generated client](../examples/spotify-clone/src/generated/music-catalog.gen.ts)):

    ```ts
    sortable: ['title', '-title', 'releasedAt', '-releasedAt', 'status', '-status'],
    filterable: ['artist.name', 'q', 'rating', 'releasedAt', 'title', 'tracks'],
    ```

    Those literal tuples become the `sort` and `filter`-key unions on the typed read query. A type that advertises no `sortable`/`filterable` array collapses the corresponding value to `never`, so the key cannot be passed — the API's own advertisement is the single source of truth, mirrored on both wire sides.

    Filter *values* stay `unknown` in v0.1: operators and value shapes vary per filter, so the client narrows the keys and leaves the value shapes to the server. See [concepts](concepts.md) and [codegen](codegen.md) for the descriptor model.

## See it in the example app

- [SearchPage.tsx](../examples/spotify-clone/src/pages/SearchPage.tsx) — one search box driving `filter[q]` + `sort` across three typed reads.
- [BrowsePage.tsx](../examples/spotify-clone/src/pages/BrowsePage.tsx) — the `-releasedAt` sort on the albums grid; `playlists` listed with no sort.
- [example.test.ts](../packages/example/src/example.test.ts) — the tested `filter: { title: 'OK' }` + `sort: '-releasedAt'` collection read, asserting the exact serialised URL.

**Next:** [reads](reads.md) · [pagination](pagination.md) · [includes and sparse fieldsets](includes-and-sparse-fieldsets.md)
