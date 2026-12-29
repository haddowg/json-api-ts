/**
 * The deterministic query-key factory (docs/tanstack-query.md).
 *
 * A key is a stable, hierarchical readonly tuple `[type, operation, ...id?, ...rel?, params?]`.
 * A singleton type's keys leave out the id, since its reads address it by type alone.
 * The hierarchy is the contract the normalization layer + targeted invalidation lean on: a
 * prefix of a key matches every key beneath it (TanStack's `queryKey` matching is prefix-based),
 * so `[type]` invalidates a whole type's subtree, `[type, operation]` an operation's subtree, and
 * `[type, operation, id]` a single resource's reads. Params ride the last segment as a normalised
 * object so two semantically-equal queries (keys reordered, equal values) share one key. A scoped
 * key (several servers sharing one QueryClient) is led by a `{ $scope }` segment. An
 * infinite read's key is its plain read's key plus a trailing {@link INFINITE_SEGMENT}, so it
 * sits under every prefix its plain read does.
 */

/** The read operations a key can address (mirrors the client's per-operation path templates). */
export type ReadOperation = 'fetchMany' | 'fetchOne' | 'fetchRelated' | 'fetchRelationship'

/** Every {@link ReadOperation}. @internal */
export const READ_OPERATIONS: ReadonlySet<unknown> = new Set<ReadOperation>([
  'fetchMany',
  'fetchOne',
  'fetchRelated',
  'fetchRelationship',
])

/**
 * A normalised query-parameter value: JSON-ish, with object keys sorted recursively so equal
 * params produce an identical (deeply-equal, stably-ordered) value regardless of authoring order.
 */
export type NormalizedParams =
  | string
  | number
  | boolean
  | null
  | readonly NormalizedParams[]
  | { readonly [key: string]: NormalizedParams }

/** One segment of a query key: the type/operation/id/rel strings, or the trailing params object. */
export type QueryKeyPart = string | { readonly [key: string]: NormalizedParams }

/** A query key: the stable readonly tuple TanStack stores results under. */
export type QueryKey = readonly QueryKeyPart[]

/**
 * Recursively normalise a params value so semantically-equal params serialise identically:
 * object keys are sorted; arrays keep order (order is meaningful in a list — `sort`, `include`);
 * `undefined` members are dropped (an absent param == an unset one). Primitives pass through.
 * Not JSON.stringify — the key stays a structured tuple so TanStack's structural matching and
 * the devtools see real values, not an opaque string.
 */
export function normalizeParams(value: unknown): NormalizedParams {
  if (value === null || value === undefined) {
    return null
  }
  if (Array.isArray(value)) {
    return value.map((v) => normalizeParams(v))
  }
  if (typeof value === 'object') {
    const out: Record<string, NormalizedParams> = {}
    // `Object.keys` returns a fresh array; sorting it in place is safe (no shared array is
    // mutated) — and `Array#toSorted` is ES2023, outside the ES2022 lib this package targets.
    // oxlint-disable-next-line no-array-sort
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const member = (value as Record<string, unknown>)[key]
      if (member !== undefined) {
        out[key] = normalizeParams(member)
      }
    }
    return out
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  // Anything else (function, symbol, bigint) is not a legitimate query param; coerce to string so
  // the key stays serialisable rather than throwing at the cache boundary.
  return String(value)
}

/** The addressing of a key, before params: type + operation, plus the id/rel an op needs. */
export interface KeyTarget {
  type: string
  operation: ReadOperation
  /**
   * Present for resource-scoped ops (`fetchOne`/`fetchRelated`/`fetchRelationship`), except on a
   * singleton type, whose reads carry no id.
   */
  id?: string
  /** Present for relation ops (`fetchRelated`/`fetchRelationship`). */
  rel?: string
  /** The scope the read is in, when several servers share the QueryClient (see {@link scopeSegment}). */
  scope?: string | undefined
}

/**
 * Build a deterministic, hierarchical query key from `(type, operation, id?, rel?, params?)`,
 * led by the target's {@link ScopeSegment} when it names a scope.
 * The fixed-position prefix (`type`, `operation`, then `id`, then `rel`) makes any ancestor a
 * valid invalidation target; params (when present and non-empty) ride a single trailing
 * normalised object so reorderings collapse to one key. An absent/empty params object adds no
 * trailing segment, so a bare `list()` and `list({})` share a key.
 */
