/**
 * The generated runtime descriptor (ADR 0001). The codegen emits one of these per
 * server `as const satisfies ApiDescriptor`; the client's TYPES are derived from it
 * (one source of truth). It carries everything the generic runtime needs that types
 * alone can't: attribute-vs-relation, cardinality, related type(s), per-operation
 * path templates (uriType/prefix-aware), paginator kind, and the create client-id
 * policy.
 */
export type Cardinality = 'one' | 'many'

/**
 * The mutation verbs a single relationship endpoint advertises (derived from the HTTP
 * methods it exposes). These are NOT uniform across relations — the bundle gates them
 * per relation (`cannotAdd`/`cannotRemove`/`cannotReplace`, per-relation endpoint
 * exposure) — so the descriptor carries the capability per relation and the fluent
 * surface gates `add`/`remove`/`replace`/`set` on it.
 *
 * For a to-many: `add` <- POST, `remove` <- DELETE, `replace` <- PATCH.
 * For a to-one: `set` <- PATCH. A flag is `true` iff the endpoint advertises the verb.
 */
export interface RelationMutations {
  add?: boolean
  remove?: boolean
  replace?: boolean
  set?: boolean
}

/**
 * The pivot fields one side of the wire carries on a member's `meta.pivot`, the declared
 * identifier meta members a response carries on a member's `meta`, or the members a document
 * declares in its top-level `meta`: field name to wire-format
 * hint (the vocabulary of {@link ResourceDescriptor.attributes}), the fields that are always
 * present, and the fields that may be `null`.
 */
export interface PivotDescriptor {
  fields: Readonly<Record<string, string>>
  /**
   * On a response, the fields every member renders; on a request, the fields every member must
   * send. Absent means every field.
   */
  required?: readonly string[]
  /** The fields whose value may be `null`. Absent means none. */
  nullable?: readonly string[]
  /**
   * The members the object takes beside {@link fields}, when the server opens it: each one's
   * wire-format hint (`unknown` for any value) and whether it may be `null`. `false` closes an
   * identifier meta object. Absent closes every other object, and leaves an identifier meta object
   * open, as a server that doesn't say leaves it.
   */
  additional?: AdditionalMembersDescriptor | false
  /**
   * The values a field may take when the server lists them, from its `enum` or `const`: the field
   * is typed as one of these literals, plus `null` when it is nullable, instead of by its hint. A
   * field hinted `array` lists the values of its items, and is typed as a list of them. Absent for
   * a field that takes any value of its hint, and absent altogether in a descriptor generated
   * without it.
   */
  values?: Readonly<Record<string, readonly MetaLiteral[]>>
}

/** A literal a meta member may take: one of the values its `enum` or `const` lists. */
export type MetaLiteral = string | number | boolean

/**
 * The undeclared members an open meta object takes: their wire-format hint, the values they are
 * limited to when the server lists them, or their items are for a hint of `array`, and whether
 * `null`.
 */
export interface AdditionalMembersDescriptor {
  format: string
  nullable?: boolean
  values?: readonly MetaLiteral[]
}

/**
 * The members a document declares in its top-level `meta`, read from the per-operation document
 * component the server marks `x-document-meta`: each member's wire-format hint, the members every
 * such document carries, and the members that may be `null`. A collection's also lists the `page`
 * and `total` the server writes beside them, both optional. The document's `meta` is present
 * whenever a member is required.
 */
export type DocumentMetaDescriptor = PivotDescriptor

/** An operation of a type whose document may declare its top-level `meta`. */
export type DocumentMetaOperation = 'fetchMany' | 'fetchOne' | 'create' | 'update' | 'delete'

/** A write of a type whose request document may declare its top-level `meta`. */
export type RequestMetaOperation = 'create' | 'update' | 'delete'

/**
 * The `meta` of a type's resource objects, read from the components the server marks
 * `x-resource-meta`: `read` what a response renders, `create` and `update` what a write's
 * `data.meta` takes. `atomicCreate` and `atomicUpdate` are the `data.meta` of an `add` or `update`
 * inside an atomic batch, present only when they differ from `create` and `update`.
 */
export interface ResourceMetaDescriptor {
  read?: PivotDescriptor
  create?: PivotDescriptor
  update?: PivotDescriptor
  atomicCreate?: PivotDescriptor
  atomicUpdate?: PivotDescriptor
}

