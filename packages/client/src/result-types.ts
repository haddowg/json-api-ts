/**
 * The client TYPE layer (Build 3): the static types a materialised read resolves to,
 * driven by the generated descriptor `D` (cardinality/related-type/pivot) and the
 * generated `Attributes` map `A` (the precise per-type attribute interfaces). The
 * runtime that produces these values lives in materialise.ts; this file is the
 * compile-time projection of that runtime onto descriptor + attribute types.
 *
 * Naming mirrors the runtime `$`-accessors: the data is
 * flattened as own enumerable props (`type`, `id`, attributes, relations) and the
 * envelope rides non-enumerable `$`-accessors.
 */
import type { Accepted, PollOptions } from './accepted'
import type {
  AtomicCreateHandle,
  AtomicDeleteHandle,
  AtomicRelationshipHandle,
  AtomicHandle,
  AtomicRecorder,
  AtomicResult,
  AtomicResults,
  AtomicUpdateHandle,
} from './atomic'
import type {
  AcceptedOperation,
  ActionDescriptor,
  ApiDescriptor,
  DocumentMetaOperation,
  InputMedia,
  RelationMutations,
  RequestMetaOperation,
  RawOutputMedia,
  RelatedQueryOperation,
  ResourceCountOperation,
} from './descriptor'
import type { NestedFieldset } from './nested-fieldset'
import type { ActionLocation } from './location'
import type {
  ArrayEnvelope,
  DocumentEnvelope,
  Edge,
  NavigateOptions,
  PendingCreate,
  PendingMember,
  RelationArrayEnvelope,
  RelationView,
  ResourceLinks,
} from './materialise'
import type { ExactPageParams, Page, PageOf, PageParams } from './pagination'
import type { LocalIdentifier, ResourceIdentifier } from './types'

/**
 * An augmented array (docs/materialisation.md "Augmented arrays"):
 * a real, read-only `T[]` carrying the non-enumerable relationship-level envelope
 * (`$page`/`$links`/`$meta`) plus link-driven `$next()`/`$prev()` navigation. The same
 * model backs top-level collections, related-endpoint collections, and hydrated/linkage
 * to-many relationship values ("one model, three surfaces"). `P` types `$page` by the strategy
 * that answered (see {@link PageOf}); following a link keeps it. `M` types `$meta`, the top-level
 * `meta` of a collection or related read whose document declares it (see {@link DocumentMeta}).
 */
export type Collection<T, P = Page, M = Record<string, unknown> | undefined> = ReadonlyArray<T> &
  Omit<ArrayEnvelope, '$page' | '$next' | '$prev' | '$meta'> & {
    readonly $page: P
    readonly $meta: M
    $next(options?: NavigateOptions): Promise<Collection<T, P, M> | undefined>
    $prev(options?: NavigateOptions): Promise<Collection<T, P, M> | undefined>
    /**
     * The creates a cache layer (an optimistic draft in `@haddowg/json-api-query`) placed in this
     * list but couldn't show as members yet, each with the input it was created from, its id, and
     * where in the list it belongs. Empty when there are none. Declared optional so a hand-built
     * collection needn't carry it; a materialised one always does.
     */
    $pending?(): readonly PendingCreate<Readonly<Record<string, unknown>>, MemberTypeOf<T>>[]
  }

/** The `type` of a collection's members, or `string` where they don't say. */
export type MemberTypeOf<T> = T extends { readonly type: infer X extends string } ? X : string

/**
 * A to-many relationship value: a {@link Collection} that also carries `$count`, the
 * relationship's `meta.total` when the read counted it.
 */
export type RelationCollection<T, P = Page> = [T] extends [infer Member]
  ? // Built inline, not as `Collection<…>`, so an editor shows the members' fields.
    ReadonlyArray<Member> & ListMethods<P, MemberTypeOf<Member>>
  : never

/** The `$`-accessors of a to-many relationship value, beside its members. */
export interface ListMethods<P = Page, TType extends string = string>
  extends Omit<ArrayEnvelope, '$page' | '$next' | '$prev'>, RelationArrayEnvelope {
  readonly $page: P
  $next(options?: NavigateOptions): Promise<this | undefined>
  $prev(options?: NavigateOptions): Promise<this | undefined>
  /**
   * The creates a cache layer (an optimistic draft in `@haddowg/json-api-query`) placed in this
   * list but couldn't show as members yet. Empty when there are none.
   */
  $pending?(): readonly PendingCreate<Readonly<Record<string, unknown>>, TType>[]
}

/**
 * The edge-local accessors carried by a materialised related VALUE (a per-edge view):
 * `$edge` (this membership's edge meta/links) and `$pivot` (typed sugar over
 * `$edge.meta.pivot`). `$pivot` is graceful: present iff the endpoint rendered
 * `meta.pivot` (relationship/related endpoints), `undefined` otherwise. `Meta` types
 * `$edge.meta` where the linkage renders the relation's declared identifier meta. `Rendered` is
 * `true` for a member of a linkage that renders `meta.pivot` on every member, whose `$edge`,
 * `$edge.meta` and `$pivot` are then always present, and `'meta'` for one that renders `meta` on
 * every member, whose `$edge` and `$edge.meta` are then present on a member the server rendered.
 *
 * `Pending` is the pivot and edge meta a pending optimistic member carries, when they differ from
 * a confirmed one's: such a member holds only the pivot values its write sent, so every field the
 * write pivot doesn't require is optional. The type is then a union on `$optimistic`, and checking that it
 * isn't `'pending'` gives the confirmed member's types.
 */
export type EdgeMembers<
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Pending extends PendingEdge = never,
> = [Pending] extends [never]
  ? EdgeAccessors<Pivot, Meta, Rendered, 'pending' | undefined>
  :
      | EdgeAccessors<Pivot, Meta, Rendered, undefined>
      | EdgeAccessors<Pending['pivot'], Pending['meta'], Rendered, 'pending'>

/**
 * Which of a linkage member's edge accessors every response renders: `true` for `$edge`,
 * `$edge.meta` and `$pivot`, `'meta'` for `$edge` and `$edge.meta`, `false` for none of them.
 */
export type EdgeRendering = boolean | 'meta'

/** The pivot and edge meta of a pending optimistic member, as {@link EdgeMembers} takes them. */
export interface PendingEdge {
  readonly pivot: unknown
  readonly meta: Record<string, unknown>
}

/** The accessors {@link EdgeMembers} describes, for one value of `$optimistic`. */
type EdgeAccessors<
  Pivot,
  Meta extends Record<string, unknown>,
  Rendered extends EdgeRendering,
  Optimistic extends 'pending' | undefined,
> = [Optimistic] extends ['pending']
  ? PendingEdgeMethods<Pivot, Meta, Rendered>
  : EdgeMethods<Pivot, Meta, Rendered, Optimistic>

/** The `$`-accessors of one membership of a relation: its edge meta and links, and its pivot. */
export interface EdgeMethods<
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Optimistic extends 'pending' | undefined = 'pending' | undefined,
> {
  readonly $edge: Rendered extends true | 'meta'
    ? Edge<Meta> & { readonly meta: Meta }
    : Edge<Meta> | undefined
  readonly $pivot: Rendered extends true ? Pivot : Pivot | undefined
  /**
   * `'pending'` while a cache layer (an optimistic draft in `@haddowg/json-api-query`) holds an
   * unconfirmed change to this member, else `undefined`.
   */
  readonly $optimistic?: Optimistic
}

/**
 * The {@link EdgeMethods} of a member a pending write holds, with only the pivot that write sent.
 * It carries no meta the server adds, so only a rendered pivot makes `$edge` present.
 */
export interface PendingEdgeMethods<
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
> {
  readonly $edge: Rendered extends true
    ? Edge<Meta> & { readonly meta: Meta }
    : Edge<Meta> | undefined
  readonly $pivot: Rendered extends true ? Pivot : Pivot | undefined
  /** `'pending'`: a cache layer holds an unconfirmed change to this member. */
  readonly $optimistic: 'pending'
}

/**
 * The resource-level `$`-accessors on a materialised resource object. `Links` types `$links`: the
 * type's generated links interface when its resources declare links, else the loose
 * {@link ResourceLinks}. `Meta` types `$meta`, the resource object's own `meta`: the members its
 * type declares, else the loose record.
 */
export interface ResourceAccessors<
  Links = ResourceLinks,
  Meta = Record<string, unknown> | undefined,
> {
  readonly $meta: Meta
  readonly $links: Links | undefined
  /** The `self` link's href, whether the wire carried a bare URL or a link object. */
  readonly $self: string | undefined
  readonly $document: DocumentEnvelope
  readonly $raw: Record<string, unknown>
  /**
   * The keys the request's sparse fieldset selected of each attribute it narrowed, under the Nested
   * Fieldsets profile. Empty when the request narrowed no attribute of this type.
   */
  readonly $nestedFieldset: NestedFieldset
  $rel(name: string): RelationView | undefined
  /**
   * `'pending'` while a cache layer (an optimistic draft in `@haddowg/json-api-query`) holds an
   * unconfirmed change to this resource: an attribute it predicted, or a change to one of its
   * relations. `undefined` otherwise.
   */
  readonly $optimistic?: 'pending' | undefined
  /**
   * The members a cache layer predicted for relation `name` but couldn't show yet, because no
   * cached copy of them fits the slot. Each is the member's identifier, carrying under `member`
   * what the write supplied of it when that was more than an identifier. Empty when there are none.
   */
  $pending(name: string): readonly PendingMember[]
}

/** Every wire type declared by the descriptor `D`. */
export type TypeName<D extends ApiDescriptor> = Extract<keyof D, string>

/** The relation names declared on type `T` of descriptor `D`. */
export type RelationName<D extends ApiDescriptor, T extends TypeName<D>> = Extract<
  keyof D[T]['relations'],
  string
>

/** The relations of type `T` a response never renders (the descriptor's `writeOnly: true`). */
type WriteOnlyRelationName<D extends ApiDescriptor, T extends TypeName<D>> = {
  [R in RelationName<D, T>]: D[T]['relations'][R] extends { writeOnly: true } ? R : never
}[RelationName<D, T>]

/** The relations of type `T` a response can render: every relation but the write-only ones. */
export type ReadableRelationName<D extends ApiDescriptor, T extends TypeName<D>> = Exclude<
  RelationName<D, T>,
  WriteOnlyRelationName<D, T>
>

/** The attribute object for type `T`, from the generated attributes map `A` (falls back to `{}`). */
type AttributesOf<A, T> = T extends keyof A ? A[T] : Record<string, never>

/** The read attributes of type `T` from the read-types map `A` (the generated `Attributes`). */
export type ReadAttributesOf<A, T> = AttributesOf<A, T>

/**
 * The read-types map a client threads to its results: the attribute map `A`, carrying the
 * per-type declared links map `L` so every type that takes `A` reaches them without another
 * parameter. An empty `L` leaves `A` as it is. The key is a string a wire type can't be, since `$`
 * is not allowed in a JSON:API member name. A symbol key would leave a consumer's declaration
 * emit unable to name the bound query API's type.
 */
export type WithLinks<A, L> = [keyof L] extends [never] ? A : A & { readonly $declaredLinks: L }

/** The links of type `T`: its declared links interface from `A`, or the loose {@link ResourceLinks}. */
type LinksOf<A, T> = A extends { readonly $declaredLinks: infer L }
  ? T extends keyof L
    ? L[T]
    : ResourceLinks
  : ResourceLinks

/**
 * A sparse-fieldset selection map: wire type -> the member names (`fields[type]`) a read
 * requested for that type. Threaded through {@link ResourceObjectView} so an unrequested
 * attribute/relation is statically ABSENT, matching the runtime (the server only emits the
 * requested members). The default `unknown` means "no fieldset narrowing" — every member is
 * present, as it was before.
 */
export type FieldSelectionMap = Readonly<Record<string, readonly string[]>>

/**
 * The selected member names for type `T` from a fieldset map `F`, or the {@link AllFields}
 * sentinel when `F` declares no entry for `T` (so that type's members are all present). The
 * `unknown` map (no `fields` query at all) also resolves to {@link AllFields}. A member of `F`
 * keyed `T` whose value is `readonly string[]` selects exactly those names.
 */
type AllFields = { readonly __allFields: unique symbol }

/** Resolve the selected member-name union for type `T` from fieldset map `F` (or {@link AllFields}). */
type SelectedFields<F, T extends string> = F extends FieldSelectionMap
  ? T extends keyof F
    ? F[T][number]
    : AllFields
  : AllFields

/**
 * Pick only the members of `Obj` selected by `Sel` (a member-name union, or {@link AllFields}
 * to keep them all). When narrowing, a key absent from `Sel` is dropped, so the resulting
 * object's keys are exactly the requested members — the static mirror of a sparse fieldset.
 */
type PickSelected<Obj, Sel> = [Sel] extends [AllFields] ? Obj : Pick<Obj, Extract<keyof Obj, Sel>>

/** The attribute a nested fieldset member names: `values` for `values.cap`. */
type NestedFieldsetAttribute<Sel> = Sel extends `${infer Attribute}.${string}` ? Attribute : never

/** The paths of attribute `Attr` the nested fieldset members in `Sel` select: everything after the first dot. */
type SelectedKeysOf<Sel, Attr extends string> = Sel extends `${Attr}.${infer Key}` ? Key : never

/** The first key of each path in `K`: `geo` for `geo.lat`, `*` for `*.sku`. */
type PathHead<K extends string> = K extends `${infer Head}.${string}` ? Head : K

/** What the paths in `K` select inside key `Head`: `lat` for `geo.lat`. */
type PathTail<K extends string, Head extends string> = K extends `${Head}.${infer Tail}`
  ? Tail
  : never

/** Whether `T` is a union of more than one member. */
type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never

/** The keys of `V` whose value is one string literal, such as a union variant's discriminator. */
type LiteralStringKey<V> = {
  [P in keyof V]-?: V[P] extends string ? (string extends V[P] ? never : P) : never
}[keyof V]

/**
 * The key every member of the union `U` holds as one string literal, which names its variant, or
 * `never` when `U` is not a union.
 */
type DiscriminatorKey<U> =
  true extends IsUnion<U>
    ? Exclude<keyof U, U extends unknown ? Exclude<keyof U, LiteralStringKey<U>> : never>
    : never

/** One object type for an intersection, each key keeping whether it is optional. */
type Flatten<T> = { [P in keyof T]: T[P] }

/**
 * An attribute value narrowed to the paths `K`, each key optional, since a value without a selected
 * key leaves it out. A path into a nested object (`geo.lat`) narrows that object the same way,
 * unless `K` also lists its key whole. A list narrowed through `*` (`*.sku`) keeps every item, each
 * narrowed to the rest of the path, unless `K` also lists `*` whole. A value that is one of several
 * variants, as an attribute, a nested key or a list's item, narrows each variant on its own and
 * keeps the key naming it. `null` stays as it is, and a key type the client can't list keeps every
 * key.
 */
type KeySelected<V, K extends string> = KeySelectedAs<
  V,
  K,
  DiscriminatorKey<Exclude<V, null | undefined | readonly unknown[]>>
>

/** {@link KeySelected}, given the key `D` naming the variant of a union value. */
type KeySelectedAs<V, K extends string, D> = V extends readonly (infer Item)[]
  ? string extends K
    ? Partial<Item>[]
    : '*' extends K
      ? V
      : KeySelected<Item, PathTail<K, '*'>>[]
  : V extends object
    ? string extends K
      ? Partial<V>
      : [D] extends [never]
        ? NarrowedObject<V, K>
        : Flatten<NarrowedObject<V, K> & Pick<V, Extract<D, keyof V>>>
    : V

/** The keys of the object `V` the paths `K` select, each optional and narrowed in turn. */
type NarrowedObject<V, K extends string> = {
  [P in Extract<PathHead<K>, keyof V>]?: P extends K ? V[P] : KeySelected<V[P], PathTail<K, P>>
}

/**
 * {@link PickSelected} for attributes: an attribute the selection names only through nested fieldset members
 * (`values.cap`) is present and narrowed to those keys, while one it lists whole stays whole.
 */
type PickSelectedAttributes<Obj, Sel> = [Sel] extends [AllFields]
  ? Obj
  : Pick<Obj, Extract<keyof Obj, Sel>> & {
      [K in keyof Obj as K extends Exclude<NestedFieldsetAttribute<Sel>, Sel>
        ? K
        : never]: KeySelected<Obj[K], SelectedKeysOf<Sel, K & string>>
    }

/**
 * The related wire type(s) of relation `R` on type `T`. A union when polymorphic; the
 * member is narrowed to types that actually exist in the descriptor so the hydrated
 * shape composes.
 */
type RelatedType<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = Extract<D[T]['relations'][R]['types'][number], TypeName<D>>

/** True when relation `R` of type `T` is to-many. */
type IsMany<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R]['cardinality'] extends 'many' ? true : false

/**
 * The paginator relation `R`'s related/relationship endpoints use: the relation's own when it
 * diverges (D6a), else its first related type's collection paginator (as the runtime resolves).
 */
