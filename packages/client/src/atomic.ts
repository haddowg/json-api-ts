/**
 * The Atomic Operations transaction builder (docs/atomic-operations.md).
 * `client.atomic(tx => { … })` records a batch of operations and
 * posts them all-or-nothing to the server's `/operations` endpoint (the atomic ext media type),
 * returning the positional, materialised results.
 *
 * The `tx` recorder is NOT type-scoped (one builder spans every type), so each op carries its
 * own `type` discriminant:
 *
 * - `tx.create({ type, …flatFields })` -> an `add` op; returns a handle that DOUBLES AS a
 *   `lid`-bearing relationship ref (`{ type, lid }`) so a just-created resource wires into a
 *   later op without a server-assigned id;
 * - `tx.update({ type, id, …flatFields })` -> an `update` op (a `ref` to the existing resource);
 * - `tx.delete({ type, id })` -> a `remove` op;
 * - `tx.rel(ref, relationship)` reaches a relationship of the resource `ref` names, as the
 *   standalone relationship accessor does: its `add`, `remove` and `replace` change the members of
 *   a to-many, and its `set` a to-one's.
 *
 * Each create gets a deterministic `lid` from its op index (`atomic-<index>`), so the cross-op
 * reference is stable and human-readable. The flat->envelope serialisation reuses the same
 * {@link toDocument} the standalone writes use, so an atomic create body is identical to a
 * `POST /{type}` body (minus the swap of a server `id` for the generated `lid`).
 *
 * Content negotiation: the batch opts into the atomic extension via the request's `ext`
 * parameter ({@link ATOMIC_EXT}), so {@link execute} composes the atomic-ext media type
 * (`application/vnd.api+json; ext="…"`) for both `Content-Type` and `Accept` — the generalised
 * media-type path the rest of the runtime shares.
 */
import type { ApiDescriptor, AtomicOperationName, RequestMetaOperation } from './descriptor'
import { JsonApiError } from './errors'
import { materialise, type MaterialiseContext } from './materialise'
import { executeResponse, type JsonApiContext, type JsonApiRequest } from './request'
import { stampRequest } from './request-stamp'
import type {
  AtomicResultOf,
  CreateInput,
  MetaOption,
  MutationVerb,
  OptionsArg,
  RelationName,
  RelationRequestMetaOf,
  RelationshipMembers,
  RequestMetaOf,
  RequiresRequestMeta,
  TakesVerb,
  TypeName,
  UpdateInput,
  WritableRelationName,
} from './result-types'
import { type InputCheck, type InputSchemas, inputFailure } from './input-validation'
import { toDocument, toRelationshipDocument, withRemappedAtomicPaths } from './serialize-write'
import type { LocalIdentifier, ResourceIdentifier } from './types'
import { ATOMIC_EXT } from './types'

/**
 * A reference to a resource for an `update`/`remove` op: a bare identifier (or a materialised
 * resource — its `{type,id}` extracted), OR a `{ type, lid }` local identifier targeting a
 * resource CREATED EARLIER IN THE SAME BATCH (e.g. a `tx.create` handle), so an op can update
 * or remove a just-created resource that has no server id yet (per the JSON:API atomic ext,
 * `ref` may carry `lid` instead of `id`).
 */
export type AtomicRef =
  | ResourceIdentifier
  | { type: string; id: string }
  | LocalIdentifier
  | { type: string; lid: string }

/** What each atomic operation does to its target, as the message refusing it words it. */
const ATOMIC_REFUSAL_VERBS = {
  create: 'create',
  update: 'update',
  delete: 'delete',
  addRelationship: 'add relationship members of',
  updateRelationship: 'replace relationships of',
  removeRelationship: 'remove relationship members of',
} as const satisfies Record<AtomicOperationName, string>

type AtomicRefusalVerbs = typeof ATOMIC_REFUSAL_VERBS