export function keyFor(target: KeyTarget, params?: unknown): QueryKey {
  const parts: QueryKeyPart[] =
    target.scope === undefined
      ? [target.type, target.operation]
      : [scopeSegment(target.scope), target.type, target.operation]
  if (target.id !== undefined) {
    parts.push(target.id)
  }
  if (target.rel !== undefined) {
    parts.push(target.rel)
  }
  if (params !== undefined) {
    const normalized = normalizeParams(params)
    // Only append a params segment when it carries something — an empty object/array adds no
    // distinguishing information, so dropping it unifies `list()` with `list({})`.
    if (!isEmptyNormalized(normalized)) {
      parts.push(normalized as { readonly [key: string]: NormalizedParams })
    }
  }
  return parts
}

/**
 * The segment an infinite read's key ends with, after its params: `[type, 'fetchMany', <params>?,
 * '$infinite']`. It keeps the infinite read's cached `InfiniteData` apart from the plain read of
 * the same query, and as a trailing segment it leaves every prefix of the plain read's key a
 * prefix of the infinite one's too. JSON:API member names can't contain `$`, so it never
 * collides with a relation name.
 */
export const INFINITE_SEGMENT = '$infinite'

/**
 * The segment the key of a read of every page ends with, after its params: `[type, 'fetchMany',
 * <params>?, '$all']`. As {@link INFINITE_SEGMENT} does, it keeps the read apart from the plain one
 * while leaving every prefix of the plain read's key a prefix of its own.
 */
export const ALL_SEGMENT = '$all'

/** {@link keyFor}'s key with {@link ALL_SEGMENT} appended: the key of a read of every page. */
export function allKeyFor(target: KeyTarget, params?: unknown): QueryKey {
  return [...keyFor(target, params), ALL_SEGMENT]
}

/** The segment a composed read's key begins with. `$` can't begin a type name. */
export const COMPOSED_SEGMENT = '$composed'

/**
 * The key of a composed read: `['$composed', { types }, name, <params>?]`, led by a `{ $scope }`
 * segment in a scope. The types it draws on ride the key so a write to one of them finds it.
 */
export function composedKey(
  types: readonly string[],
  name: string,
  params?: unknown,
  scope?: string,
): QueryKey {
  // oxlint-disable-next-line no-array-sort
  const key: QueryKeyPart[] = [COMPOSED_SEGMENT, { types: [...new Set(types)].sort() }, name]
  if (params !== undefined) {
    // Wrapped, so a bare string or list is a segment too.
    key.push({ params: normalizeParams(params) })
  }
  return scopedKey(key, scope)
}

/** The types a composed read's key names; none for any other key. @internal */
export function composedTypes(key: readonly unknown[]): readonly string[] {
  const at = isScopeSegment(key[0]) ? 1 : 0
  const named = key[at + 1]
  return key[at] === COMPOSED_SEGMENT && typeof named === 'object' && named !== null
    ? ((named as { types?: readonly string[] }).types ?? [])
    : []
}

/** {@link keyFor}'s key with {@link INFINITE_SEGMENT} appended: an infinite read's key. */
export function infiniteKeyFor(target: KeyTarget, params?: unknown): QueryKey {
  return [...keyFor(target, params), INFINITE_SEGMENT]
}

/** The shape of {@link SKIPPED_SEGMENT}. */
export type SkippedSegment = { readonly $skip: true }

/**
 * The segment a skipped read's key carries where the id would go (or, for a list or a singleton,
 * after the operation): `[type, operation, { $skip: true }, rel?]`. A skipped read keeps no params,
 * so every skipped read of one `(type, operation, rel)` shares a key. Being an object, it can never
 * equal an id or a relation name, and JSON:API member names can't contain `$`, so no params object
 * a read builds equals it either. Compare a key's segment with it by value, as TanStack does: a key
 * hashed and rebuilt holds an equal object, not this one.
 */