export type RelationPaginator<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { paginator: infer P }
  ? P
  : D[T]['relations'][R]['types'][0] extends infer First extends TypeName<D>
    ? D[First]['paginator']
    : 'none'

/** The `$page` of relation `R`'s to-many value read with page argument `Q` (none = the default). */
type RelationPage<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Q = undefined,
> = PageOf<RelationPaginator<D, T, R>, Q>

/**
 * The bare resource-identifier shape a non-included (but linked) relation takes,
 * carrying the per-edge `$edge`/`$pivot` accessors the runtime attaches to every
 * materialised related value. `Rendered` marks them always present, as {@link EdgeMembers} says.
 */
export type IdentifierMember<
  TType extends string,
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Pending extends PendingEdge = never,
> = [EdgeMembers<Pivot, Meta, Rendered, Pending>] extends [infer EdgeM]
  ? // Built inline, not through an alias, so an editor shows the identifier and not this name.
    ResourceIdentifier<TType> & EdgeM
  : never

/**
 * A hydrated related resource: a per-edge VIEW — the full `ResourceObjectView` of the
 * related node plus this membership's `$edge`/`$pivot`. `Inc` holds the rest of the read's
 * include paths below this relation (`album` for `tracks.album`), which hydrate its own
 * relations in turn; the others stay identifiers. The fieldset map `F`
 * threads through so a sparse fieldset on the included type narrows its attributes/relations.
 * `Pivot` types the per-edge `$pivot` (a `belongsToMany` relation's `meta.pivot`), and `Meta` the
 * per-edge `$edge.meta`. `Rendered` marks them always present, as {@link EdgeMembers} says.
 */
export type HydratedMember<
  D extends ApiDescriptor,
  A,
  TType extends TypeName<D>,
  F = unknown,
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Pending extends PendingEdge = never,
  Inc = never,
> = TType extends unknown
  ? Flat<ResourceFields<D, A, TType, Inc, F>> &
      ResourceMethods<D, A, TType> &
      EdgeMembers<Pivot, Meta, Rendered, Pending>
  : never

/** A hydrated related value distributes over a polymorphic union of related types. */
type Hydrated<
  D extends ApiDescriptor,
  A,
  TType extends TypeName<D>,
  F = unknown,
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Pending extends PendingEdge = never,
  Inc = never,
> =
  TType extends TypeName<D>
    ? HydratedMember<D, A, TType, F, Pivot, Meta, Rendered, Pending, Inc>
    : never

/** The relation an include path starts with: `tracks` for `tracks.album`. */
type IncludeHead<P> = P extends `${infer Head}.${string}` ? Head : P

/** The include paths below relation `R`, with its name taken off: `album` for `tracks.album`. */
type IncludeTail<P, R extends string> = P extends `${R}.${infer Rest}` ? Rest : never

/**
 * The pivot interface the read-types map `A` names for relation `R` of `T` on side `Side`
 * (`read`, `pending` or `write`), under its `$declaredPivots` key, else `Fallback`. A generated
 * client names each one, so an editor shows `PlaylistsOrderedTracksPivot` instead of its fields.
 */
type NamedPivot<A, T, R, Side extends 'read' | 'pending' | 'write', Fallback> = A extends {
  readonly $declaredPivots: infer Pivots
}
  ? T extends keyof Pivots
    ? R extends keyof Pivots[T]
      ? Pivots[T][R] extends { readonly [K in Side]: infer Named }
        ? Named
        : Fallback
      : Fallback
    : Fallback
  : Fallback

/** The pivot a response renders on each member of relation `R`, by its generated name where it has one. */
type ReadPivot<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = NamedPivot<A, T, R, 'read', PivotFieldsOf<D, T, R>>

/** The {@link PendingEdge} of relation `R`'s members, its pivot by its generated name where it has one. */
type NamedPendingEdge<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Pivot = NamedPivot<A, T, R, 'pending', PendingPivotOf<D, T, R>>,
> = [PendingEdgeOf<D, T, R>] extends [never]
  ? never
  : {
      readonly pivot: Pivot
      // A pending member carries no meta the server adds, so none of its declared members.
      readonly meta: D[T]['relations'][R] extends { metaRendered: true }
        ? Partial<EdgeMetaOf<D, T, R, Pivot>>
        : EdgeMetaOf<D, T, R, Pivot>
    }

/** An identifier related value distributes over a polymorphic union of related types. */
type Identifier<
  TType extends string,
  Pivot = Record<string, unknown>,
  Meta extends Record<string, unknown> = Record<string, unknown>,
  Rendered extends EdgeRendering = false,
  Pending extends PendingEdge = never,
> = TType extends string ? IdentifierMember<TType, Pivot, Meta, Rendered, Pending> : never

/**
 * `true` when relation `R` renders `meta.pivot` on every member of its linkage, as the
 * descriptor's `pivotRendered` says.
 */
type PivotRendered<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { pivotRendered: true } ? true : false

/**
 * Which edge accessors relation `R`'s members always have: `true` where it renders `meta.pivot` on
 * every member, `'meta'` where it renders `meta` on every member, else `false`.
 */
type EdgeRenderedOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { pivotRendered: true }
  ? true
  : D[T]['relations'][R] extends { metaRendered: true }
    ? 'meta'
    : false

/**
 * `true` when every response renders relation `R`'s linkage as `data`, as the descriptor's
 * `rendersData` says.
 */
type RendersData<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { rendersData: true } ? true : false

/**
 * `V`, or `V | null` unless the descriptor marks to-one `R` `guaranteed`, as a relation no read
 * renders `null` for.
 */
type ToOne<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V,
> = D[T]['relations'][R] extends { guaranteed: true } ? V : V | null

/**
 * The static value of one relation slot, resolved by cardinality and whether one of the read's
 * include paths `Inc` starts with the relation's name:
 *
 * - to-one, included  -> the hydrated related resource, or `null` (an empty to-one with
 *   `data: null` materialises to `null` even when included) unless the descriptor marks it
 *   `guaranteed`;
 * - to-one, excluded  -> `Identifier | null | undefined` (absent/links-only/empty are valid),
 *   without the `null` for a `guaranteed` one;
 * - to-many, included -> a `Collection` of hydrated members;
 * - to-many, excluded, and the descriptor's `rendersData` says every response renders its
 *   linkage -> a `Collection` of identifier members;
 * - any other to-many, excluded -> `undefined`: a response renders its links and no `data`, so
 *   the materialiser leaves the slot unset. Include it, or read it through `.relationships` or
 *   `.related()`.
 *
 * An included member's own relations hydrate where a longer path names them (`tracks.album`).
 * Each member's `$pivot` is typed from the relation's `readPivot`, as on the relationship endpoint.
 */
type RelationValue<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Inc,
  F = unknown,
> =
  R extends IncludeHead<Inc>
    ? IsMany<D, T, R> extends true
      ? RelationCollection<
          Hydrated<
            D,
            A,
            RelatedType<D, T, R>,
            F,
            ReadPivot<D, A, T, R>,
            EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
            EdgeRenderedOf<D, T, R>,
            NamedPendingEdge<D, A, T, R>,
            IncludeTail<Inc, R>
          >,
          RelationPage<D, T, R>
        >
      : ToOne<
          D,
          T,
          R,
          Hydrated<
            D,
            A,
            RelatedType<D, T, R>,
            F,
            ReadPivot<D, A, T, R>,
            EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
            EdgeRenderedOf<D, T, R>,
            NamedPendingEdge<D, A, T, R>,
            IncludeTail<Inc, R>
          >
        >
    : IsMany<D, T, R> extends true
      ? RendersData<D, T, R> extends true
        ? RelationCollection<
            Identifier<
              RelatedType<D, T, R>,
              ReadPivot<D, A, T, R>,
              EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
              EdgeRenderedOf<D, T, R>,
              NamedPendingEdge<D, A, T, R>
            >,
            RelationPage<D, T, R>
          >
        : undefined
      :
          | ToOne<
              D,
              T,
              R,
              Identifier<
                RelatedType<D, T, R>,
                ReadPivot<D, A, T, R>,
                EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
                EdgeRenderedOf<D, T, R>,
                NamedPendingEdge<D, A, T, R>
              >
            >
          | undefined

/**
 * The relation slots of type `T`, each typed by cardinality and include-presence, then
 * narrowed to the fieldset selection for `T` (relations are sparse-fieldset members too — an
 * unrequested relation is statically absent). A write-only relation has no slot.
 */
type Relations<D extends ApiDescriptor, A, T extends TypeName<D>, Inc, F = unknown> = PickSelected<
  {
    [R in ReadableRelationName<D, T>]: RelationValue<D, A, T, R, Inc, F>
  },
  SelectedFields<F, T>
>

/**
 * The relations of type `T` a `withCount` read or write can count: the count tokens of its
 * collection read and of the operations answering with one resource, without `_self_`, which
 * counts the collection rather than a relation.
 */
export type CountedRelationName<D extends ApiDescriptor, T extends TypeName<D>> = Exclude<
  CountToken<D, T> | ResourceCountToken<D, T, ResourceCountOperation>,
  '_self_'
>

/**
 * The `$count` accessor of a resource object of type `T`: a relationship's `meta.total`, read
 * from the raw relationship so it works when the relation carries no data. `Counted` names the
 * relations the read asked to count, for which it is a `number`; any other relation may have no
 * count, so it is `number | undefined`.
 */
export interface CountAccessor<D extends ApiDescriptor, T extends TypeName<D>, Counted = never> {
  $count<R extends CountedRelationName<D, T>>(
    name: R,
  ): R extends Counted ? number : number | undefined
}

/**
 * A materialised resource object: flattened `type` + `id` + attributes + relation slots
 * as own enumerable props, intersected with the resource-level `$`-accessors. `Inc` is
 * the union of the read's include paths (each relation a path starts with is hydrated, and the
 * rest of the path hydrates that relation's own relations); `F` is
 * the sparse-fieldset selection map (narrows attributes/relations to the requested members —
 * `type`/`id`/the `$`-accessors are always present). The default `F = unknown` keeps every
 * member (no fieldset narrowing). `Counted` names the relations the read counted, whose `$count`
 * is then a `number`.
 */
export type ResourceObjectView<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  Inc = never,
  F = unknown,
  Counted = never,
> = T extends unknown
  ? // A conditional on `T`, so an editor lists the fields instead of printing this alias's name.
    // `T` and not the fields: a conditional on `Inc` would wait on every generic read's include.
    Flat<ResourceFields<D, A, T, Inc, F>> & ResourceMethods<D, A, T, Counted>
  : never

/** One object type for an intersection, keeping each member's modifiers. */
type Flat<T> = { [K in keyof T]: T[K] } & {}

/** The data members of a resource object: `type`, `id`, its attributes and its relation slots. */
type ResourceFields<D extends ApiDescriptor, A, T extends TypeName<D>, Inc, F> = {
  type: T
  id: string
} & PickSelectedAttributes<AttributesOf<A, T>, SelectedFields<F, T>> &
  Relations<D, A, T, Inc, F>

/** The resource-level `$`-accessors of a type `T` resource object, `$count` among them. */
export interface ResourceMethods<D extends ApiDescriptor, A, T extends TypeName<D>, Counted = never>
  extends ResourceAccessors<LinksOf<A, T>, ResourceMetaOf<D, T>>, CountAccessor<D, T, Counted> {}

/**
 * The element type of the `include` array for type `T`: a path from the descriptor's
 * `includable` enum — the exact set the server advertises, including nested dotted paths
 * (`tracks.album`). `never` when the type advertises nothing includable (so `include` is a
 * compile error, matching the server's `400 INCLUSION_NOT_ALLOWED`). Each path hydrates
 * every relation it names on the way down, so `tracks.album` types `tracks` and each track's
 * `album` as hydrated.
 */
export type IncludePath<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  includable: infer I
}
  ? I extends readonly (infer P)[]
    ? P & string
    : never
  : never

/**
 * The types a compound document of type `T` can carry in `included`: the descriptor's
 * `included` list, or every type `D` declares when the descriptor doesn't list them.
 */
export type IncludedType<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  included: infer I
}
  ? I extends readonly (infer U)[]
    ? Extract<U, TypeName<D>>
    : TypeName<D>
  : TypeName<D>

/**
 * One resource of a type `T` compound document's `included`, a union discriminated by `type`
 * over {@link IncludedType}.
 */
export type IncludedResource<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  F = unknown,
> = IncludedOf<D, A, IncludedType<D, T>, F>

/**
 * The types the related read of relation `R` on type `T` can carry in `included`: the relation
 * descriptor's `included` list, or every type `D` declares when it doesn't list them.
 */
export type RelatedIncludedType<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { included: infer I }
  ? I extends readonly (infer U)[]
    ? Extract<U, TypeName<D>>
    : TypeName<D>
  : TypeName<D>

/**
 * One resource of the `included` of relation `R`'s related read on type `T`, a union discriminated
 * by `type` over {@link RelatedIncludedType}.
 */
export type RelatedIncludedResource<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  F = unknown,
> = IncludedOf<D, A, RelatedIncludedType<D, T, R>, F>

type IncludedOf<D extends ApiDescriptor, A, U extends TypeName<D>, F> =
  U extends TypeName<D> ? ResourceObjectView<D, A, U, never, F> : never

/**
 * The union of top-level relation names present in an `include` tuple (drops dotted children).
 * Mapped element-wise over the tuple (`{ [K in keyof Inc]: ... }[number]`) rather than
 * distributed over `Inc[number]` — a distributive template-literal `infer` collapses the union to
 * a single head when the tuple mixes dotted and plain paths (e.g. `['artist', 'tracks.album']`
 * would drop `tracks`), silently leaving an included relation un-hydrated.
 */
export type IncludedRelations<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[],
> = Extract<
  { [K in keyof Inc]: Inc[K] extends `${infer Head}.${string}` ? Head : Inc[K] }[number],
  RelationName<D, T>
>

/**
 * The `withCount` count tokens type `T` accepts (its `countable.tokens` literal union), or
 * `never` when the type advertises no Countable profile (`withCount` is then unusable). `_self_`
 * counts the collection; a relation name counts that relation per item.
 */
export type CountToken<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  countable: { tokens: infer Tokens }
}
  ? Tokens extends readonly (infer Token)[]
    ? Token & string
    : never
  : never

/**
 * The relations operation `Op` of type `T` can count with `withCount`: the tokens its
 * `resourceCountable` entry lists, never `_self_`. `never` when the operation documents no
 * `withCount`, so `withCount` then takes only an empty list.
 */
export type ResourceCountToken<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends ResourceCountOperation,
> = Op extends ResourceCountOperation
  ? D[T] extends { resourceCountable: { [K in Op]: infer C } }
    ? CountTokensOf<C>
    : never
  : never

/**
 * The relations a {@link CountableDescriptor} `C` counts on one resource: its `tokens`, never
 * `_self_`. `never` when `C` lists none.
 */
type CountTokensOf<C> = C extends { tokens: readonly (infer Token)[] }
  ? Exclude<Token & string, '_self_'>
  : never

/**
 * A sort token type `T`'s COLLECTION read accepts: its `sortable` literal union (signed field
 * names like `title`/`-title`) plus, per sort family, `prefix.${string}` and `-prefix.${string}`.
 * `never` when the collection advertises no sorting.
 */
export type SortToken<D extends ApiDescriptor, T extends TypeName<D>> = SortTokenOf<D[T]>

/**
 * A sort token a descriptor `Spec` (a type's, or a relation's) accepts: its `sortable` literal
 * union plus, per sort family, `prefix.${string}` and `-prefix.${string}`. `never` when it
 * declares neither.
 */
type SortTokenOf<Spec> = FixedSortToken<Spec> | FamilySortToken<Spec>

type FixedSortToken<Spec> = Spec extends {
  sortable: infer S
}
  ? S extends readonly (infer Token)[]
    ? Token & string
    : never
  : never

type FamilySortToken<Spec> = Spec extends {
  sortFamilies: infer F
}
  ? F extends readonly { prefix: infer P extends string }[]
    ? `${P}.${string}` | `-${P}.${string}`
    : never
  : never

/**
 * A filter key type `T`'s COLLECTION read accepts (its `filterable` literal union), or `never`
 * when the collection advertises no filters.
 */
export type FilterKey<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  filterable: infer Fl
}
  ? Fl extends readonly (infer Key)[]
    ? Key & string
    : never
  : never

/**
 * The `sort` value for type `T`: one of the advertised tokens or a tuple of them. `never`
 * (so `sort` cannot be supplied at all) when the collection advertises no sorting — a
 * compile-time mirror of the server's `400 SORTING_UNSUPPORTED`.
 */
export type SortQuery<D extends ApiDescriptor, T extends TypeName<D>> = [SortToken<D, T>] extends [
  never,
]
  ? never
  : SortToken<D, T> | readonly SortToken<D, T>[]

/**
 * The filter keys of a descriptor `Spec` (a type's, or a collection action's) whose filter takes a
 * list, or `never`.
 */
type ListFilterKeyOf<Spec> = Spec extends { listFilters: readonly (infer Key)[] }
  ? Key & string
  : never

