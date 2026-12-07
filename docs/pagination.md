# Pagination

Paginated collections carry their page state on the array itself. A collection you read back is a real `T[]` — you map, index and destructure it as usual — but it also carries a non-enumerable `$page` accessor and link-driven `$next()` / `$prev()` navigation, so paging never needs a second, differently-shaped return value.

The model is **count-free-safe**: you can page forward and back without the server ever sending a total. Navigation is driven purely by the presence of `next`/`prev` links, so a server that omits counts still pages correctly.

## Reading a page

Pass a `page` object to any collection read. Its keys are the paginator's wire keys, typed per collection from the descriptor: counts (`number`, `size`, `offset`, `limit`) are numbers, cursors (`after`, `before`) are strings. For page-based pagination with the default keys, that's `number` and `size`:

```ts
const albums = await client.albums.list({
  sort: '-releasedAt',
  page: { number: 1 },
})

// `albums` is an ordinary read-only array — map/index it directly.
albums.length         // 2
albums[0]!.title      // 'OK Computer'
```

The page state rides the array as `$page`:

```ts
albums.$page.kind                    // 'page'
albums.$page.meta?.currentPage       // number, from the meta.page block
albums.$page.meta?.total             // number | undefined (present when the server counts)
```

A key the collection doesn't accept is a compile error, and so is a `page` on an unpaginated collection:

```ts
client.albums.list({ page: { numbr: 1 } })   // error: not a page key
client.albums.list({ page: { size: '20' } }) // error: a size is a number
```