export const SKIPPED_SEGMENT: SkippedSegment = Object.freeze({ $skip: true })

/**
 * True when a key segment is {@link SKIPPED_SEGMENT}, compared by value.
 *
 * @internal
 */
export function isSkippedSegment(part: unknown): part is SkippedSegment {
  return (
    typeof part === 'object' &&
    part !== null &&
    !Array.isArray(part) &&
    Object.keys(part).length === 1 &&
    (part as { $skip?: unknown }).$skip === true
  )
}

/** True when a normalised params value carries no information (an empty object or array, or null). */
function isEmptyNormalized(value: NormalizedParams): boolean {
  if (value === null) {
    return true
  }
  if (Array.isArray(value)) {
    return value.length === 0
  }
  if (typeof value === 'object') {
    return Object.keys(value).length === 0
  }
  return false
}

// ── Scopes (several servers on one QueryClient) ────────────────────────────────────────────

/**
 * The segment a scoped key starts with: `{ $scope: 'admin' }`. An object, so it can never collide
 * with a type name, and placed first so every prefix inside a scope stays a prefix of that scope's
 * keys alone. An unscoped key has none.
 */
export type ScopeSegment = { readonly $scope: string }

/** The {@link ScopeSegment} of `scope`. */
export function scopeSegment(scope: string): ScopeSegment {
  return { $scope: scope }
}

/** True when a key segment is a {@link ScopeSegment}. */
export function isScopeSegment(segment: unknown): segment is ScopeSegment {
  return (
    typeof segment === 'object' &&
    segment !== null &&
    !Array.isArray(segment) &&
    typeof (segment as { $scope?: unknown }).$scope === 'string'
  )
}

/** The scope a key (a query's or a mutation's) is in, or `undefined` for an unscoped key. */
export function scopeOf(key: readonly unknown[]): string | undefined {
  const first = key[0]
  return isScopeSegment(first) ? first.$scope : undefined
}

/** `key` in `scope`: prefixed with its {@link ScopeSegment}, replacing any it had; unchanged unscoped. */
export function scopedKey<K extends readonly unknown[]>(key: K, scope: string | undefined): K {
  const bare = isScopeSegment(key[0]) ? key.slice(1) : key
  return (scope === undefined ? bare : [scopeSegment(scope), ...bare]) as unknown as K
}

// ── Hierarchical prefixes (targeted invalidation) ─────────────────────────────────────────

/**
 * The whole-type subtree prefix (`[type]`) — invalidates every operation/read of a type. Pass a
 * `scope` for the type's reads within that scope.
 */
export function typeKey(type: string): readonly [string]
export function typeKey(type: string, scope: string | undefined): QueryKey
export function typeKey(type: string, scope?: string): QueryKey {
  return scopedKey([type], scope)
}

/** An operation subtree prefix (`[type, operation]`) — e.g. every `fetchMany` (list) of a type. */
export function operationKey(type: string, operation: ReadOperation): readonly [string, string]
export function operationKey(
  type: string,
  operation: ReadOperation,
  scope: string | undefined,
): QueryKey
export function operationKey(type: string, operation: ReadOperation, scope?: string): QueryKey {
  return scopedKey([type, operation], scope)
}

/**
 * A single-resource subtree prefix (`[type, 'fetchOne', id]`) — matches that resource's reads.
 * Pairs with {@link keyFor} (which places `id` at the same position), so it is a true prefix of
 * every `fetchOne` key for the id regardless of its query params.
 */
export function resourceKey(type: string, id: string): readonly [string, string, string]
export function resourceKey(type: string, id: string, scope: string | undefined): QueryKey
export function resourceKey(type: string, id: string, scope?: string): QueryKey {
  return scopedKey([type, 'fetchOne', id], scope)
}

/**
 * A single-relation read prefix (`[type, operation, id, rel]`) for `fetchRelated` /
 * `fetchRelationship` — matches one parent's reads of one relation, regardless of query params.
 * Pairs with {@link keyFor} (which places `id` then `rel` at fixed positions), so it is a true
 * prefix of every related/relationship key for that `(id, rel)`. Used for TARGETED invalidation of
 * a parent's relation after a relationship mutation (never the type's collection lists).
 */
