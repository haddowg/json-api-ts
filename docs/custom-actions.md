# Custom actions

Some endpoints aren't CRUD — an album gets *reissued*, a collection gets *summarised*, a file gets *imported*. The server advertises these as custom actions in the OpenAPI document, the codegen records them in the descriptor, and the client exposes them as typed method calls whose input and output shapes are derived entirely from that descriptor.

## The two scopes

Every action is declared at one of two scopes, and you reach it accordingly:

```ts
// resource-scoped: POST /albums/{id}/-actions/reissue
await client.albums.id('1').actions.reissue(/* … */)

// collection-scoped: POST /albums/-actions/summary
await client.albums.actions.summary(/* … */)
```

A resource-scoped action hangs off the id handle's `.actions`; a collection-scoped one off the type accessor's `.actions`. An action declared at one scope is simply absent at the other — `client.albums.actions.reissue` (collection) is `undefined` because `reissue` is resource-scoped, so reach it via `.id(id)`.

!!! note "Actions are typed, not conjured"
    The `.actions` surface only contains the actions the API actually declares. Names, scopes, HTTP method, input mode and output mode all come from the generated descriptor, so calling an action that doesn't exist is a compile error, not a 404 at runtime.

## The simplest case: no input

Start with an action that takes nothing and hands back a meta object. `summary` is collection-scoped, `input: none`, `output: meta`:

```ts
// summary is collection-scoped: input none, output meta.
const summary = await client.albums.actions.summary()
// summary is the document's top-level meta, returned directly.
summary.totalAlbums // number
```

A meta-output action has no resource to materialise, so the client returns the response document's top-level `meta` verbatim. That's the whole call — no envelope to build, nothing to unwrap. When the server declares the members of that `meta`, the result is typed with them; otherwise it's a `Record<string, unknown>`.

## Document in, document out

When an action takes a JSON:API document *and* names an `inputType`, you pass **flat attributes** exactly as you would to `create`, and the client builds the `{ data: { type, attributes } }` envelope for you. When it returns a document, the client **materialises** the response into a flattened resource — so you read `result.title`, not `result.data.attributes.title`.

`reissue` is resource-scoped, `input: document`, `output: document`. It takes a `reissues` document and returns the album:

```ts
// Flat input, like create — the client wraps it into the JSON:API envelope.
const reissued = await client.albums.id('1').actions.reissue({
  releasedAt: '2001-10-01T00:00:00+00:00',
})

// The 2xx document is materialised into a flat resource.
reissued.id    // '1'
reissued.title // 'OK Computer'
```

Because the input envelope is built the same way `create` builds it, validation errors come back the same way too: a `422` is remapped from server pointers (`/data/attributes/releasedAt`) to your flat input keys, so `error.byPath()['releasedAt']` finds them. See [writes](writes.md) for the flat-input / `byPath()` model in full, and [errors](errors.md) for the `JsonApiError` API.

!!! tip "Where the shapes come from"
    A document-output action's result is typed as the materialised `ReadResult` of its `outputType` — identical to what a read of that type returns. A document-input action's argument is the flat `CreateInput` of its `inputType`. Both are read off the descriptor, not invented per action, so the typed contract matches exactly what the client sends and receives.

An action that creates the resource it returns, such as `duplicate`, answers `201 Created` instead of `200`. The call looks the same and returns the created resource, materialised as above. When an action declares both a `200` and a `201` document, both must name the same type, since its result has one type: the codegen warns and types the result by the `200` when they differ.

## Meta on an action's result

An action's handler can declare the [top-level meta](reads.md#document-meta) of each status it
answers with. A resource result types it on `$document.meta`, and a collection result on
`$meta`:

```ts
const marked = await client.notices.actions['mark-read']()
marked.$document.meta.marked // number
```

An action can answer `200` with a meta-only document, such as when nothing changed, and `201`
with the resource it created. Its result is then either that `meta` or the resource, each typed
by its own status, and the client tells them apart by whether the document carries `data`:

```ts
const snapshot = await client.notices.id('n-1').actions.snapshot()
if ('unchanged' in snapshot) {
  snapshot.unchanged // boolean, from the meta-only 200
} else {
  snapshot.$document.meta.snapshotOf // string, beside the created resource
}
```

The descriptor marks such an action `metaResult: true`.

## Meta on an action's request

An action can declare the top-level `meta` its request document takes. It goes in the `meta`
option, typed, and required when a member is. An action taking no document then sends a
meta-only document when you pass `meta`, and no body when you don't:

```ts
await client.bookings.id('bk-1').actions.confirm({ meta: { silent: true } })
await client.bookings.actions.quote({ title: 'Weekend' }, { meta: { currency: 'EUR' } })
```

An action mounted on several methods declares each method's request `meta` on its own method.

## Going deeper

Most actions are one of the shapes above. The remaining modes and edge cases are below.

??? note "Going deeper: raw (non-JSON:API) input"
    An action can declare `input: raw` when its body isn't a JSON:API document — a file upload, a CSV, a bespoke command payload. The client sends your payload verbatim with the action's declared media type (`contentType`, e.g. `application/octet-stream`), falling back to a wildcard `*/*` only when the spec declared none:

    music-catalog's `artwork` action is exactly this — resource-scoped on albums, `input: raw`, `output: none`, `contentType: application/octet-stream`:

    ```ts
    // input: raw — the payload is sent as-is under the action's declared Content-Type.
    await client.albums.id('1').actions.artwork(pngBytes)
    ```

    A string is sent as text, a `Blob`, `ArrayBuffer`, typed array, `FormData` or `URLSearchParams` as is, and anything else as JSON.

    Raw input is *not* wrapped in an envelope and *not* pointer-remapped — it's a pass-through, so a `422` from a raw action surfaces unremapped.

??? note "Going deeper: the Content-Type of a bodyless POST"
    A JSON:API server answers `415` to a `POST` that doesn't send `Content-Type: application/vnd.api+json`, even when it has no body. So an action without input still sends it when it's a `POST`. `PATCH`, `PUT` and `DELETE` send it only with a body.

??? note "Going deeper: a bespoke command document"
    A `document`-input action whose `inputType` isn't a registered resource type has no envelope to build for you. In that case you pass the JSON:API document verbatim and the client sends it through unchanged (no flat-input convenience, no pointer remap). This is the escape hatch for command-style bodies that don't map onto a resource's attributes.

??? note "Going deeper: no output (204)"
    An `output: none` action resolves to `undefined` (a `204` / empty body) — a fire-and-forget command. `output: document` with `outputCardinality: many` materialises to an augmented collection instead of a single resource.

??? note "Going deeper: non-POST methods"
    Actions default to `POST`. An action declaring a single non-POST method (e.g. `#[AsJsonApiAction(methods: ['PATCH'])]`) records that `method` in the descriptor and the client dispatches over it — so a `PATCH`-only action stays reachable rather than being silently dropped. You still call it the same way; the verb is handled for you.

## An action with several methods

An action can answer to more than one method, say `export` over `GET` and `POST`. The server gives each method its own operation id, and the client gets one method per HTTP method. The preferred one keeps the action's name. That's `POST` when the action allows it, otherwise the first of `GET`, `PUT`, `PATCH` and `DELETE`. Each other method is named after the action and the method, joined the way the action's name joins its words:

```ts
await client.articles.actions.export() // POST /articles/-actions/export
await client.articles.actions.exportGet() // GET /articles/-actions/export

// A kebab-case name keeps its dashes: `bulk-import` over POST and PUT.
await client.articles.actions['bulk-import'](rows)
await client.articles.actions['bulk-import-put'](rows)
```

A client generated against an older server had only the preferred method, under the same name, so regenerating adds methods and removes none. The server refuses action names that differ only in case or punctuation, so `exportGet` can't clash with another action.

## Filtering a collection action

A collection-scoped action can take the same `filter[...]` parameters as its type's collection read, all of them or a named few. The descriptor lists them as the action's `filterable`, and the action's options take a `filter` keyed by them. The client sends it in the query string the way `list` does, structured filters and lists included:

```ts
// GET /articles/-actions/count?filter[status]=published&filter[rating][min]=3
const { total } = await client.articles.actions.count({
  filter: { status: 'published', rating: { min: 3 } },
})

// A body action takes the filters after its body.
await client.articles.actions.relabel(input, { filter: { labels: ['draft'] } })
```

A key the action doesn't take is a compile error, even when the collection read takes it. The descriptor's JSDoc names any of the action's filters the server marks deprecated, as it does for the read. An action without filters takes the same arguments it always has.

## Relationship queries on an action's result

An action answering with a resource takes `relatedQuery` where the server documents it, typed by the resource's type as a read of it would be (see [relationship queries](filtering-and-sorting.md#relationship-queries)). The descriptor marks such an action `relatedQuery: true`. The option goes last, beside any `filter`, and the client negotiates the Relationship Queries profile in `Accept`:

```ts
// POST /albums/1/-actions/reissue?relatedQuery[tracklist][sort]=-trackNumber
await client.albums.id('1').actions.reissue(input, {
  relatedQuery: { tracklist: { sort: '-trackNumber' } },
})
```

An action answering with another type, such as the witness's `videos` action `credit` answering with a credit, takes that type's relations.

## Includes, sparse fieldsets and counts on an action's result

An action answering with a resource document takes `include`, `fields` and `withCount` where the server documents them, the same options a read of that resource takes. They're rooted at the type the action answers with, not the one it's mounted on. The descriptor records them as the action's `includable`, `sparseFieldsets` and `countable`. The client sends them in the query string, negotiates the Countable profile for `withCount`, and materialises the included resources into the result the way a read does, so the result is typed by what you asked for:

```ts
// POST /albums/1/-actions/reissue?include=tracks&fields[albums]=title,tracks
const album = await client.albums.id('1').actions.reissue(input, {
  include: ['tracks'],
  fields: { albums: ['title', 'tracks'] },
})
album.tracks[0]?.title // a hydrated track, not an identifier
```

An action answering `204`, `202`, `303` or with only meta has no resource document to shape, so passing it any of these is a compile error. A path the action doesn't document is one too. An action that may answer `202` sends them with `wait` too, but the job's resource it waits for doesn't carry them, so that call's result is typed without them.

## Safety

An action's method doesn't say whether it changes anything: a search sent as `POST` reads like a write. An action can declare it, and the descriptor carries each declared flag as `readOnly`, `destructive` or `idempotent`. A flag the server doesn't declare is absent, so `undefined` means unknown, not `false`. The action's JSDoc repeats them, so an editor hover on `client.articles.id(id).actions.purge` reads "The server declares this action destructive."

```ts
import { resourceMap } from './api/music.gen'

const purge = resourceMap.articles.actions.purge
if (purge.destructive === true) {
  // ask before sending it
}
```

## Raw responses

An action can answer in media types other than JSON:API, such as a CSV export, a PDF or an image, beside its JSON:API response or instead of it. Pick one with `accept`. The client sends it as the `Accept` header and types the result by the media type:

```ts
// GET /articles/-actions/report answers in JSON:API, text/csv, application/pdf or application/json.
const meta = await client.articles.actions.report() // JSON:API: the document's meta
const csv = await client.articles.actions.report({ accept: 'text/csv' }) // string
const pdf = await client.articles.actions.report({ accept: 'application/pdf' }) // Blob
const bytes = await client.articles.actions.report({
  accept: 'application/pdf',
  responseType: 'arrayBuffer',
}) // ArrayBuffer
const summary = await client.articles.actions.report({ accept: 'application/json' }) // ArticleSummary

// GET /articles/{id}/-actions/cover answers only in image/png, so that's the default.
const cover = await client.articles.id('art-1').actions.cover() // Blob
```

`accept` takes only the media types the action declares. Without it the client asks for JSON:API whenever the action declares a JSON:API response, so an action that gains a raw response keeps its existing calls. A text media type resolves to a `string`, a binary one to a `Blob` (or an `ArrayBuffer` with `responseType: 'arrayBuffer'`), and a JSON one to the parsed value, typed from its schema. An error is still a JSON:API document and still throws a [`JsonApiError`](errors.md), whatever you asked for.

A custom [transport](getting-started.md) has to honour `responseType` for binary media types: read a successful response into `binary` instead of `body`. The `fetch` transport and the Angular `httpClientTransport` do.

## Actions that answer with a URL

Some actions hand out a URL instead of a body, such as a presigned link to a CSV export in object storage. The server answers such an action with a location document when the request asks for JSON:API, and with a `303` redirect otherwise. The client always asks for JSON:API, so it gets the document and returns the URL as an `ActionLocation`, without fetching it:

```ts
// GET /articles/{id}/-actions/download answers with a link to the article as text/csv.
const { url, type, expiresAt } = await client.articles.id('art-1').actions.download()
// url: 'https://storage.example.com/art-1.csv?signature=…'
// type: 'text/csv'
// expiresAt: '2026-10-27T12:00:00+00:00', absent when the URL doesn't expire

window.location.assign(url) // or hand it to a download link, an <img>, or another service
```