/** True when the server leaves type `T` out of the atomic kinds of operation `Op`. */
export type AtomicExcludes<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends AtomicOperationName,
> = D[T] extends { atomicExcluded: readonly (infer O)[] } ? (Op extends O ? true : false) : false

/**
 * The `type` an atomic operation `Op` on type `T` takes: `T` itself, or, when the server leaves
 * `T` out of that operation's atomic kinds, a message no type name matches, which is the error a
 * caller sees. `T` is still inferred from the input's `type` through either branch.
 */
export type AtomicTarget<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends AtomicOperationName,
> =
  AtomicExcludes<D, T, Op> extends true ? `atomic batches can't ${AtomicRefusalVerbs[Op]} ${T}` : T

/**
 * Flat create input for type `T`: the `type` discriminant plus the type's flat create
 * attributes/relation slots (reusing {@link CreateInput}; relation slots may reference a prior
 * `tx.create` handle). `D`/`W` thread the descriptor + write-attribute map for precise fields;
 * the loose defaults keep a codegen-less caller compiling.
 */
export type AtomicCreateInput<D extends ApiDescriptor, W, T extends TypeName<D>> = {
  type: AtomicTarget<D, T, 'create'>
} & CreateInput<D, W, T, 'atomicCreate'>

/**
 * Flat update input for type `T`: the `type` discriminant + the target's identity (`id`, OR a
 * `lid` for a resource created earlier in the same batch) plus the type's flat update
 * attributes/relation slots (reusing {@link UpdateInput}).
 */
export type AtomicUpdateInput<D extends ApiDescriptor, W, T extends TypeName<D>> =
  | ({ type: AtomicTarget<D, T, 'update'>; id: string; lid?: never } & UpdateInput<
      D,
      W,
      T,
      'atomicUpdate'
    >)
  | ({ type: AtomicTarget<D, T, 'update'>; lid: string; id?: never } & UpdateInput<
      D,
      W,
      T,
      'atomicUpdate'
    >)

/**
 * The options argument of an atomic operation of type `T`: the operation's `meta`, typed by the
 * type's `atomicRequestMeta` and required when a member is. A type declaring none takes any.
 */
export type AtomicOperationArgs<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Op extends RequestMetaOperation,
> = OptionsArg<
  RequiresRequestMeta<RequestMetaOf<D, T, Op, true>>,
  MetaOption<RequestMetaOf<D, T, Op, true>>
>

/**
 * The options argument of an atomic operation with verb `V` on relation `R` of type `T`: its
 * `meta`, typed by the relation's `atomicRequestMeta` and required when a member is. A relation
 * declaring none takes any.
 */
export type AtomicRelationshipArgs<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> = OptionsArg<
  RequiresRequestMeta<RelationRequestMetaOf<D, T, R, V, true>>,
  MetaOption<RelationRequestMetaOf<D, T, R, V, true>>
>

/**
 * The handle a {@link AtomicRecorder.create} returns. It is a `lid`-bearing relationship ref
 * (`{ type, lid }`) — pass it (or spread it) into a later op's relation slot to wire the
 * just-created resource without a server id. It also carries its op `kind` (`'create'`) and its
 * `opIndex` (its position in the batch, the created resource's positional result) so the typed
 * result tuple can map it back to the right positional result.
 */
export interface AtomicCreateHandle<T extends string = string> extends LocalIdentifier {
  readonly type: T
  readonly kind: 'create'
  readonly opIndex: number
}

/**
 * The handle a {@link AtomicRecorder.update} returns: its type discriminant `T`, its op `kind`
 * (`'update'`) and its `opIndex`. Returned (alongside the create handle) from the callback so its
 * positional result is typed as the materialised resource of `T`.
 */
export interface AtomicUpdateHandle<T extends string = string> {
  readonly type: T
  readonly kind: 'update'
  readonly opIndex: number
}

/**
 * The handle a {@link AtomicRecorder.delete} returns: its op `kind` (`'delete'`) and its
 * `opIndex`. A delete carries no data, so its positional result is `undefined`.
 */