export interface RelationDescriptor {
  cardinality: Cardinality
  /** Related JSON:API type(s). */
  types: readonly string[]
  /**
   * `true` when the relation is polymorphic: its linkage is a union of identifier types, even a
   * union of one. Read this rather than counting {@link types}, so a
   * relation declared polymorphic over one type keeps its shape when a second type is added. A
   * descriptor without the flag, such as one generated from an older document or written by
   * hand, is polymorphic when it lists more than one type; see {@link isPolymorphic}.
   */
  polymorphic?: boolean
  /** Whether members carry pivot data (`meta.pivot`). */
  pivot?: boolean
  /**
   * The pivot fields carried on each member's `meta.pivot`, as a field-name → wire-format-hint
   * map, typed as always present and never `null` on both reads and writes.
   *
   * @deprecated Describe each side with {@link readPivot} and {@link writePivot}. Read only when
   * those are absent.
   */
  pivotFields?: Readonly<Record<string, string>>
  /** The `meta.pivot` a response renders on each member (`<Type><Rel>Pivot`). */
  readPivot?: PivotDescriptor
  /**
   * `true` when a response renders `meta.pivot` on every member of the relation's linkage, as its
   * response identifiers require `meta` and its `pivot`. A linkage member's `$pivot` and `$edge`
   * are then always present. Absent means a member may come without them. A request never has to
   * send a pivot.
   */
  pivotRendered?: boolean
  /**
   * `true` when a response renders `meta` on every member of the relation's linkage, as its
   * response identifiers require `meta`, such as where the server's identifier meta resolver
   * promises a member. A member the server rendered then always has `$edge` and `$edge.meta`; a
   * pending optimistic member, which carries no server meta, may not. {@link pivotRendered}
   * implies it, so a relation carries one flag or the other.
   */
  metaRendered?: boolean
  /**
   * `true` for a to-many whose linkage every response renders as `data`, as its relationship
   * component requires `data`: a resource read then types its slot as a list of identifiers when
   * the read doesn't include it. Absent means a response may render only the relation's links,
   * so the slot is `undefined` unless the read includes it.
   */
  rendersData?: boolean
  /**
   * `true` for a to-one whose linkage no read renders as `null`, as its relationship component's
   * `data` is the identifier alone (the server's `guaranteed()`). An included slot, the related
   * read and the relationship read are then typed without `null`, and an excluded slot as an
   * identifier or `undefined`. Writes still take `null` unless {@link nonNullOn} names them.
   * Absent means a read may render `null`.
   */
  guaranteed?: boolean
  /**
   * The `meta.pivot` a request may send on each member (`<Type><Rel>WritePivot`): a create,
   * update or atomic body, or a relationship mutation. One with no `fields` and no `additional`
   * takes no member, so no write may send a pivot. Absent leaves the pivot a write sends open.
   */
  writePivot?: PivotDescriptor
  /**
   * The members a response renders on each linkage member's `meta` beside any `pivot`
   * (`<Type><Rel>IdentifierMeta`), as the server's identifier meta resolver declares them. Read
   * only: no request carries them, and a related resource object does not render them.
   */
  identifierMeta?: PivotDescriptor
  /**
   * `true` for a relation create and update accept but no response renders. It stays settable
   * on write inputs and is left out of the read view, `fields` and the relationship reads.
   */
  writeOnly?: boolean
  /**
   * `true` when a create must send this relation, as the create request's
   * `relationships.required` lists it. A create input then requires it. Absent means optional,
   * as every relation is on an update.
   */
  requiredOnCreate?: boolean
  /**
   * The writes that refuse `null` for this to-one, as a required relation that is not nullable
   * does: `create`, `update` or both. A write input in one of them takes a reference, never
   * `null`. Absent means every write takes `null`, which clears the relation.
   */
  nonNullOn?: readonly ('create' | 'update')[]
  /**
   * The writes that refuse an empty linkage for this to-many, as a required relation's do, or
   * one bounded by `minItems` of 1 or more: `create`, `update` or both. A write input in one of
   * them takes a non-empty list. A create also takes one for a relation {@link requiredOnCreate}
   * marks. Absent means every write takes `[]`.
   */
  nonEmptyOn?: readonly ('create' | 'update')[]
  /**
   * The writes that take only `null` for this to-one, as an update that may clear it but never
   * re-point it does: `create`, `update` or both. A write input in one of them takes `null`, never
   * a reference. Absent means every write takes a reference.
   */
  nullOnlyOn?: readonly ('create' | 'update')[]
  /**
   * The writes that don't take this relation, as their request leaves it out: `create`, `update`
   * or both. A write input in one of them can't set it. Absent means every write takes it.
   */
  refusedOn?: readonly ('create' | 'update')[]
  /**
   * The relation's segment in its related and relationship paths, when it differs from the
   * relation's name (`/articles/{id}/published-by` for `publisher`). Absent means the name.
   */
  uriField?: string
  /**
   * `false` when the related endpoint (`GET /{type}/{id}/{rel}`) is suppressed for this relation
   * (the bundle's `withoutRelatedEndpoint()`) — `.related()` is then a compile error /
   * runtime guard rather than a 404. Absent means exposed (the default).
   */
  related?: boolean
  /**
   * `false` when the relationship endpoint (`.../relationships/{rel}`) is suppressed for this
   * relation (the bundle's `withoutRelationshipEndpoint()`) — `.get()` (and every
   * mutation) is then gated off. Absent means exposed (the default).
   */
  relationship?: boolean
  /**
   * The per-relation mutation verbs the relationship endpoint advertises. An explicit `{}` means
   * the endpoint exposes no mutation verb (gates every verb OFF). Absent means the descriptor
   * carries no signal (a hand-written descriptor) — gating then falls back to cardinality alone.
   * A codegen descriptor always emits this (at least `{}`) so suppression never fails open.
   */
  mutations?: RelationMutations
  /**
   * The `withCount` count tokens + negotiation profile this relation's related/relationship reads
   * advertise: `_self_` on a to-many, and the relations of the related type it can count. Lets
   * `.related()`/`.get()` send
   * `withCount` and negotiate the right profile; absent when the relation advertises no Countable
   * profile.
   */
  countable?: CountableDescriptor
  /**
   * The paginator this relation's OWN related/relationship endpoints advertise
   * (`GET /{type}/{id}/{rel}` / `.../relationships/{rel}`), when it DIVERGES from the related
   * type's collection-level {@link ResourceDescriptor.paginator}. A related endpoint may paginate
   * differently than the related type's own collection (e.g. a cursor-paginated related to-many
   * whose target type is page-paginated at its top-level collection) — so the client resolves a
   * related/embedded to-many array's `$page.kind` from this per-relation value first, falling back
   * to the related type's collection paginator (D6a). Absent when the two agree (the common case).
   */
  paginator?: PaginatorDescriptor
  /** The `page` asking for the related read's largest page, as {@link ResourceDescriptor.largestPage}. */
  largestPage?: LargestPage
  /**
   * The types the related endpoint's compound document can carry in `included`, read from the
   * document's typed `included`. Absent when nothing is includable there, or the document types
   * `included` only as `{type, id}`.
   */
  included?: readonly string[]
  /**
   * The sort tokens the relation's own related and relationship reads accept, when the descriptor
   * records them on the relation. The codegen does for a polymorphic relation, whose members
   * share no type to read them from, such as a `MorphToMany` sorting by its pivot fields, and for
   * a relation whose reads sort differently from its related type's collection read, such as by a
   * pivot field or a sort the relation declares. It records `[]` for a relation whose reads take no
   * sort, such as any to-one, and for a relation with no related or relationship read at all.
   * Narrows `sort` on `.get()`, `.related()` and `relatedQuery` as
   * {@link ResourceDescriptor.sortable} narrows a collection read, and `[]` with no
   * {@link sortFamilies} types `sort` as `never`. Absent, together with {@link sortFamilies}, means
   * not recorded: a monomorphic relation's reads then take its related type's collection sorts and
   * a polymorphic relation's take any sort.
   */
  sortable?: readonly string[]
  /** The sort families the relation's reads accept beside {@link sortable}. */
  sortFamilies?: readonly SortFamilyDescriptor[]
  /**
   * The filter keys the relation's own related and relationship reads accept, recorded as
   * {@link sortable} is, and also when the reads drop a filter default. The codegen records `[]`
   * for a relation whose reads take no filter, and for a relation with no read at all. Narrows
   * `filter` on `.get()`, `.related()` and `relatedQuery`, and `[]` with no {@link filterFamilies}
   * types `filter` as `never`. The client matches list filters against it. Absent, together with
   * {@link filterFamilies}, means not recorded: a monomorphic relation's reads then take its related
   * type's collection filters, list filters included, and a polymorphic relation's take any filter.
   */
  filterable?: readonly string[]
  /** The keys of {@link filterable} whose filter takes a list, sent as a collection read sends them. */
  listFilters?: readonly string[]
  /** The filter families the relation's reads accept beside {@link filterable}. */
  filterFamilies?: readonly FilterFamilyDescriptor[]
  /**
   * `true` when the related read takes `relatedQuery`, keyed by the relations of the related
   * type's {@link ResourceDescriptor.relatedQuery}. Only a monomorphic relation's can.
   */
  relatedQuery?: boolean
  /**
   * The top-level `meta` the relation's related read declares: the related type's collection
   * read's members for a to-many, its single read's for a to-one. Absent when it declares none.
   */
  documentMeta?: DocumentMetaDescriptor
  /**
   * The top-level `meta` each relationship write takes, keyed by its verb, read from the request
   * document the server marks `x-request-meta`. A verb that declares none has no entry, and the
   * map is absent when none does.
   */
  requestMeta?: Readonly<Partial<Record<keyof RelationMutations, DocumentMetaDescriptor>>>
  /**
   * The top-level `meta` each operation on the relation takes inside an atomic batch, keyed by its
   * verb like {@link requestMeta}, read from the atomic relationship operation kinds the type has
   * of its own for the relation. A verb that declares none has no entry, and the map is absent
   * when none does.
   */
  atomicRequestMeta?: Readonly<Partial<Record<keyof RelationMutations, DocumentMetaDescriptor>>>
  /**
   * The top-level `meta` of the meta-only `200` each relationship write answers with instead of
   * the linkage, keyed by its verb. A verb answering with the linkage has no entry, and the map is
   * absent when none answers meta-only.
   */
  mutationMeta?: Readonly<Partial<Record<keyof RelationMutations, DocumentMetaDescriptor>>>
}