/** The filter family prefixes of a descriptor `Spec`, or `never`. */
type FilterFamilyPrefixOf<Spec> = Spec extends {
  filterFamilies: readonly { prefix: infer P extends string }[]
}
  ? P
  : never

/** The value a filter family of `Spec` keyed `P` takes: a list for a list family, else a string. */
type FilterFamilyValue<Spec, P extends string> = Spec extends {
  filterFamilies: readonly (infer Family)[]
}
  ? Extract<Family, { prefix: P }> extends { list: true }
    ? readonly string[]
    : string
  : never

/**
 * A member of a list filter's value. The client sends each as its string form, so a set of
 * booleans such as a `WhereSet` filter's takes `true` and `false` as they are.
 */
export type ListFilterMember = string | number | boolean

/**
 * The filter object a descriptor `Spec` takes, given its exact filter keys `Key`: each exact key
 * `unknown`, a list filter's key a list of {@link ListFilterMember}, and per filter family a
 * `<prefix>.${string}` key. With no list filter and no family it is the plain partial record of the
 * exact keys.
 */
type FiltersOf<Spec, Key extends string> = [
  ListFilterKeyOf<Spec> | FilterFamilyPrefixOf<Spec>,
] extends [never]
  ? Partial<Record<Key, unknown>>
  : Partial<Record<Exclude<Key, ListFilterKeyOf<Spec>>, unknown>> &
      Partial<Record<ListFilterKeyOf<Spec> & Key, readonly ListFilterMember[]>> & {
        [P in FilterFamilyPrefixOf<Spec> as `${P}.${string}`]?: FilterFamilyValue<Spec, P>
      }

/**
 * The `filter` object for type `T`: keys constrained to the advertised filter params (values
 * stay `unknown` — value shapes/operators vary), a list filter's value a list of strings, and a
 * `<prefix>.${string}` key per filter family. `never` (so `filter` cannot be supplied) when the
 * collection advertises no filters — a compile-time mirror of `400 FILTERING_UNRECOGNIZED`.
 */
export type FilterQuery<D extends ApiDescriptor, T extends TypeName<D>> = [
  FilterKey<D, T> | FilterFamilyPrefixOf<D[T]>,
] extends [never]
  ? never
  : FiltersOf<D[T], FilterKey<D, T>>

/** The exact filter keys a descriptor `Spec` declares in `filterable`, or `never`. */
type FilterKeyOf<Spec> = Spec extends { filterable: readonly (infer Key)[] } ? Key & string : never

/** Relation `R` of type `T` as its descriptor declares it. */
type RelationSpec<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R]

/** Whether a descriptor `Spec` records `sortable` or `sortFamilies`, even an empty `sortable`. */
type RecordsSorts<Spec> = Spec extends { sortable: unknown }
  ? true
  : Spec extends { sortFamilies: unknown }
    ? true
    : false

/**
 * The related type of a relation `Spec` the client can tell is monomorphic, as
 * {@link isPolymorphic} tells at runtime: flagged `polymorphic: false`, or unflagged with a
 * literal one-type `types` tuple. `never` otherwise.
 */
type MonomorphicTarget<D extends ApiDescriptor, Spec> = Spec extends { polymorphic: true }
  ? never
  : Spec extends { polymorphic: false; types: readonly [infer First, ...unknown[]] }
    ? Extract<First, TypeName<D>>
    : Spec extends { types: readonly [infer Only] }
      ? Extract<Only, TypeName<D>>
      : never

/** One of the tokens `Token` or a tuple of them; `never` when there are none. */
type SortTokensQuery<Token> = [Token] extends [never] ? never : Token | readonly Token[]

/**
 * The `sort` value relation `R`'s related and relationship reads take, as {@link SortQuery} types
 * a collection read. Where the descriptor records the relation's own `sortable` or
 * `sortFamilies`, they're its tokens, and an empty `sortable` with no families means the reads
 * take no sort, typed `never`. Where it records neither, a monomorphic relation takes its related
 * type's collection tokens and a polymorphic one takes any sort.
 */
export type RelationSortQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> =
  RecordsSorts<RelationSpec<D, T, R>> extends true
    ? SortTokensQuery<SortTokenOf<RelationSpec<D, T, R>>>
    : MonomorphicTarget<D, RelationSpec<D, T, R>> extends infer U extends TypeName<D>
      ? [U] extends [never]
        ? string | readonly string[]
        : SortQuery<D, U>
      : string | readonly string[]

/** Whether a descriptor `Spec` records `filterable` or `filterFamilies`, even an empty `filterable`. */
type RecordsFilters<Spec> = Spec extends { filterable: unknown }
  ? true
  : Spec extends { filterFamilies: unknown }
    ? true
    : false

/** The filter object a descriptor `Spec` takes; `never` when it declares no key and no family. */
type SpecFilterQuery<Spec> = [FilterKeyOf<Spec> | FilterFamilyPrefixOf<Spec>] extends [never]
  ? never
  : FiltersOf<Spec, FilterKeyOf<Spec>>

/**
 * The `filter` object relation `R`'s related and relationship reads take, as {@link FilterQuery}
 * types a collection read. Where the descriptor records the relation's own `filterable` or
 * `filterFamilies`, they're its keys, and an empty `filterable` with no families means the reads
 * take no filter, typed `never`. Where it records neither, a monomorphic relation takes its related
 * type's collection filter and a polymorphic one takes any filter.
 */
export type RelationFilterQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> =
  RecordsFilters<RelationSpec<D, T, R>> extends true
    ? SpecFilterQuery<RelationSpec<D, T, R>>
    : MonomorphicTarget<D, RelationSpec<D, T, R>> extends infer U extends TypeName<D>
      ? [U] extends [never]
        ? Record<string, unknown>
        : FilterQuery<D, U>
      : Record<string, unknown>

/**
 * The element type of the `fields` map for a typed read: a member-name array per wire type,
 * each name constrained to that type's declared attributes/relations. Capturing the literal
 * names (a `const` tuple) drives the sparse-fieldset return-type narrowing.
 */
export type FieldsMap<D extends ApiDescriptor> = {
  [T in TypeName<D>]?: readonly MemberName<D, T>[]
}

/**
 * A selectable sparse-fieldset member of type `T`: an attribute name (the descriptor's
 * `attributes` keys) or a relation a response renders. The descriptor carries the literal member
 * names, so `fields` entries are constrained to real members.
 */
export type MemberName<D extends ApiDescriptor, T extends TypeName<D>> =
  | Extract<keyof D[T]['attributes'], string>
  | ReadableRelationName<D, T>
  | NestedFieldsetMember<D, T>

/**
 * A nested fieldset member of type `T`: `<attribute>.${string}` for each attribute whose single keys a sparse
 * fieldset may select (the descriptor's `nestedFieldsets`), under the Nested Fieldsets profile.
 * `never` when the type declares none.
 */
export type NestedFieldsetMember<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  nestedFieldsets: infer S
}
  ? `${Extract<keyof S, string>}.${string}`
  : never

/**
 * The `relatedQuery` entry for relation `R` of type `T`: its `filter` and `sort` typed as the
 * relation's own related read types them (see {@link RelationFilterQuery} and
 * {@link RelationSortQuery}). A to-one takes no `sort`.
 */
export interface RelatedQueryEntry<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> {
  filter?: RelationFilterQuery<D, T, R>
  sort?: IsMany<D, T, R> extends true ? RelationSortQuery<D, T, R> : never
}

/** The relations of type `T` the client can tell are monomorphic. */
type MonomorphicRelationName<D extends ApiDescriptor, T extends TypeName<D>> = {
  [R in ReadableRelationName<D, T>]: [MonomorphicTarget<D, RelationSpec<D, T, R>>] extends [never]
    ? never
    : R
}[ReadableRelationName<D, T>]

/**
 * The relations a `relatedQuery` for resources of type `T` addresses: those the type's
 * `relatedQuery.relations` names, or, where the descriptor doesn't record them, its monomorphic
 * relations a response renders.
 */
export type RelatedQueryRelation<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  relatedQuery: { relations: readonly (infer R)[] }
}
  ? Extract<R, RelationName<D, T>>
  : MonomorphicRelationName<D, T>

/**
 * The `relatedQuery` object for resources of type `T` (the Relationship Queries profile): keyed by
 * the relations it addresses, each entry a `filter`, and on a to-many a `sort`, applied to that
 * relationship's members.
 */
export type RelatedQuery<D extends ApiDescriptor, T extends TypeName<D>> = {
  readonly [R in RelatedQueryRelation<D, T>]?: RelatedQueryEntry<D, T, R>
}

/**
 * The `relatedQuery` operation `Op` of type `T` takes: {@link RelatedQuery} when the type's
 * descriptor names the operation in `relatedQuery.operations`, else `never`, so it can't be sent.
 */
export type RelatedQueryParam<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends RelatedQueryOperation,
> = D[T] extends { relatedQuery: { operations: readonly (infer O)[] } }
  ? Op extends O
    ? RelatedQuery<D, T>
    : never
  : never

/**
 * The `relatedQuery` relation `R`'s related read takes: {@link RelatedQuery} for its related type
 * when the relation's descriptor marks `relatedQuery`, else `never`.
 */
export type RelatedReadRelatedQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> =
  RelationSpec<D, T, R> extends { relatedQuery: true }
    ? MonomorphicTarget<D, RelationSpec<D, T, R>> extends infer U extends TypeName<D>
      ? [U] extends [never]
        ? never
        : RelatedQuery<D, U>
      : never
    : never

/** The `page` argument a collection read of type `T` accepts (see {@link PageParams}). */
export type ListPageParams<D extends ApiDescriptor, T extends TypeName<D>> = PageParams<
  D[T]['paginator']
>

/**
 * A read query carrying a typed, narrowing `include`, a typed `fields` (drives sparse-fieldset
 * return narrowing), a `withCount` constrained to the type's count tokens (`Cnt` drives `$count`
 * narrowing), a `page` typed by the collection's paginator (`Pg` drives the `$page` type), a
 * `relatedQuery` keyed by relation name, plus the loose JSON:API query families. `Inc`/`F`/`Cnt`
 * are inferred (as `const`) at the call site. Used for the COLLECTION read (`list`); the
 * single-resource read (`get`) uses {@link SingleReadQuery}.
 */
export interface TypedReadQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[],
  F extends FieldsMap<D> = FieldsMap<D>,
  Pg extends ListPageParams<D, T> | undefined = ListPageParams<D, T> | undefined,
  Cnt extends readonly CountToken<D, T>[] = readonly CountToken<D, T>[],
> {
  /**
   * The relations to include — drives static narrowing; constrained to the advertised paths. An
   * included to-many holds the first page of its members; `$next()` and `loadAll` read the rest.
   */
  include?: Inc
  /** Filter the collection — keys constrained to the type's advertised `filter[...]` params. */
  filter?: FilterQuery<D, T>
  /** Sort the collection — constrained to the type's advertised (signed) sort tokens and families. */
  sort?: SortQuery<D, T>
  /** Sparse fieldsets per type — drives return-type narrowing (unrequested members are absent). */
  fields?: F
  /**
   * Relationship-count tokens (the Countable profile) — comma-joined onto `withCount`. Each
   * relation named here reads back as a `number` from `$count` on the result's resources.
   */
  withCount?: Cnt
  /**
   * A `filter` and `sort` per relation, applied to that relationship (the Relationship Queries
   * profile). Present only when the collection read advertises it.
   */
  relatedQuery?: RelatedQueryParam<D, T, 'fetchMany'>
  /**
   * The page to read, under the paginator's wire keys. On a menu, `kind` picks a strategy;
   * without it the server answers with its default.
   */
  page?: ExactPageParams<Pg, ListPageParams<D, T>>
  /** Cancels the read when signalled (e.g. a superseded request). Not sent to the server. */
  signal?: AbortSignal
}

/**
 * Any query type `T`'s `list` takes, for code that builds one apart from the call. It names no
 * particular `include`, so a read given it types each relation as unincluded; name the `include`
 * at the call to read included resources.
 */
export type ListQueryOf<D extends ApiDescriptor, T extends TypeName<D>> = TypedReadQuery<
  D,
  T,
  readonly IncludePath<D, T>[],
  FieldsMap<D>,
  ListPageParams<D, T>,
  readonly CountToken<D, T>[]
>

/**
 * A single-resource read query (`GET /{type}/{id}`): `include`, sparse `fields` and, where the
 * read advertises them, `withCount` and `relatedQuery`. A single-resource endpoint advertises no
 * `sort`/`filter`/`page` (no collection to order, filter or page), and its `withCount` counts
 * relations only, never `_self_`; accepting more would be a lying type (the server rejects an
 * unrecognised parameter with `400` under strict query-param validation).
 */
export interface SingleReadQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[],
  F extends FieldsMap<D> = FieldsMap<D>,
  Cnt extends readonly ResourceCountToken<D, T, 'fetchOne'>[] = readonly ResourceCountToken<
    D,
    T,
    'fetchOne'
  >[],
> {
  /**
   * The relations to include — drives static narrowing; constrained to the advertised paths. An
   * included to-many holds the first page of its members; `$next()` and `loadAll` read the rest.
   */
  include?: Inc
  /** Sparse fieldsets per type — drives return-type narrowing (unrequested members are absent). */
  fields?: F
  /**
   * The relations to count (the Countable profile), comma-joined onto `withCount`. Each reads back
   * as a `number` from `$count` on the resource. Present only when the read advertises it.
   */
  withCount?: Cnt
  /**
   * A `filter` and `sort` per relation, applied to that relationship (the Relationship Queries
   * profile). Present only when the single-resource read advertises it.
   */
  relatedQuery?: RelatedQueryParam<D, T, 'fetchOne'>
  /** Cancels the read when signalled (e.g. a superseded request). Not sent to the server. */
  signal?: AbortSignal
}

/**
 * The static return type of a read on type `T` given its `include` tuple and `fields` selection
 * `F` — the resource object with the named relations narrowed to hydrated and its members
 * narrowed to the requested sparse fieldset. `Counted` names the relations the read counted.
 */
export type ReadResult<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[] = [],
  F = unknown,
  Counted = never,
> = ResourceObjectView<D, A, T, WideInclude<Inc> extends true ? never : Inc[number], F, Counted>

/**
 * The plain data of a type `T` resource as a read with include paths `Inc` returns it, without the
 * `$`-accessors: `type`, `id`, its attributes, and its relations, each one a path names nested as
 * plain data and the rest as identifiers. A member of a relation carrying `meta.pivot` takes it as
 * `$pivot`, the key a write ref sends it under. For a mock, a fixture, or another library's input.
 *
 * The relations a path names are required; the rest are optional.
 */
export type ResourceDataOf<D extends ApiDescriptor, A, T extends TypeName<D>, Inc = never> = {
  type: T
  id: string
} & AttributesOf<A, T> & {
    [R in ReadableRelationName<D, T> as R extends IncludeHead<Inc> ? R : never]: RelationData<
      D,
      A,
      T,
      R,
      Inc
    >
  } & {
    // `undefined` too, as a read leaves a links-only relation without a value.
    [R in ReadableRelationName<D, T> as R extends IncludeHead<Inc> ? never : R]?:
      | RelationData<D, A, T, R, Inc>
      | undefined
  }

/**
 * The plain data of relation `R`: a list of members for a to-many, one or `null` for a to-one,
 * never `null` for a `guaranteed` one.
 */
type RelationData<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Inc,
> =
  IsMany<D, T, R> extends true
    ? readonly MemberData<D, A, T, R, Inc>[]
    : ToOne<D, T, R, MemberData<D, A, T, R, Inc>>

/** One member of relation `R` as plain data, with its `$pivot` where the relation carries one. */
type MemberData<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Inc,
> = (R extends IncludeHead<Inc>
  ? IncludedData<D, A, RelatedType<D, T, R>, IncludeTail<Inc, R>>
  : ResourceIdentifier<D[T]['relations'][R]['types'][number] & string>) &
  PivotData<D, A, T, R>

/** Distributes {@link ResourceDataOf} over a polymorphic relation's related types. */
type IncludedData<D extends ApiDescriptor, A, U extends TypeName<D>, Inc> =
  U extends TypeName<D> ? ResourceDataOf<D, A, U, Inc> : never

/** A member's `$pivot`: required where every response renders it, optional elsewhere. */
type PivotData<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { readPivot: unknown } | { pivotFields: unknown }
  ? PivotRendered<D, T, R> extends true
    ? { readonly $pivot: ReadPivot<D, A, T, R> }
    : { readonly $pivot?: ReadPivot<D, A, T, R> | undefined }
  : unknown

/**
 * Whether `Inc` says nothing about which paths a read includes: `any`, `unknown`, or an array
 * rather than a tuple. `ReturnType` of a generic read reads its result with the include's
 * constraint and checks it with its default `[]`, so the two must agree, and an include that
 * names no paths includes none.
 */
type WideInclude<Inc> = 0 extends 1 & Inc
  ? true
  : unknown extends Inc
    ? true
    : Inc extends readonly unknown[]
      ? number extends Inc['length']
        ? true
        : false
      : true

/** A `relatedQuery` whose relations and vocabularies the types don't know. */
export type LooseRelatedQuery = Readonly<
  Record<
    string,
    { filter?: Record<string, unknown>; sort?: string | readonly string[] } | undefined
  >
