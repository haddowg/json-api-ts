# Atomic operations

Run several writes as one all-or-nothing batch with `client.atomic(tx => [...])`. The whole batch commits together or nothing does, a later operation can reference a resource an earlier one just created, and each result comes back typed in the position you asked for.

## A two-operation batch

Pass a callback to `client.atomic`. It receives a recorder (`tx`) whose `create`, `update` and `delete` methods each record one operation, in order. Because one recorder spans every type, each operation carries its own `type` discriminant in the object you hand it — exactly the flat input shape a standalone [write](writes.md) takes, plus that `type`.

```ts
const [artist, album] = await client.atomic((tx) => {
  const a = tx.create({ type: 'artists', name: 'Boards of Canada' })
  const b = tx.create({ type: 'albums', title: 'Geogaddi' }, { meta: { source: 'import' } })
  return [a, b] as const
})

artist.data.type // 'artists' — typed
album.data.title // 'Geogaddi' — typed
```

The callback returns the handles it wants results for (`as const` keeps the tuple positional). Each handle resolves to its own materialised result — `{ data, meta? }`, where `data` is the created/updated resource, materialised exactly as a read would be. A `create`/`update` handle types its `data` as the resource of its type; a `delete` handle resolves to `undefined` (a delete carries no data); a relationship handle types its `data` as the relation's linkage.

!!! note "The result tuple follows what you return"
    Results are resolved by each returned handle's operation index, not by callback order, so the tuple is sound whichever handles you return and in whatever order. Return nothing at all and you get the loose, ordered `AtomicResult[]` instead.

## Building operations

Each recorder method mirrors a standalone write:

```ts
await client.atomic((tx) => {
  tx.create({ type: 'artists', name: 'Aphex Twin' })
  tx.update({ type: 'albums', id: '100', title: 'Drukqs (Remaster)' })
  tx.delete({ type: 'albums', id: '101' })
})
```

- `tx.create({ type, ...fields })` records an `add`. Attributes and relationships route through the same serialisation as a `POST /{type}` body.
- `tx.update({ type, id, ...fields })` records an `update` against the existing resource.
- `tx.delete({ type, id })` records a `remove`. It also accepts a resource identifier or a materialised resource (its `{ type, id }` is extracted).

Each method takes the operation's `meta` as a second argument, and a create or update takes the resource object's `meta` as `$meta`, as the standalone writes do. A type with atomic operation kinds of its own types them from what it declares for a write inside a batch, which may differ from the standalone write, and requires the options when a member is required:

```ts
await client.atomic((tx) => {
  tx.create({ type: 'bookings', title: 'Weekend', $meta: { source: 'import' } }, { meta: { idempotencyKey: 'k-2' } })
  tx.delete({ type: 'bookings', id: 'bk-9' }, { meta: { cancellationReason: 'ill' } })
})
```

### Relationship operations

`tx.rel(ref, name)` reaches relationship `name` of the resource `ref` names, as `client.<type>.id(id).rel(name)` reaches it outside a batch (see [relationship mutation](relationship-mutation.md)). `ref` is an identifier `{ type, id }`, a materialised resource, or a create handle or `{ type, lid }` for a resource created earlier in the batch. Its verbs take the members the accessor's verbs take, `$pivot` included, and each records one operation: `.add`, `.remove` and `.replace` on a to-many, and `.set` on a to-one, which clears it with `null`.

```ts
const [rooms] = await client.atomic((tx) => {
  const booking = tx.create({ type: 'bookings', title: 'Weekend' }, { meta: { idempotencyKey: 'k-3' } })
  return [
    tx.rel(booking, 'rooms').add([{ type: 'rooms', id: 'rm-1', $pivot: { nights: 2 } }], { meta: { changedBy: 'desk' } }),
    tx.rel(booking, 'guest').set(null),
  ] as const
})
rooms.data // the linkage the server answered with, as identifiers
```