export interface AtomicDeleteHandle {
  readonly kind: 'delete'
  readonly opIndex: number
}

/**
 * The handle a relationship operation returns (the `add`, `remove`, `replace` or `set` of
 * {@link AtomicRecorder.rel}): the target's type `T`, its `relationship` `R`, its op `kind`
 * (`'relationship'`) and its `opIndex`. Its positional result is the linkage the server answered
 * with.
 */
export interface AtomicRelationshipHandle<T extends string = string, R extends string = string> {
  readonly type: T
  readonly relationship: R
  readonly kind: 'relationship'
  readonly opIndex: number
}

/**
 * Any handle a recorder method returns — the element type of the callback's result tuple, used
 * as the inference constraint for the typed-tuple `atomic` form. The discriminant is left open
 * (`string`, NOT `TypeName<D>`) DELIBERATELY, so the type is descriptor-agnostic: a tighter
 * `TypeName<D>` constraint would flow the full type union into each element's contextual type
 * during array-literal inference, widening a `tx.create({ type: 'albums' })` handle's `T` back to
 * the whole union — losing the per-op narrowing. The recorder methods already guarantee each `T`
 * is a real `TypeName<D>`, so the open constraint is sound; `AtomicResultOf` re-infers the precise
 * `T` per element (guarded by `TypeName<D>` there).
 */
export type AtomicHandle =
  | AtomicCreateHandle<string>
  | AtomicUpdateHandle<string>
  | AtomicDeleteHandle
  | AtomicRelationshipHandle<string, string>

/** The atomic operation each relationship verb records. */
const ATOMIC_RELATIONSHIP_OPERATIONS = {
  add: 'addRelationship',
  remove: 'removeRelationship',
  replace: 'updateRelationship',
  set: 'updateRelationship',
} as const satisfies Record<MutationVerb, AtomicOperationName>

type AtomicRelationshipOperations = typeof ATOMIC_RELATIONSHIP_OPERATIONS

/**
 * The `type` {@link AtomicRecorder.rel} takes for a resource of type `T`: `T`, or a message when
 * the server leaves `T` out of every atomic relationship kind.
 */
export type AtomicRelationshipTarget<
  D extends ApiDescriptor,
  T extends TypeName<D>,
> = true extends {
  [V in MutationVerb]: AtomicExcludes<D, T, AtomicRelationshipOperations[V]> extends true
    ? never
    : true
}[MutationVerb]
  ? T
  : `atomic batches can't change relationships of ${T}`

/**
 * A relationship verb inside an atomic batch: present only when relation `R`'s cardinality matches
 * the verb's and the relation advertises it in its `mutations` flags, as the standalone accessor's
 * verbs are gated, and `never` otherwise. When the server leaves `T` out of the verb's atomic kind,
 * its `members` take only the message that says so.
 */
type AtomicRelationMutation<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  V extends MutationVerb,
> =
  TakesVerb<D, T, R, V> extends true
    ? AtomicExcludes<D, T, AtomicRelationshipOperations[V]> extends true
      ? (members: AtomicTarget<D, T, AtomicRelationshipOperations[V]>) => never
      : (
          members: RelationshipMembers<D, T, R, V>,
          ...opts: AtomicRelationshipArgs<D, T, R, V>
        ) => AtomicRelationshipHandle<T, R>
    : never

/**
 * What {@link AtomicRecorder.rel} returns: relation `R` of a resource of type `T`, whose verbs
 * each record one relationship operation. A to-many takes `add`, `remove` and `replace` and a
 * to-one `set`, each only when the relation advertises it.
 */
export interface AtomicRelationshipRecorder<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
> {
  /** Add `members` to the to-many: an `add` op on its relationship. */
  add: AtomicRelationMutation<D, T, R, 'add'>
  /** Remove `members` from the to-many: a `remove` op on its relationship. */
  remove: AtomicRelationMutation<D, T, R, 'remove'>
  /** Replace every member of the to-many with `members`: an `update` op on its relationship. */
  replace: AtomicRelationMutation<D, T, R, 'replace'>
  /**
   * Set the to-one to `member`, or clear it with `null`, whichever the relation's update takes:
   * an `update` op on its relationship.
   */
  set: AtomicRelationMutation<D, T, R, 'set'>
}