/** A built-in pagination strategy. */
export type PaginatorStrategy = 'page' | 'offset' | 'cursor' | 'fixed'

/** The strategy that answers a read, or `none` for an unpaginated endpoint. */
export type PaginatorKind = PaginatorStrategy | 'none'

/**
 * A role a page parameter fills. `page`: number, size; `offset`: offset, limit; `cursor`: after,
 * before, size; `fixed`: number.
 */
export type PaginatorRole = 'number' | 'size' | 'offset' | 'limit' | 'after' | 'before'

/** A strategy whose roles are filled by renamed wire keys, e.g. `{ number: 'p', size: 'size' }`. */
export interface StrategyDescriptor {
  strategy: PaginatorStrategy
  keys: Readonly<Partial<Record<PaginatorRole, string>>>
}

/**
 * A MultiPaginator menu: the client picks an arm by its `kind` (sent as `page[kind]`), and the
 * server answers with `default` when the request names none. Arm keys are the `kind` values.
 */
export interface MenuDescriptor {
  strategy: 'multi'
  default: string
  arms: Readonly<Record<string, PaginatorStrategy | StrategyDescriptor>>
}

/**
 * How an endpoint paginates. A bare kind uses the canonical wire keys (`page[number]`,
 * `page[size]`, ...); a {@link StrategyDescriptor} names renamed keys; a {@link MenuDescriptor}
 * offers several strategies.
 */