`type` is the media type the link names, which is normally the one the action declares. `expiresAt` stays the ISO 8601 string the server sent, like every date the client reads. The descriptor marks the action with `location: { mediaType }`, and with `output: 'location'` when the URL is all it returns.

An action can declare its own JSON:API document as well, and answer with either. Its method then resolves to the resource or an `ActionLocation`, and `isActionLocation()` tells them apart:

```ts
import { isActionLocation } from '@haddowg/json-api-client'

const result = await client.articles.id('art-1').actions.revision()
if (isActionLocation(result)) {
  window.open(result.url)
} else {
  console.log(result.title)
}
```

An action that only documents a `303`, such as an asynchronous job pointing at what it produced, has no `location`. Its method is typed as before, and the transport follows the redirect.

## Actions accepted for later

An action that declares a `202 Accepted` resolves to its usual value or an `Accepted` job, and takes `wait` as a [write accepted for later](writes.md#writes-accepted-for-later) does. The poll ends at whatever the action normally returns: its resource, its `meta`, or nothing.

```ts
const result = await client.articles.id('1').actions.reindex()
if (isAccepted(result)) {
  await result.$poll()
}

const reindexed = await client.articles.id('1').actions.reindex({ wait: true })
```

The call's `signal` cancels the action and its polling. An action that declares only a `202` returns nothing once its job is done, since the spec names no other answer. An action that also answers in raw media types takes `wait` too, but its result type isn't narrowed by it.

## Request media types

An action can accept several request media types. Pick one with `contentType`, and the body is typed by it:

```ts
// POST /articles/-actions/import accepts text/csv, image/*, multipart/form-data and application/json.
await client.articles.actions.import('id,title\n1,Hello\n') // the first listed: text/csv
await client.articles.actions.import(csvFile) // a text type also takes a picked Blob or File
await client.articles.actions.import(pngBlob, { contentType: 'image/png' }) // Blob, ArrayBuffer or Uint8Array
await client.articles.actions.import(form, { contentType: 'multipart/form-data' }) // FormData
await client.articles.actions.import({ total: 3 }, { contentType: 'application/json' }) // typed from its schema, unknown for {}
```

A wildcard such as `image/*` takes any concrete `image/…` type. Without `contentType` the client sends JSON:API when the action lists it, building the document from flat input as usual, else the first listed type. A multipart body goes out without a `Content-Type` of its own, so the transport can write the boundary. A custom transport has to send `rawBody` as is for binary, multipart and URL-encoded bodies.

### Form fields

When a multipart or URL-encoded body's schema lists `properties`, the codegen types its fields and you can pass a plain object. The client builds the `FormData` or `URLSearchParams` for you. A ready `FormData` or `URLSearchParams` is still accepted.

```ts
// multipart/form-data with properties title (required), cover (format: binary) and tags (array).
await client.articles.actions.import(
  { title: 'Spring list', cover: pngFile, tags: ['new', 'featured'] },
  { contentType: 'multipart/form-data' },
)
```

Required fields follow the schema's `required`, and the rest are optional. A `format: binary` field takes a `Blob` or `File`. A `File` keeps its name, and a bare `Blob` is named after its field. Numbers are sent as text and booleans as `true` or `false`. Each item of an array goes out as its own `name[]` entry, the bracketed form PHP servers read as a list, and a `null` or `undefined` field is left out. A schema with `additionalProperties` adds an index signature for the extra fields. A schema with no `properties` keeps the body a plain `FormData`. The same rules apply to an action whose only request body is multipart or URL-encoded. The PHP client takes the same fields as an array and encodes them the same way.

## In TanStack Query

`writes.albums.id('1').actions.reissue()` is an action as a mutation, which patches the cache with its answer and refreshes the lists of its type. See [custom actions](tanstack-query.md#custom-actions).

## See it in the example app

The tested reference lives in [`example.test.ts`](../packages/example/src/example.test.ts) under `describe('custom actions', …)`: the resource-scoped `reissue` (document in, document out) and the collection-scoped `summary` (no input, meta out) are both real typed calls run under `pnpm test`. Deriving the whole surface from the descriptor is what keeps those calls typed with no per-action generated code; see [concepts](concepts.md).

## Next

- [writes](writes.md) — the flat-input model document-input actions reuse.
- [errors](errors.md) — `JsonApiError`, `isUnprocessable()`, and `byPath()`.
- [atomic-operations](atomic-operations.md) — batching several writes all-or-nothing.