`add` and `remove` record their own ops; `replace` and `set` both record an `update` of the relationship. The operation is recorded when the verb is called, so one `tx.rel(...)` can record several operations, each in its own place in the batch. A verb is typed only for a relation of its cardinality that advertises it, as the accessor's verbs are, so `.set` on a to-many doesn't compile, and neither does `.remove` on a relation whose members can't be removed. A relation that takes no verb at all, such as one whose relationship writes are suppressed, fails at the `tx.rel` call itself. The `meta` option is typed from what the type declares for that relationship's operation inside a batch, required when a member is. A relation declaring none for a batch takes any `meta`, whatever its standalone relationship write takes. A relationship handle resolves to `{ data, meta? }` with `data` the linkage, or `undefined` when the server answered with an empty result. The linkage is typed as the relationship endpoint's, so where the relation renders its pivot on every member, `data[0].$pivot.position` needs no `?.`. A result comes straight from the server, so its members are never typed as pending, unlike a cached relationship's (see [Materialisation](materialisation.md#reading-many-to-many-edge-data-via-pivot)). The tested snippet is the `atomic operations` block of [example.test.ts](../packages/example/src/example.test.ts).

### Types a batch can't write

A server can leave a type out of atomic batches, for instance when the type's storage can't join the batch's transaction. Its document then leaves the type out of the atomic add, update, remove and relationship operations, and the codegen records what's missing as the type's `atomicExcluded`. The recorder refuses those operations at compile time, with the reason as the type it expected:

```ts
await client.atomic((tx) => {
  tx.create({ type: 'ledgers', total: 1 })
  // Type '"ledgers"' is not assignable to type '"atomic batches can't create ledgers"'.
})
```

`tx.update`, `tx.delete` and `tx.rel` refuse the same way, and a verb on a relationship the batch can't change takes only the message. A call that gets past the types anyway, such as one from plain JavaScript, throws before the batch is sent. The type's standalone writes are unaffected, and so is naming it in linkage: a batch can still point a relationship at a resource of that type.

The batch is posted as one request — `{ "atomic:operations": [...] }` to the server's `/operations` endpoint — and the server's `{ "atomic:results": [...] }` is parsed back positionally.

!!! tip "The atomic capability is threaded in for you"
    The generated `createClient` bakes in whether the server exposes atomic operations, so `client.atomic` is available with no extra wiring. Under the hood the batch negotiates the atomic extension media type (`application/vnd.api+json; ext="https://jsonapi.org/ext/atomic"`) on both `Content-Type` and `Accept`.

## Cross-operation references by `lid`

A `tx.create` handle doubles as a `{ type, lid }` relationship reference. Drop it (or spread it) into a later operation's relation slot and that operation wires to the just-created resource — no server-assigned id needed yet, because the whole batch commits together.

```ts
const [artist, geogaddi] = await client.atomic((tx) => {
  const newArtist = tx.create({ type: 'artists', name: 'Boards of Canada' })
  // `newArtist` is a { type, lid } ref — the album's `artist` relation points at it.
  // The example server requires an album created in a batch to say where it came from.
  const newAlbum = tx.create(
    { type: 'albums', title: 'Geogaddi', artist: newArtist },
    { meta: { source: 'import' } },
  )
  return [newArtist, newAlbum] as const
})

artist.data.id // '99' — the server-assigned id, now real
geogaddi.data.title // 'Geogaddi'
```

On the wire the first operation carries a generated local id and the second references it:

```json
{ "atomic:operations": [
  { "op": "add", "data": { "type": "artists", "lid": "atomic-0", "attributes": { "name": "Boards of Canada" } } },
  { "op": "add", "data": { "type": "albums", "attributes": { "title": "Geogaddi" },
    "relationships": { "artist": { "data": { "type": "artists", "lid": "atomic-0" } } } },
    "meta": { "source": "import" } }
] }
```

Each create's `lid` is deterministic — `atomic-<opIndex>` — so it is stable and human-readable across the batch. This is the tested snippet in [example.test.ts](../packages/example/src/example.test.ts) (the `atomic operations` block).

??? note "Going deeper: targeting a same-batch resource with update / delete"
    An `update` or `delete` can also target a resource created earlier in the same batch by passing `lid` instead of `id`. Pass the create handle to `tx.delete`, or give `tx.update` a `lid` — the recorder rides the local id, never a (not-yet-existing) server id.

    ```ts
    await client.atomic((tx) => {
      const draft = tx.create({ type: 'albums', title: 'Untitled' }, { meta: { source: 'import' } })
      tx.update({ type: 'albums', lid: draft.lid, title: 'Music Has the Right to Children' })
      // or discard it entirely: tx.delete(draft)
    })
    ```

## When a batch fails

An atomic batch is all-or-nothing: if one operation is rejected the whole batch rolls back and `client.atomic` throws a single [`JsonApiError`](errors.md). Because the client built the envelope, it inverts each error's `source.pointer` back to *which operation* failed and *which flat field* within it.

```ts
try {
  await client.atomic((tx) => {
    tx.create({ type: 'artists', name: 'Boards of Canada' })
    tx.create({ type: 'albums', title: '' }, { meta: { source: 'import' } }) // fails validation
  })
} catch (error) {
  if (error instanceof JsonApiError) {
    for (const e of error.errors) {
      e.opIndex // 1 — the failing operation's zero-based index in the batch
      e.path // 'title' — the flat input path within that operation
    }
  }
}
```

The server points at `/atomic:operations/{n}/data/attributes/title`; the client strips the `atomic:operations/{n}` prefix to recover the numeric `opIndex`, then inverts the remaining `/data/...` tail to the flat path using *that operation's* type. Both `opIndex` and `path` sit on each `JsonApiErrorObject` (the raw `source.pointer` stays too, as an escape hatch).

!!! warning "Errors are per operation, not per handle"
    `opIndex` is the operation's position in the recorded batch — the order you *called* the recorder — which is independent of the order you *returned* handles for the result tuple. See [errors.md](errors.md) for the full error model, the status matchers, and `byPath()` grouping.

## In TanStack Query

`writes.atomic(build)` runs a batch as a mutation and keeps the cache up to date. See [atomic batches](tanstack-query.md#atomic-batches).

## See it in the example app

- [example.test.ts](../packages/example/src/example.test.ts) — the tested `atomic operations` block: the artist + album batch with a cross-op `lid` reference, typed positionally.
- [atomic.ts](../packages/client/src/atomic.ts) — the transaction builder itself: the recorder, the `lid` generation, and the error-pointer remap.

## Next

- [writes.md](writes.md) — the standalone create / update / delete surface each operation mirrors.
- [errors.md](errors.md) — the `JsonApiError` model and how atomic pointers remap to `(opIndex, path)`.
- [custom-actions.md](custom-actions.md) — the other write-shaped surface the generated client threads in.