/** A single recorded atomic operation, in wire shape (`op` + `ref`/`data`, and its `meta`). */
interface AtomicOperation {
  op: 'add' | 'update' | 'remove'
  ref?: { type: string; id?: string; lid?: string; relationship?: string }
  data?: unknown
  meta?: Readonly<Record<string, unknown>>
}

/** The identity of an op's target resource: a server `id` or a same-batch `lid`. */
type AtomicIdentity = { id: string } | { lid: string }

/**
 * The recorder handed to the `client.atomic` callback. Each method appends an op (preserving
 * order) and returns a handle carrying the op's discriminant `T`, `kind`, and `opIndex`. The
 * methods are generic over `T` (inferred from the input's `type`), so a create/update is typed
 * by the type's write-input ({@link CreateInput}/{@link UpdateInput}) and its handle resolves to
 * the materialised resource of `T`. `create` still returns a usable `{ type, lid }` ref so a
 * just-created resource wires into a later op without a server id. An operation the server leaves
 * the type out of (its descriptor's `atomicExcluded`) is refused through {@link AtomicTarget}.
 */
export interface AtomicRecorder<D extends ApiDescriptor, W> {
  create<T extends TypeName<D>>(
    input: AtomicCreateInput<D, W, T>,
    ...opts: AtomicOperationArgs<D, T, 'create'>
  ): AtomicCreateHandle<T>
  update<T extends TypeName<D>>(
    input: AtomicUpdateInput<D, W, T>,
    ...opts: AtomicOperationArgs<D, T, 'update'>
  ): AtomicUpdateHandle<T>
  delete<T extends TypeName<D>>(
    ref: AtomicRef & { type: AtomicTarget<D, T, 'delete'> },
    ...opts: AtomicOperationArgs<D, T, 'delete'>
  ): AtomicDeleteHandle
  /**
   * Relation `relationship` of the resource `ref` names, by its server `id` or the `lid` of a
   * resource created earlier in the batch. Its verbs record operations on the relationship. Only
   * a relation that takes at least one verb is accepted.
   */
  rel<T extends TypeName<D>, R extends WritableRelationName<D, T>>(
    ref: AtomicRef & { type: AtomicRelationshipTarget<D, T> },
    relationship: R,
  ): AtomicRelationshipRecorder<D, T, R>
}

/** The wire `op` each relationship verb records: `replace` and `set` both update the relationship. */
const RELATIONSHIP_OPS = {
  add: 'add',
  remove: 'remove',
  replace: 'update',
  set: 'update',
} as const satisfies Record<MutationVerb, AtomicOperation['op']>

/** The options an atomic recorder method takes at runtime. */
interface AtomicOperationOptions {
  meta?: Readonly<Record<string, unknown>>
}

/** An operation with its `meta` added when the caller sent any. */
const withOperationMeta = (
  operation: AtomicOperation,
  opts: AtomicOperationOptions | undefined,
): AtomicOperation => (opts?.meta === undefined ? operation : { ...operation, meta: opts.meta })