export type PaginatorDescriptor = PaginatorKind | StrategyDescriptor | MenuDescriptor

/** The `page` members asking for a collection's largest page. */
export type LargestPage = Readonly<Record<string, string | number>>

export type ClientIdPolicy = 'forbidden' | 'optional' | 'required'

/** Where a custom action is invoked: collection-scoped (`/{type}/-actions/{name}`) or resource-scoped (`/{type}/{id}/-actions/{name}`). */
export type ActionScope = 'collection' | 'resource'

/** The body a custom action accepts: a JSON:API document, no body, or a raw (non-JSON:API) payload. */
export type ActionInput = 'document' | 'none' | 'raw'

/**
 * What a custom action returns: a JSON:API document (materialised into the resource view of its
 * {@link ActionDescriptor.outputType}), a meta-only document (its top-level `meta`), only the URL
 * of a location document (see {@link ActionDescriptor.location}), or nothing (a `204`).
 */
export type ActionOutput = 'document' | 'meta' | 'location' | 'none'

/**
 * An action that answers with a URL, such as a short-lived download link (generator contract 17).
 * Asked for JSON:API, the server answers `200` with a location document whose `links.location`
 * carries the URL, and the client returns that URL without following it.
 */
export interface ActionLocationDescriptor {
  /** The media type the action declares the URL serves, such as `text/csv`. */
  mediaType: string
}

/**
 * How the client reads or sends a body that is not JSON:API: `binary` as a `Blob` or
 * `ArrayBuffer`, `text` as a `string`, `json` as parsed JSON typed from the media type's schema.
 */
export type RawMediaKind = 'binary' | 'text' | 'json'

/**
 * How the client sends one of an action's request media types: a JSON:API `document` (the
 * action's usual document input), a `multipart` `FormData`, a `form` of URL-encoded fields, or a
 * {@link RawMediaKind}.
 */
export type InputMediaKind = RawMediaKind | 'document' | 'form' | 'multipart'

/** A media type an action answers with besides JSON:API, and how its body is read. */
export interface RawOutputMedia {
  mediaType: string
  kind: RawMediaKind
}

/** A media type an action accepts as its request body, and how the client sends it. */
export interface InputMedia {
  mediaType: string
  kind: InputMediaKind
}

/**
 * A `202 Accepted` an operation declares: the server may accept the write for later and answer
 * with a job document to poll at its `Content-Location`. `jobType` is the job's JSON:API type, a
 * registered type when the descriptor has an entry for it.
 */
export interface AcceptedDescriptor {
  jobType: string
  /** The top-level `meta` the job document declares. Absent when it declares none. */
  meta?: DocumentMetaDescriptor
}