>

/** @deprecated Use the entry type of {@link LooseRelatedQuery}. */
export type LooseRelatedQueryEntry = NonNullable<LooseRelatedQuery[string]>

/**
 * A read query for the relationship/related endpoints: loose include/fields/withCount, a `page` of
 * type `Pg` (typed from the relation's paginator on a typed accessor), a `sort` of type `S` and a
 * `filter` of type `F`, which a typed accessor narrows to what the relation's reads take (see
 * {@link RelationSortQuery} and {@link RelationFilterQuery}), and a `relatedQuery` of type `RQ`,
 * which a typed related read narrows to its related type's (see {@link RelatedReadRelatedQuery}).
 */
export interface RelationReadQuery<
  Pg = Readonly<Record<string, unknown>>,
  S = string | readonly string[],
  F = Record<string, unknown>,
  RQ = LooseRelatedQuery,
> {
  filter?: F
  sort?: S
  include?: readonly string[]
  fields?: Record<string, readonly string[]>
  page?: Pg
  /**
   * Relationship-count tokens (`_self_` on a to-many, and the related type's countable relations) — the related/
   * relationship endpoints advertise their own `withCount`, and the client negotiates the
   * relation's Countable profile so a strict server accepts it.
   */
  withCount?: readonly string[]
  /**
   * A `filter` and `sort` per relation of the related resources (the Relationship Queries
   * profile). A related read of a monomorphic relation may take it; a relationship read never does.
   */
  relatedQuery?: RQ
  /** Cancels the read when signalled (e.g. a superseded request). Not sent to the server. */
  signal?: AbortSignal
}

/** The TS type a descriptor wire-format hint maps to (mirrors the runtime coercion vocabulary). */
type FormatToTs<H> = H extends 'number' | 'integer'
  ? number
  : H extends 'boolean'
    ? boolean
    : H extends 'object'
      ? Record<string, unknown>
      : H extends 'array'
        ? readonly unknown[]
        : H extends 'unknown'
          ? unknown
          : string

/** The string members of a descriptor list, or `never` when it is absent. */
type ListMember<L> = L extends readonly (infer M)[] ? M & string : never

/** The fields of a {@link PivotDescriptor} every member carries (all of them when `required` is absent). */
type RequiredPivotField<P> = P extends { fields: infer Fl }
  ? P extends { required: infer Req }
    ? Extract<keyof Fl, ListMember<Req>>
    : keyof Fl
  : never

/**
 * One pivot field's TS type: one of the literals its `values` lists, else its format hint's type,
 * plus `null` when the field is nullable.
 */
type PivotValue<P, K> = P extends { fields: infer Fl }
  ? K extends keyof Fl
    ?
        | (P extends { values: infer V }
            ? K extends keyof V
              ? ListedValue<V[K], Fl[K]>
              : FormatToTs<Fl[K]>
            : FormatToTs<Fl[K]>)
        | (K extends ListMember<P extends { nullable: infer N } ? N : never> ? null : never)
    : never
  : never

/**
 * The literals a `values` entry lists, or hint `H`'s type when the entry lists none. A list, hinted
 * `array`, lists the values of its items, so it is a list of those literals.
 */
type ListedValue<L, H> = L extends readonly (infer M)[]
  ? [M] extends [never]
    ? FormatToTs<H>
    : H extends 'array'
      ? readonly M[]
      : M
  : FormatToTs<H>

/** The fields of a {@link PivotDescriptor}. */
type PivotFieldNames<P> = P extends { fields: infer Fl } ? keyof Fl : never

/** The `meta.pivot` object a {@link PivotDescriptor} describes. */
type PivotObject<P> = Flatten<
  {
    readonly [K in PivotFieldNames<P> as K extends RequiredPivotField<P> ? K : never]: PivotValue<
      P,
      K
    >
  } & {
    readonly [K in PivotFieldNames<P> as K extends RequiredPivotField<P> ? never : K]?: PivotValue<
      P,
      K
    >
  }
>

/** The value an open {@link PivotDescriptor} takes for each member beside its fields. */
type AdditionalValue<P> = P extends { additional: infer X }
  ? X extends { format: infer H }
    ?
        | (X extends { values: infer L } ? ListedValue<L, H> : FormatToTs<H>)
        | (X extends { nullable: true } ? null : never)
    : never
  : never

/** The value of any declared field of a {@link PivotDescriptor}. */
type DeclaredValue<P> = P extends { fields: infer Fl }
  ? { [K in keyof Fl]: PivotValue<P, K> }[keyof Fl]
  : never

/**
 * The undeclared members an open {@link PivotDescriptor} takes, as an index signature whose value
 * also admits each declared field's and `Extra`, the other members the object carries, so the
 * declared ones keep their types. `unknown`, adding nothing, for a closed object.
 */
type AdditionalMembers<P, Extra = never> = P extends { additional: { format: unknown } }
  ? { readonly [member: string]: AdditionalValue<P> | DeclaredValue<P> | Extra | undefined }
  : unknown

/** The legacy hint-only pivot shape: every field present and non-null. */
type LegacyPivot<P> = { readonly [K in keyof P]: FormatToTs<P[K]> }

/**
 * The typed `meta.pivot` a response renders on each member of relation `R`, from the descriptor's
 * `readPivot`, e.g. `{ position: number; weight: number | null; addedAt: string }`. A descriptor
 * with only `pivotFields` types every field present and non-null; one with neither falls back to
 * a loose record.
 */
export type PivotFieldsOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { readPivot: infer P }
  ? PivotObject<P> & AdditionalMembers<P>
  : D[T]['relations'][R] extends { pivotFields: infer P }
    ? LegacyPivot<P>
    : Record<string, unknown>

/**
 * The `$edge.meta` of each linkage member of relation `R`: the members the descriptor's
 * `identifierMeta` declares, typed like a pivot, with the relation's `pivot` beside them. An
 * identifier meta that says whether it is open takes only those, and the undeclared members it
 * opens to; one that doesn't say is an open record. A relation declaring none keeps the open
 * record, with its typed `pivot` where it renders one on every member.
 */
type EdgeMetaOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Pivot = PivotFieldsOf<D, T, R>,
> = D[T]['relations'][R] extends { identifierMeta: infer P }
  ? P extends { additional: false | { format: unknown } }
    ? PivotObject<P> & EdgePivot<D, T, R, Pivot> & AdditionalMembers<P, Pivot>
    : PivotObject<P> & Record<string, unknown>
  : D[T]['relations'][R] extends { pivotRendered: true }
    ? Record<string, unknown> & EdgePivot<D, T, R, Pivot>
    : Record<string, unknown>

/**
 * The `pivot` a pivot relation's identifier meta carries beside its declared members, always
 * present where the relation renders it on every member.
 */
type EdgePivot<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Pivot = PivotFieldsOf<D, T, R>,
> = D[T]['relations'][R] extends { pivotRendered: true }
  ? { readonly pivot: Pivot }
  : D[T]['relations'][R] extends { pivot: true }
    ? { readonly pivot?: Pivot }
    : unknown

/** The fields relation `R`'s `writePivot` requires every write to send. */
type WriteRequiredPivotField<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { writePivot: infer W } ? RequiredPivotField<W> : never

/**
 * The fields of relation `R`'s read pivot that every response renders but a write needn't send:
 * the ones only the server sets, such as a timestamp it stamps on attach, and the ones a write
 * may leave out.
 */
type UnsentPivotField<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { readPivot: infer P }
  ? Exclude<RequiredPivotField<P>, WriteRequiredPivotField<D, T, R>>
  : never

/**
 * The typed `meta.pivot` a pending optimistic member of relation `R` carries. It holds only what
 * the write sent, so a field is required only where the read renders it and the write pivot
 * requires it, and every other field is optional. Equal to {@link PivotFieldsOf} where the write
 * pivot requires every field the read requires.
 */
export type PendingPivotOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { readPivot: infer P }
  ? {
      readonly [K in PivotFieldNames<P> as K extends UnsentPivotField<D, T, R>
        ? never
        : K extends RequiredPivotField<P>
          ? K
          : never]: PivotValue<P, K>
    } & {
      readonly [K in PivotFieldNames<P> as K extends UnsentPivotField<D, T, R>
        ? K
        : K extends RequiredPivotField<P>
          ? never
          : K]?: PivotValue<P, K>
    } & AdditionalMembers<P>
  : PivotFieldsOf<D, T, R>

/**
 * The {@link PendingEdge} of the linkage members of relation `R`, where the relation renders its
 * pivot on every member and requires a field of it that the write pivot doesn't, or renders `meta`
 * on every member, which a pending member lacks. `never` otherwise: a pending member then types
 * like a confirmed one.
 */
type PendingEdgeOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { pivotRendered: true }
  ? [UnsentPivotField<D, T, R>] extends [never]
    ? never
    : {
        readonly pivot: PendingPivotOf<D, T, R>
        readonly meta: EdgeMetaOf<D, T, R, PendingPivotOf<D, T, R>>
      }
  : D[T]['relations'][R] extends { metaRendered: true }
    ? {
        readonly pivot: PendingPivotOf<D, T, R>
        readonly meta: Partial<EdgeMetaOf<D, T, R, PendingPivotOf<D, T, R>>>
      }
    : never

/** Whether a {@link PivotDescriptor} takes no member at all: no field, and closed. */
type TakesNoMember<P> = P extends { fields: infer Fl }
  ? [keyof Fl] extends [never]
    ? P extends { additional: { format: unknown } }
      ? false
      : true
    : false
  : false

/**
 * The typed `meta.pivot` a request may send on each member of relation `R`, from the descriptor's
 * `writePivot` (only writable fields, optional unless required). `never` when the `writePivot`
 * has no field and is closed, so no write may send one. Falls back like {@link PivotFieldsOf}
 * when the descriptor has no `writePivot`.
 */
export type WritePivotOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { writePivot: infer P }
  ? TakesNoMember<P> extends true
    ? never
    : PivotObject<P> & AdditionalMembers<P>
  : D[T]['relations'][R] extends { pivotFields: infer P }
    ? LegacyPivot<P>
    : PivotInput

/** Whether a {@link DocumentMetaDescriptor} requires a member, so its document always carries `meta`. */
type RequiresMeta<P> = [RequiredPivotField<P>] extends [never] ? false : true

/**
 * The object of members a document meta descriptor declares, mapped over its `fields` so each
 * member keeps the JSDoc the codegen writes on its entry.
 */
type DeclaredMetaObject<P> = P extends { fields: infer Fl }
  ? {
      readonly [K in keyof Fl as K extends RequiredPivotField<P> ? K : never]: PivotValue<P, K>
    } & {
      readonly [K in keyof Fl as K extends RequiredPivotField<P> ? never : K]?: PivotValue<P, K>
    }
  : never

/**
 * A declared `meta` object: the members a {@link PivotDescriptor} declares, each required one
 * present, and the undeclared members it takes when the server opens it. A closed object takes no
 * other member.
 */
export type MetaObject<P> = P extends { fields: infer Fl }
  ? [keyof Fl] extends [never]
    ? P extends { additional: { format: unknown } }
      ? AdditionalMembers<P>
      : { readonly [member: string]: never }
    : DeclaredMetaObject<P> & AdditionalMembers<P>
  : never

/**
 * The top-level `meta` a {@link DocumentMetaDescriptor} types: its members, or `undefined` when
 * none is required, since the document may then carry no `meta`. A collection's also has the
 * `page` and `total` the server writes. `null`, a status that declares nothing, reads as the
 * loose record.
 */
export type DocumentMeta<P> = P extends { fields: object }
  ? RequiresMeta<P> extends true
    ? MetaObject<P>
    : MetaObject<P> | undefined
  : Record<string, unknown> | undefined

/**
 * The `meta` of type `T`'s resource objects, as `$meta` reads it: the members its `resourceMeta`
 * declares for a read, else the loose record. A resource object may carry no `meta`.
 */
export type ResourceMetaOf<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  resourceMeta: { read: infer P }
}
  ? MetaObject<P> | undefined
  : Record<string, unknown> | undefined

/** A write's `data.meta`, by where it is sent: a create or an update, alone or in an atomic batch. */
export type ResourceWriteOperation = 'create' | 'update' | 'atomicCreate' | 'atomicUpdate'

/** The write a {@link ResourceWriteOperation} inside an atomic batch takes its `data.meta` from otherwise. */
type StandaloneWrite<Op extends ResourceWriteOperation> = Op extends 'atomicCreate'
  ? 'create'
  : Op extends 'atomicUpdate'
    ? 'update'
    : Op

/**
 * The `$meta` a write input of type `T` takes, sent as `data.meta`: the members its
 * `resourceMeta` declares for `Op`, an atomic one falling back to its standalone write's, else the
 * loose record a type declaring none takes.
 */
export type ResourceWriteMeta<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends ResourceWriteOperation,
> = D[T] extends { resourceMeta: infer M }
  ? Op extends keyof M
    ? MetaObject<M[Op]>
    : StandaloneWrite<Op> extends keyof M
      ? MetaObject<M[StandaloneWrite<Op>]>
      : Record<string, unknown>
  : Record<string, unknown>

/**
 * The `$meta` key of a write input, sent as `data.meta`: required when the members the type
 * declares for `Op` include a required one, since the server then requires `data.meta`, else
 * optional.
 */
export type ResourceWriteMetaInput<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends ResourceWriteOperation,
> =
  RequiresRequestMeta<ResourceWriteMeta<D, T, Op>> extends true
    ? {
        /** The resource object's `meta`, sent as `data.meta`. */
        $meta: ResourceWriteMeta<D, T, Op>
      }
    : {
        /** The resource object's `meta`, sent as `data.meta`. */
        $meta?: ResourceWriteMeta<D, T, Op>
      }

/**
 * The top-level `meta` write `Op` of type `T` takes: the members its `requestMeta` declares, or,
 * with `Atomic`, its `atomicRequestMeta`'s. `never` when it declares none.
 */
export type RequestMetaOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends RequestMetaOperation,
  Atomic extends boolean = false,
> = D[T] extends { [K in Atomic extends true ? 'atomicRequestMeta' : 'requestMeta']: infer M }
  ? Op extends keyof M
    ? M[Op] extends { fields: object }
      ? MetaObject<M[Op]>
      : never
    : never
  : never

/**
 * The `meta` option of a write whose request document declares `M`: required when `M` has a
 * required member, else optional. A write declaring none takes the open record, as its document
 * may carry any `meta`.
 */
export type MetaOption<M> = [M] extends [never]
  ? { meta?: Record<string, unknown> }
  : RequiresRequestMeta<M> extends true
    ? { meta: M }
    : { meta?: M }

/** Whether a declared request `meta` has a required member, so a call must send it. */
export type RequiresRequestMeta<M> = [M] extends [never]
  ? false
  : [RequiredKeysOf<M>] extends [never]
    ? false
    : true

/** The keys of an object type whose members are required. */
type RequiredKeysOf<M> = {
  [K in keyof M]-?: string extends K ? never : {} extends Pick<M, K> ? never : K
}[keyof M]

/** The options argument of a call taking options `O`: required when `Req` is `true`, else optional. */
export type OptionsArg<Req, O> = Req extends true ? [opts: O] : [opts?: O]

/** The `meta` option of write `Op` on type `T`, as {@link MetaOption} types it. */
type WriteMetaOption<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends RequestMetaOperation,
> = MetaOption<RequestMetaOf<D, T, Op>>

/** Whether write `Op` on type `T` must send its `meta`. */
type RequiresWriteMeta<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends RequestMetaOperation,
> = RequiresRequestMeta<RequestMetaOf<D, T, Op>>

/**
 * The arguments of type `T`'s delete: none when it declares no request `meta`, since it then takes
 * no body, else an options object carrying it, required when a member is.
 */
export type DeleteArgs<D extends ApiDescriptor, T extends TypeName<D>> = [
  RequestMetaOf<D, T, 'delete'>,
] extends [never]
  ? []
  : OptionsArg<RequiresWriteMeta<D, T, 'delete'>, WriteMetaOption<D, T, 'delete'>>

/**
 * The top-level `meta` of the meta-only `200` relation `R`'s write with verb `V` answers with, or
 * `never` when it answers with the linkage.
 */
export type MutationMetaOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends keyof RelationMutations,
> = D[T]['relations'][R] extends { mutationMeta: infer M }
  ? V extends keyof M
    ? M[V] extends { fields: object }
      ? DocumentMeta<M[V]>
      : never
    : never
  : never

/**
 * The top-level `meta` relation `R`'s write with verb `V` takes, or, with `Atomic`, the operation's
 * inside an atomic batch. `never` when it declares none.
 */
export type RelationRequestMetaOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends keyof RelationMutations,
  Atomic extends boolean = false,
> = D[T]['relations'][R] extends {
  [K in Atomic extends true ? 'atomicRequestMeta' : 'requestMeta']: infer M
}
  ? V extends keyof M
    ? M[V] extends { fields: object }
      ? MetaObject<M[V]>
      : never
    : never
  : never

