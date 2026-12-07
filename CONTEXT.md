# json-api-ts

A typed TypeScript client for `haddowg/json-api` servers: a codegen reads a server's OpenAPI
document into a descriptor, and a generic runtime, with TanStack Query, Angular and MCP bindings,
does the work. Server-side concepts are defined in
[haddowg/json-api's CONTEXT.md](https://github.com/haddowg/json-api/blob/main/CONTEXT.md).

## Language

### Generation

**Descriptor**:
The generated runtime object (`resourceMap`, typed by `ApiDescriptor`) describing each resource
type's attributes, relations, paths, paginators and actions, from which every client type derives.
_Avoid_: resource map, endpoint map, schema

**Generated client**:
The module the codegen writes and the app commits: the descriptor, the attribute interfaces and a
bound `createClient`, one per server.
_Avoid_: SDK, generated package

**Schemas module**:
The opt-in sibling module (`--schemas`) holding a per-type JSON Schema map for the validation seam.

**Examples module**:
The opt-in sibling module (`--examples`) holding each operation's worked request and response
examples as `ApiExamples`.

**Generator contract**:
The integer `info.x-generator.contract` a document carries, which the codegen and the MCP runtime
check against the range they read.
_Avoid_: spec version, schema version

**Provenance stamp**:
The header of a generated file naming its source document, server and content hash, which drift
checking compares.

**Pinned document**:
A server document this repo generates and tests against, installed from its publishing package at
one exact published version rather than committed.
_Avoid_: fixture, spec fixture

**Generated output report**:
The pull-request comment showing how a change moves what is generated from the pinned documents,
acknowledged with the `generated-output` label.
_Avoid_: snapshot, golden file

**Verb collision**:
A relation named like a reserved handle member, which is reachable only through `.rel(name)`.

### Reading

**Resource object**:
The runtime value for one resource: `type`, `id`, attributes and relations as enumerable
properties, with its envelope behind `$`-accessors.
_Avoid_: entity, model, record

**`$`-accessor**:
A non-enumerable, `$`-prefixed member of a resource object or collection that exposes envelope
data, such as `$meta`, `$links`, `$document`, `$edge`, `$pivot`, `$rel`, `$count` or `$page`.

**Materialisation**:
The conversion of a JSON:API document into resource objects and collections.
_Avoid_: deserialisation, parsing

**Hydration**:
The part of materialisation that places a response's `included` resources into relation slots.

**Identifier**:
A `{ type, id }` reference standing in a relation slot for a related resource that wasn't included.
_Avoid_: ref, stub

**Augmented array**:
A real array that also carries `$page`, `$links`, `$meta`, `$next()` and `$prev()`; the shape of
every collection and to-many relation value (`Collection`).
_Avoid_: list result, paged list

**Edge**:
One relationship instance between two resources, whose links and meta a related value carries as
`$edge`.
_Avoid_: link, association

**Per-edge view**:
A materialised related value, distinct for each membership, that reads through to the resource's
data but carries its own `$edge` and `$pivot`.

**Pivot**:
The per-edge data of a many-to-many membership, read as `$pivot`.

**Identifier meta**:
The members a server declares it adds to each linkage member's `meta`, typed on `$edge.meta`.
_Avoid_: edge meta, link meta

**Document meta**:
The members a server declares in an operation's top-level `meta`, typed on a collection's `$meta`,
a resource's `$document.meta`, a meta-only delete's result or an action's.
_Avoid_: result meta, response meta

**Request meta**:
The members a server declares a write's request document takes in its top-level `meta`, passed as
a write's `meta` option, an atomic operation's or an action's.
_Avoid_: write meta, command meta

**Resource meta**:
The members a type declares in its resource objects' own `meta`: what a read renders on `$meta`,
and what a create or update sends as `$meta` in its flat input.
_Avoid_: object meta, data meta

**Paginator**:
The descriptor's account of how a collection pages: a strategy with its keys, or a menu of
strategies with a default arm.
_Avoid_: pagination kind

**Menu**:
A paginator offering several strategies, one picked per request by `kind` in `page`.

**Partitioned page**:
A collection read that answers one page per value of a list filter, named by `partition` in
`page`. Its members appear once each, and `$partitions` maps each value to its ids, members and
page meta.
_Avoid_: grouped page, per-value page

**Relationship count**:
A relationship's `meta.total` from a `withCount` read, read as `$count(name)` on the resource.
_Avoid_: relation total, count meta

**Relationship query**:
The `filter` and `sort` a request sends for one relation of the resources it answers with through
`relatedQuery`, under the Relationship Queries profile.
_Avoid_: nested filter, include filter

**Nested fieldset member**:
A `fields` member `<attribute>.<key>` selecting one key of an object attribute the descriptor lists
in `nestedFieldsets`, under the Nested Fieldsets profile, or `<attribute>.<key>.<key>` selecting one
key of a nested object along a path in `nestedFieldsetPaths`, or `<attribute>.*.<key>` selecting a
key of every item of a list, whose key in `nestedFieldsets` is `\*`. The resource's
`$nestedFieldset` holds the paths a read selected of each attribute it narrowed. A member ending in
`.*` names the list itself and narrows nothing.
_Avoid_: key member, key selection, dotted field, nested field, sub-field

### Writing

**Type accessor**:
`client.<type>`, the collection-scoped entry for listing, creating and collection actions.

**Handle**:
The id-scoped accessor `client.<type>.id(id)`, which reads, writes and opens relations without
fetching anything first.
_Avoid_: reference, proxy

**Singleton accessor**:
`client.<type>` for a singleton type, whose one resource per caller is served at a path with no
id: a handle with no `id`, no `delete` and no type accessor beside it. Its update takes the id the
request body needs in the input.
_Avoid_: singleton handle

**Relationship accessor**:
The object `.rel(name)` returns from a handle, carrying a relation's reads and mutation verbs.

**Flat input**:
Write input given as plain attribute and relation members, which the client wraps in a JSON:API
document.
_Avoid_: payload, body

**User path**:
The flat input path, such as `releaseInfo.label` or `orderedTracks[0].$pivot.position`, that an
error's `source.pointer` is remapped to.

**Action location**:
The `{ url, type, expiresAt? }` value an action that answers with a URL returns.

**Accepted job**:
The `Accepted` value a write or action declaring a `202` resolves to when the server accepts it for
later: the materialised job, its `contentLocation` and `retryAfter`, and `$poll()`.
_Avoid_: pending result, async result

**Atomic handle**:
The value a recorder method in `client.atomic()` returns, which picks that operation's result out
of the batch. A `tx.create` handle doubles as a `{ type, lid }` relation reference for later
operations in the batch, and a relationship verb's handle resolves to the linkage.

**Relationship recorder**:
The object `tx.rel(ref, name)` returns inside `client.atomic()`, the batch's counterpart of the
relationship accessor. Its `add`, `remove`, `replace` and `set` each record one operation on the
relationship, gated and typed as the accessor's verbs are.
_Avoid_: atomic relationship accessor

### Runtime seams

**Transport**:
The `fetch`-shaped function every request goes through.
_Avoid_: HTTP client, adapter

**Structural guard**:
The light check every parsed response passes before materialisation.

**Validation seam**:
The opt-in `validate` client option that checks each resource against its type's JSON Schema.

**Bound guard**:
The generated `hasErrorCode`, restricted to the documented `ErrorCode` union, as against the
runtime's unbound one.

**Bound finder**:
The generated `findError`, restricted to the documented codes and typing each one's `meta` from
`ErrorMetaByCode`, as against the runtime's unbound one.

### Query bindings

**Normalisation**:
The `type:id` index `json-api-query` keeps over cached results, through which a changed resource is
patched into every cached query that holds it.
_Avoid_: normalised store, entity cache

**Option factory**:
A function returning TanStack query or mutation options for one client operation, the binding's
whole surface in place of hooks.

**Mutation plan**:
The plain-data description of a write's cache upkeep (verb, type, id, relation, whether it is
optimistic) a mutation option factory puts in the options' `meta`.