/**
 * A custom action declared on a type (`#[AsJsonApiAction]`). The runtime reaches it via
 * `client.<type>.actions.<name>(...)` (collection scope) or
 * `client.<type>.id(id).actions.<name>(...)` (resource scope); `input`/`output` drive how the body
 * is sent and the response shaped (see docs/writes.md).
 */
export interface ActionDescriptor {
  scope: ActionScope
  /** The action path template (e.g. `/albums/{id}/-actions/reissue`). */
  path: string
  /**
   * The HTTP method the action is invoked over, upper-case (e.g. `PATCH`). Absent means `POST`
   * (the default) — so an action declaring a single non-POST method (`#[AsJsonApiAction(methods:
   * ['PATCH'])]`) stays reachable rather than being silently dropped.
   */
  method?: string
  input: ActionInput
  output: ActionOutput
  /**
   * The JSON:API type of a `document`-input action's body — lets the client accept FLAT input
   * (like `create`) and build the envelope + remap `422` pointers, rather than the caller
   * hand-building `{ data: { type, attributes } }`. Absent for `none`/`raw` inputs, or a bespoke
   * command document whose type isn't a registered resource (then the raw envelope is passed
   * through).
   */
  inputType?: string
  /**
   * The JSON:API type of a `document`-output action's primary resource — the client materialises
   * the response into that type's resource view (matching the read path), so the typed result is
   * `result.title`, not `result.data.attributes.title`. Absent for `meta`/`none` outputs.
   */
  outputType?: string
  /** Whether a `document`-output action returns a single resource (`one`) or a collection (`many`). */
  outputCardinality?: Cardinality
  /**
   * `true` when the action takes `relatedQuery` for the resource it answers with, keyed by the
   * relations of its {@link outputType}'s {@link ResourceDescriptor.relatedQuery}.
   */
  relatedQuery?: boolean
  /**
   * The relation paths the action takes in `include`, rooted at its {@link outputType}. Absent
   * when it documents no `include`.
   */
  includable?: readonly string[]
  /** `true` when the action takes `fields[<type>]` sparse fieldsets for the document it answers with. */
  sparseFieldsets?: boolean
  /**
   * The `withCount` the action takes for the resources it answers with (the Countable profile):
   * its {@link outputType}'s countable relations. Absent when it documents no `withCount`.
   */
  countable?: CountableDescriptor
  /**
   * The declared request media type for a `raw`-input action (e.g. `application/octet-stream`),
   * sent verbatim as the `Content-Type` so the server accepts the non-JSON:API body. Absent for
   * `document` (the JSON:API media type) and `none` (no body) inputs.
   */
  contentType?: string
  /**
   * The media types the action can answer with besides JSON:API (generator contract 10), in the
   * document's order. The caller picks one with the `accept` option; without it the client asks
   * for JSON:API when {@link output} is a document or meta, else for the first of these. Absent
   * when the action answers only in JSON:API.
   */
  rawOutput?: readonly RawOutputMedia[]
  /**
   * The media types the action's request body may use, in the document's order, when it lists
   * more than one. The caller picks one with the `contentType` option; without it the client
   * sends JSON:API when listed, else the first of these. Absent for a single media type, which
   * {@link input} and {@link contentType} already describe.
   */
  inputMedia?: readonly InputMedia[]
  /**
   * Whether the action leaves the server's state unchanged, as its operation's `x-safety`
   * declares (generator contract 15). Absent when the server doesn't say.
   */
  readOnly?: boolean
  /** Whether the action may destroy data, as its `x-safety` declares. Absent when not declared. */
  destructive?: boolean
  /**
   * Whether sending the action twice has the same effect as sending it once, as its `x-safety`
   * declares. Absent when the server doesn't say.
   */
  idempotent?: boolean
  /**
   * The OAuth scopes the action needs, read from its operation's `security` (generator contract
   * 16). Absent when it needs none.
   */
  scopes?: readonly string[]
  /**
   * Present when the action answers with a URL in a location document (generator contract 17).
   * With {@link output} `location` that is all it answers with; with `document` or `meta` it
   * answers with either, and the client tells them apart by the document's shape. Absent for an
   * action that answers with a bare `303`, which the transport follows as before.
   */
  location?: ActionLocationDescriptor
  /**
   * The keys a collection action accepts in `filter[...]`, the same filters its type's collection
   * read takes or a subset of them. The client sends them as the read does. Absent when the action
   * takes no filters.
   */
  filterable?: readonly string[]
  /** The keys of {@link filterable} that take a list, sent as the read sends them. */
  listFilters?: readonly string[]
  /** The filter families the action takes, as its type's collection read does. */
  filterFamilies?: readonly FilterFamilyDescriptor[]
  /**
   * Present when the action may answer `202 Accepted` with a job to poll. Absent when it always
   * answers synchronously.
   */
  accepted?: AcceptedDescriptor
  /**
   * The top-level `meta` each success status's document declares, keyed by status (`200`, `201`).
   * Every status answering with a JSON:API document is listed, `null` for one that declares
   * nothing. Absent when none declares any.
   */
  documentMeta?: Readonly<Record<string, DocumentMetaDescriptor | null>>
  /**
   * `true` for a `document` output whose `200` answers with a meta-only document while another
   * status answers with a resource, such as a `201` with the resource the action created. The
   * result is then that `200`'s `meta` or the resource. Absent otherwise.
   */
  metaResult?: boolean
  /**
   * The top-level `meta` the action's request document takes, read from the document the server
   * marks `x-request-meta`. An action with input `none` sends a meta-only document carrying it.
   * Absent when the action declares none.
   */
  requestMeta?: DocumentMetaDescriptor
}