/**
 * The typed top-level `meta` of operation `Op` on type `T` (`fetchMany`, `fetchOne`, `create`,
 * `update` or `delete`), or `never` when its document declares none.
 */
export type OperationMeta<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends DocumentMetaOperation,
> = D[T] extends { documentMeta: infer M }
  ? Op extends keyof M
    ? M[Op] extends { fields: object }
      ? DocumentMeta<M[Op]>
      : never
    : never
  : never

/** The typed top-level `meta` of relation `R`'s related read, or `never` when it declares none. */
export type RelatedMeta<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { documentMeta: infer P extends { fields: object } }
  ? DocumentMeta<P>
  : never

/** A declared `meta` type, or the loose record a document declaring none reads as. */
type MetaOrLoose<M> = [M] extends [never] ? Record<string, unknown> | undefined : M

/** The `$meta` of type `T`'s collection read: its declared members, else the loose record. */
export type CollectionMeta<D extends ApiDescriptor, T extends TypeName<D>> = MetaOrLoose<
  OperationMeta<D, T, 'fetchMany'>
>

/**
 * A single-resource result `R` whose document declares its top-level `meta` as `M`: its
 * `$document.meta` is typed `M`. `R` as it is when `M` is `never`.
 */
export type WithDocumentMeta<R, M> = [M] extends [never]
  ? R
  : R & { readonly $document: Omit<DocumentEnvelope, 'meta'> & { readonly meta: M } }

/**
 * What a delete of type `T` resolves to: the `meta` of the meta-only `200` it declares, which a
 * meta-only document always carries, else `void`.
 */
export type DeleteResult<D extends ApiDescriptor, T extends TypeName<D>> = [
  OperationMeta<D, T, 'delete'>,
] extends [never]
  ? void
  : NonNullable<OperationMeta<D, T, 'delete'>>

/**
 * A hydrated related VALUE for relation `R` of type `T`, resolved by cardinality over the
 * (possibly polymorphic) related type(s): a `Collection` of hydrated members for to-many,
 * the hydrated member (or `null`, unless the relation is `guaranteed`) for to-one. Each member's
 * `$pivot` is typed from the relation's `readPivot`.
 */
type RelatedValue<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Q = undefined,
> =
  IsMany<D, T, R> extends true
    ? Collection<
        Hydrated<D, A, RelatedType<D, T, R>, unknown, ReadPivot<D, A, T, R>>,
        RelationPage<D, T, R, Q>,
        MetaOrLoose<RelatedMeta<D, T, R>>
      >
    : ToOne<
        D,
        T,
        R,
        WithDocumentMeta<
          Hydrated<D, A, RelatedType<D, T, R>, unknown, ReadPivot<D, A, T, R>>,
          RelatedMeta<D, T, R>
        >
      >

/**
 * A linkage VALUE for relation `R` (the `/relationships/{rel}` endpoint, identifiers only):
 * a `Collection` of identifier members for to-many, a single identifier (or `null`, unless the
 * relation is `guaranteed`) for to-one.
 * Each member's `$pivot` is typed from the relation's `readPivot`, and its `$edge.meta` from its
 * `identifierMeta`. `Settled` is `true` for linkage no cache layer can hold pending, such as an
 * atomic result, whose members are typed only as confirmed.
 */
type LinkageValue<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Q = undefined,
  Settled extends boolean = false,
> =
  IsMany<D, T, R> extends true
    ? Collection<
        Identifier<
          RelatedType<D, T, R>,
          ReadPivot<D, A, T, R>,
          EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
          EdgeRenderedOf<D, T, R>,
          Settled extends true ? never : NamedPendingEdge<D, A, T, R>
        >,
        RelationPage<D, T, R, Q>
      >
    : ToOne<
        D,
        T,
        R,
        Identifier<
          RelatedType<D, T, R>,
          ReadPivot<D, A, T, R>,
          EdgeMetaOf<D, T, R, ReadPivot<D, A, T, R>>,
          EdgeRenderedOf<D, T, R>,
          Settled extends true ? never : NamedPendingEdge<D, A, T, R>
        >
      >

/**
 * The query relation `R`'s relationship read takes, its `sort` and `filter` narrowed to what the
 * relation declares and its `page` of type `Pg`. It takes no `relatedQuery`.
 */
export type TypedRelationReadQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Pg = Readonly<Record<string, unknown>>,
> = RelationReadQuery<Pg, RelationSortQuery<D, T, R>, RelationFilterQuery<D, T, R>, never>

/**
 * The query relation `R`'s related read takes: a {@link TypedRelationReadQuery} that also takes
 * the `relatedQuery` of its related type where the relation's descriptor marks it.
 */
export type TypedRelatedReadQuery<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Pg = Readonly<Record<string, unknown>>,
> = RelationReadQuery<
  Pg,
  RelationSortQuery<D, T, R>,
  RelationFilterQuery<D, T, R>,
  RelatedReadRelatedQuery<D, T, R>
>

/** The `page` argument relation `R`'s to-many reads accept; `never` for a to-one. */
export type RelationPageParams<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = IsMany<D, T, R> extends true ? PageParams<RelationPaginator<D, T, R>> : never

/** Any query relation `R`'s related read takes, for code that builds one apart from the call. */
export type RelatedListQueryOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = TypedRelatedReadQuery<D, T, R, RelationPageParams<D, T, R>>

/**
 * A relationship accessor off a {@link ResourceHandle} (`client.albums.id('1').tracks`):
 * reads — `.get()` (linkage) / `.related()` (related collection); writes — to-many
 * `.add`/`.remove`/`.replace([refs])` (POST/DELETE/PATCH) and to-one `.set(ref|null)`
 * (PATCH). A read is present only when the relation exposes that endpoint (the descriptor's
 * `related`/`relationship` flags, from the bundle's `withoutRelatedEndpoint()` /
 * `withoutRelationshipEndpoint()`); a write is present only when the relationship
 * endpoint advertises that verb (the per-relation `mutations` flags, from `cannotAdd`/
 * `cannotRemove`/`cannotReplace`). A suppressed read or forbidden verb is typed `never`, so
 * calling it is a compile error rather than a server round-trip. A write returns the materialised
 * linkage, or `void` when the server replies `204`.
 */
export interface RelationshipAccessor<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> {
  get: ReadsRelationship<D, T, R> extends true
    ? <const Pg extends RelationPageParams<D, T, R> | undefined = undefined>(
        query?: TypedRelationReadQuery<D, T, R, ExactPageParams<Pg, RelationPageParams<D, T, R>>>,
      ) => Promise<LinkageValue<D, A, T, R, Pg>>
    : never
  related: ExposesRelated<D, T, R> extends true
    ? <const Pg extends RelationPageParams<D, T, R> | undefined = undefined>(
        query?: TypedRelatedReadQuery<D, T, R, ExactPageParams<Pg, RelationPageParams<D, T, R>>>,
      ) => Promise<RelatedValue<D, A, T, R, Pg>>
    : never
  add: RelationMutation<D, A, T, R, 'add', readonly WriteRef<D, T, R>[]>
  remove: RelationMutation<D, A, T, R, 'remove', readonly LinkageRefOf<RelatedType<D, T, R>>[]>
  replace: RelationMutation<D, A, T, R, 'replace', readonly WriteRef<D, T, R>[]>
  set: RelationMutation<D, A, T, R, 'set', RelationshipMembers<D, T, R, 'set'>>
}

/**
 * True when relation `R` of type `T` takes verb `V`: it has the verb's cardinality, a to-one for
 * `set` and a to-many for the rest, and advertises the verb in its `mutations` flags, as the
 * relationship accessor gates it (see {@link AdvertisesVerb}).
 */
export type TakesVerb<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> =
  D[T]['relations'][R]['cardinality'] extends VerbCardinality<V>
    ? AdvertisesVerb<D, T, R, V>
    : false

/**
 * The relations of type `T` that take at least one verb (see {@link TakesVerb}), the names
 * {@link AtomicRecorder.rel} accepts.
 */
export type WritableRelationName<D extends ApiDescriptor, T extends TypeName<D>> = {
  [R in RelationName<D, T>]: true extends {
    [V in MutationVerb]: TakesVerb<D, T, R, V>
  }[MutationVerb]
    ? R
    : never
}[RelationName<D, T>]

/**
 * The members a relationship write with verb `V` on relation `R` takes, as the relationship
 * accessor's verbs take them: refs with an optional `$pivot` to add or replace, refs to remove, and
 * one ref or `null` to set, as {@link SetLinkage} narrows them.
 */
export type RelationshipMembers<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> = V extends 'set'
  ? SetLinkage<D, T, R, LinkageRefOf<RelatedType<D, T, R>>>
  : V extends 'remove'
    ? readonly LinkageRefOf<RelatedType<D, T, R>>[]
    : readonly WriteRef<D, T, R>[]

/**
 * What a `set` of to-one relation `R` takes, given the reference type `Ref`: `Ref` or `null`,
 * `null` alone where an update can only clear the relation (its `nullOnlyOn` names `update`), and
 * `Ref` alone where an update can't clear it (its `nonNullOn` does). A relationship `PATCH` is an
 * update of the relation, so it takes what the update request takes.
 */
export type SetLinkage<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  Ref,
> =
  TakesOnlyNull<D, T, R, 'update'> extends true
    ? null
    : RefusesNull<D, T, R, 'update'> extends true
      ? Ref
      : Ref | null

/**
 * A linkage ref for a to-many membership WRITE on relation `R` (`add`/`replace`, or a create or
 * update input), with `$pivot` typed from the relation's `writePivot` — so a `belongsToMany` add
 * carries the precise pivot shape (`{ position, weight?, … }`) instead of a loose record.
 */
type WriteRef<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = LinkageRefOf<RelatedType<D, T, R>> & { $pivot?: WritePivotOf<D, T, R> }

/**
 * True unless relation `R`'s related endpoint is suppressed (`related: false`, the bundle's
 * `withoutRelatedEndpoint()`) or the relation is write-only. Absent flag ⇒ exposed (the default /
 * a hand-written descriptor).
 */
type ExposesRelated<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { related: false } | { writeOnly: true } ? false : true

/**
 * True unless relation `R`'s relationship endpoint is suppressed (`relationship: false`, the
 * bundle's `withoutRelationshipEndpoint()`). Absent flag ⇒ exposed (the default).
 */
type ExposesRelationship<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { relationship: false } ? false : true

/** Whether relation `R`'s linkage can be read back: exposed, and not write-only. */
type ReadsRelationship<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> = D[T]['relations'][R] extends { writeOnly: true } ? false : ExposesRelationship<D, T, R>

/** The mutation verb a relationship accessor method maps to (`add`/`remove`/`replace` to-many, `set` to-one). */
export type MutationVerb = 'add' | 'remove' | 'replace' | 'set'

/** The cardinality a mutation verb belongs to (`set` is to-one; the rest are to-many). */
type VerbCardinality<V extends MutationVerb> = V extends 'set' ? 'one' : 'many'

/**
 * True when relation `R` of type `T` advertises mutation verb `V`. The descriptor's
 * `mutations` flags are authoritative when present; when the relation carries no
 * `mutations` block at all (an older/looser descriptor), gating falls back to cardinality
 * alone so the verb stays callable. Crucially, an explicit `mutations: {}` (or one missing
 * the verb's flag) gates the verb OFF.
 */
type AdvertisesVerb<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> = D[T]['relations'][R] extends { mutations: infer M }
  ? M extends Partial<Record<V, boolean>>
    ? M[V] extends true
      ? true
      : false
    : false
  : true

/**
 * A relationship-mutation method, gated by both cardinality and the per-relation verb
 * capability: present (typed `(refs) => Promise<…>`) only when the relation's cardinality
 * matches the verb's cardinality AND the relation advertises the verb (see
 * {@link AdvertisesVerb}); otherwise `never`, so calling the wrong verb for the cardinality
 * — or a verb the relation forbids (e.g. a to-many lacking `replace`) — is a compile error.
 * The result is the materialised linkage value or `void` (a `204` response).
 */
type RelationMutation<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
  Refs,
> =
  D[T]['relations'][R]['cardinality'] extends VerbCardinality<V>
    ? AdvertisesVerb<D, T, R, V> extends true
      ? (
          refs: Refs,
          ...opts: OptionsArg<
            RequiresRequestMeta<RelationRequestMetaOf<D, T, R, V>>,
            MetaOption<RelationRequestMetaOf<D, T, R, V>>
          >
        ) => Promise<MutationResult<D, A, T, R, V>>
      : never
    : never

/**
 * What relation `R`'s write with verb `V` resolves to: the `meta` of the meta-only `200` it
 * declares, else the materialised linkage, or `void` for a `204`.
 */
type MutationResult<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> = [MutationMetaOf<D, T, R, V>] extends [never]
  ? LinkageValue<D, A, T, R> | void
  : NonNullable<MutationMetaOf<D, T, R, V>>

/** The relationship accessors of type `T`, keyed by relation name. */
type RelationshipAccessors<D extends ApiDescriptor, A, T extends TypeName<D>> = {
  // Mapped over the descriptor's own keys so each member keeps the JSDoc the codegen writes there.
  -readonly [R in keyof D[T]['relations'] as Extract<R, string>]: RelationshipAccessor<
    D,
    A,
    T,
    Extract<R, string>
  >
}

// ── Write input types (docs/writes.md) ─────────────────────────────────────────────────────────

/**
 * Writable pivot data carried on a to-many member as `$pivot` (a belongsToMany relation with
 * `pivot: true`), passed through as `meta.pivot`. The loose fallback for a relation whose
 * descriptor has no `writePivot`.
 */
export type PivotInput = Record<string, unknown>

/**
 * A single linkage reference accepted by a relationship-write input: a bare resource
 * identifier `{ type, id }`, a materialised resource object (its `type`/`id` are extracted by
 * the runtime), OR a local identifier `{ type, lid }` — an atomic-transaction `tx.create` handle
 * referencing a resource created earlier in the same batch (the runtime serialises the `lid`).
 * A to-many member may additionally carry `$pivot`.
 */
export type LinkageRef<TType extends string> =
  | (ResourceIdentifier<TType> & { $pivot?: PivotInput })
  | (LocalIdentifier<TType> & { $pivot?: PivotInput })
  | (ResourceObjectView<ApiDescriptor, unknown, TType> & { $pivot?: PivotInput })

/** A linkage ref distributed over a (possibly polymorphic) union of related types. */
type LinkageRefOf<TType extends string> = TType extends string ? LinkageRef<TType> : never

/** A create or an update, the writes a relation's `requiredOnCreate`, `nonNullOn` and `refusedOn` name. */
type WriteContext = 'create' | 'update'

/** Whether relation `R` of type `T` refuses `null` in write `C`, per its `nonNullOn`. */
type RefusesNull<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> = D[T]['relations'][R] extends { nonNullOn: readonly (infer On)[] }
  ? C extends On
    ? true
    : false
  : false

/** Whether to-one relation `R` of type `T` takes only `null` in write `C`, per its `nullOnlyOn`. */
type TakesOnlyNull<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> = D[T]['relations'][R] extends { nullOnlyOn: readonly (infer On)[] }
  ? C extends On
    ? true
    : false
  : false

/** Whether write `C` refuses relation `R` of type `T` altogether, per its `refusedOn`. */
type RefusesRelation<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> = D[T]['relations'][R] extends { refusedOn: readonly (infer On)[] }
  ? C extends On
    ? true
    : false
  : false

/**
 * Whether to-many relation `R` of type `T` refuses an empty linkage in write `C`: per its
 * `nonEmptyOn`, or on a create for a relation a create must send.
 */
type RefusesEmpty<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> = D[T]['relations'][R] extends { nonEmptyOn: readonly (infer On)[] }
  ? C extends On
    ? true
    : RequiredOnCreate<D, T, R, C>
  : RequiredOnCreate<D, T, R, C>

type RequiredOnCreate<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> = C extends 'create'
  ? D[T]['relations'][R] extends { requiredOnCreate: true }
    ? true
    : false
  : false

/**
 * The relationship VALUE accepted in a create/update input slot, by cardinality:
 * to-one accepts a single ref or `null` (clear), unless the relation refuses `null` in write
 * `C` or takes only `null` there; to-many accepts an array of refs, non-empty where the relation
 * refuses an empty one in write `C`, each with an optional `$pivot` typed from the relation's
 * `writePivot`. A relation write `C` refuses takes nothing.
 */
type RelationInput<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends WriteContext,
> =
  RefusesRelation<D, T, R, C> extends true
    ? never
    : IsMany<D, T, R> extends true
      ? RefusesEmpty<D, T, R, C> extends true
        ? readonly [WriteRef<D, T, R>, ...WriteRef<D, T, R>[]]
        : readonly WriteRef<D, T, R>[]
      : TakesOnlyNull<D, T, R, C> extends true
        ? null
        : RefusesNull<D, T, R, C> extends true
          ? LinkageRefOf<RelatedType<D, T, R>>
          : LinkageRefOf<RelatedType<D, T, R>> | null

/** Whether write `C` must send relation `R`: only a create, and only one `requiredOnCreate`. */
type RequiresRelation<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R,
  C extends WriteContext,