export function relationKey(
  type: string,
  operation: 'fetchRelated' | 'fetchRelationship',
  id: string,
  rel: string,
): readonly [string, string, string, string]
export function relationKey(
  type: string,
  operation: 'fetchRelated' | 'fetchRelationship',
  id: string,
  rel: string,
  scope: string | undefined,
): QueryKey
export function relationKey(
  type: string,
  operation: 'fetchRelated' | 'fetchRelationship',
  id: string,
  rel: string,
  scope?: string,
): QueryKey {
  return scopedKey([type, operation, id, rel], scope)
}

/**
 * BOTH read prefixes for one parent's one relation — its related-collection reads
 * (`[type, 'fetchRelated', id, rel]`) AND its relationship-linkage reads
 * (`[type, 'fetchRelationship', id, rel]`). A relation is read over two surfaces, so a single
 * prefix can't cover both; this returns the pair so an app targets every cached page of a
 * `(parent, relation)` — for invalidation or an optimistic membership patch — WITHOUT
 * reconstructing keys (or coupling to the page params a read used). PUBLIC: it is the key helper
 * the relationship-mutation optimistic path and apps share (D35b).
 */
export function relationReadKeys(
  type: string,
  id: string,
  rel: string,
): readonly [readonly [string, string, string, string], readonly [string, string, string, string]]
export function relationReadKeys(
  type: string,
  id: string,
  rel: string,
  scope: string | undefined,
): readonly [QueryKey, QueryKey]
export function relationReadKeys(
  type: string,
  id: string,
  rel: string,
  scope?: string,
): readonly [QueryKey, QueryKey] {
  return [
    relationKey(type, 'fetchRelated', id, rel, scope),
    relationKey(type, 'fetchRelationship', id, rel, scope),
  ]
}

/**
 * {@link relationReadKeys} for a relation of a singleton type, whose keys carry no id:
 * `[type, 'fetchRelated', rel]` and `[type, 'fetchRelationship', rel]`.
 */
export function singletonRelationReadKeys(
  type: string,
  rel: string,
): readonly [readonly [string, string, string], readonly [string, string, string]]
export function singletonRelationReadKeys(
  type: string,
  rel: string,
  scope: string | undefined,
): readonly [QueryKey, QueryKey]
export function singletonRelationReadKeys(
  type: string,
  rel: string,
  scope?: string,
): readonly [QueryKey, QueryKey] {
  return [
    scopedKey([type, 'fetchRelated', rel], scope),
    scopedKey([type, 'fetchRelationship', rel], scope),
  ]
}

/**
 * The read prefixes of one parent's relation: {@link relationReadKeys} for a resource, or
 * {@link singletonRelationReadKeys} when `id` is `undefined`, for a singleton.
 */
export function parentRelationReadKeys(
  type: string,
  id: string | undefined,
  rel: string,
  scope?: string,
): readonly QueryKey[] {
  return id === undefined
    ? singletonRelationReadKeys(type, rel, scope)
    : relationReadKeys(type, id, rel, scope)
}

/**
 * True when `key` is prefixed by `prefix` (segment-by-segment equality over the prefix's length,
 * comparing a scope segment by its scope, a {@link SKIPPED_SEGMENT} by value and any other
 * segment by identity). The cache-walking optimistic/invalidation paths use it to find every page
 * variant of a `(parent, relation)` read (whose params ride the key's trailing segment). Mirrors
 * TanStack's own prefix-based `queryKey` matching so a targeted patch and TanStack's
 * `invalidateQueries` agree. Takes any query or mutation key, so it reads `query.queryKey` in a
 * `predicate` as it is.
 */
export function keyHasPrefix(key: readonly unknown[], prefix: readonly unknown[]): boolean {
  if (key.length < prefix.length) {
    return false
  }
  for (let i = 0; i < prefix.length; i++) {
    const a = key[i]
    const b = prefix[i]
    if (
      a !== b &&
      !(isScopeSegment(a) && isScopeSegment(b) && a.$scope === b.$scope) &&
      !(isSkippedSegment(a) && isSkippedSegment(b))
    ) {
      return false
    }
  }
  return true
}