/**
 * The `withCount` capability of a type's read endpoints (the Countable profile, core ADR
 * 0101). `tokens` are the count tokens a `withCount` query may carry (`_self_` counts the
 * collection itself; a relation name counts that relation per item); `profile` is the URI a
 * client must negotiate (in `Accept`) before the server honours `withCount` — else it is
 * rejected (400) under strict query-param validation. Absent when no read endpoint of the
 * type advertises `withCount`.
 */
export interface CountableDescriptor {
  tokens: readonly string[]
  profile: string
}

/** An operation answering with one resource that may take `withCount`. */
export type ResourceCountOperation = 'fetchOne' | 'create' | 'update'

/**
 * An operation of a type that takes `relatedQuery` for the resources it answers with: the
 * collection read, the single-resource read, the create or the update.
 */
export type RelatedQueryOperation = 'fetchMany' | 'fetchOne' | 'create' | 'update'

/**
 * The `relatedQuery` parameter for the resources of a type (the Relationship Queries profile): a
 * `filter` and `sort` per relation, applied to that relationship's members. `relations` names the
 * relations it addresses, `operations` names the type's own operations that take it, and
 * `profile` is the URI a client negotiates in `Accept` before the server honours it, read from the
 * parameter's `x-profile`. A related read or an action answering with resources of the type takes
 * the same parameter when its {@link RelationDescriptor.relatedQuery} or
 * {@link ActionDescriptor.relatedQuery} is `true`.
 */
export interface RelatedQueryDescriptor {
  operations: readonly RelatedQueryOperation[]
  profile: string
  /**
   * The relations an entry may be keyed by: the type's monomorphic relations a response renders.
   * Absent in a descriptor that doesn't record them, which then takes any such relation.
   */
  relations?: readonly string[]
}

/**
 * A family of sort keys matched by prefix: any key of the form `<prefix>.<suffix>`, ascending or
 * with a leading `-`, whose suffix matches `suffixPattern` (a regular expression source, unanchored
 * and without delimiters). The server accepts such keys although it can't list them.
 */
export interface SortFamilyDescriptor {
  prefix: string
  suffixPattern: string
}

/**
 * A family of filter keys matched by prefix: any `filter[<prefix>.<suffix>]` whose suffix matches
 * `suffixPattern` (a regular expression source, unanchored and without delimiters). `list` is
 * `true` when its filters take a list, sent as `filter[<prefix>.<suffix>][]` once per member.
 */
export interface FilterFamilyDescriptor {
  prefix: string
  suffixPattern: string
  list?: boolean
}