> = C extends 'create'
  ? D[T]['relations'][R & keyof D[T]['relations']] extends { requiredOnCreate: true }
    ? R
    : never
  : never

/**
 * The relationship slots of type `T` as write input keys for write `C` (one per declared
 * relation, write-only ones included): required for a relation the write must send, optional
 * otherwise. A relation `WR` documents takes its JSDoc from there, and any other from the
 * descriptor.
 */
type RelationInputs<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  C extends WriteContext,
  WR = Record<never, never>,
> = {
  // Mapped over the keys of `WR` so each member keeps the JSDoc the codegen writes there.
  -readonly [R in keyof WR as R extends keyof D[T]['relations']
    ? Extract<RequiresRelation<D, T, R, C>, string>
    : never]-?: RelationInput<D, T, Extract<R, RelationName<D, T>>, C>
} & {
  -readonly [R in keyof WR as R extends keyof D[T]['relations']
    ? Exclude<Extract<R, string>, RequiresRelation<D, T, R, C>>
    : never]?: RelationInput<D, T, Extract<R, RelationName<D, T>>, C>
} & {
  // Mapped over the descriptor's own keys so each member keeps the JSDoc the codegen writes there.
  -readonly [R in keyof D[T]['relations'] as R extends keyof WR
    ? never
    : Extract<RequiresRelation<D, T, R, C>, string>]-?: RelationInput<D, T, Extract<R, string>, C>
} & {
  -readonly [R in keyof D[T]['relations'] as R extends keyof WR
    ? never
    : Exclude<Extract<R, string>, RequiresRelation<D, T, R, C>>]?: RelationInput<
    D,
    T,
    Extract<R, string>,
    C
  >
}

/** The `{ create; update }` write-attribute pair for type `T` (or an open pair when `T` is absent from `W`). */
type WritePair<W, T> = T extends keyof W
  ? W[T]
  : { create: Record<string, unknown>; update: Record<string, unknown> }

/** The create attribute object for type `T` from the write map `W`. */
export type CreateAttributesOf<W, T> = WritePair<W, T> extends { create: infer C } ? C : object

/** The update attribute object for type `T` from the write map `W`. */
type UpdateAttributesOf<W, T> = WritePair<W, T> extends { update: infer U } ? U : object

/**
 * The interface documenting type `T`'s relations as a write takes them, from the write map `W`:
 * its optional `relations` member. Only its keys and their JSDoc are read.
 */
type WriteRelationsOf<W, T> =
  WritePair<W, T> extends { relations: infer R } ? R : Record<never, never>

/**
 * The `id` field of a create input, typed by the type's `clientId` policy:
 * `forbidden` -> no `id` key; `optional` -> `id?: string`; `required` -> `id: string`.
 */
type CreateId<D extends ApiDescriptor, T extends TypeName<D>> = D[T]['clientId'] extends 'required'
  ? { id: string }
  : D[T]['clientId'] extends 'optional'
    ? { id?: string }
    : { id?: never }

/**
 * The flat input to `client.<type>.create(input)`: the type's create attributes + relation
 * slots, plus an `id` keyed by the client-id policy. The runtime builds the JSON:API
 * envelope (routing keys to attributes/relationships via the descriptor).
 */
export type CreateInput<
  D extends ApiDescriptor,
  W,
  T extends TypeName<D>,
  Op extends 'create' | 'atomicCreate' = 'create',
> = CreateAttributesOf<W, T> &
  RelationInputs<D, T, 'create', WriteRelationsOf<W, T>> &
  CreateId<D, T> &
  ResourceWriteMetaInput<D, T, Op>

/**
 * The flat input to `client.<type>.id(id).update(patch)`: the type's update attributes (all
 * optional) + relation slots. The id rides the handle, never the input.
 */
export type UpdateInput<
  D extends ApiDescriptor,
  W,
  T extends TypeName<D>,
  Op extends 'update' | 'atomicUpdate' = 'update',
> = UpdateAttributesOf<W, T> &
  RelationInputs<D, T, 'update', WriteRelationsOf<W, T>> &
  ResourceWriteMetaInput<D, T, Op>

/**
 * The flat input to a singleton's `client.<type>.update(input)`: the {@link UpdateInput} plus the
 * resource's `id`, which the request body must carry although the path has none. Take it from the
 * resource `get()` read.
 */
export type SingletonUpdateInput<D extends ApiDescriptor, W, T extends TypeName<D>> = UpdateInput<
  D,
  W,
  T
> & { id: string }

/**
 * The options that shape the resource document a create, an update or an action answers with:
 * the `include` paths, the sparse `fields` per type and the relations to count, each typed and
 * narrowing the materialised result as a read's do.
 */
export interface ShapeOptions<Inc, F, Cnt> {
  /** The relation paths to include in the response document. */
  include?: Inc
  /** Sparse fieldsets per type — narrows the materialised response. */
  fields?: F
  /**
   * The relations to count (the Countable profile), comma-joined onto `withCount`. Each reads back
   * as a `number` from `$count` on the resource answered with. Present only when the call
   * advertises it.
   */
  withCount?: Cnt
}

/**
 * Options for a create/update write: an optional `include`/`fields` narrowing the materialised
 * response, and the `withCount` write `Op` advertises.
 */
export interface WriteOptions<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[] = [],
  F extends FieldsMap<D> = FieldsMap<D>,
  Op extends AcceptedOperation = AcceptedOperation,
  Cnt extends readonly ResourceCountToken<D, T, Op>[] = readonly ResourceCountToken<D, T, Op>[],
> extends ShapeOptions<Inc, F, Cnt> {
  /**
   * A `filter` and `sort` per relation of the written resource (the Relationship Queries
   * profile). Present only when the write advertises it.
   */
  relatedQuery?: RelatedQueryParam<D, T, Op>
}

// ── Accepted writes (docs/writes.md) ──────────────────────────────────────────────────────────

/** The options that make a write wait for an accepted job: `true`, or the {@link PollOptions}. */
export interface WaitOptions {
  wait: true | PollOptions
}

/** The `202` write `Op` on type `T` declares (its `{ jobType }`), or `never`. */
export type AcceptedOf<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends AcceptedOperation,
> = D[T] extends {
  accepted: infer Acc
}
  ? Acc extends { [K in Op]: infer J }
    ? J
    : never
  : never

/**
 * The job an accepted write answers with: the job type's resource view when it is a type of this
 * API, else an open record, which is also what a meta-only job document's `meta` reads as.
 */
export type AcceptedJob<D extends ApiDescriptor, A, J> = J extends {
  jobType: infer JT extends string
}
  ? JT extends TypeName<D>
    ? ReadResult<D, A, JT>
    : Readonly<Record<string, unknown>>
  : never

/** The top-level `meta` of the job document an accepted write's `202` declares, else the loose record. */
export type AcceptedMeta<J> = J extends { meta: infer P extends { fields: object } }
  ? DocumentMeta<P>
  : Record<string, unknown> | undefined

/**
 * What write `Op` on type `T` resolves to without waiting: its result `R`, or, when it declares a
 * `202`, `R` or an {@link Accepted} job whose poll resolves to the resource without the write's
 * `include` or `fields`.
 */
export type WriteResult<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  Op extends AcceptedOperation,
  R,
> = [AcceptedOf<D, T, Op>] extends [never]
  ? R
  :
      | R
      | Accepted<
          AcceptedJob<D, A, AcceptedOf<D, T, Op>>,
          ReadResult<D, A, T>,
          AcceptedMeta<AcceptedOf<D, T, Op>>
        >

/**
 * The `wait` a caller may pass to write `Op` on type `T`: a boolean or {@link PollOptions} when it
 * declares a `202`, else nothing.
 */
export type WaitValue<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends AcceptedOperation,
> = [AcceptedOf<D, T, Op>] extends [never] ? undefined : boolean | PollOptions | undefined

/**
 * What write `Op` resolves to when called with `wait` of type `Wt`: the resource without the
 * write's `include` or `fields` when it waits, else {@link WriteResult}.
 */
export type WaitedWriteResult<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  Op extends AcceptedOperation,
  R,
  Wt,
> =
  // `undefined` first: without `strictNullChecks` it is assignable to `true`, so a call with no
  // `wait` would otherwise be typed as a waited one and lose its `include` and `fields`.
  Wt extends undefined | false
    ? WriteResult<D, A, T, Op, R>
    : Wt extends true | PollOptions
      ? ReadResult<D, A, T>
      : WriteResult<D, A, T, Op, R>

/**
 * `client.<type>.create`. A type whose create declares a `202` also takes `wait`, which polls an
 * accepted job and resolves to the created resource; without it the call may resolve to an
 * {@link Accepted}.
 */
export type CreateMethod<D extends ApiDescriptor, A, W, T extends TypeName<D>> = [
  AcceptedOf<D, T, 'create'>,
] extends [never]
  ? <
      const Inc extends readonly IncludePath<D, T>[] = [],
      const F extends FieldsMap<D> = {},
      const Cnt extends readonly ResourceCountToken<D, T, 'create'>[] = [],
    >(
      input: CreateInput<D, W, T>,
      ...opts: OptionsArg<
        RequiresWriteMeta<D, T, 'create'>,
        WriteOptions<D, T, Inc, F, 'create', Cnt> & WriteMetaOption<D, T, 'create'>
      >
    ) => Promise<
      WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'create'>>
    >
  : {
      (
        input: CreateInput<D, W, T>,
        opts: WaitOptions & WriteMetaOption<D, T, 'create'>,
      ): Promise<ReadResult<D, A, T>>
      <
        const Inc extends readonly IncludePath<D, T>[] = [],
        const F extends FieldsMap<D> = {},
        const Cnt extends readonly ResourceCountToken<D, T, 'create'>[] = [],
      >(
        input: CreateInput<D, W, T>,
        ...opts: OptionsArg<
          RequiresWriteMeta<D, T, 'create'>,
          WriteOptions<D, T, Inc, F, 'create', Cnt> & { wait?: false } & WriteMetaOption<
              D,
              T,
              'create'
            >
        >
      ): Promise<
        WriteResult<
          D,
          A,
          T,
          'create',
          WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'create'>>
        >
      >
    }

/**
 * `client.<type>.id(id).update`, which takes `wait` as {@link CreateMethod} does. `I` is the input
 * it takes: a singleton's update takes {@link SingletonUpdateInput}.
 */
export type UpdateMethod<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  I = UpdateInput<D, W, T>,
> = [AcceptedOf<D, T, 'update'>] extends [never]
  ? <
      const Inc extends readonly IncludePath<D, T>[] = [],
      const F extends FieldsMap<D> = {},
      const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
    >(
      patch: I,
      ...opts: OptionsArg<
        RequiresWriteMeta<D, T, 'update'>,
        WriteOptions<D, T, Inc, F, 'update', Cnt> & WriteMetaOption<D, T, 'update'>
      >
    ) => Promise<
      WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'update'>>
    >
  : {
      (patch: I, opts: WaitOptions & WriteMetaOption<D, T, 'update'>): Promise<ReadResult<D, A, T>>
      <
        const Inc extends readonly IncludePath<D, T>[] = [],
        const F extends FieldsMap<D> = {},
        const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
      >(
        patch: I,
        ...opts: OptionsArg<
          RequiresWriteMeta<D, T, 'update'>,
          WriteOptions<D, T, Inc, F, 'update', Cnt> & { wait?: false } & WriteMetaOption<
              D,
              T,
              'update'
            >
        >
      ): Promise<
        WriteResult<
          D,
          A,
          T,
          'update',
          WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'update'>>
        >
      >
    }

// ── Atomic results (docs/atomic-operations.md) ─────────────────────────────────────────────────

/**
 * The materialised positional result of a single atomic op handle:
 *
 * - an {@link AtomicCreateHandle}/{@link AtomicUpdateHandle} for type `T` -> the `AtomicResult`
 *   wrapping the materialised resource view of `T` (the same {@link ResourceObjectView} a
 *   standalone create/update read returns — `data` is typed, not `unknown`, plus the optional op
 *   `meta`);
 * - an {@link AtomicDeleteHandle} -> `undefined` (a remove carries no data);
 * - an {@link AtomicRelationshipHandle} for relation `R` of `T` -> the `AtomicResult` wrapping the
 *   linkage the server answered with, typed as the relationship endpoint's (a pivot the relation
 *   renders on every member is present), or `undefined` data when it answered with an empty
 *   result. A result comes straight from the server, so no member of it is pending.
 *
 * Drives the per-op positional typing of {@link AtomicResults} (the callback's returned tuple of
 * handles maps to a tuple of these).
 */
export type AtomicResultOf<D extends ApiDescriptor, A, Handle> = Handle extends AtomicDeleteHandle
  ? undefined
  : Handle extends AtomicRelationshipHandle<infer T, infer R>
    ? T extends TypeName<D>
      ? R extends RelationName<D, T>
        ? AtomicResult<LinkageValue<D, A, T, R, undefined, true> | undefined>
        : never
      : never
    : Handle extends AtomicCreateHandle<infer T>
      ? T extends TypeName<D>
        ? AtomicResult<ResourceObjectView<D, A, T>>
        : never
      : Handle extends AtomicUpdateHandle<infer T>
        ? T extends TypeName<D>
          ? AtomicResult<ResourceObjectView<D, A, T>>
          : never
        : never

// ── Custom actions (docs/custom-actions.md) ────────────────────────────────────────────────────

/** The custom actions declared on type `T` (the descriptor's `actions` block, or `{}`). */
type ActionsOf<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  actions: infer Acts
}
  ? Acts
  : Record<string, never>

/** The action names of type `T` declared at scope `Scope` (collection vs resource). */
type ActionNameAtScope<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Scope extends string,
> = Extract<
  {
    [N in Extract<keyof ActionsOf<D, T>, string>]: ActionsOf<D, T>[N] extends { scope: Scope }
      ? N
      : never
  }[Extract<keyof ActionsOf<D, T>, string>],
  string
>

/**
 * The generated per-action body/result types (docs/custom-actions.md — a typed
 * action surface). The codegen emits precise `<Type><Action>Input`/`Output` aliases (expanding the
 * referenced JSON:API component) and threads them in keyed `type -> actionName -> { input?;
 * output? }` as the client's fourth type argument. Default `{}` (no codegen, or `createClient`
 * called directly): actions fall back to the loose `Record<string,unknown>` in / `unknown` out.
 * Deliberately an EMPTY object (no index signature) — an index-signatured map would resolve
 * every action's body type to `never`.
 */
export type DefaultActionTypes = Record<never, never>

/** The `{ input?; output? }` body-type entry for action `N` of type `T` from the action map `Act` (empty `{}` when absent). */
type ActionTypesFor<Act, T extends string, N extends string> = T extends keyof Act
  ? N extends keyof Act[T]
    ? Act[T][N]
    : Record<never, never>
  : Record<never, never>

/**
 * The typed body of a `document` action — the generated input type when the map carries one,
 * else a loose JSON:API document. Gated on the literal `'input'` key being present (not
 * structural `infer`) so a missing entry falls back rather than collapsing to `never`.
 */
type ActionInputBody<E> = 'input' extends keyof E ? E['input'] : Record<string, unknown>

/** The materialised result of a `document` action — the generated output type when present, else `unknown`. */
type ActionOutputBody<E> = 'output' extends keyof E ? E['output'] : unknown

/**
 * The static value an action returns, by its declared `output`, or an {@link ActionLocation} when
 * it declares a `location` (only that for output `location`):
 *
 * - `document` — the MATERIALISED resource view of the action's `outputType` (matching the read
 *   path — `result.title`, not `result.data.attributes.title`), a {@link Collection} when the
 *   output is a collection (`outputCardinality: 'many'`). Falls back to the generated
 *   {@link ActionOutputBody} only when the descriptor names no resolvable `outputType` (a bespoke
 *   document, or a pre-`outputType` generated client);
 * - `meta` — the response document's top-level `meta` object;
 * - `none` — `void` (a `204`).
 */
type ActionResult<
  D extends ApiDescriptor,
  A,
  Act extends ActionDescriptor,
  E,
  Inc = [],
  F = {},
  Cnt = never,
> = Promise<ActionValue<D, A, Act, E, Inc, F, Cnt> | ActionAccepted<D, A, Act, E>>

/**
 * The value an action answers with when it answers synchronously, its resource document shaped by
 * the call's include paths `Inc`, sparse fieldsets `F` and counted relations `Cnt`.
 */
type ActionValue<
  D extends ApiDescriptor,
  A,
  Act extends ActionDescriptor,
  E,
  Inc = [],
  F = {},
  Cnt = never,
> = Act extends {
  location: object
}
  ? ActionDocumentValue<D, A, Act, E, Inc, F, Cnt> | ActionLocation
  : ActionDocumentValue<D, A, Act, E, Inc, F, Cnt>

/** The {@link Accepted} job of an action that declares a `202`, or `never`. */
type ActionAccepted<D extends ApiDescriptor, A, Act extends ActionDescriptor, E> = Act extends {
  accepted: object
}
  ? Accepted<
      AcceptedJob<D, A, Act['accepted']>,
      ActionValue<D, A, Act, E>,
      AcceptedMeta<Act['accepted']>
    >
  : never