**Scope**:
The name under which one server's queries and mutations share a QueryClient with another's: a
`{ $scope }` segment leading every key, with one descriptor installed per scope.
_Avoid_: namespace, tenant

**Upkeep**:
What a write does to the TanStack cache: the optimistic change and its rollback, normalisation on
success, invalidation on settle. `JsonApiMutationCache` runs it from a mutation plan.
_Avoid_: side effects, lifecycle callbacks

### Angular bindings

**Registered client**:
The default client's type, declared once through the `Register` interface, which types
`injectJsonApiClient()`, `injectJsonApiReads()` and `injectJsonApiWrites()` without a token.

**Lightweight path**:
The Angular root entry's reads and writes, `jsonApiResource` over `resource()` and
`jsonApiMutation`, with no shared cache; the `/query` entry is the TanStack Query path.
_Avoid_: signal bindings, legacy API

### MCP

**MCP model**:
The JSON file the MCP generator writes and the runtime serves tools from: tools, call plans and the
descriptor.
_Avoid_: manifest, tool registry

**Model format**:
The integer version of the MCP model's own shape.

**Call plan**:
A tool's recorded recipe for the client call it makes.

**Credential scheme**:
A security scheme an MCP caller authenticates with; only requirements naming such schemes count
when filtering tools by scope.

**Include depth**:
The cap on how many relationships deep a tool's `include` may reach.

**Flattened resource**:
A resource in an MCP result: `id`, `type`, attributes, relations as ids, and the links its type
names.
