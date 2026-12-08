# Materialisation

Materialisation is how the client turns a JSON:API response — the nested `data` /
`attributes` / `relationships` / `included` envelope — into flat, ergonomic result
objects you can read directly. It runs on every read (and on every write that echoes a
resource back), so most of the time you never think about it: you just read fields.

## The newcomer path: just read fields

A materialised resource is a plain object. `type` and `id` are ordinary properties, and
every attribute is flattened straight onto the object — no `.attributes.` in sight:

```ts
const ok = await client.albums.get('1')

ok.type          // 'albums'
ok.id            // '1'
ok.title         // 'OK Computer'  — an attribute, flat on the object
ok.status        // 'released'
```

A collection read returns an array of these same objects:

```ts
const albums = await client.albums.list()

albums[0]!.title // 'OK Computer'
albums.length    // a real array — map/filter/find all work
```

Because the data is stored as own **enumerable** properties, `{ ...ok }` and
`JSON.stringify(ok)` are clean — they contain exactly `type`, `id`, and the attributes
and relations, and nothing else. All the envelope machinery is hidden (see
[Going deeper: the `$`-accessors](#going-deeper-the--accessors) below). The data survives serialisation; the
`$`-accessors and the navigation they carry (`$next()`, `$rel()`) do not, so serialise the
data and read it again when you need to navigate.

!!! tip "Types follow the data"
    The result is precisely typed from the generated descriptor: `ok.title` is a
    `string`, `ok.status` is the `AlbumStatus` enum — no casts. A sparse
    [`fields`](includes-and-sparse-fieldsets.md) selection narrows the result so an
    unrequested attribute is statically **absent** from the type, matching what the
    server actually sent.

## Hydration: included relations become nested resources

The powerful part is what happens to relationships. When you ask for a relation with
[`include`](includes-and-sparse-fieldsets.md), the client stitches the matching entries
from the response's `included` array into the relation slot as **full nested resource
objects** — the same flat shape as a top-level resource:

```ts
const ok = await client.albums.get('1', { include: ['artist', 'tracks'] })

// A to-one, included -> a full resource. `name` is typed, no cast.
ok.artist?.name          // 'Radiohead'

// A to-many, included -> an augmented array of full resources.
ok.tracks[0]!.title      // 'Airbag'
ok.tracks.length         // 3
```

This is **hydration**: the wire ships resources once in a shared `included` block and
references them by `type`/`id`; materialisation resolves those references into a
self-contained nested graph you can walk directly.

A relation you did **not** include is never a full resource. A to-one stays a bare resource
identifier, `{ type, id }`, when the server renders its linkage:

```ts
const ok = await client.albums.get('1')  // no include

ok.artist            // { type: 'artists', id: '2' } — an identifier, no attributes
ok.artist?.name      // statically absent: you didn't ask for it
ok.tracks            // undefined: a lazy to-many renders only its links
```

A to-many you don't include is usually rendered with its links and no `data`, so its slot is
`undefined`. Where the server document marks a to-many as always rendering its linkage (its
relationship component requires `data`), the descriptor records `rendersData: true` and the slot
is an array of identifiers whether you include it or not.

The return type mirrors this exactly: an included relation is typed as the hydrated
resource, an excluded to-one as an identifier, and an excluded to-many as identifiers or
`undefined` as above. See
[Includes and sparse fieldsets](includes-and-sparse-fieldsets.md) for the full
narrowing story.

!!! note "Nested relations hydrate where a path names them"
    A hydrated related resource's own relations stay identifiers unless a dotted include path
    names them: `tracks.album` hydrates each track's `album` too, in the type and at runtime. A
    member that links back to the primary resource, such as each track's `album` on an album
    read, hydrates from the primary data. See
    [nested include paths](includes-and-sparse-fieldsets.md#nested-include-paths).

### Empty and links-only relations

- An **empty to-one** (`data: null` on the wire) materialises to `null`, even when it
  was included.
- A **to-one** that was neither present nor included reads as `undefined`.
- A **to-many** with linkage reads as an array, empty when the relationship has no
  members.
- A **links-only** relation (a relationship object carrying `links`/`meta` but no
  `data`) has no value to hydrate, so the slot is `undefined`, to-one or to-many. A lazy
  to-many you didn't include is one of these. Include it, or read it with
  `.rel(name).get()` (its identifiers) or `.rel(name).related()` (its resources). Reach its
  links via `$rel(name)` (below), and a `withCount` total via `$count(name)`.

The types follow the same rule. A to-many you didn't include is typed `undefined` unless the
descriptor marks it `rendersData`, so `album.tracks.map(...)` on a read without
`include: ['tracks']` fails to compile instead of failing at runtime.

## Augmented arrays

Every to-many value — a top-level collection, a `.related()` collection, or a hydrated
to-many relation — is a real, read-only `T[]`. You can `map`/`filter`/`find`/spread it
like any array. It additionally carries a non-enumerable **relationship-level
envelope** so pagination and links ride along with the members:

```ts
const albums = await client.albums.list({ page: { number: 1 } })

albums.length            // real array
albums.map((a) => a.id)  // real array method

albums.$page.kind        // 'page' — normalised pagination discriminant
albums.$meta?.['page']   // the raw meta.page block
const next = await albums.$next()  // fetch the next page (or undefined)
```

The same `$page` / `$links` / `$meta` / `$next()` / `$prev()` model backs all three
to-many surfaces — "one model, three surfaces". The full navigation semantics live in
[Pagination](pagination.md).

## Reading many-to-many edge data via `$pivot`

A `belongsToMany` relationship can carry **edge** data — attributes of the *membership*
itself, not of either resource. The classic example is a playlist's ordered tracks: the
same track can appear in many playlists, and its **position** belongs to the
playlist-track edge, not to the track. Materialisation exposes it per-member under the
typed `$pivot` accessor:

```ts
const ordered = await client.playlists
  .id(PLAYLIST)
  .rel('orderedTracks')
  .related({ page: { size: 2 } })

// Each member is a Track...
ordered[0]!.title            // 'Airbag'
// ...carrying its per-edge pivot. The SAME track in another playlist
// would report a different position.
ordered[0]!.$pivot?.['position']  // 2
```

`$pivot` is typed from the pivot fields the server renders: for `orderedTracks` that
is `{ addedAt: string; position: number; weight: number | null }`, so `member.$pivot?.position`
is a `number`, not `unknown`. It is **graceful**: present only when the endpoint actually rendered
`meta.pivot` (the relationship / related endpoints do), `undefined` otherwise.

Where the server's response identifiers require `meta.pivot`, the descriptor marks the relation
`pivotRendered`, and every member of its linkage carries it: the relationship endpoint's members
and the members of the resource's own relationship slot, whenever the slot holds them. Their `$pivot`, `$edge` and
`$edge.meta.pivot` are then typed as always present, so `member.$pivot.position` needs no `?.`.
A member of the resource's own relationship types `$pivot` from the relation's pivot fields too,
as the relationship endpoint does, optional where the relation isn't marked.
A member of `.related()` is a resource object rather than linkage, so its `$pivot` stays optional.

Where the response identifiers require `meta` but not its `pivot`, as they do when the server
promises an identifier meta member, the descriptor marks the relation `metaRendered` instead. A
member the server rendered then has `$edge` and `$edge.meta`, so `owner.$edge.meta.since` needs no
`?.`, while `$pivot` stays optional. A member an optimistic write is still adding has no meta from
the server yet, so while its `$optimistic` is `'pending'` its `$edge` may be `undefined` and every
declared member of `$edge.meta` is optional.

A member an [optimistic write](optimistic-updates.md) is still adding holds only the pivot values
that write sent. A field no write can send, such as a read-only `addedAt` the server stamps on
attach, isn't there until the response arrives, and neither is a field the write could have sent
but left out. So on a marked relation whose read pivot requires a field the write pivot doesn't, a
member is typed in two shapes told apart by `$optimistic`. While it is `'pending'`, only the fields
the write pivot requires stay required in `$pivot` and `$edge.meta.pivot`, and every other field is
optional. Once `$optimistic` isn't `'pending'`, the member has the full pivot:

```ts
for (const track of playlist.orderedTracks) {
  track.$pivot.position            // number, either way
  if (track.$optimistic === 'pending') {
    track.$pivot.addedAt           // string | undefined: not stamped yet
  } else {
    track.$pivot.addedAt           // string
  }
}
```

Read a server-set field without checking `$optimistic` and its type includes `undefined`.
`PendingPivotOf<D, T, R>` names the pending member's pivot. A relation whose write pivot requires
every field its read pivot requires types a pending member as it types any other.

The [spotify-clone](../examples/spotify-clone/src/api/playlist-tracks.ts) app shows the
write side: it sends the writable pivot fields back on a to-many membership ref
(`{ ...track, $pivot: { position, weight } }`) to reorder a playlist. That `$pivot` is
typed from the request shape, so it has no read-only `addedAt` and only `position` is
required. See
[Relationship mutation](relationship-mutation.md) for that path.

The generated client names each pivot relation's pivots, so `$pivot` hovers as
`PlaylistsOrderedTracksPivot` rather than its fields:

- `<Type><Relation>Pivot` is the pivot a response renders, e.g. `PlaylistsOrderedTracksPivot`.
- `<Type><Relation>PendingPivot` is a pending member's pivot, where it differs.
- `<Type><Relation>WritePivot` is the pivot a request sends.

The generated `Pivots` map lists them by type and relation. Without a generated client,
`PivotFieldsOf<D, T, R>`, `PendingPivotOf<D, T, R>` and `WritePivotOf<D, T, R>` from
`@haddowg/json-api-client` compute the same types (`D` is the descriptor's type).

??? note "Going deeper: per-edge views and identity by type:id"
    Each materialised related value is a *per-edge view* — a distinct wrapper per
    membership. It reads through to one shared, canonical node for the resource's
    attributes, but owns its own edge-local `$edge` / `$pivot`. That is why the same
    track in two different playlists carries two different pivots while sharing one set
    of attributes.

    The consequence: **identity is by `type:id`, never object reference**.
    `playlist.tracks[0]` is not `===` to the same track fetched standalone, even though
    both carry the same `title`. Compare on `type` + `id`, not reference. (This is also
    what lets the TanStack layer patch every cached view of a resource at once — see
    [normalisation in the architecture page](architecture.md).)

## Going deeper: the `$`-accessors

Everything beyond the flat data — links, meta, the raw wire object — rides
**non-enumerable, `$`-prefixed accessors**. The `$` prefix is collision-proof (`$` is
forbidden in JSON:API member names), and being non-enumerable keeps spreads and
`JSON.stringify` clean.

```ts
const ok = await client.albums.get('1')

ok.$self        // 'https://music.example/albums/1' — the resource self link
ok.$links       // the full resource-level links object, typed per type when it declares links
ok.$meta        // resource-level meta (or undefined)
ok.$document    // the shared top-level { jsonapi, meta, links } envelope, its meta typed when declared
ok.$raw         // the original wire resource object (escape hatch)
ok.$rel('tags') // { data, links, meta } for any relationship, incl. links-only
ok.$count('tracks') // the relationship's meta.total from a withCount read, or undefined
```

??? note "The full accessor set"
    | Accessor | On | What it returns |
    | --- | --- | --- |
    | `$self` | every resource | the href of the resource's `self` link, whether the server sent a bare URL or a link object; `$links.self` keeps the wire shape |
    | `$links` | every resource | the resource-level links object; a type's [declared links](codegen.md#declared-links) are typed |
    | `$meta` | every resource / every array | resource- or relationship-level meta |
    | `$document` | every resource | the shared, by-reference `{ jsonapi, meta, links }` top-level envelope — identical identity for every resource from one response; its `meta` is typed when the server [declares it](reads.md#document-meta) |
    | `$raw` | every resource | the original JSON:API resource object |
    | `$nestedFieldset` | every resource | the keys or nested paths the request's `fields` selected of each attribute it [narrowed to single keys](includes-and-sparse-fieldsets.md#nested-fieldsets), empty when it narrowed none |
    | `$rel(name)` | the parent resource | `{ data?, links?, meta? }` for a relationship — the way to reach a **links-only** relation's envelope |
    | `$count(name)` | the parent resource | a relationship's `meta.total` when it's a finite number, else `undefined`; see [counting relationships](pagination.md#counting-relationships-with-withcount) |
    | `$edge` | every related value | the relationship-instance envelope for *this* membership (to-one: `{ links: { self, related }, meta }`; to-many member: meta such as `pivot`) |
    | `$pivot` | pivot to-many members | typed sugar over `$edge.meta.pivot` |
    | `$page` / `$links` / `$meta` / `$next()` / `$prev()` | augmented arrays | the relationship-level pagination + navigation envelope ([Pagination](pagination.md)); a collection read's `$meta` is the document's, typed when the server [declares it](reads.md#document-meta) |
    | `$count` | to-many relation arrays | the relationship's `meta.total`, as `$count(name)` on the parent reads it |

    `$edge` is distinct from a resource's own `$links`/`$meta`: it describes the
    *edge* (the membership) rather than the resource. For a to-one, the edge carries
    the relationship object's `self`/`related` links — so you rarely need to go via the
    parent's `$rel` for a to-one.

## See it in the example app

- The tested reference:
  [example.test.ts](../packages/example/src/example.test.ts) — the `reads` block
  covers flat fields, hydrated `include`, `.related()` collections, and the `$pivot`
  edge read; every snippet runs under `pnpm test`.
- The pivot write shape:
  [playlist-tracks.ts](../examples/spotify-clone/src/api/playlist-tracks.ts) — the
  ordered-track ref builders that ship `$pivot` back to the server.

## Next

- [Reads](reads.md) — the read surface that produces these materialised values.
- [Includes and sparse fieldsets](includes-and-sparse-fieldsets.md) — how `include`
  drives hydration and `fields` narrows the result.
- [Concepts](concepts.md) — the underlying resource / edge / augmented-array model.