/** The `wait` option of an action that declares a `202`; `unknown` (adding nothing) otherwise. */
type ActionWaitOption<Act> = Act extends { accepted: object }
  ? { wait?: boolean | PollOptions }
  : unknown

/** The value of an action's JSON:API answer other than a location document. */
type ActionDocumentValue<
  D extends ApiDescriptor,
  A,
  Act extends ActionDescriptor,
  E,
  Inc = [],
  F = {},
  Cnt = never,
> = Act extends {
  output: 'document'
}
  ?
      | (Act extends { outputType: infer OT extends TypeName<D> }
          ? Act extends { outputCardinality: 'many' }
            ? Collection<
                ActionReadResult<D, A, OT, Inc, F, Cnt>,
                Page,
                MetaOrLoose<ActionDocumentMeta<Act>>
              >
            : WithDocumentMeta<ActionReadResult<D, A, OT, Inc, F, Cnt>, ActionDocumentMeta<Act>>
          : ActionOutputBody<E>)
      | (Act extends { metaResult: true } ? ActionStatusMeta<Act, '200'> : never)
  : Act extends { output: 'meta' }
    ? ActionMetaOnly<Act>
    : Act extends { output: 'location' }
      ? never
      : void

/** The resource view of an action's output type `OT`, shaped as a read with the same query. */
type ActionReadResult<
  D extends ApiDescriptor,
  A,
  OT extends TypeName<D>,
  Inc,
  F,
  Cnt,
> = ResourceObjectView<
  D,
  A,
  OT,
  Inc extends readonly string[] ? (WideInclude<Inc> extends true ? never : Inc[number]) : never,
  F,
  Cnt
>

/**
 * The `meta` of an action's meta-only document at status `S`, else the loose record. A meta-only
 * document always carries its `meta`.
 */
type ActionStatusMeta<Act, S extends string> = Act extends { documentMeta: infer M }
  ? S extends keyof M
    ? NonNullable<DocumentMeta<M[S]>>
    : Record<string, unknown>
  : Record<string, unknown>

/**
 * The typed `meta` of the resource documents an action answers with, a union over its statuses,
 * leaving out the meta-only `200` of a {@link ActionDescriptor.metaResult} action. `never` when
 * no status declares any.
 */
type ActionDocumentMeta<Act> = Act extends { documentMeta: infer M }
  ? {
      [S in Exclude<keyof M, Act extends { metaResult: true } ? '200' : never>]: DocumentMeta<M[S]>
    }[Exclude<keyof M, Act extends { metaResult: true } ? '200' : never>]
  : never

/**
 * The `meta` a meta-only action answers with: a union of what its statuses declare. A meta-only
 * document always carries its `meta`.
 */
type ActionMetaOnly<Act> = Act extends { documentMeta: infer M }
  ? { [S in keyof M]: NonNullable<DocumentMeta<M[S]>> }[keyof M]
  : Record<string, unknown>

/** The JSON:API media type, as the `accept` / `contentType` an action call names it by. */
type JsonApiMediaType = 'application/vnd.api+json'

/** How an action call reads a binary response: as a `Blob` (the default) or an `ArrayBuffer`. */
export type BinaryResponseType = 'blob' | 'arrayBuffer'

/** A request body sent for a `binary` request media type. */
export type BinaryBody = Blob | ArrayBuffer | Uint8Array<ArrayBuffer>

/**
 * The options every custom-action call takes, last argument (the only one for an action without
 * input). `accept` and `responseType` matter for an action with raw responses, `contentType` for
 * one listing several request media types; each generated method narrows them to what the action
 * declares.
 */
export interface ActionCallOptions {
  /** Cancels the request when signalled. */
  signal?: AbortSignal
  /** The media type to ask the action to answer in, sent as `Accept`. */
  accept?: string
  /** The request media type to send the body as, sent as `Content-Type`. */
  contentType?: string
  /** Read a binary response as a `Blob` (the default) or an `ArrayBuffer`. */
  responseType?: BinaryResponseType
  /** The filters of a collection action that takes them, sent as `filter[...]` like a read's. */
  filter?: Readonly<Record<string, unknown>>
  /**
   * A `filter` and `sort` per relation of the resource the action answers with (the Relationship
   * Queries profile), for an action that takes it.
   */
  relatedQuery?: LooseRelatedQuery
  /**
   * The relation paths to include in the resource document the action answers with, for an
   * action that takes them.
   */
  include?: readonly string[]
  /** Sparse fieldsets per type for the resource document the action answers with. */
  fields?: Readonly<Record<string, readonly string[]>>
  /** The relations to count (the Countable profile), for an action that takes `withCount`. */
  withCount?: readonly string[]
  /** Poll a `202 Accepted` job until it's done, for an action that declares one. */
  wait?: boolean | PollOptions
  /** The request document's top-level `meta`, for an action whose request declares it. */
  meta?: Readonly<Record<string, unknown>>
}

/** A filter key a collection action accepts (its `filterable` literal union), or `never`. */
type ActionFilterKey<Act> = Act extends { filterable: readonly (infer Key)[] }
  ? Key & string
  : never

/**
 * The `filter` option of an action that takes filters, keyed like {@link FilterQuery}; `unknown`
 * (adding nothing) for one that takes none.
 */
type ActionFilterOptions<Act> = [ActionFilterKey<Act> | FilterFamilyPrefixOf<Act>] extends [never]
  ? unknown
  : { filter?: FiltersOf<Act, ActionFilterKey<Act>> }

/**
 * The `relatedQuery` option of an action that takes it, typed by its output type's
 * {@link RelatedQuery}; `unknown` (adding nothing) for one that takes none.
 */
type ActionRelatedQueryOptions<D extends ApiDescriptor, Act> = Act extends {
  relatedQuery: true
  outputType: infer OT extends TypeName<D>
}
  ? { relatedQuery?: RelatedQuery<D, OT> }
  : unknown

/** The options an action takes beside its media and `wait` choices: `filter` and `relatedQuery`. */
type ActionQueryOptions<D extends ApiDescriptor, Act> = ActionFilterOptions<Act> &
  ActionRelatedQueryOptions<D, Act>

/**
 * An include path an action takes, rooted at its output type, or `never`. The action's own list
 * decides, as an output type with no read endpoint advertises no `includable` of its own.
 */
type ActionIncludePath<D extends ApiDescriptor, Act> = Act extends {
  includable: readonly (infer P)[]
  outputType: TypeName<D>
}
  ? P & string
  : never

/** A relation an action counts with `withCount`, or `never`. */
type ActionCountToken<Act> = Act extends { countable: infer C } ? CountTokensOf<C> : never

/**
 * The {@link ShapeOptions} of an action answering with a resource document, each present only
 * when the action takes it; none otherwise.
 */
type ActionShapeOptions<D extends ApiDescriptor, Act, Inc, F, Cnt> = Pick<
  ShapeOptions<Inc, F, Cnt>,
  ActionShapeKey<D, Act>
>

/** The {@link ShapeOptions} an action takes. */
type ActionShapeKey<D extends ApiDescriptor, Act> =
  | ([ActionIncludePath<D, Act>] extends [never] ? never : 'include')
  | (Act extends { sparseFieldsets: true } ? 'fields' : never)
  | ([ActionCountToken<Act>] extends [never] ? never : 'withCount')

/** The raw response media types an action declares (`[]` when none). */
type RawOutputOf<Act> = Act extends { rawOutput: infer R extends readonly RawOutputMedia[] }
  ? R
  : readonly []

/** The request media types an action lists when it lists several (`[]` otherwise). */
type InputMediaOf<Act> = Act extends { inputMedia: infer M extends readonly InputMedia[] }
  ? M
  : readonly []

/** The media types an action can answer in: JSON:API unless it answers in no document, plus each raw one. */
type AcceptOf<Act> =
  | (Act extends { output: 'none' } ? never : JsonApiMediaType)
  | RawOutputOf<Act>[number]['mediaType']

/** What an action answers in without an `accept`: JSON:API, or the first raw media type of one that answers in no document. */
type DefaultAccept<Act> = Act extends { output: 'none' }
  ? RawOutputOf<Act> extends readonly [infer First extends RawOutputMedia, ...unknown[]]
    ? First['mediaType']
    : never
  : JsonApiMediaType

/** A declared request media type as the caller may name it: a wildcard such as `image/*` takes any `image/…`. */
type MediaPattern<M extends string> = M extends `${infer Top}/*`
  ? Top extends '*'
    ? string
    : `${Top}/${string}`
  : M

/** The media types an action with several request media types can be sent as. */
type ContentTypeOf<Act> = MediaPattern<InputMediaOf<Act>[number]['mediaType']>

/** What an action with several request media types sends without a `contentType`: JSON:API when listed, else the first. */
type DefaultContentType<Act> = JsonApiMediaType extends InputMediaOf<Act>[number]['mediaType']
  ? JsonApiMediaType
  : InputMediaOf<Act> extends readonly [infer First extends InputMedia, ...unknown[]]
    ? First['mediaType']
    : never

/** The declared entry a picked media type `C` matches through a wildcard. */
type WildcardMatch<I, C> = I extends { mediaType: infer K extends string }
  ? C extends MediaPattern<K>
    ? I
    : never
  : never

/** The declared request media entry for a picked `C`: an exact match first, else a wildcard that takes it. */
type InputMediaFor<Act, C> = [Extract<InputMediaOf<Act>[number], { mediaType: C }>] extends [never]
  ? WildcardMatch<InputMediaOf<Act>[number], C>
  : Extract<InputMediaOf<Act>[number], { mediaType: C }>

/** The generated type keyed by media type under `Key` of the action's type entry `E`, else `unknown`. */
type GeneratedMediaType<E, Key extends string, M> = E extends { [K in Key]: infer Map }
  ? M extends keyof Map
    ? Map[M]
    : unknown
  : unknown

/**
 * The typed fields generated for a multipart or URL-encoded request media type `M`, which the
 * client encodes itself; `never` when its schema lists no properties, leaving only the raw body.
 */
type GeneratedFields<E, M> = E extends { requests: infer Map }
  ? M extends keyof Map
    ? Map[M]
    : never
  : never

/** The JSON:API document body an action takes: flat input for its `inputType`, else the generated or loose document. */
type DocumentInput<D extends ApiDescriptor, W, Act, E> = Act extends {
  inputType: infer IT extends TypeName<D>
}
  ? CreateInput<D, W, IT>
  : ActionInputBody<E>

/** The body an action with several request media types takes when sent as `C`. */
type InputBodyFor<D extends ApiDescriptor, W, Act, E, C> =
  InputMediaFor<Act, C> extends infer I
    ? I extends { kind: 'document' }
      ? DocumentInput<D, W, Act, E>
      : I extends { kind: 'binary' }
        ? BinaryBody
        : I extends { kind: 'text' }
          ? string | Blob
          : I extends { kind: 'multipart'; mediaType: infer K }
            ? GeneratedFields<E, K> | FormData
            : I extends { kind: 'form'; mediaType: infer K }
              ? GeneratedFields<E, K> | URLSearchParams | string
              : I extends { kind: 'json'; mediaType: infer K }
                ? GeneratedMediaType<E, 'requests', K>
                : unknown
    : never

/** The value of a raw response in media type `M`, by its kind. */
type RawResponseValue<Act, E, M, RT> =
  Extract<RawOutputOf<Act>[number], { mediaType: M }> extends infer R
    ? R extends { kind: 'text' }
      ? string
      : R extends { kind: 'binary' }
        ? RT extends 'arrayBuffer'
          ? ArrayBuffer
          : Blob
        : R extends { kind: 'json' }
          ? GeneratedMediaType<E, 'responses', M>
          : never
    : never

/** What an action call resolves to when it asks for media type `M`. */
type ActionResultIn<
  D extends ApiDescriptor,
  A,
  Act extends ActionDescriptor,
  E,
  M,
  RT,
  Inc = [],
  F = {},
  Cnt = never,
> = M extends JsonApiMediaType
  ? ActionResult<D, A, Act, E, Inc, F, Cnt>
  : Promise<RawResponseValue<Act, E, M, RT>>

/** The `accept` / `responseType` options of an action with raw responses. */
type ResponseOptions<Act, M, RT> = Act extends { rawOutput: readonly RawOutputMedia[] }
  ? { accept?: M; responseType?: RT }
  : unknown

/** The body argument of an action with input, the options last. */
type WithInput<D extends ApiDescriptor, W, Act, E> = Act extends { input: 'document' }
  ? DocumentInput<D, W, Act, E>
  : Act extends { input: 'raw'; contentType: infer K extends string }
    ? [GeneratedFields<E, K>] extends [never]
      ? unknown
      : K extends `multipart/${string}`
        ? GeneratedFields<E, K> | FormData
        : GeneratedFields<E, K> | URLSearchParams | string
    : unknown

/**
 * A single custom-action method, typed by its declared `input` mode:
 *
 * - `none`  — only the options;
 * - `document` — FLAT input (the `inputType`'s {@link CreateInput}, so the client builds the
 *   envelope + remaps `422` pointers like `create`); falls back to the generated
 *   {@link ActionInputBody} for a bespoke command document with no resolvable `inputType`;
 * - `raw`   — an arbitrary body (sent with the declared media type).
 *
 * The result is shaped by the action's `output` (see {@link ActionResult}). An action that answers
 * in raw media types takes an `accept` naming one, and resolves to that media type's value. An
 * action listing several request media types takes a `contentType` naming one, and its body is
 * typed by that media type. An action that takes filters takes a `filter` option keyed by them,
 * and one that takes `relatedQuery` takes it typed by its output type. An action answering with a
 * resource document takes the `include`, `fields` and `withCount` it documents, typed and shaping
 * its result as a read's do.
 */
type ActionMethod<D extends ApiDescriptor, A, W, Act extends ActionDescriptor, E> = Act extends {
  inputMedia: readonly InputMedia[]
}
  ? <
      const C extends ContentTypeOf<Act> = Extract<DefaultContentType<Act>, ContentTypeOf<Act>>,
      const M extends AcceptOf<Act> = Extract<DefaultAccept<Act>, AcceptOf<Act>>,
      RT extends BinaryResponseType = 'blob',
      const Inc extends readonly ActionIncludePath<D, Act>[] = [],
      const F extends FieldsMap<D> = {},
      const Cnt extends readonly ActionCountToken<Act>[] = [],
    >(
      input: InputBodyFor<D, W, Act, E, C>,
      ...options: ActionOptionsArg<
        Act,
        { signal?: AbortSignal; contentType?: C } & ResponseOptions<Act, M, RT> &
          ActionQueryOptions<D, Act> &
          ActionShapeOptions<D, Act, Inc, F, Cnt> &
          ActionWaitOption<Act>
      >
    ) => ActionResultIn<D, A, Act, E, M, RT, Inc, F, Cnt[number]>
  : Act extends { rawOutput: readonly RawOutputMedia[] }
    ? Act extends { input: 'none' }
      ? <
          const M extends AcceptOf<Act> = Extract<DefaultAccept<Act>, AcceptOf<Act>>,
          RT extends BinaryResponseType = 'blob',
          const Inc extends readonly ActionIncludePath<D, Act>[] = [],
          const F extends FieldsMap<D> = {},
          const Cnt extends readonly ActionCountToken<Act>[] = [],
        >(
          ...options: ActionOptionsArg<
            Act,
            { signal?: AbortSignal } & ResponseOptions<Act, M, RT> &
              ActionQueryOptions<D, Act> &
              ActionShapeOptions<D, Act, Inc, F, Cnt> &
              ActionWaitOption<Act>
          >
        ) => ActionResultIn<D, A, Act, E, M, RT, Inc, F, Cnt[number]>
      : <
          const M extends AcceptOf<Act> = Extract<DefaultAccept<Act>, AcceptOf<Act>>,
          RT extends BinaryResponseType = 'blob',
          const Inc extends readonly ActionIncludePath<D, Act>[] = [],
          const F extends FieldsMap<D> = {},
          const Cnt extends readonly ActionCountToken<Act>[] = [],
        >(
          input: WithInput<D, W, Act, E>,
          ...options: ActionOptionsArg<
            Act,
            { signal?: AbortSignal } & ResponseOptions<Act, M, RT> &
              ActionQueryOptions<D, Act> &
              ActionShapeOptions<D, Act, Inc, F, Cnt> &
              ActionWaitOption<Act>
          >
        ) => ActionResultIn<D, A, Act, E, M, RT, Inc, F, Cnt[number]>
    : Act extends { accepted: object }
      ? AcceptedActionMethod<D, A, W, Act, E>
      : Act extends
            | { filterable: readonly string[] }
            | { filterFamilies: readonly unknown[] }
            | { relatedQuery: true }
            | { requestMeta: object }
            | { includable: readonly string[] }
            | { sparseFieldsets: true }
            | { countable: object }
        ? Act extends { input: 'none' }
          ? <
              const Inc extends readonly ActionIncludePath<D, Act>[] = [],
              const F extends FieldsMap<D> = {},
              const Cnt extends readonly ActionCountToken<Act>[] = [],
            >(
              ...options: ActionOptionsArg<
                Act,
                { signal?: AbortSignal } & ActionQueryOptions<D, Act> &
                  ActionShapeOptions<D, Act, Inc, F, Cnt>
              >
            ) => ActionResult<D, A, Act, E, Inc, F, Cnt[number]>
          : <
              const Inc extends readonly ActionIncludePath<D, Act>[] = [],
              const F extends FieldsMap<D> = {},
              const Cnt extends readonly ActionCountToken<Act>[] = [],
            >(
              input: WithInput<D, W, Act, E>,
              ...options: ActionOptionsArg<
                Act,
                { signal?: AbortSignal } & ActionQueryOptions<D, Act> &
                  ActionShapeOptions<D, Act, Inc, F, Cnt>
              >
            ) => ActionResult<D, A, Act, E, Inc, F, Cnt[number]>
        : Act extends { input: 'none' }
          ? () => ActionResult<D, A, Act, E>
          : (input: WithInput<D, W, Act, E>) => ActionResult<D, A, Act, E>