/** One positional result of an atomic batch: the materialised `data` (a resource/`null`) plus any op `meta`. */
export interface AtomicResult<Data = unknown> {
  data: Data
  meta?: Record<string, unknown>
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** The deterministic local id for the create at `opIndex` (stable + human-readable). */
const lidFor = (opIndex: number): string => `atomic-${opIndex}`

/**
 * The typed result tuple for a callback that returns a tuple of handles `Ops`: each returned
 * handle maps (by {@link AtomicResultOf}) to its materialised positional result — a create/update
 * handle to the `AtomicResult` of its type, a delete handle to `undefined`. The mapping is
 * positional in the RETURNED order (sound regardless of subset/reorder, since the runtime resolves
 * each handle by its `opIndex`).
 */
export type AtomicResults<D extends ApiDescriptor, A, Ops extends readonly AtomicHandle[]> = {
  -readonly [K in keyof Ops]: AtomicResultOf<D, A, Ops[K]>
}

/**
 * Run an atomic transaction. Invokes `build` with a recorder, collecting the operations (always
 * via the recorder's side effect, preserving op order), then posts `{ "atomic:operations": [...] }`
 * to the atomic endpoint with the ext media type as both `Content-Type` and `Accept`. The server's
 * `{ "atomic:results": [...] }` is parsed positionally — each result's `data` materialised the same
 * as a read.
 *
 * The return shape depends on what `build` returns:
 *
 * - returns a tuple of handles -> a per-op POSITIONALLY-TYPED tuple: each returned handle is
 *   resolved to its result BY ITS `opIndex` (`results[handle.opIndex]`), so the tuple is sound
 *   regardless of the order/subset the callback returns the handles in (a delete handle resolves
 *   to `undefined`);
 * - returns void/nothing -> the loose, ordered `AtomicResult[]` (backward-compatible).
 *
 * A thrown {@link JsonApiError} has each error's pointer remapped to `(opIndex, flatPath)` (the
 * failing op's type drives the flat-path inversion) before it propagates.
 */
export function runAtomic<D extends ApiDescriptor, A, W, const Ops>(
  request: JsonApiContext,
  materialiseCtx: MaterialiseContext,
  descriptor: D,
  path: string,
  build: (tx: AtomicRecorder<D, W>) => Ops,
  inputSchemas?: InputSchemas,
): Promise<Ops extends readonly AtomicHandle[] ? AtomicResults<D, A, Ops> : AtomicResult[]>
export async function runAtomic(
  request: JsonApiContext,
  materialiseCtx: MaterialiseContext,
  descriptor: ApiDescriptor,
  path: string,
  // A recorder over a loose descriptor isn't assignable from one over the caller's, whose
  // required relations differ per type, so the implementation takes the callback untyped.
  build: (tx: never) => readonly AtomicHandle[] | void,
  inputSchemas?: InputSchemas,
): Promise<AtomicResult[] | readonly (AtomicResult | undefined)[]> {
  const operations: AtomicOperation[] = []
  /** Each create and update input, checked against `inputSchemas` before the batch is sent. */
  const checks: InputCheck[] = []
  /** The wire type of each op, by index — drives the error-pointer remap. */
  const typeByOp: string[] = []
  /** The relation each relationship op writes, by index, which its pointers are remapped under. */
  const relationByOp = new Map<number, { rel: string; hasPivot: boolean }>()

  /** Throw before anything is sent when the server leaves `type` out of `operation`'s atomic kinds. */
  const allow = (type: string, operation: AtomicOperationName): void => {
    if (descriptor[type]?.atomicExcluded?.includes(operation) === true) {
      throw new Error(`Atomic batches can't ${ATOMIC_REFUSAL_VERBS[operation]} "${type}"`)
    }
  }

  const relationship = (
    verb: MutationVerb,
    { type, identity }: { type: string; identity: AtomicIdentity },
    name: string,
    members: unknown,
    opts: AtomicOperationOptions | undefined,
  ): AtomicRelationshipHandle => {
    allow(type, ATOMIC_RELATIONSHIP_OPERATIONS[verb])
    const opIndex = operations.length
    const { data } = toRelationshipDocument(members, verb === 'set' ? 'one' : 'many')
    operations.push(
      withOperationMeta(
        { op: RELATIONSHIP_OPS[verb], ref: { type, ...identity, relationship: name }, data },
        opts,
      ),
    )
    typeByOp.push(type)
    relationByOp.set(opIndex, {
      rel: name,
      hasPivot: descriptor[type]?.relations[name]?.pivot === true,
    })
    return { type, relationship: name, kind: 'relationship', opIndex }
  }

  const recorder: AtomicRecorder<ApiDescriptor, unknown> = {
    create(input, ...[opts]: [AtomicOperationOptions?]) {
      allow(input.type, 'create')
      const opIndex = operations.length
      const lid = lidFor(opIndex)
      const data = atomicResourceData(descriptor, input, { lid })
      const { type: _type, ...fields } = input
      checks.push({ type: input.type, operation: 'create', input: fields, opIndex })
      operations.push(withOperationMeta({ op: 'add', data }, opts))
      typeByOp.push(input.type)
      return { type: input.type, lid, kind: 'create', opIndex }
    },
    update(input, ...[opts]: [AtomicOperationOptions?]) {
      allow(input.type, 'update')
      const opIndex = operations.length
      const identity: AtomicIdentity =
        input.id !== undefined ? { id: input.id } : { lid: input.lid }
      const data = atomicResourceData(descriptor, input, identity)
      const { type: _type, lid: _lid, ...fields } = input as Record<string, unknown>
      // A singleton's update schema checks its id; any other type's checks the patch alone.
      const { id: _id, ...patch } = fields
      checks.push({
        type: input.type,
        operation: 'update',
        input: descriptor[input.type]?.singleton === true ? fields : patch,
        opIndex,
      })
      operations.push(
        withOperationMeta({ op: 'update', ref: { type: input.type, ...identity }, data }, opts),
      )
      typeByOp.push(input.type)
      return { type: input.type, kind: 'update', opIndex }
    },
    delete(ref, ...[opts]: [AtomicOperationOptions?]) {
      const opIndex = operations.length
      const { type, identity } = toRef(ref, 'atomic delete')
      allow(type, 'delete')
      operations.push(withOperationMeta({ op: 'remove', ref: { type, ...identity } }, opts))
      typeByOp.push(type)
      return { kind: 'delete', opIndex }
    },
    rel(ref, name) {
      const target = toRef(ref, 'atomic rel')
      if (typeof name !== 'string') {
        throw new TypeError('atomic rel requires a relationship name')
      }
      const verb =
        (v: MutationVerb) =>
        (members: unknown, ...[opts]: [AtomicOperationOptions?]) =>
          relationship(v, target, name, members, opts)
      // Over a loose descriptor no relation takes a verb, so the verbs join untyped.
      return {
        add: verb('add'),
        remove: verb('remove'),
        replace: verb('replace'),
        set: verb('set'),
      } as never
    },
  }

  // The callback always drives the recorder side effect (collecting ops in order); its RETURN
  // VALUE — when it's a tuple of handles — selects the typed positional result per handle.
  const returned = (
    build as (tx: AtomicRecorder<ApiDescriptor, unknown>) => readonly AtomicHandle[] | void
  )(recorder)

  // In batch order, so the first failing operation rejects the batch.
  for (const check of checks) {
    const failure = await inputFailure(inputSchemas, check)
    if (failure !== undefined) {
      throw failure
    }
  }

  const req: JsonApiRequest = {
    method: 'POST',
    path,
    body: { 'atomic:operations': operations },
    // Opt into the atomic extension; `execute` composes the ext media type for both
    // `Content-Type` and `Accept` (the shared media-type-negotiation path).
    ext: [ATOMIC_EXT],
  }

  let doc
  let stamp: number
  try {
    ;({ document: doc, stamp } = await executeResponse(request, req))
  } catch (error) {
    if (error instanceof JsonApiError) {
      throw withRemappedAtomicPaths(
        error,
        descriptor,
        (opIndex) => typeByOp[opIndex],
        (opIndex) => relationByOp.get(opIndex),
      )
    }
    throw error
  }

  const results = parseResults(
    doc as { ['atomic:results']?: unknown } | undefined,
    materialiseCtx,
    (opIndex) => relationByOp.has(opIndex),
    stamp,
  )

  // Loose form: the callback returned nothing, or not an all-handles array -> the ordered results
  // array (backward-compatible). The all-handles guard keeps the runtime in step with the type
  // predicate (`Ops extends readonly AtomicHandle[]`): a stray non-handle element resolves to the
  // loose AtomicResult[] the type promises rather than a row of undefined.
  const isHandleTuple =
    Array.isArray(returned) &&
    returned.every((h) => h !== null && typeof h === 'object' && 'opIndex' in h)
  if (!isHandleTuple) {
    return stampRequest(results, stamp)
  }
  // Typed-tuple form: resolve each RETURNED handle by its `opIndex` (a delete -> undefined), so
  // the tuple is sound regardless of the order/subset of handles returned. (A server returning no
  // `atomic:results` for an op yields undefined; the reference bundle always returns the created/
  // updated resource, so create/update results are typed present.)
  return stampRequest(
    returned.map((handle) => (handle.kind === 'delete' ? undefined : results[handle.opIndex])),
    stamp,
  )
}

/**
 * Build the resource `data` for an `add`/`update` op from flat input via {@link toDocument}
 * (so attributes/relationships route identically to a standalone write), then carry the op's
 * identity onto the resource: a server `id` (a create's server-assigned id is omitted; an
 * update by id keeps it) or a same-batch `lid` (a create's generated lid, or an update/remove
 * targeting an earlier op's resource).
 */
function atomicResourceData(
  descriptor: ApiDescriptor,
  input: { type: string; [field: string]: unknown },
  identity: AtomicIdentity,
): Record<string, unknown> {
  // Strip the identity keys before routing — `lid` is not an attribute, and `id` (when present
  // as a flat field) is carried via the identity, not the body. The identity is applied below.
  const { id: _id, lid: _lid, ...fields } = input as Record<string, unknown>
  const { data } = toDocument(
    descriptor,
    input.type,
    fields,
    'id' in identity ? { id: identity.id } : undefined,
  )
  const out: Record<string, unknown> = { ...data }
  if ('lid' in identity) {
    // A lid-targeted op rides a local id, never a server id.
    delete out['id']
    out['lid'] = identity.lid
  }
  return out
}

/**
 * Coerce an op's target ref (an identifier, a materialised resource, or a same-batch `{type,lid}`
 * handle) to `{ type, identity }` — `identity` an `id` or a `lid`; throws if neither is present.
 * `what` names the operation in the error.
 */
function toRef(ref: unknown, what: string): { type: string; identity: AtomicIdentity } {
  if (!isObject(ref)) {
    throw new TypeError(`${what} requires an identifier \`{ type, id }\` or \`{ type, lid }\``)
  }
  const { type, id, lid } = ref as { type?: unknown; id?: unknown; lid?: unknown }
  if (typeof type !== 'string') {
    throw new TypeError(`${what} requires a \`type\``)
  }
  if (typeof id === 'string') {
    return { type, identity: { id } }
  }
  if (typeof lid === 'string') {
    return { type, identity: { lid } }
  }
  throw new TypeError(`${what} requires an \`id\` or a \`lid\``)
}

/**
 * Parse `{ "atomic:results": [...] }` positionally, materialising each result's `data`: a
 * relationship op's as linkage, any other's as a resource, each stamped with the batch's request
 * start. An absent results array (an all-`204` batch) yields `[]`.
 */
function parseResults(
  doc: { ['atomic:results']?: unknown } | undefined,
  ctx: MaterialiseContext,
  isLinkage: (opIndex: number) => boolean,
  stamp: number,
): AtomicResult[] {
  const results = doc?.['atomic:results']
  if (!Array.isArray(results)) {
    return []
  }
  return results.map((result, opIndex) => {
    const entry = isObject(result) ? result : {}
    const data =
      entry['data'] === undefined
        ? undefined
        : stampRequest(materialise({ data: entry['data'] }, ctx, isLinkage(opIndex)), stamp)
    const out: AtomicResult = { data }
    if (isObject(entry['meta'])) {
      out.meta = entry['meta']
    }
    return out
  })
}