The generated `pageLimits` holds each collection's page defaults and largest page size, as
`pageLimits.albums.size` → `{ default: 15, minimum: 1, maximum: 50 }`, and `relatedPageLimits`
holds the same for each related collection, as `relatedPageLimits.albums.tracks.size`. The client
doesn't clamp `page` to them; see [codegen](codegen.md#page-defaults-and-caps). `pageKinds` and
`relatedPageKinds` name the strategies each one offers, the default first; see
[codegen](codegen.md#pagination-strategies).

!!! note "`$page` is non-enumerable"
    `$page`, `$next`, `$prev`, `$links` and `$meta` are non-enumerable accessors, so `[...albums]`, `albums.map(...)` and `JSON.stringify(albums)` stay clean — they see only the resource elements. See [materialisation](materialisation.md) for how the envelope is layered onto the array.

## Turning the page

`$next()` and `$prev()` follow the collection's `next` / `prev` links and re-materialise the result as the same kind of collection — so you can keep calling `$next()` to walk forward:

```ts
const first = await client.albums.list({ page: { size: 20 } })

const second = await first.$next() // Collection<...> | undefined
const back = second && (await second.$prev())
```

When there is no link to follow (you are on the last page, or the first), the accessor resolves to `undefined` rather than issuing a request — so a simple loop terminates naturally:

```ts
let page = await client.albums.list({ page: { size: 20 } })
const all = [...page]
while (page) {
  const next = await page.$next()
  if (!next) break
  all.push(...next)
  page = next
}
```

!!! tip "No total required"
    `$next()` / `$prev()` are wired from `links.next` / `links.prev` alone. A server using a count-free paginator (no `meta.page.total`) still navigates correctly — that is the point of driving navigation off links rather than arithmetic over a total.

When you need the next page's `page` argument rather than the page itself, `nextPageParams(collection)` and `prevPageParams(collection)` read it from the same links, typed for the collection's strategy, and return `undefined` when there is no link. With TanStack Query, the [infinite queries](tanstack-query.md#infinite-queries) of `@haddowg/json-api-query` page a list or a related collection this way, page after page, inside `useInfiniteQuery`.

### Links on another origin

The client only follows a link that stays on the origin of `baseUrl`. A relative `baseUrl` such as `/api` uses the page's origin in a browser, and elsewhere accepts only a link with no host. A link to any other host, or one that isn't `http(s)`, makes `$next()` / `$prev()` reject before any request goes out, so your `headers` (an `Authorization` token, say) never reach another server.

If your server really does hand out links to another host, set `allowCrossOriginLinks: true` on `createClient`. The client then follows those links but sends them without the configured `headers`.

## Paginator kind

`$page.kind` reports which kind of paginator the endpoint uses. It is one of:

| `kind`   | Meaning                                              |
| -------- | --------------------------------------------------- |
| `page`   | page-number pagination (`page[number]` / `page[size]`) |
| `offset` | offset/limit pagination                             |
| `cursor` | opaque-cursor pagination                            |
| `fixed`  | page-number pagination where the server fixes the size (only `page[number]`) |
| `none`   | the endpoint is not paginated                       |

A `fixed` collection reads like a `page` one, except you can only pick the page number: `client.albums.list({ page: { number: 2 } })`. Its `$page.meta` carries `currentPage`, plus `total` and `lastPage` when the server counts.

`$page.meta` is typed per kind, following what `haddowg/json-api`'s paginators render:

| `kind`   | `$page.meta` |
| -------- | ------------ |
| `page`   | `currentPage`, `perPage`, `from`, and `to`, `total`, `lastPage` when known |
| `fixed`  | `currentPage`, and `total`, `lastPage` when counted |
| `offset` | `offset`, `limit`, `from`, and `to`, `total` when known |
| `cursor` | `perPage`, `hasMore`, and the `from`/`to` row ids on a non-empty page |

## Renamed page keys

A server can rename any page key (`PagePaginator::make()->withPageKey('p')`). The server stamps the names it uses into the OpenAPI document, the codegen carries them in the descriptor, and the `page` argument takes the real wire keys:

```ts
// paginator: { strategy: 'page', keys: { number: 'p', size: 'size' } }
const albums = await client.albums.list({ page: { p: 2, size: 20 } }) // ?page[p]=2&page[size]=20
albums.$page.keys // { number: 'p', size: 'size' }
```

`$page.keys` maps each role (`number`, `size`, `offset`, `limit`, `after`, `before`) to its wire key, for code that builds page arguments generically.

## Choosing a strategy (MultiPaginator)

A collection backed by a `MultiPaginator` offers a menu of strategies. Each one has a `kind`, and the server answers with its default when a request names none. The `page` argument is a union: pick a strategy by its `kind` and pass that strategy's members, or leave `kind` out and pass the default's members.

```ts
// paginator: { strategy: 'multi', default: 'page', arms: { page: 'page', cursor: 'cursor' } }

const byCursor = await client.events.list({ page: { kind: 'cursor', after: 'abc', size: 50 } })
// sends ?page[kind]=cursor&page[after]=abc&page[size]=50
byCursor.$page.kind // 'cursor' (typed as 'cursor')
byCursor.$page.arm  // 'cursor'

const byDefault = await client.events.list({ page: { number: 2 } })
byDefault.$page.kind // 'page' (typed as the default arm's strategy)
```

`$page` is typed by the strategy that will answer: the arm you picked, or the default when you picked none. A member only another arm reads, such as `after` without `kind: 'cursor'`, is a compile error, because the server would pick that other arm by it while the response is typed as the default. An arm's `kind` can differ from its strategy (`withKind()` on the server); the client sends the `kind` and types the response by the strategy.

The kind is **declared per resource (and per relation) in the spec** and baked into the generated descriptor — the client reads it from there, it never guesses from the response. That is what makes it reliable even for an empty page: an empty collection carries no member to sniff a type from, but the descriptor still knows the collection's real kind, so `$page.kind` is correct rather than falling back to `none`.

!!! note "Why the client knows which knobs exist"
    Because the paginator kind travels in the descriptor, the client (and your editor) know up front which `page` knobs an endpoint accepts. Look at the generated descriptor to see it declared — e.g. [the generated client](../examples/spotify-clone/src/generated/music-catalog.gen.ts) carries a `paginator: "page"` on each paginated resource and `paginator: "none"` where an endpoint does not paginate.

## Partitioned pages

A collection can answer one page per value of a list filter in a single read: the first ten
contacts of each of three campaigns, say. The server opts a collection in per filter
(`partitionableBy('campaign')`), stamps the keys in the OpenAPI document, and the codegen carries
them on the strategy:

```ts
// paginator: { strategy: 'page', keys: { number: 'number', size: 'size' }, partitions: ['campaign'] }

const contacts = await client.contacts.list({
  filter: { campaign: ['1', '3', '2'] },
  page: { partition: 'campaign', size: 10 },
})
// sends the campaign filter with page[partition]=campaign&page[size]=10

contacts.$partitions['3'].ids      // ['c4']
contacts.$partitions['3'].members  // the contacts with those ids, materialised
contacts.$partitions['3'].page     // { currentPage: 1, perPage: 10, from: 1, to: 1, total: 1 }
```

`page.partition` takes one of the collection's partition keys, and a read that sends one must
send that filter too; leaving the filter out is a compile error. The other page members keep their
meaning and apply to each partition: `{ partition: 'campaign', number: 2 }` reads page 2 of every
campaign. A cursor only reads the first page of each partition, so `after` and `before` beside
`partition` are a compile error as well.

The collection itself holds every member once, in the order the members first appear across the
partitions, because a member can belong to several values. `$partitions` says which belong where:
one entry per value the read sent, keyed by the value, empty values included. Each entry has

- `ids`: the member ids, in the partition's order
- `members`: the members those ids name, the same objects as in the collection
- `page`: the partition's page meta, typed by the strategy as `$page.meta` is (see the table above)

`$partitions` exists only on a read whose `page` names a partition. A partitioned page has no
`meta.page` and no navigation links, so `$page.meta` is `undefined` and `$next()` resolves to
`undefined`. For more of one value, read the plain collection with the filter narrowed to it:
`client.contacts.list({ filter: { campaign: ['3'] }, page: { number: 2 } })`.

`$partitions` is a plain object, so values that look like integers come back in ascending
numeric order whatever order the read sent them in. Iterate the values you sent when the order
matters.

A related or relationship read never partitions, so its `page` doesn't take `partition`. The
server answers a bad partition with a `400`: `PAGE_PARTITION_UNRECOGNIZED` for a key the
collection doesn't offer, `PAGE_PARTITION_FILTER_MISSING` when the filter has no value,
`PAGE_PARTITION_LIMIT_EXCEEDED` past the server's cap on values (50 by default), and
`PAGE_PARTITION_CURSOR_UNSUPPORTED` for a cursor beside `partition`. The response follows the
[Partitioned Pages profile](https://haddowg.github.io/json-api/profiles/partitioned-pages/).

## Cursor pagination (advanced)

Cursor pagination works exactly the same way at the call site — the difference is entirely in `$page.kind` and the knobs you pass. Instead of a page number you supply a cursor, and you follow `$next()` rather than incrementing:

!!! note "Illustrative"
    The music-catalog example only declares `page` pagination, so this snippet uses a hypothetical `events` collection to show the cursor shape. Whether an endpoint is `page`- or `cursor`-paginated is fixed by your API's spec and baked into the descriptor.

```ts
// A cursor-paginated collection — kind reflects the descriptor, not the response.
const firstPage = await client.events.list({ page: { size: 50 } })
firstPage.$page.kind // 'cursor'

// You don't hand-build the next cursor — follow the link.
const nextPage = await firstPage.$next()
```

Because navigation is link-driven, cursor pagination needs no special handling: `$next()` follows the server's opaque `next` link, and there is no total to reconcile. The paginator kind is the signal that tells you (and your types) that a cursor is the right knob — you never mix a `page[number]` into a cursor endpoint by accident, because the descriptor said `cursor`.

??? note "Going deeper: the `Page` shape"
    A collection's `$page` is a small normalised value discriminated by `kind`:

    ```ts
    interface Page {
      kind: 'page' | 'offset' | 'cursor' | 'fixed' | 'none'
      keys: { number?; size?; offset?; limit?; after?; before? } // role -> wire key
      arm?: string                            // the menu arm the read picked, if any
      meta?: Record<string, unknown>          // the raw meta.page block, when present
      links: { first?; prev?; next?; last? }  // navigation links, when present
    }
    ```

    That is the runtime shape. On a generated client each read's `$page` is the narrower `TypedPage<kind, keys, arm>`, whose `meta` is typed for its kind (see the table above). `$page.meta` is the untouched `meta.page` block from the wire, and `$page.links` are the extracted navigation hrefs `$next()`/`$prev()` follow. Both are optional: a count-free paginator may carry only links, and the last page may carry no `next`.

## Counting relationships with `withCount`

A collection read takes `withCount`, the relations to count on each resource. It's typed to the type's count tokens, and the client negotiates the Countable profile in `Accept` for you. The server puts each total in that relationship object's `meta.total`, which is often the only thing the relationship carries: no `data`, so no relation value on the resource. Read it with `$count(name)` on the resource instead:

```ts
const albums = await client.albums.list({ withCount: ['tracks'] })

albums[0]!.$count('tracks') // number
```

`$count` takes the type's countable relations (`_self_` counts the collection, so it isn't one). A relation the call's `withCount` names reads as `number`; any other reads as `number | undefined`, since nothing asked the server for it. At runtime `$count` returns `undefined` unless `meta.total` holds a finite number.

When the relationship does carry data, its to-many array has the same total as `$count`:

```ts
const albums = await client.albums.list({ include: ['tracks'], withCount: ['tracks'] })

albums[0]!.tracks.$count   // number | undefined, the same value
albums[0]!.$count('tracks') // number
```

The array's `$count` isn't narrowed by `withCount`, so prefer the resource's. To count a filtered subset of a relationship, such as a run's failed items, add a [relationship query](filtering-and-sorting.md#relationship-queries).

A read or write that answers with one resource takes `withCount` too, where the server documents it: `get`, `id(id).get`, `create` and `id(id).update`. Each is typed to the relations that operation counts, never `_self_`, since there is no collection to count. The client negotiates the Countable profile in `Accept` and leaves it off `Content-Type`, and `$count` narrows the same way:

```ts
const album = await client.albums.get('1', { withCount: ['tracks'] })
album.$count('tracks') // number

const created = await client.albums.create(
  { title: 'Kid A', status: 'released' },
  { withCount: ['tracks'] },
)
created.$count('tracks') // number
```

An operation that documents no `withCount` takes only an empty list. A related read sends its relation's own tokens with `.related({ withCount })`: `_self_` and the related type's countable relations on a to-many, and on a to-one, such as a track's album, just the related type's.

## Paginating a related collection

A related collection paginates the same way. Fetch a to-many relation with `.related()` and pass `page`; the returned array carries its own `$page`, and it reports the **relation's** paginator — which the spec may declare differently from the related type's own top-level collection. The `page` argument is typed from that paginator too, and a to-one relation takes no `page`:

```ts
const tracks = await client.albums
  .id('1')
  .rel('tracks')
  .related({ page: { size: 2 } })

tracks.length     // 2
tracks.$page.kind // 'page'
```

`$next()` / `$prev()` work on a related collection too, following the relation-endpoint links. They work on a to-many a resource renders as well, which holds only its first page; see [an included to-many is its first page](includes-and-sparse-fieldsets.md#an-included-to-many-is-its-first-page). `loadAll(collection)` follows `next` from any of these until the last page. See [reads](reads.md) for the full related-read surface and [includes-and-sparse-fieldsets](includes-and-sparse-fieldsets.md) for hydrating relations in one round-trip instead.

!!! warning "One model, three surfaces"
    The same augmented-array model backs top-level collections, related-endpoint collections, and to-many relation values hydrated in a compound document. So `$page` behaves consistently wherever a to-many array appears — but a related array reports the *relation's* declared paginator, which can diverge from the related type's collection paginator. The descriptor carries the per-relation kind precisely so the discriminant is right on every surface.

## See it in the example app

- [BrowsePage.tsx](../examples/spotify-clone/src/pages/BrowsePage.tsx) and [SearchPage.tsx](../examples/spotify-clone/src/pages/SearchPage.tsx) request bounded pages (`page: { size: PAGE_SIZE }`) on every collection read.
- [PlaylistDetailPage.tsx](../examples/spotify-clone/src/pages/PlaylistDetailPage.tsx) pages a related to-many (`orderedTracks`).
- The tested reference snippets — a paginated collection (`$page.kind`) and a paginated related collection — live in [example.test.ts](../packages/example/src/example.test.ts) under the `reads` group.

## Next

- [reads.md](reads.md) — the full read surface `page` rides on.
- [materialisation.md](materialisation.md) — how `$page` and the augmented array are assembled.