/**
 * An action that declares a `202`: `wait` polls the accepted job and resolves to the action's
 * value; without it the call may resolve to an {@link Accepted}. A call with `wait` still sends
 * the {@link ShapeOptions} the action takes, but the job's resource doesn't carry them, so its
 * value is typed without them.
 */
type AcceptedActionMethod<
  D extends ApiDescriptor,
  A,
  W,
  Act extends ActionDescriptor,
  E,
> = Act extends { input: 'none' }
  ? {
      (
        options: { signal?: AbortSignal } & ActionQueryOptions<D, Act> &
          WaitedShapeOptions<D, Act> &
          WaitOptions &
          ActionMetaOption<Act>,
      ): Promise<ActionValue<D, A, Act, E>>
      <
        const Inc extends readonly ActionIncludePath<D, Act>[] = [],
        const F extends FieldsMap<D> = {},
        const Cnt extends readonly ActionCountToken<Act>[] = [],
      >(
        ...options: ActionOptionsArg<
          Act,
          { signal?: AbortSignal; wait?: false } & ActionQueryOptions<D, Act> &
            ActionShapeOptions<D, Act, Inc, F, Cnt>
        >
      ): ActionResult<D, A, Act, E, Inc, F, Cnt[number]>
    }
  : {
      (
        input: WithInput<D, W, Act, E>,
        options: { signal?: AbortSignal } & ActionQueryOptions<D, Act> &
          WaitedShapeOptions<D, Act> &
          WaitOptions &
          ActionMetaOption<Act>,
      ): Promise<ActionValue<D, A, Act, E>>
      <
        const Inc extends readonly ActionIncludePath<D, Act>[] = [],
        const F extends FieldsMap<D> = {},
        const Cnt extends readonly ActionCountToken<Act>[] = [],
      >(
        input: WithInput<D, W, Act, E>,
        ...options: ActionOptionsArg<
          Act,
          { signal?: AbortSignal; wait?: false } & ActionQueryOptions<D, Act> &
            ActionShapeOptions<D, Act, Inc, F, Cnt>
        >
      ): ActionResult<D, A, Act, E, Inc, F, Cnt[number]>
    }

/** The {@link ShapeOptions} an accepted action takes with `wait`, which don't type its value. */
type WaitedShapeOptions<D extends ApiDescriptor, Act> = ActionShapeOptions<
  D,
  Act,
  readonly ActionIncludePath<D, Act>[],
  FieldsMap<D>,
  readonly ActionCountToken<Act>[]
>

/** The top-level `meta` an action's request document declares, or `never`. */
type ActionRequestMeta<Act> = Act extends { requestMeta: infer P extends { fields: object } }
  ? MetaObject<P>
  : never

/**
 * The `meta` option of an action whose request document declares it, required when a member is;
 * `unknown` (adding nothing) for one that declares none.
 */
type ActionMetaOption<Act> = [ActionRequestMeta<Act>] extends [never]
  ? unknown
  : MetaOption<ActionRequestMeta<Act>>

/** An action's options argument: `O` and its `meta`, required when the action must send `meta`. */
type ActionOptionsArg<Act, O> = OptionsArg<
  RequiresRequestMeta<ActionRequestMeta<Act>>,
  O & ActionMetaOption<Act>
>

/**
 * One custom action, resolved from the descriptor for a binding that types its own function over
 * it: `descriptor` is the action's own, `types` its generated body types.
 */
export type ActionEntries<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Scope extends string,
  Act = DefaultActionTypes,
> = {
  // Mapped as `ActionsAccessor` is, so each entry keeps the JSDoc the codegen writes.
  [N in keyof ActionsOf<D, T> as N extends ActionNameAtScope<D, T, Scope> ? N : never]: {
    readonly name: N
    readonly descriptor: ActionsOf<D, T>[N]
    readonly types: ActionTypesFor<Act, T, Extract<N, string>>
  }
}

/** What an {@link ActionShape}'s type parameters may be, for the action `Act`. */
export interface ActionParams<D extends ApiDescriptor, Act> {
  contentType: ContentTypeOf<Act>
  accept: AcceptOf<Act>
  include: ActionIncludePath<D, Act>
  count: ActionCountToken<Act>
  defaultContentType: Extract<DefaultContentType<Act>, ContentTypeOf<Act>>
  defaultAccept: Extract<DefaultAccept<Act>, AcceptOf<Act>>
  /** The request `meta` the action declares, or `never`. */
  meta: ActionRequestMeta<Act>
}

/** The body of an action sent as `C`, or `void` for one that takes none. */
export type ActionBody<D extends ApiDescriptor, W, Act, E, C> = Act extends {
  inputMedia: readonly InputMedia[]
}
  ? InputBodyFor<D, W, Act, E, C>
  : Act extends { input: 'none' }
    ? void
    : WithInput<D, W, Act, E>

/** The options of an action's call other than its `signal` and `meta`. */
export type ActionShape<D extends ApiDescriptor, Act, C, M, RT, Inc, F, Cnt, Wt> = (Act extends {
  inputMedia: readonly InputMedia[]
}
  ? { contentType?: C }
  : unknown) &
  ResponseOptions<Act, M, RT> &
  ActionQueryOptions<D, Act> &
  ActionShapeOptions<D, Act, Inc, F, Cnt> &
  (Act extends { accepted: object } ? { wait?: Wt } : unknown)

/** What an action called with those options resolves to. */
export type ActionOutcome<
  D extends ApiDescriptor,
  A,
  Act,
  E,
  M,
  RT,
  Inc,
  F,
  Cnt,
  Wt,
> = Act extends ActionDescriptor
  ? Act extends { inputMedia: readonly InputMedia[] } | { rawOutput: readonly RawOutputMedia[] }
    ? Awaited<ActionResultIn<D, A, Act, E, M, RT, Inc, F, Cnt>>
    : Act extends { accepted: object }
      ? Wt extends undefined | false
        ? Awaited<ActionResult<D, A, Act, E, Inc, F, Cnt>>
        : ActionValue<D, A, Act, E>
      : Awaited<ActionResult<D, A, Act, E, Inc, F, Cnt>>
  : unknown

/**
 * The typed map of a type's custom actions at one scope (`collection` on the
 * {@link TypeAccessor}, `resource` on the {@link ResourceHandle}). Each entry is an
 * {@link ActionMethod} keyed by the action name, typed from the descriptor (`input`/`output` modes,
 * `inputType`/`outputType`/`outputCardinality`) with `A`/`W` for the materialised result + flat
 * input; only actions declared at `Scope` are present. Empty (`{}`) when the type declares no
 * actions at that scope. `Act` supplies the generated per-action body-type fallbacks.
 */
export type ActionsAccessor<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  Scope extends string,
  Act = DefaultActionTypes,
> = {
  // Mapped over the descriptor's own keys so each method keeps the JSDoc the codegen writes there.
  [N in keyof ActionsOf<D, T> as N extends ActionNameAtScope<D, T, Scope> ? N : never]: ActionsOf<
    D,
    T
  >[N] extends ActionDescriptor
    ? ActionMethod<D, A, W, ActionsOf<D, T>[N], ActionTypesFor<Act, T, Extract<N, string>>>
    : never
}

/**
 * A resource handle (no fetch) for a known id. Carries the read surface (`get`), the writes
 * scoped to a known id (`update`/`delete`), a relationship accessor per declared relation (by
 * name), a universal `.rel(name)` fallback (for relations whose name collides with a reserved
 * member like `get`/`update`/`rel`), and `.actions` (the type's resource-scoped custom
 * actions). `W` is the generated write-attribute map.
 */
export type ResourceHandle<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  Act = DefaultActionTypes,
> = {
  readonly type: T
  readonly id: string
  get<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Cnt extends readonly ResourceCountToken<D, T, 'fetchOne'>[] = [],
  >(
    query?: SingleReadQuery<D, T, Inc, F, Cnt>,
  ): Promise<
    WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'fetchOne'>>
  >
  update: UpdateMethod<D, A, W, T>
  /**
   * Resolves to the `meta` of the meta-only `200` the delete declares, else `undefined`. A delete
   * whose request document declares its `meta` takes it in the options.
   */
  delete(...opts: DeleteArgs<D, T>): Promise<DeleteResult<D, T>>
  rel<R extends RelationName<D, T>>(name: R): RelationshipAccessor<D, A, T, R>
  /** The type's resource-scoped custom actions, keyed by name (sub `{id}` from this handle). */
  readonly actions: ActionsAccessor<D, A, W, T, 'resource', Act>
} & RelationshipAccessors<D, A, T>

/**
 * The accessor of a singleton type (`client.inboxes`), a handle on the caller's one resource
 * served at a path with no id. It has the {@link ResourceHandle} verbs the server offers a
 * singleton, `get`, `update`, `rel` and `.actions`, and each relation by name. It has no `id`,
 * since the caller learns it only from a read, and no `delete`. Its `update` takes that `id` in
 * the input, because the request body carries it.
 */
export type SingletonAccessor<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  Act = DefaultActionTypes,
> = {
  readonly type: T
  get<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Cnt extends readonly ResourceCountToken<D, T, 'fetchOne'>[] = [],
  >(
    query?: SingleReadQuery<D, T, Inc, F, Cnt>,
  ): Promise<
    WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'fetchOne'>>
  >
  update: UpdateMethod<D, A, W, T, SingletonUpdateInput<D, W, T>>
  rel<R extends RelationName<D, T>>(name: R): RelationshipAccessor<D, A, T, R>
  /** The type's resource-scoped custom actions, keyed by name. */
  readonly actions: ActionsAccessor<D, A, W, T, 'resource', Act>
} & RelationshipAccessors<D, A, T>

/** Whether type `T` is a singleton, served with no id. */
export type IsSingleton<D extends ApiDescriptor, T extends TypeName<D>> = D[T] extends {
  singleton: true
}
  ? true
  : false

/** The collection-scoped accessor for one wire type (`client.albums`). */
export interface TypeAccessor<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  Act = DefaultActionTypes,
> {
  list<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Pg extends ListPageParams<D, T> | undefined = undefined,
    const Cnt extends readonly CountToken<D, T>[] = [],
  >(
    query?: TypedReadQuery<D, T, Inc, F, Pg, Cnt>,
  ): Promise<
    Collection<
      ReadResult<D, A, T, Inc, F, Cnt[number]>,
      PageOf<D[T]['paginator'], Pg>,
      CollectionMeta<D, T>
    >
  >
  get<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Cnt extends readonly ResourceCountToken<D, T, 'fetchOne'>[] = [],
  >(
    id: string,
    query?: SingleReadQuery<D, T, Inc, F, Cnt>,
  ): Promise<
    WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, 'fetchOne'>>
  >
  create: CreateMethod<D, A, W, T>
  id(id: string): ResourceHandle<D, A, W, T, Act>
  /** The type's collection-scoped custom actions, keyed by name. */
  readonly actions: ActionsAccessor<D, A, W, T, 'collection', Act>
}

/**
 * The descriptor-driven client surface: one {@link TypeAccessor} per wire type, or a
 * {@link SingletonAccessor} for a singleton type. `W` is the
 * generated `WriteAttributes` map (per-type `{ create; update }` attribute pairs, with an
 * optional `relations` interface documenting the relations a write takes) and `Act`
 * the generated per-action body-type map; both thread through to the write/action surfaces and
 * default so read-only / codegen-less callers compile. `E` is the server's documented
 * error-code union and `O` the codes each operation raises, keyed by operation id, both carried
 * at the type level only (read them back with `ErrorCodeOf` and `OperationErrorCodeOf`).
 */
export type Client<
  D extends ApiDescriptor,
  A = DefaultAttributes<D>,
  W = DefaultWriteAttributes<D>,
  Act = DefaultActionTypes,
  E extends string = string,
  L = Record<never, never>,
  O = Record<never, never>,
> = {
  // Mapped over the descriptor's own keys so each member keeps the JSDoc the codegen writes there.
  -readonly [T in keyof D as Extract<T, string>]: D[T] extends { singleton: true }
    ? SingletonAccessor<D, WithLinks<A, L>, W, Extract<T, string>, Act>
    : TypeAccessor<D, WithLinks<A, L>, W, Extract<T, string>, Act>
} & {
  /**
   * Run an Atomic Operations batch (docs/atomic-operations.md): the
   * callback records `create`/`update`/`delete` ops on a non-type-scoped recorder (each carries
   * its `type`), posted all-or-nothing to the server's atomic endpoint. Present only when the
   * client was built with the server's `atomic` capability; calling it on an API without one
   * throws.
   *
   * The return shape is driven by what the callback returns (a single signature, branched in the
   * return type — NOT an overload set, which would defeat the per-op `const` tuple inference):
   *
   * - return a tuple of handles -> a PER-OP POSITIONALLY-TYPED tuple of results: a create/update
   *   handle resolves to the `AtomicResult` of that type (data typed as the materialised
   *   resource), a delete handle to `undefined`. The mapping is by `opIndex`, so it stays sound
   *   regardless of the order/subset of handles returned;
   * - return void/nothing -> the loose, ordered `AtomicResult[]` (backward-compatible).
   */
  atomic<const Ops>(
    build: (tx: AtomicRecorder<D, W>) => Ops,
  ): Promise<
    Ops extends readonly AtomicHandle[] ? AtomicResults<D, WithLinks<A, L>, Ops> : AtomicResult[]
  >
  // Here rather than in its own intersection member, which stops json-api-query inferring `D`.
  readonly [errorCodes]?: E
  // A string key: json-api-query 2.0 reads every symbol key of a client as its code union.
  readonly '~errorCodesByOperation'?: O
  readonly '~types'?: ClientTypes<D, WithLinks<A, L>, W, Act>
}

/**
 * The type arguments a client was built with, which bindings such as json-api-query read off its
 * type-only `~types` member instead of matching every method's signature. Never set at runtime.
 */
export interface ClientTypes<
  D extends ApiDescriptor = ApiDescriptor,
  A = unknown,
  W = unknown,
  Act = unknown,
> {
  readonly descriptor: D
  /** The read-types map its results are typed by: attributes, declared links and named pivots. */
  readonly read: A
  /** The write attributes its creates and updates take. */
  readonly write: W
  /** The body types its custom actions take and answer with. */
  readonly actions?: Act
}

// Type-only key: never assigned, so it costs nothing at runtime.
declare const errorCodes: unique symbol

/**
 * The type-only members a client carries its error codes in: `E`, every documented code, and
 * `O`, the codes each operation raises. Intersect it into a type that stands in for a client.
 */
export interface ErrorCodeCarrier<E extends string = string, O = Record<never, never>> {
  readonly [errorCodes]?: E
  readonly '~errorCodesByOperation'?: O
}

/** The error-code union a client type carries, or `string` for one that carries none. */
export type ErrorCodeOf<T> = T extends { readonly [errorCodes]?: infer C extends string }
  ? C
  : string

/**
 * The codes operation `Op` raises on a client type, such as `'create.albums'`. Every code the
 * client carries when it lists none for `Op`.
 */
export type OperationErrorCodeOf<T, Op extends string> = T extends {
  readonly '~errorCodesByOperation'?: infer O
}
  ? OperationCodes<ErrorCodeOf<T>, O, Op>
  : ErrorCodeOf<T>

/** The codes operation `Op` raises per `O`, a generated `ErrorCodeByOperation`, else `C`. */
export type OperationCodes<C extends string, O, Op extends string> = Op extends keyof O
  ? Extract<O[Op], string>
  : C

/**
 * The fallback attribute map when a caller doesn't supply the generated `Attributes`
 * (direct `createClient` users without codegen): every type's attributes are an open
 * `Record<string, unknown>` so reads still type-check, just without precise fields.
 */
export type DefaultAttributes<D extends ApiDescriptor> = {
  [T in TypeName<D>]: Record<string, unknown>
}

/**
 * The fallback write-attribute map when a caller doesn't supply the generated
 * `WriteAttributes`: every type accepts an open `{ create; update }` pair so writes still
 * type-check without precise per-type field constraints.
 */
export type DefaultWriteAttributes<D extends ApiDescriptor> = {
  [T in TypeName<D>]: { create: Record<string, unknown>; update: Record<string, unknown> }
}