export interface ResourceDescriptor {
  /** Attribute name -> wire format hint (drives optional value coercion). */
  attributes: Readonly<Record<string, string>>
  relations: Readonly<Record<string, RelationDescriptor>>
  /** Per-operation path templates, e.g. `{ fetchOne: '/albums/{id}' }`. */
  paths: Readonly<Record<string, string>>
  paginator: PaginatorDescriptor
  /**
   * The `page` asking for the largest page the collection serves, such as `{ size: 50 }`: what a
   * read of every page sends to make the fewest requests. For a menu it is the default strategy's,
   * with its `kind`. Absent when the document states no largest size.
   */
  largestPage?: LargestPage
  clientId: ClientIdPolicy
  /**
   * The attributes a read renders that a create can't supply (the server sets them: read-only on
   * create, or absent from the create document). Absent when every read attribute is creatable, or
   * for a type with no create.
   */
  serverOnly?: readonly string[]
  /** The attributes whose read value may be `null`. Absent when none may be. */
  nullable?: readonly string[]
  /**
   * `true` for a singleton type, which serves each caller one resource at a path with no `{id}`
   * (`/inbox`). Its {@link paths} are those of the single read, the update, and the related and
   * relationship reads, with no collection, create or delete. Absent for any other type.
   */
  singleton?: boolean
  /**
   * The `withCount` count tokens + negotiation profile for this type's read endpoints.
   * Absent when no read endpoint advertises `withCount`.
   */
  countable?: CountableDescriptor
  /**
   * The `withCount` of the operations that answer with one resource, keyed `fetchOne`, `create`
   * or `update`: the relations each can count and the profile it negotiates. An operation that
   * documents no `withCount` has no entry, and the map is absent when none does.
   */
  resourceCountable?: Readonly<Partial<Record<ResourceCountOperation, CountableDescriptor>>>
  /**
   * The `relatedQuery` an operation answering with resources of this type takes, the operations
   * of this type that take it, and the profile it needs. Absent when no operation documents it.
   */
  relatedQuery?: RelatedQueryDescriptor
  /**
   * The relation paths the read endpoints accept in `include` — the exact enum the OpenAPI
   * document advertises, including nested dotted paths (`tracks.album`). Drives `include`
   * narrowing. Absent when the type advertises no includable relations (so `include` is then
   * a compile error, matching the server's `400 INCLUSION_NOT_ALLOWED`).
   */
  includable?: readonly string[]
  /**
   * The types this type's compound documents can carry in `included`: the types its
   * {@link includable} paths reach, read from the document's typed `included`. Absent when nothing
   * is includable, or the document types `included` only as `{type, id}`.
   */
  included?: readonly string[]
  /**
   * The attributes whose single keys a sparse fieldset may select, under the Nested Fieldsets
   * profile: attribute name -> the pattern a key must match (a regular expression source,
   * unanchored and without delimiters), `\*` for a list whose items take keys. Each adds
   * `<attribute>.${string}` to the members `fields` takes for this type. Absent when no attribute
   * declares a nested fieldset.
   */
  nestedFieldsets?: Readonly<Record<string, string>>
  /**
   * The paths into nested objects a sparse fieldset may select of the attributes in
   * {@link nestedFieldsets}: attribute name -> one entry per path, each the pattern of every key
   * along it after the attribute's own, such as `['geo', '(?:lat|lng)']` for `location.geo.lat`,
   * or `['\\*', '(?:sku|qty)']` for `lines.*.sku`, where `\*` stands for every item of a list.
   * A key that is a plain name is escaped the way the server escapes it. Absent when no nested fieldset
   * key holds an object or a list whose own keys may be selected.
   */
  nestedFieldsetPaths?: Readonly<Record<string, readonly (readonly string[])[]>>
  /**
   * The sort tokens the COLLECTION read accepts in `sort` — signed field names (`title`,
   * `-title`). Drives `sort` narrowing. Absent when the collection advertises no sorting (so
   * `sort` is then a compile error, matching the server's `400 SORTING_UNSUPPORTED`).
   */
  sortable?: readonly string[]
  /**
   * The sort families the COLLECTION read accepts beside {@link sortable}: keys matched by
   * prefix, such as `meta.<name>`. Each adds `<prefix>.${string}` and `-<prefix>.${string}` to the
   * `sort` type. Absent when the collection declares none.
   */
  sortFamilies?: readonly SortFamilyDescriptor[]
  /**
   * The filter keys the COLLECTION read accepts in `filter[...]`. Drives `filter` key narrowing
   * (values stay `unknown` — value shapes/operators vary per filter, out of scope for v0.1).
   * Absent when the collection advertises no filters (so any `filter` is then a compile error,
   * matching the server's `400 FILTERING_UNRECOGNIZED`).
   */
  filterable?: readonly string[]
  /**
   * The keys of {@link filterable} whose filter takes a list. Each is typed `readonly string[]` and
   * sent as `filter[<key>][]` once per member, so a member may contain a comma. Absent when no
   * filter takes a list.
   */
  listFilters?: readonly string[]
  /**
   * The filter families the COLLECTION read accepts beside {@link filterable}: keys matched by
   * prefix, such as `value.<name>`. Each adds `<prefix>.${string}` to the `filter` type. Absent
   * when the collection declares none.
   */
  filterFamilies?: readonly FilterFamilyDescriptor[]
  /** Custom actions declared on this type, keyed by action name. Absent/empty when none. */
  actions?: Readonly<Record<string, ActionDescriptor>>
  /**
   * The OAuth scopes each of the type's operations needs, read from the operation's `security`
   * (generator contract 16). Keyed like {@link ResourceExamples.operations}: `fetchCollection`,
   * `fetchOne`, `create`, `update`, `delete`, and per relation `fetchRelated.<relation>`,
   * `fetchRelationship.<relation>`, `updateRelationship.<relation>`,
   * `addRelationship.<relation>` and `removeRelationship.<relation>`. An operation that needs
   * no scope has no entry, and the map is absent when none does. An action's scopes are on its
   * {@link ActionDescriptor.scopes}.
   */
  scopes?: Readonly<Record<string, readonly string[]>>
  /**
   * The writes that may answer `202 Accepted` with a job to poll, keyed `create` or `update`. A
   * delete never does. Absent when every write answers synchronously; an action's is on its
   * {@link ActionDescriptor.accepted}.
   */
  accepted?: Readonly<Partial<Record<AcceptedOperation, AcceptedDescriptor>>>
  /**
   * The top-level `meta` each of the type's operations declares, keyed `fetchMany`, `fetchOne`,
   * `create`, `update` or `delete`. A delete's applies to its meta-only `200`. An operation that
   * declares none has no entry, and the map is absent when none does. A relation's related read
   * has its own on {@link RelationDescriptor.documentMeta}, an action's on
   * {@link ActionDescriptor.documentMeta}.
   */
  documentMeta?: Readonly<Partial<Record<DocumentMetaOperation, DocumentMetaDescriptor>>>
  /**
   * The top-level `meta` each of the type's writes takes, keyed `create`, `update` or `delete`,
   * read from the request document the server marks `x-request-meta`. A delete declaring it takes
   * a meta-only request document. A write that declares none has no entry, and the map is absent
   * when none does.
   */
  requestMeta?: Readonly<Partial<Record<RequestMetaOperation, DocumentMetaDescriptor>>>
  /**
   * The top-level `meta` each of the type's operations takes inside an atomic batch, keyed like
   * {@link requestMeta}, read from the atomic operation kinds the type has of its own.
   */
  atomicRequestMeta?: Readonly<Partial<Record<RequestMetaOperation, DocumentMetaDescriptor>>>
  /**
   * The operations the type has that an atomic batch can't carry, because the server leaves the
   * type out of that operation's atomic kinds. Absent when a batch may carry every one of them.
   */
  atomicExcluded?: readonly AtomicOperationName[]
  /** The `meta` of the type's resource objects, as a read renders it and a write sends it. */
  resourceMeta?: ResourceMetaDescriptor
}

/**
 * An operation inside an atomic batch, by the name of the standalone operation it stands for:
 * `create` is an `add` of a resource, `delete` a `remove`, and the relationship ones the `add`,
 * `update` and `remove` of a relationship.
 */
export type AtomicOperationName =
  | 'create'
  | 'update'
  | 'delete'
  | 'addRelationship'
  | 'updateRelationship'
  | 'removeRelationship'

/** A write that can answer `202 Accepted`. */
export type AcceptedOperation = 'create' | 'update'

export type ApiDescriptor = Readonly<Record<string, ResourceDescriptor>>

/**
 * Whether a relation is polymorphic: flagged {@link RelationDescriptor.polymorphic}, or, when the
 * flag is absent, listing more than one related type.
 */
export function isPolymorphic(
  relation: Pick<RelationDescriptor, 'polymorphic' | 'types'>,
): boolean {
  return relation.polymorphic ?? relation.types.length > 1
}

/**
 * The server-level Atomic Operations capability: the single `/operations`
 * endpoint, detected when its requestBody uses the atomic ext media type. `null` when the
 * server exposes no atomic endpoint. Carried alongside the per-type descriptor (not inside
 * it — atomic is server-level, not per-type) so the runtime `client.atomic` builder can
 * reach the path.
 */
export interface AtomicDescriptor {
  path: string
  /** The OAuth scopes the endpoint itself needs (generator contract 16). Absent when none. */
  scopes?: readonly string[]
}

/** Example bodies keyed by the media type they are declared for, such as `application/vnd.api+json`. */
export type MediaExamples = Readonly<Record<string, unknown>>

/**
 * The worked examples one operation declares (generator contract 12): its request body, and its
 * success responses keyed by status code. Each body is the whole wire document, not the flat input
 * or materialised result the client works with. A part the document gives no example for is absent.
 */
export interface OperationExamples {
  request?: MediaExamples
  responses?: Readonly<Record<string, MediaExamples>>
}

/**
 * The examples of one type's operations. `operations` is keyed by the operation's name in core's
 * terms, its `operationId` without the type: `fetchCollection`, `fetchOne`, `create`, `update`,
 * `delete`, and per relation `fetchRelated.<relation>`, `fetchRelationship.<relation>`,
 * `updateRelationship.<relation>`, `addRelationship.<relation>` and
 * `removeRelationship.<relation>`. `actions` is keyed by action name, as
 * {@link ResourceDescriptor.actions} is.
 */
export interface ResourceExamples {
  operations?: Readonly<Record<string, OperationExamples>>
  actions?: Readonly<Record<string, OperationExamples>>
}

/** The operation examples of every type that has one, keyed by wire type. */
export type ApiExamples = Readonly<Record<string, ResourceExamples>>
