/**
 * Mutation OPTION FACTORIES over the client write surface (docs/tanstack-query.md).
 *
 * Each factory returns a plain `{ mutationKey, mutationFn, meta }` object structurally compatible
 * with `@tanstack/query-core` — the user passes it to their framework's `useMutation` /
 * `injectMutation`, or to a `MutationObserver`/`mutationCache.build(...)`. The binding depends only
 * on `query-core` (framework-agnostic) and preserves the client's full static narrowing on the
 * variables (create/update input), the resolved result and the error.
 *
 * A factory sets no lifecycle callbacks. Its cache upkeep (the optimistic change and its rollback,
 * normalization on success, invalidation on settle) is described as plain data in
 * `meta[JSON_API_PLAN]`, beside the closures it needs on the options under `JSON_API_HOOKS`, and
 * carried out by {@link JsonApiMutationCache}, which the QueryClient must be built with; see
 * ./upkeep.ts for what each verb does. So the `onMutate`/`onError`/`onSuccess`/`onSettled` an app
 * spreads alongside are its own, and never replace the upkeep.
 */
import {
  type ActionBody,
  type ActionDescriptor,
  type ActionEntries,
  type ActionOutcome,
  type ActionParams,
  type ActionShape,
  type BinaryResponseType,
  type PollOptions,
  type AtomicHandle,
  type AtomicResults,
  type ApiDescriptor,
  type AtomicRecorder,
  type AtomicResult,
  type ClientTypes,
  type ErrorCodeCarrier,
  type OperationCodes,
  type WriteError,
  type CreateAttributesOf,
  type CreateInput,
  type CreateMethod,
  type DefaultAttributes,
  type DeleteArgs,
  type DeleteResult,
  type DocumentMetaOperation,
  type FieldsMap,
  type IncludePath,
  type LinkageRef,
  type MetaOption,
  type OperationMeta,
  type OptionsArg,
  type ReadAttributesOf,
  type ReadResult,
  type RelationName,
  type SetLinkage,
  type RequestMetaOf,
  type RequiresRequestMeta,
  type ResourceCountToken,
  type SingletonUpdateInput,
  type TypeName,
  type UpdateInput,
  type UpdateMethod,
  type WaitedWriteResult,
  type WaitValue,
  type WithDocumentMeta,
  type WriteOptions,
} from '@haddowg/json-api-client'
import type { MutationFunctionContext, QueryClient } from '@tanstack/query-core'
import type { Into, InsertInto, RelationInto } from './draft'
import { stampedUnlessClient } from './freshness'
import type { QueryKey } from './keys'
import { assertUpkeepRuns } from './mutation-cache'
import { scopeApi, type ScopeOption } from './scope'
import type { OperationError, ReadError, ReadFailure, ReadGuardError, ResourceId } from './read'
import {
  CUSTOM_MUTATION_KEY,
  JSON_API_HOOKS,
  JSON_API_PLAN,
  type JsonApiMutationHooks,
  type JsonApiMutationKey,
  type JsonApiMutationMeta,
  type JsonApiMutationPlan,
  type JsonApiResourceVerb,
  optimismOf,
  optimisticHooks,
  type OptimisticFn,
  type OptimisticOption,
  planKey,
  recordWrites,
  withoutTempId,
} from './upkeep'
import { scopedKey } from './keys'

/**
 * The error a JSON:API mutation rejects with: a {@link JsonApiError} carrying the client's error
 * codes `C`, a structural guard failure, or any other `Error` (the same union a read's error is).
 */
export type MutationError<C extends string = string> = ReadError<C>

/**
 * The error of write operation `Op`, such as `'create.albums'`: a {@link MutationError} typed by
 * the codes `Op` raises, its {@link JsonApiError} tagged with the write's input `I` so
 * `fieldErrors(error)` types the input's paths.
 */
export type WriteMutationError<C extends string, O, Op extends string, I> =
  | WriteError<OperationCodes<C, O, Op>, I>
  | ReadGuardError
  | ReadFailure

/** A relationship write's options, its error typed by `<verb>Relationship.<type>.<rel>` and tagged with the linkage `V` under `R`. */
type RelationMutationOptions<
  C extends string,
  O,
  Verb extends 'update' | 'add' | 'remove',
  T extends string,
  R extends string,
  V,
> = MutationOptions<
  unknown,
  V,
  WriteMutationError<C, O, `${Verb}Relationship.${T}.${R}`, { [K in R]: V }>
>

/**
 * A typed TanStack `retry` callback. Mutation options declare it, optional and never set, so
 * TanStack infers the mutation's `error` as `E`; the mutation's configured `retry` still applies.
 */
export type MutationRetry<E = MutationError> = {
  // A method, so its parameters are bivariant: options typed with `E` still fit TanStack's own
  // options typed with a wider error.
  retry(failureCount: number, error: E): boolean
}['retry']

/**
 * A TanStack-compatible mutation-options object: the mutation's key, its async `mutationFn`, the
 * `meta` carrying the plan {@link JsonApiMutationCache} runs the cache upkeep from, and the
 * closures that upkeep needs (an optimistic function, an explicit placement), under a symbol. It
 * sets no lifecycle callbacks, so the app spreads in its own (`retry`, `onSuccess`, …) freely.
 * Structurally assignable to `query-core`'s `MutationOptions` and the framework adapters'
 * `useMutation` / `injectMutation` options, so the binding needn't re-export query-core's option
 * type.
 *
 * Replace `meta` only by merging with this one (`meta: { ...options.meta, mine }`): a mutation whose
 * plan is gone throws rather than skip its upkeep.
 *
 * `TData` is the resolved result, `TVars` the input the caller passes to `mutate(vars)`, and `E`
 * the error it rejects with, which the declared (never set) `retry` carries into what
 * `useMutation`/`injectMutation` infer.
 */
export interface MutationOptions<TData, TVars, E = MutationError> {
  /**
   * `[type, verb, id?, rel?]`, as {@link mutationKeyFor} builds it (`['$atomic']` for a batch,
   * `['$custom']` or the app's own for a custom write), led by a `{ $scope }` segment in a scope.
   */
  mutationKey: JsonApiMutationKey
  mutationFn: (variables: TVars, context: MutationFunctionContext) => Promise<TData>
  meta: JsonApiMutationMeta
  /** Declared to type the mutation's `error`; never set. */
  retry?: MutationRetry<E>
  /** The closures the upkeep reads from the mutation's options. */
  readonly [JSON_API_HOOKS]?: JsonApiMutationHooks
}

/** The options of a plan's mutation, its `mutationFn` refusing to run where the upkeep can't. */
function planned<TData, TVars, E>(
  plan: JsonApiMutationPlan,
  run: (variables: TVars, context: MutationFunctionContext) => Promise<TData>,
  hooks: JsonApiMutationHooks = {},
): MutationOptions<TData, TVars, E> {
  const options: MutationOptions<TData, TVars, E> = {
    mutationKey: planKey(plan),
    mutationFn: (variables, context) => {
      assertUpkeepRuns(context)
      // The client stamps the write's result with its request's start, so it patches only data
      // older than it; anything else it resolves to is as old as the write's start.
      return stampedUnlessClient(() => run(variables, context))
    },
    meta: { [JSON_API_PLAN]: plan },
  }
  const present = Object.entries(hooks).filter(([, value]) => value !== undefined)
  return present.length === 0
    ? options
    : { ...options, [JSON_API_HOOKS]: Object.fromEntries(present) as JsonApiMutationHooks }
}

/** The plan of a write on `type`, leaving out the members it doesn't have. */
function resourcePlan(
  verb: JsonApiResourceVerb,
  type: string,
  id: string | undefined,
  rel: string | undefined,
  optimistic: OptimisticOption<never, never, never, never> | undefined,
  attachTo?: { readonly type: string; readonly id: string; readonly rel: string },
): JsonApiMutationPlan {
  const optimism = optimismOf(optimistic)
  return {
    verb,
    type,
    ...(id === undefined ? {} : { id }),
    ...(rel === undefined ? {} : { rel }),
    ...(optimism === undefined ? {} : { optimistic: optimism }),
    ...(attachTo === undefined
      ? {}
      : { attachTo: { type: attachTo.type, id: attachTo.id, rel: attachTo.rel } }),
  }
}

/**
 * The resource a create or update resolves to, its `$document.meta` typed by the members the
 * write's document declares.
 */
type WriteResource<
  D extends ApiDescriptor,
  A,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[],
  F,
  Cnt extends readonly string[],
  Op extends DocumentMetaOperation,
> = WithDocumentMeta<ReadResult<D, A, T, Inc, F, Cnt[number]>, OperationMeta<D, T, Op>>

/** The loose relationship mutations a handle offers at the `.rel(name)` boundary. */
interface RelationWrites {
  add(refs: readonly LinkageRef<string>[], opts?: LooseMetaOpts): Promise<unknown>
  remove(refs: readonly LinkageRef<string>[], opts?: LooseMetaOpts): Promise<unknown>
  replace(refs: readonly LinkageRef<string>[], opts?: LooseMetaOpts): Promise<unknown>
  set(ref: LinkageRef<string> | null, opts?: LooseMetaOpts): Promise<unknown>
}

/** The `meta` option a write sends, untyped. */
interface LooseMetaOpts {
  meta?: Readonly<Record<string, unknown>>
}

/**
 * The request `meta` a mutation factory sends with each call: the object itself, or a function
 * building it from the call's variables, so each call can send its own, such as an idempotency key.
 */
export type MutationMeta<M, V> = M | ((variables: V) => M)

/**
 * The `meta` option of a mutation factory whose write declares request `meta` `M`, as
 * {@link MetaOption} types it for the client call, given as a {@link MutationMeta}.
 */
export type MutationMetaOption<M, V> =
  MetaOption<M> extends { meta: infer Value }
    ? { meta: MutationMeta<Value, V> }
    : MetaOption<M> extends { meta?: infer Value }
      ? { meta?: MutationMeta<NonNullable<Value>, V> }
      : never

/**
 * The options a client write is called with: the factory's, with its `meta` built for `variables`
 * and the members only the cache reads (`optimistic`, `attachTo`, `clientId`) left out: as
 * arguments, none where the factory was given none.
 */
function callOptions<O extends { meta?: unknown }>(
  opts: O | undefined,
  variables: unknown,
): [O] | [] {
  if (opts === undefined) {
    return []
  }
  const {
    optimistic: _optimistic,
    attachTo: _attachTo,
    clientId: _clientId,
    ...rest
  } = opts as O & { optimistic?: unknown; attachTo?: unknown; clientId?: unknown }
  if (typeof rest.meta !== 'function') {
    return [rest as O]
  }
  return [{ ...rest, meta: (rest.meta as (variables: unknown) => unknown)(variables) } as O]
}

/** A collection type's write accessor. */
interface TypeWrites<D extends ApiDescriptor, A, W, T extends TypeName<D>> {
  create: CreateMethod<D, A, W, T>
  id(id: string): {
    update: UpdateMethod<D, A, W, T>
    delete(...opts: DeleteArgs<D, T>): Promise<DeleteResult<D, T>>
    rel(name: RelationName<D, T>): RelationWrites
  }
}

/** A singleton's write accessor: an update taking the id in its input, and its relations. */
interface SingletonWrites<D extends ApiDescriptor, A, W, T extends TypeName<D>> {
  update: UpdateMethod<D, A, W, T, SingletonUpdateInput<D, W, T>>
  rel(name: RelationName<D, T>): RelationWrites
}

/** A client narrowed to the per-type write methods the mutation factories drive. */
type WriteClient<D extends ApiDescriptor, A, W, Act = unknown> = {
  readonly '~types'?: ClientTypes<D, A, W, Act>
}

/** The per-type write accessors of a client, which {@link WriteClient} leaves to its `~types`. */
type ClientWrites<D extends ApiDescriptor, A, W> = {
  [T in TypeName<D>]: D[T] extends { singleton: true }
    ? SingletonWrites<D, A, W, T>
    : TypeWrites<D, A, W, T>
}

/** A {@link WriteClient} carrying the error codes it rejects with. */
type CodedWriteClient<
  D extends ApiDescriptor,
  A,
  W,
  C extends string = string,
  O = unknown,
  Act = unknown,
> = WriteClient<D, A, W, Act> & ErrorCodeCarrier<C, O>

/** The accessor of `type`, read as a collection type's or a singleton's. */
function writesOf<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  client: WriteClient<D, A, W>,
  type: T,
): TypeWrites<D, A, W, T> & SingletonWrites<D, A, W, T> {
  return (client as unknown as ClientWrites<D, A, W>)[type] as unknown as TypeWrites<D, A, W, T> &
    SingletonWrites<D, A, W, T>
}

/** The relationship mutations of a resource, or of a singleton when `id` is `undefined`. */
function relationWrites<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  client: WriteClient<D, A, W>,
  type: T,
  id: string | undefined,
  rel: RelationName<D, T>,
): RelationWrites {
  const accessor = writesOf(client, type)
  return id === undefined ? accessor.rel(rel) : accessor.id(id).rel(rel)
}

/**
 * The input an update of type `T` takes: its {@link UpdateInput}, with the resource's `id` for a
 * singleton, whose path carries none.
 */
export type UpdateVariables<D extends ApiDescriptor, W, T extends TypeName<D>> = D[T] extends {
  singleton: true
}
  ? SingletonUpdateInput<D, W, T>
  : UpdateInput<D, W, T>

/** The input of an update taking its resource's id in its variables: `{ id, ...patch }`. */
export type UpdateByIdVariables<D extends ApiDescriptor, W, T extends TypeName<D>> = UpdateInput<
  D,
  W,
  T
> & { readonly id: string }

/** The input of a delete taking its resource's id in its variables: `{ id }`. */
export interface DeleteByIdVariables {
  readonly id: string
}

// ── Create / update / delete ──────────────────────────────────────────────────────────────

// A create or update called through a client whose method type is still a deferred conditional.
type LooseWrite = (body: unknown, opts?: unknown) => Promise<unknown>

/**
 * The write options a create or update mutation takes: `include`/`fields`, the `withCount` write
 * `Op` advertises, and `wait` for a write that declares a `202`.
 */
export type WriteMutationOpts<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[] = [],
  F extends FieldsMap<D> = FieldsMap<D>,
  Wt = undefined,
  Op extends 'create' | 'update' = 'create',
  Cnt extends readonly ResourceCountToken<D, T, Op>[] = readonly ResourceCountToken<D, T, Op>[],
  V = unknown,
> = WriteOptions<D, T, Inc, F, Op, Cnt> & { wait?: Wt } & MutationMetaOption<
    RequestMetaOf<D, T, Op>,
    V
  >

/**
 * A parent relation a created resource is attached to: optimistically, placed by the
 * relation's rules (automatically in an unfiltered, unsorted, complete view, else by `into`), and
 * at settle, when the relation's reads are invalidated.
 */
export type AttachTo<D extends ApiDescriptor> = {
  [P in TypeName<D>]: {
    [R in RelationName<D, P>]: {
      readonly type: P
      readonly id: string
      readonly rel: R
      /** Explicit placement for the relation's views automatic placement didn't cover. */
      readonly into?: RelationInto<D, P, R> | undefined
    }
  }[RelationName<D, P>]
}[TypeName<D>]

/** The read attributes of type `T` its create input can't supply: those only the server sets. */
type ServerOnlyName<A, W, T> = Exclude<
  keyof ReadAttributesOf<A, T>,
  keyof CreateAttributesOf<W, T>
> &
  string

/**
 * The read attributes of type `T` (from the read-types map `A`, the generated `Attributes`) that
 * its create input (from the write-types map `W`, the generated `WriteAttributes`) can't supply,
 * each typed as the read type says: what an optimistic create's `complete` returns so the new row
 * can show in a list promising every attribute. One whose read value may be `null` is optional,
 * since it completes to `null` on its own. A loose `A` or `W` (no generated types) leaves it an
 * open record.
 */
export type ServerOnly<A, W, T> = string extends keyof ReadAttributesOf<A, T>
  ? Readonly<Record<string, unknown>>
  : string extends keyof CreateAttributesOf<W, T>
    ? Readonly<Record<string, unknown>>
    : {
        readonly [K in ServerOnlyName<A, W, T> as null extends ReadAttributesOf<A, T>[K]
          ? never
          : K]: ReadAttributesOf<A, T>[K]
      } & {
        readonly [K in ServerOnlyName<A, W, T> as null extends ReadAttributesOf<A, T>[K]
          ? K
          : never]?: ReadAttributesOf<A, T>[K]
      }

/** The create attributes of type `T` its input may leave out: optional in `CreateAttributesOf`. */
type OptionalCreateName<W, T> = {
  [K in keyof CreateAttributesOf<W, T>]-?: {} extends Pick<CreateAttributesOf<W, T>, K> ? K : never
}[keyof CreateAttributesOf<W, T>]

/** The create attributes of type `T` its input always holds. */
type RequiredCreateName<W, T> = Exclude<keyof CreateAttributesOf<W, T>, OptionalCreateName<W, T>>

/**
 * What an optimistic create's `complete` returns for type `T`: the {@link ServerOnly} attributes,
 * plus each create attribute the input may leave out that a read renders (one the server defaults,
 * such as a `public` flag), optional and typed as the read type says. A create attribute the input
 * always holds is refused, since the input's value always wins. A loose `A` or `W` leaves it an
 * open record.
 */
export type CreateCompletion<A, W, T> = string extends keyof ReadAttributesOf<A, T>
  ? Readonly<Record<string, unknown>>
  : string extends keyof CreateAttributesOf<W, T>
    ? Readonly<Record<string, unknown>>
    : ServerOnly<A, W, T> & {
        readonly [K in OptionalCreateName<W, T> & keyof ReadAttributesOf<A, T>]?: ReadAttributesOf<
          A,
          T
        >[K]
      } & { readonly [K in RequiredCreateName<W, T>]?: never }

/**
 * How a create is optimistic: `true`, a function, or `{ into, complete }`: where the new row goes,
 * and the values of the attributes its input lacks, so it can show as a member of a list that
 * promises them (`complete(input)`, typed {@link CreateCompletion}). A list the row still can't
 * fill takes it as a pending entry (`list.$pending()`).
 */
export type CreateOptimisticOption<D extends ApiDescriptor, A, W, T extends TypeName<D>> =
  | boolean
  | OptimisticFn<D, W, CreateInput<D, W, T>>
  | {
      /** Where the new row goes in each cached list of the type; with none, it goes in no list. */
      readonly into?: InsertInto<D, T> | undefined
      /**
       * The attributes the row's read type promises that the create's input lacks, for the input:
       * each attribute only the server sets, such as a placeholder slug derived from the title,
       * and any optional create attribute the input left out, such as `input.public ?? false`. A
       * server-only attribute whose read value may be `null` is optional here, and completes to
       * `null` when left out; a value the input holds always wins over the one returned here.
       */
      readonly complete?: ((input: CreateInput<D, W, T>) => CreateCompletion<A, W, T>) | undefined
    }

/**
 * The options a create mutation takes: the write's own, plus how it is optimistic, the parent it
 * attaches to, and the id generator for a type that takes client ids. `A` is the read-types map,
 * which types `optimistic.complete`.
 */
export type CreateMutationOpts<
  D extends ApiDescriptor,
  W,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[] = [],
  F extends FieldsMap<D> = FieldsMap<D>,
  Wt = undefined,
  Cnt extends readonly ResourceCountToken<D, T, 'create'>[] = readonly ResourceCountToken<
    D,
    T,
    'create'
  >[],
  A = DefaultAttributes<D>,
> = WriteMutationOpts<D, T, Inc, F, Wt, 'create', Cnt, CreateInput<D, W, T>> & {
  /**
   * Insert the new resource before the write: into no list unless `into` places it, and into
   * `attachTo`'s relation. It carries the id the client generated (a type whose `clientId` is
   * `required`), sent with the create, or a temporary id swapped for the server's on success. The row is completed
   * first (`complete`'s values, and `null` for each nullable attribute only the server sets); a list
   * it still can't fill takes it as a pending entry. `true`, a function, or `{ into, complete }`;
   * `false` overrides the mutation cache's default.
   */
  optimistic?: CreateOptimisticOption<D, A, W, T> | undefined
  attachTo?: AttachTo<D> | undefined
  /**
   * The id an optimistic create generates: the id sent for a type whose `clientId` is `required`,
   * and the suffix of the temporary id (`$tmp:<id>`) for any other. `crypto.randomUUID()` by default.
   */
  clientId?: (() => string) | undefined
}

/** The closures a create's options contribute. */
function createHooks(opts: {
  optimistic?: unknown
  attachTo?: { into?: unknown } | undefined
  clientId?: (() => string) | undefined
}): JsonApiMutationHooks {
  return {
    ...optimisticHooks(opts.optimistic as OptimisticOption<never, never, never, never>),
    attachInto: opts.attachTo?.into as Into<never> | undefined,
    clientId: opts.clientId,
  }
}

/**
 * The create mutation (`POST /{type}`), keyed `[type, 'create']`: `mutationFn` runs
 * `client.<type>.create(input, opts)`. Its upkeep normalizes the fresh resource on success, so any
 * query already holding it reflects it, and invalidates the type's lists on settle (a new member
 * changes collection membership), and `attachTo`'s relation. A create that declares a `202` may
 * resolve to an `Accepted` job instead, which is not normalized, unless `wait` polls it.
 *
 * When optimistic, the new resource is inserted before the write: into the lists `into` places it
 * in (never automatically: only the server knows where it belongs in a filtered, sorted or paged
 * list) and into `attachTo`'s relation.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function createMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  const Inc extends readonly IncludePath<D, T>[] = [],
  const F extends FieldsMap<D> = {},
  const Wt extends WaitValue<D, T, 'create'> = undefined,
  const Cnt extends readonly ResourceCountToken<D, T, 'create'>[] = [],
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  descriptor: D,
  type: T,
  ...[opts]: OptionsArg<
    RequiresRequestMeta<RequestMetaOf<D, T, 'create'>>,
    CreateMutationOpts<D, W, T, Inc, F, Wt, Cnt, A>
  >
): MutationOptions<
  WaitedWriteResult<D, A, T, 'create', WriteResource<D, A, T, Inc, F, Cnt, 'create'>, Wt>,
  CreateInput<D, W, T>,
  WriteMutationError<C, O, `create.${T}`, CreateInput<D, W, T>>
> {
  const accessor = writesOf(client, type)
  const options = (opts ?? {}) as CreateMutationOpts<D, W, T, Inc, F, Wt, Cnt, A>
  return planned(
    resourcePlan(
      'create',
      type,
      undefined,
      undefined,
      options.optimistic as never,
      options.attachTo,
    ),
    (input: CreateInput<D, W, T>) =>
      (accessor.create as LooseWrite)(withoutTempId(input), ...callOptions(opts, input)) as Promise<
        WaitedWriteResult<D, A, T, 'create', WriteResource<D, A, T, Inc, F, Cnt, 'create'>, Wt>
      >,
    createHooks(options),
  )
}

/**
 * The update mutation (`PATCH /{type}/{id}`), keyed `[type, 'update', id]`: `mutationFn` runs
 * `client.<type>.id(id).update(patch, opts)`. An update only changes a node's attributes/linkage,
 * so its upkeep PATCHES the result across the cache via `normalize` on success (no refetch), and
 * invalidates the reads of each relation the patch changes on settle. When optimistic, the patch is
 * applied through an optimistic draft before the write and rolled back on error: its attributes on
 * every cached copy that holds them, and its relations as a relationship `set` or `replace` would
 * apply them. An update that declares a `202` may resolve to an `Accepted` job, which is not
 * normalized, unless `wait` polls it.
 *
 * A singleton (`PATCH /inbox`) takes `undefined` for the id, is keyed `[type, 'update']`, and runs
 * `client.<type>.update(input)`, whose input carries the resource's `id` for the body.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function updateMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  const Inc extends readonly IncludePath<D, T>[] = [],
  const F extends FieldsMap<D> = {},
  const Wt extends WaitValue<D, T, 'update'> = undefined,
  const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  descriptor: D,
  type: T,
  id: ResourceId<D, T>,
  ...[opts]: OptionsArg<
    RequiresRequestMeta<RequestMetaOf<D, T, 'update'>>,
    UpdateMutationOpts<D, T, Inc, F, Wt, Cnt, UpdateVariables<D, W, T>, W>
  >
): MutationOptions<
  WaitedWriteResult<D, A, T, 'update', WriteResource<D, A, T, Inc, F, Cnt, 'update'>, Wt>,
  UpdateVariables<D, W, T>,
  WriteMutationError<C, O, `update.${T}`, UpdateVariables<D, W, T>>
> {
  const accessor = writesOf(client, type)
  const resource: string | undefined = id
  const optimistic = opts?.optimistic as OptimisticOption<never, never, never, never> | undefined
  return planned(
    resourcePlan('update', type, resource, undefined, optimistic),
    (patch: UpdateVariables<D, W, T>) =>
      ((resource === undefined ? accessor.update : accessor.id(resource).update) as LooseWrite)(
        patch,
        ...callOptions(opts, patch),
      ) as Promise<
        WaitedWriteResult<D, A, T, 'update', WriteResource<D, A, T, Inc, F, Cnt, 'update'>, Wt>
      >,
    optimisticHooks(optimistic),
  )
}

/** An update taking its resource's id in its variables, keyed `[type, 'update']`. */
function updateByIdMutationOptions<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  client: WriteClient<D, A, W>,
  type: T,
  opts: { optimistic?: unknown; meta?: unknown } | undefined,
): MutationOptions<unknown, UpdateByIdVariables<D, W, T>> {
  const accessor = writesOf(client, type)
  const optimistic = opts?.optimistic as OptimisticOption<never, never, never, never> | undefined
  return planned(
    resourcePlan('update', type, undefined, undefined, optimistic),
    (variables: UpdateByIdVariables<D, W, T>) => {
      const { id, ...patch } = variables as { id: string } & Record<string, unknown>
      return (accessor.id(id).update as LooseWrite)(patch, ...callOptions(opts, variables))
    },
    optimisticHooks(optimistic),
  )
}

/** How a delete is optimistic. */
export interface DeleteMutationOpts<
  D extends ApiDescriptor = ApiDescriptor,
  W = unknown,
  V = void,
> {
  /**
   * Remove the resource from every cached list, relation and slot before the write (`evict`),
   * restored on error. `true` or a function; `false` overrides the mutation cache's default.
   */
  optimistic?: boolean | OptimisticFn<D, W, V> | undefined
}

/**
 * The options of a delete mutation: how it is optimistic and, when its request document declares
 * `meta`, that `meta`, required when a member is. `V` is the delete's variables.
 */
export type DeleteMutationArgs<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  W = unknown,
  V = void,
> = [RequestMetaOf<D, T, 'delete'>] extends [never]
  ? [opts?: DeleteMutationOpts<D, W, V>]
  : OptionsArg<
      RequiresRequestMeta<RequestMetaOf<D, T, 'delete'>>,
      MutationMetaOption<RequestMetaOf<D, T, 'delete'>, V> & DeleteMutationOpts<D, W, V>
    >

/**
 * The delete mutation (`DELETE /{type}/{id}`), keyed `[type, 'delete', id]`: `mutationFn` runs
 * `client.<type>.id(id).delete()` (resolves the `meta` of the meta-only `200` the delete declares,
 * else `void`), with the request `meta` a delete declaring it takes. On success its upkeep removes
 * the resource's own reads (which would otherwise refetch into a 404), and on settle invalidates the
 * type's lists and every other query that held it. When optimistic, the resource is evicted from
 * every cached list, relation and slot before the write and restored on error.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function deleteMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  type: T,
  id: string,
  ...[opts]: DeleteMutationArgs<D, T, W>
): MutationOptions<DeleteResult<D, T>, void, OperationError<MutationError<C>, O, `delete.${T}`>> {
  const accessor = writesOf(client, type)
  const remove = accessor.id(id).delete as (opts?: unknown) => Promise<DeleteResult<D, T>>
  const optimistic = (opts as DeleteMutationOpts | undefined)?.optimistic as
    | OptimisticOption<never, never, never, never>
    | undefined
  return planned(
    resourcePlan('delete', type, id, undefined, optimistic),
    () => remove(...callOptions(opts as { meta?: unknown } | undefined, undefined)),
    optimisticHooks(optimistic),
  )
}

/** A delete taking its resource's id in its variables, keyed `[type, 'delete']`. */
function deleteByIdMutationOptions<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  client: WriteClient<D, A, W>,
  type: T,
  opts: { optimistic?: unknown; meta?: unknown } | undefined,
): MutationOptions<DeleteResult<D, T>, DeleteByIdVariables> {
  const accessor = writesOf(client, type)
  const optimistic = opts?.optimistic as OptimisticOption<never, never, never, never> | undefined
  return planned(
    resourcePlan('delete', type, undefined, undefined, optimistic),
    (variables: DeleteByIdVariables) =>
      (accessor.id(variables.id).delete as (opts?: unknown) => Promise<DeleteResult<D, T>>)(
        ...callOptions(opts, variables),
      ),
    optimisticHooks(optimistic),
  )
}

// ── Relationship mutations ──────────────────────────────────────────────────────────────────

/** Options for a relationship mutation: how it is optimistic (default: the mutation cache's), and its request `meta`. */
export interface RelationshipMutationOpts<
  V = never,
  D extends ApiDescriptor = ApiDescriptor,
  T extends TypeName<D> = TypeName<D>,
  R extends RelationName<D, T> = RelationName<D, T>,
> {
  /**
   * Apply the membership change immediately through an optimistic draft, rolled back on error: to
   * the parent's cached related and relationship reads (every page variant, infinite pages too)
   * and to the relation's slot on every cached copy of the parent. A member removed leaves every
   * view. A member added goes, at the end, into each view that is unfiltered, unsorted and
   * complete, and into the others `into` places it in, as an identifier where the view holds
   * identifiers and as the richest cached copy (or the ref itself, when it carries the attributes)
   * where it holds resources; where no copy fits, the parent reports it through `$pending(rel)`
   * instead. The relation is still invalidated on settle so the server reconciles. `true`, a
   * function, or `{ into }`; `false` overrides the mutation cache's default.
   */
  optimistic?: OptimisticOption<D, unknown, V, RelationInto<D, T, R>> | undefined
  /**
   * The top-level `meta` the write sends, for a relation whose write declares it: the object, or a
   * function building it from the call's refs.
   */
  meta?: MutationMeta<Readonly<Record<string, unknown>>, V>
}

/** The plan and closures of a relationship verb. */
function relationshipMutation<V, TData = unknown, E = MutationError>(
  verb: 'add' | 'remove' | 'replace' | 'set',
  type: string,
  id: string | undefined,
  rel: string,
  opts: RelationshipMutationOpts<V, never, never, never> | undefined,
  run: (variables: V) => Promise<TData>,
): MutationOptions<TData, V, E> {
  const optimistic = opts?.optimistic as OptimisticOption<never, never, never, never> | undefined
  return planned(resourcePlan(verb, type, id, rel, optimistic), run, optimisticHooks(optimistic))
}

/**
 * A to-one relationship `set` (`PATCH …/relationships/{rel}` with a single ref or `null`, whichever
 * the relation's update takes), keyed
 * `[type, 'set', id, rel]`: `mutationFn` runs `client.<type>.id(id).rel(rel).set(ref)`. A `set`
 * changes which resource the to-one points at — linkage, not collection membership and not a node
 * attribute — so its upkeep normalizes the response (linkage) on success and invalidates the
 * PARENT's reads of the relation, and the parent itself, on settle. When optimistic, the parent's
 * cached relationship/related reads and its relation slot on every cached copy swap to the new
 * value (or `null`) before the write, where it fits, and roll back on error.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function setRelationshipMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  descriptor: D,
  type: T,
  id: ResourceId<D, T>,
  rel: R,
  opts?: RelationshipMutationOpts<SetLinkage<D, T, R, LinkageRef<string>>, D, T, R>,
): RelationMutationOptions<C, O, 'update', T, R, SetLinkage<D, T, R, LinkageRef<string>>> {
  return relationshipMutation(
    'set',
    type,
    id,
    rel,
    opts as never,
    (ref: SetLinkage<D, T, R, LinkageRef<string>>) =>
      relationWrites(client, type, id, rel).set(
        ref,
        ...(callOptions(opts, ref) as [LooseMetaOpts?]),
      ),
  )
}

/**
 * A to-many relationship `replace` (`PATCH …/relationships/{rel}` with the full new set), keyed
 * `[type, 'replace', id, rel]`: `mutationFn` runs `client.<type>.id(id).rel(rel).replace(refs)`. A
 * full replacement resets the relation's membership, so its upkeep normalizes the response (the
 * new linkage) on success and invalidates the parent's reads of the relation on settle. When
 * optimistic, the cached membership is swapped to `refs` and rolled back on error.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function replaceRelationshipMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  descriptor: D,
  type: T,
  id: ResourceId<D, T>,
  rel: R,
  opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
): RelationMutationOptions<C, O, 'update', T, R, readonly LinkageRef<string>[]> {
  return relationshipMutation(
    'replace',
    type,
    id,
    rel,
    opts as never,
    (refs: readonly LinkageRef<string>[]) =>
      relationWrites(client, type, id, rel).replace(
        refs,
        ...(callOptions(opts, refs) as [LooseMetaOpts?]),
      ),
  )
}

/**
 * A to-many relationship `add` (`POST …/relationships/{rel}`), keyed `[type, 'add', id, rel]`:
 * `mutationFn` runs `client.<type>.id(id).rel(rel).add(refs)`. Adding changes the relation's
 * membership, so its upkeep invalidates the parent's reads of the relation on settle (a patch can't
 * insert linkage members). When optimistic, the added refs are placed in the cached membership
 * where they fit (see {@link RelationshipMutationOpts.optimistic}, deduplicated by `type:id`) and
 * rolled back on error.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function addRelationshipMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  type: T,
  id: ResourceId<D, T>,
  rel: R,
  opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
): RelationMutationOptions<C, O, 'add', T, R, readonly LinkageRef<string>[]> {
  return relationshipMutation(
    'add',
    type,
    id,
    rel,
    opts as never,
    (refs: readonly LinkageRef<string>[]) =>
      relationWrites(client, type, id, rel).add(
        refs,
        ...(callOptions(opts, refs) as [LooseMetaOpts?]),
      ),
  )
}

/**
 * A to-many relationship `remove` (`DELETE …/relationships/{rel}`), keyed
 * `[type, 'remove', id, rel]`: `mutationFn` runs `client.<type>.id(id).rel(rel).remove(refs)`.
 * Removing changes the relation's membership, so its upkeep invalidates the parent's reads of the
 * relation on settle. When optimistic, the removed refs are dropped from the cached membership and
 * rolled back on error.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function removeRelationshipMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  R extends RelationName<D, T>,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  type: T,
  id: ResourceId<D, T>,
  rel: R,
  opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
): RelationMutationOptions<C, O, 'remove', T, R, readonly LinkageRef<string>[]> {
  return relationshipMutation(
    'remove',
    type,
    id,
    rel,
    opts as never,
    (refs: readonly LinkageRef<string>[]) =>
      relationWrites(client, type, id, rel).remove(
        refs,
        ...(callOptions(opts, refs) as [LooseMetaOpts?]),
      ),
  )
}

// ── Atomic (a thin passthrough) ─────────────────────────────────────────────────────────────

/**
 * A thin atomic-batch mutation (`POST /operations`), keyed `['$atomic']`: `mutationFn` forwards the
 * `build` callback to `client.atomic(build)`. The variables are the build callback, which may
 * record any operation and return anything, and the result is the loose, ordered `AtomicResult[]`.
 * Its upkeep runs the materialised results through `normalize` on success so any updated resource
 * patches across the cache.
 *
 * When it settles, each operation it recorded invalidates what a write of its own would: a create
 * its type's lists, a delete those and every query holding the resource, a relationship operation
 * its relation's reads. A deleted resource's own reads are removed. For a batch with an optimistic
 * change, use {@link jsonApiMutationOptions} with a `mutationFn` calling `client.atomic(...)`.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 * @param _descriptor The descriptor, which types the batch's recorder.
 */
export function atomicMutationOptions<
  D extends ApiDescriptor,
  A,
  W,
  C extends string = string,
  O = Record<never, never>,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O>,
  _descriptor: D,
): MutationOptions<
  AtomicResult[],
  (tx: AtomicRecorder<D, W>) => unknown,
  OperationError<MutationError<C>, O, 'atomic.operations'>
> {
  return planned({ verb: 'atomic' }, (build, context) =>
    // The variables are the build itself, whose return type isn't known here, so the result is the
    // loose `AtomicResult[]`; the bound `writes.atomic(build)` types it by the handles returned.
    runBatch(client, build as LooseBuild, context),
  ) as never
}

type LooseBuild = (tx: object) => unknown

/** Run a batch, noting what it records for the upkeep to invalidate by. */
function runBatch(
  client: unknown,
  build: LooseBuild,
  context: MutationFunctionContext,
): Promise<unknown> {
  return (client as { atomic: (b: LooseBuild) => Promise<unknown> }).atomic((tx) =>
    build(recordWrites(tx, context)),
  )
}

/** The error a batch rejects with. */
type AtomicError<C extends string, O> = OperationError<MutationError<C>, O, 'atomic.operations'>

/** What a batch resolves to: a result per handle its build returns, else every result in order. */
export type AtomicMutationResult<
  D extends ApiDescriptor,
  A,
  Ops,
> = Ops extends readonly AtomicHandle[] ? AtomicResults<D, A, Ops> : AtomicResult[]

/** The bound batch factory, `writes.atomic`. */
export interface AtomicMutationApi<D extends ApiDescriptor, A, W, C extends string, O> {
  /**
   * An atomic batch as one mutation. `build` records its operations from the mutation's variables,
   * and the handles it returns type the result:
   *
   * ```ts
   * const publish = writes.atomic((tx, input: { title: string }) => {
   *   const album = tx.create({ type: 'albums', title: input.title })
   *   return [album]
   * })
   * ```
   *
   * It sends what it records in one all-or-nothing request, and invalidates what each operation
   * would have on its own.
   */
  atomic<const Ops, V = void>(
    build: (tx: AtomicRecorder<D, W>, variables: V) => Ops,
  ): MutationOptions<AtomicMutationResult<D, A, Ops>, V, AtomicError<C, O>>
}

// ── Custom actions ─────────────────────────────────────────────────────────────────────────

/** How an action's mutation keeps the cache up to date, beside the options of the call itself. */
export interface ActionUpkeepOpts<D extends ApiDescriptor, W, V> {
  /**
   * What the action may have changed that its answer doesn't show, invalidated when it settles: a
   * type's lists by its name, or any reads by a key prefix. It replaces the default, which is the
   * lists of the action's own type, and the resource's reads when the answer isn't that resource.
   * `false` invalidates nothing, as an action the server declares read-only does by default.
   */
  invalidates?: Invalidates<D, V> | undefined
  /** The change to predict before the action runs, made through a draft and rolled back on error. */
  optimistic?: OptimisticFn<D, W, V> | false | undefined
}

/** The `meta` option of an action declaring request `meta` `M`; nothing for one declaring none. */
type ActionMeta<M, V> = [M] extends [never] ? unknown : MutationMetaOption<M, V>

/** The mutation factory of one action. Its type parameters are the client method's. */
type ActionMutation<
  D extends ApiDescriptor,
  A,
  W,
  Act,
  E,
  C extends string,
  O,
  Op extends string,
  P extends ActionParams<D, Act> = ActionParams<D, Act>,
> = <
  const Ct extends P['contentType'] = P['defaultContentType'],
  const M extends P['accept'] = P['defaultAccept'],
  RT extends BinaryResponseType = 'blob',
  const Inc extends readonly P['include'][] = [],
  const F extends FieldsMap<D> = {},
  const Cnt extends readonly P['count'][] = [],
  const Wt extends boolean | PollOptions | undefined = undefined,
>(
  ...opts: OptionsArg<
    RequiresRequestMeta<P['meta']>,
    ActionShape<D, Act, Ct, M, RT, Inc, F, Cnt, Wt> &
      ActionMeta<P['meta'], ActionBody<D, W, Act, E, Ct>> &
      ActionUpkeepOpts<D, W, ActionBody<D, W, Act, E, Ct>>
  >
) => MutationOptions<
  ActionOutcome<D, A, Act, E, M, RT, Inc, F, Cnt[number], Wt>,
  ActionBody<D, W, Act, E, Ct>,
  WriteMutationError<C, O, Op, ActionBody<D, W, Act, E, Ct>>
>

/**
 * The custom actions of a type at one scope, each a mutation factory named as the client's method
 * is: `writes.albums.id('1').actions.restore()`.
 */
export type ActionMutations<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  S extends 'collection' | 'resource',
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> = {
  [N in keyof ActionEntries<D, T, S, Act>]: ActionEntries<D, T, S, Act>[N] extends {
    descriptor: infer Entry
    types: infer E
  }
    ? ActionMutation<D, A, W, Entry, E, C, O, `action.${T}.${Extract<N, string>}`>
    : never
}

/** The action factories an accessor carries. */
export interface ActionMutationApi<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  S extends 'collection' | 'resource',
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> {
  /**
   * The custom actions, by name. Each takes the client method's options and
   * {@link ActionUpkeepOpts}, and its mutation the action's body as its variables. Its answer
   * updates every cached copy, and the type's lists are read again unless `invalidates` says
   * otherwise:
   *
   * ```ts
   * writes.albums.id('1').actions.restore()
   * writes.albums.actions.archive({ filter: { label: 'XL' }, invalidates: ['albums', 'tracks'] })
   * ```
   *
   * Keyed `[type, 'action', id?, name]`.
   */
  readonly actions: ActionMutations<D, A, W, T, S, C, O, Act>
}

/** The action factories over the client's accessor for a type, a resource or a singleton. */
function actionMutations(
  client: unknown,
  descriptor: ApiDescriptor,
  type: string,
  scope: 'collection' | 'resource',
  id?: string,
): never {
  const declared = descriptor[type]?.actions ?? {}
  const factories: Record<string, unknown> = {}
  for (const [name, action] of Object.entries(declared)) {
    if (action.scope === scope) {
      factories[name] = (opts?: Record<string, unknown>) =>
        actionOptions(client, action, scope, type, id, name, opts)
    }
  }
  return factories as never
}

function actionOptions(
  client: unknown,
  action: ActionDescriptor,
  scope: 'collection' | 'resource',
  type: string,
  id: string | undefined,
  name: string,
  opts: Record<string, unknown> | undefined,
): MutationOptions<unknown, unknown> {
  const { invalidates, optimistic, ...rest } = (opts ?? {}) as ActionUpkeepOpts<
    ApiDescriptor,
    unknown,
    unknown
  > &
    Record<string, unknown>
  const byDefault = invalidates === undefined && action.readOnly !== true
  return customMutation<unknown, unknown>(
    {
      mutationKey: [type, 'action', ...(id === undefined ? [] : [id]), name],
      mutationFn: (variables) => {
        const accessor = (client as Record<string, { id(id: string): unknown }>)[type]!
        const { actions } = (id === undefined ? accessor : accessor.id(id)) as {
          actions: Record<string, (...args: unknown[]) => Promise<unknown>>
        }
        return actions[name]!(
          ...(action.input === 'none' && action.inputMedia === undefined ? [] : [variables]),
          ...(Object.keys(rest).length === 0 ? [] : callOptions(rest, variables)),
        )
      },
      optimistic,
      invalidates: byDefault ? [type] : invalidates,
    },
    byDefault && scope === 'resource' ? { type, id } : undefined,
  )
}

// ── Custom writes ───────────────────────────────────────────────────────────────────────────

/** What to invalidate: the lists of a type, by its name, or the reads under a key prefix. */
export type InvalidationTarget<D extends ApiDescriptor = ApiDescriptor> = TypeName<D> | QueryKey

/** What a write invalidates: the targets, a function of its variables naming them, or nothing. */
export type Invalidates<D extends ApiDescriptor = ApiDescriptor, V = unknown> =
  | readonly InvalidationTarget<D>[]
  | ((variables: V) => readonly InvalidationTarget<D>[])
  | false

/** What {@link jsonApiMutationOptions} takes. */
export interface JsonApiMutationConfig<
  TData,
  TVars,
  D extends ApiDescriptor = ApiDescriptor,
  W = unknown,
> {
  /** The write: a custom action, `client.atomic(...)`, or anything resolving a materialised value. */
  mutationFn: (variables: TVars, context: MutationFunctionContext) => Promise<TData>
  /** The mutation's key; `['$custom']` by default. Led by `{ $scope }` in a scope. */
  mutationKey?: readonly string[] | undefined
  /**
   * The change to predict before the write, made through a draft and rolled back on error. A
   * custom write has no built-in change, so `draft.applyDefault()` does nothing.
   */
  optimistic?: OptimisticFn<D, W, TVars> | false | undefined
  /**
   * What to invalidate when the write settles, by the last overlapping write to settle: a type's
   * lists by its name, or any reads by a key prefix. Nothing by default.
   */
  invalidates?: Invalidates<D, TVars> | undefined
  /** The scope the write's server is cached in, when several share the QueryClient. */
  scope?: string | undefined
  /**
   * The descriptor, to type the draft `optimistic` receives. Only its type is used: the upkeep runs
   * with the descriptor installed on the QueryClient for the scope.
   */
  descriptor?: D | undefined
}

/**
 * The options of any write, with the lifecycle of the JSON:API write factories: its
 * `optimistic` function applied through a draft after the reads it could be overwritten by are
 * cancelled, rolled back on error; its result normalized on success (unless it is an `Accepted`
 * job); and `invalidates`' keys invalidated on settle, by the last overlapping write to settle.
 *
 * ```ts
 * useMutation(
 *   jsonApiMutationOptions({
 *     mutationFn: (albumId: string) => client.albums.id(albumId).actions.publish(),
 *     optimistic: (draft, albumId) => draft.patch('albums', albumId, { status: 'published' }),
 *     invalidates: (albumId) => ['albums', resourceKey('albums', albumId)],
 *   }),
 * )
 * ```
 */
export function jsonApiMutationOptions<
  TData,
  TVars,
  D extends ApiDescriptor = ApiDescriptor,
  W = unknown,
>(config: JsonApiMutationConfig<TData, TVars, D, W>): MutationOptions<TData, TVars> {
  return customMutation(config)
}

/** A custom write's options; `changes` is the resource an action acts on, when its reads are its to refresh. */
function customMutation<TData, TVars, D extends ApiDescriptor = ApiDescriptor, W = unknown>(
  config: JsonApiMutationConfig<TData, TVars, D, W>,
  changes?: { readonly type: string; readonly id: string | undefined },
): MutationOptions<TData, TVars> {
  const { scope } = config
  const optimistic = typeof config.optimistic === 'function' ? config.optimistic : undefined
  const plan: JsonApiMutationPlan = {
    verb: 'custom',
    ...(config.optimistic === false ? { optimistic: false } : {}),
    ...(scope === undefined ? {} : { scope }),
  }
  const options = planned<TData, TVars, MutationError>(
    plan,
    () => Promise.reject(new Error('unreachable')),
    {
      optimistic: optimistic as never,
      invalidates: (config.invalidates === false
        ? undefined
        : config.invalidates) as JsonApiMutationHooks['invalidates'],
      changes,
    },
  )
  return {
    ...options,
    mutationKey: scopedKey(config.mutationKey ?? CUSTOM_MUTATION_KEY, scope),
    mutationFn: (variables, context) => {
      assertUpkeepRuns(context)
      return stampedUnlessClient(() => config.mutationFn(variables, context))
    },
  }
}

// ── Bound per-type mutation API (sugar over the standalone factories) ────────────────────────

/**
 * Extra options for an `update(...)` mutation: the write `include`/`fields`, the update's
 * `withCount`, `wait` for an update that declares a `202`, plus how it is optimistic: `true`, a
 * function, or `{ into }` placing the members of the relations the patch changes; `false`
 * overrides the mutation cache's default.
 */
export type UpdateMutationOpts<
  D extends ApiDescriptor,
  T extends TypeName<D>,
  Inc extends readonly IncludePath<D, T>[] = [],
  F extends FieldsMap<D> = FieldsMap<D>,
  Wt = undefined,
  Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = readonly ResourceCountToken<
    D,
    T,
    'update'
  >[],
  V = unknown,
  W = unknown,
> = WriteMutationOpts<D, T, Inc, F, Wt, 'update', Cnt, V> & {
  optimistic?: OptimisticOption<D, W, V> | undefined
}

/**
 * The relationship-mutation option factories for one relation
 * (`api.<type>.id(id).rel(rel).add(...)`). Refs are typed loosely (`LinkageRef<string>`), parity
 * with the read API; an `into` is typed by the relation, and a `set` takes `null` only where the
 * relation's update takes it. Each accepts an optional
 * {@link RelationshipMutationOpts}.
 */
export interface RelationMutationApi<
  D extends ApiDescriptor = ApiDescriptor,
  T extends TypeName<D> = TypeName<D>,
  R extends RelationName<D, T> = RelationName<D, T>,
  C extends string = string,
  O = Record<never, never>,
> {
  add(
    opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
  ): RelationMutationOptions<C, O, 'add', T, R, readonly LinkageRef<string>[]>
  remove(
    opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
  ): RelationMutationOptions<C, O, 'remove', T, R, readonly LinkageRef<string>[]>
  replace(
    opts?: RelationshipMutationOpts<readonly LinkageRef<string>[], D, T, R>,
  ): RelationMutationOptions<C, O, 'update', T, R, readonly LinkageRef<string>[]>
  set(
    opts?: RelationshipMutationOpts<SetLinkage<D, T, R, LinkageRef<string>>, D, T, R>,
  ): RelationMutationOptions<C, O, 'update', T, R, SetLinkage<D, T, R, LinkageRef<string>>>
}

/** The id-scoped mutation option factories (`api.<type>.id(id).update(...)` etc.). */
export interface HandleMutationApi<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> extends ActionMutationApi<D, A, W, T, 'resource', C, O, Act> {
  update<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Wt extends WaitValue<D, T, 'update'> = undefined,
    const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
  >(
    ...opts: OptionsArg<
      RequiresRequestMeta<RequestMetaOf<D, T, 'update'>>,
      UpdateMutationOpts<D, T, Inc, F, Wt, Cnt, UpdateInput<D, W, T>, W>
    >
  ): MutationOptions<
    WaitedWriteResult<D, A, T, 'update', WriteResource<D, A, T, Inc, F, Cnt, 'update'>, Wt>,
    UpdateInput<D, W, T>,
    WriteMutationError<C, O, `update.${T}`, UpdateInput<D, W, T>>
  >
  delete(
    ...opts: DeleteMutationArgs<D, T, W>
  ): MutationOptions<DeleteResult<D, T>, void, OperationError<MutationError<C>, O, `delete.${T}`>>
  rel<R extends RelationName<D, T>>(name: R): RelationMutationApi<D, T, R, C, O>
}

/** The per-type mutation option factories, with `queryClient`/`client`/`descriptor`/`type` pre-applied. */
export interface TypeMutationApi<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> extends ActionMutationApi<D, A, W, T, 'collection', C, O, Act> {
  create<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Wt extends WaitValue<D, T, 'create'> = undefined,
    const Cnt extends readonly ResourceCountToken<D, T, 'create'>[] = [],
  >(
    ...opts: OptionsArg<
      RequiresRequestMeta<RequestMetaOf<D, T, 'create'>>,
      CreateMutationOpts<D, W, T, Inc, F, Wt, Cnt, A>
    >
  ): MutationOptions<
    WaitedWriteResult<D, A, T, 'create', WriteResource<D, A, T, Inc, F, Cnt, 'create'>, Wt>,
    CreateInput<D, W, T>,
    WriteMutationError<C, O, `create.${T}`, CreateInput<D, W, T>>
  >
  /**
   * The update of any resource of the type, taking its id in the variables
   * (`mutate({ id, ...patch })`), so one mutation serves a whole list. Keyed `[type, 'update']`: a
   * filter on one resource's writes matches on the variables instead.
   */
  update<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Wt extends WaitValue<D, T, 'update'> = undefined,
    const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
  >(
    ...opts: OptionsArg<
      RequiresRequestMeta<RequestMetaOf<D, T, 'update'>>,
      UpdateMutationOpts<D, T, Inc, F, Wt, Cnt, UpdateByIdVariables<D, W, T>, W>
    >
  ): MutationOptions<
    WaitedWriteResult<D, A, T, 'update', WriteResource<D, A, T, Inc, F, Cnt, 'update'>, Wt>,
    UpdateByIdVariables<D, W, T>,
    WriteMutationError<C, O, `update.${T}`, UpdateByIdVariables<D, W, T>>
  >
  /**
   * The delete of any resource of the type, taking its id in the variables (`mutate({ id })`).
   * Keyed `[type, 'delete']`.
   */
  delete(
    ...opts: DeleteMutationArgs<D, T, W, DeleteByIdVariables>
  ): MutationOptions<
    DeleteResult<D, T>,
    DeleteByIdVariables,
    OperationError<MutationError<C>, O, `delete.${T}`>
  >
  id(id: string): HandleMutationApi<D, A, W, T, C, O, Act>
}

/**
 * A singleton's mutation option factories (`api.inboxes.update()`), which take no id, as the
 * client's singleton accessor doesn't. The update's variables carry the resource's `id`.
 */
export interface SingletonMutationApi<
  D extends ApiDescriptor,
  A,
  W,
  T extends TypeName<D>,
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> extends ActionMutationApi<D, A, W, T, 'resource', C, O, Act> {
  update<
    const Inc extends readonly IncludePath<D, T>[] = [],
    const F extends FieldsMap<D> = {},
    const Wt extends WaitValue<D, T, 'update'> = undefined,
    const Cnt extends readonly ResourceCountToken<D, T, 'update'>[] = [],
  >(
    ...opts: OptionsArg<
      RequiresRequestMeta<RequestMetaOf<D, T, 'update'>>,
      UpdateMutationOpts<D, T, Inc, F, Wt, Cnt, SingletonUpdateInput<D, W, T>, W>
    >
  ): MutationOptions<
    WaitedWriteResult<D, A, T, 'update', WriteResource<D, A, T, Inc, F, Cnt, 'update'>, Wt>,
    SingletonUpdateInput<D, W, T>,
    WriteMutationError<C, O, `update.${T}`, SingletonUpdateInput<D, W, T>>
  >
  rel<R extends RelationName<D, T>>(name: R): RelationMutationApi<D, T, R, C, O>
}

/**
 * The bound mutation API: one {@link TypeMutationApi} per wire type (`api.albums.create()`), or a
 * {@link SingletonMutationApi} for a singleton type.
 */
export type MutationApi<
  D extends ApiDescriptor,
  A,
  W,
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
> = {
  [T in TypeName<D>]: D[T] extends { singleton: true }
    ? SingletonMutationApi<D, A, W, T, C, O, Act>
    : TypeMutationApi<D, A, W, T, C, O, Act>
} & AtomicMutationApi<D, A, W, C, O>

/**
 * Bind a client + QueryClient to the per-type mutation option factories:
 * `createMutationApi(queryClient, client, descriptor).albums.id('1').update({ optimistic: true })`
 * returns the same `MutationOptions` as the standalone {@link updateMutationOptions}, with the
 * common arguments pre-applied. A Proxy (descriptor-keyed type validity is enforced by the static
 * `MutationApi` shape) — no per-type allocation until first access.
 *
 * `options.scope` scopes every mutation, for a server sharing the QueryClient with another: its
 * key is led by `{ $scope }`, and its plan carries the scope, so the upkeep runs against the
 * descriptor installed for that scope and invalidates and patches only that scope's queries.
 *
 * @param queryClient Deprecated and ignored: the upkeep runs on the QueryClient the mutation runs
 * on. Kept so existing calls compile; it will be removed in a future major.
 */
export function createMutationApi<
  D extends ApiDescriptor,
  A,
  W,
  C extends string = string,
  O = Record<never, never>,
  Act = unknown,
>(
  queryClient: QueryClient,
  client: CodedWriteClient<D, A, W, C, O, Act>,
  descriptor: D,
  options: ScopeOption = {},
): MutationApi<D, A, W, C, O, Act> {
  return scopeApi(unscopedMutationApi(queryClient, client, descriptor), options.scope) as never
}

// The bound API's factories, called loosely: the static `MutationApi` shape types every call.
type Loose = (...args: unknown[]) => never

/** The bound mutation API, unscoped. */
function unscopedMutationApi<D extends ApiDescriptor, A, W>(
  queryClient: QueryClient,
  client: WriteClient<D, A, W>,
  descriptor: D,
): MutationApi<D, A, W> {
  const cache = new Map<string, unknown>()
  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      if (typeof prop !== 'string') {
        return undefined
      }
      let api = cache.get(prop)
      if (api === undefined) {
        const type = prop as TypeName<D>
        if (prop === 'atomic') {
          api = (build: (tx: object, variables: unknown) => unknown) =>
            planned({ verb: 'atomic' }, (variables, context) =>
              runBatch(client, (tx) => build(tx, variables), context),
            )
          cache.set(prop, api)
          return api
        }
        api =
          descriptor[type]?.singleton === true
            ? singletonMutationApi(queryClient, client, descriptor, type)
            : typeMutationApi(queryClient, client, descriptor, type)
        cache.set(prop, api)
      }
      return api
    },
  }) as MutationApi<D, A, W>
}

/** The relation factories of one parent (`id` `undefined` for a singleton). */
function relationMutationApi<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  queryClient: QueryClient,
  client: WriteClient<D, A, W>,
  descriptor: D,
  type: T,
  id: ResourceId<D, T>,
  name: RelationName<D, T>,
): RelationMutationApi<D, T> {
  return {
    add: (opts) =>
      (addRelationshipMutationOptions as Loose)(queryClient, client, type, id, name, opts),
    remove: (opts) =>
      (removeRelationshipMutationOptions as Loose)(queryClient, client, type, id, name, opts),
    replace: (opts) =>
      (replaceRelationshipMutationOptions as Loose)(
        queryClient,
        client,
        descriptor,
        type,
        id,
        name,
        opts,
      ),
    set: (opts) =>
      (setRelationshipMutationOptions as Loose)(
        queryClient,
        client,
        descriptor,
        type,
        id,
        name,
        opts,
      ),
  }
}

/** Build one type's bound mutation option factories (delegates to the standalone factories). */
function typeMutationApi<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  queryClient: QueryClient,
  client: WriteClient<D, A, W>,
  descriptor: D,
  type: T,
): TypeMutationApi<D, A, W, T> {
  return {
    create: (...opts) =>
      (createMutationOptions as Loose)(queryClient, client, descriptor, type, ...opts),
    update: ((opts?: { optimistic?: unknown; meta?: unknown }) =>
      updateByIdMutationOptions(client, type, opts)) as Loose,
    delete: ((opts?: { optimistic?: unknown; meta?: unknown }) =>
      deleteByIdMutationOptions(client, type, opts)) as Loose,
    id: (resource) => {
      // A collection type's id is a string, which the deferred `ResourceId` can't see here.
      const id = resource as ResourceId<D, T>
      return {
        update: (...opts) =>
          (updateMutationOptions as Loose)(queryClient, client, descriptor, type, id, ...opts),
        delete: (...opts) =>
          (deleteMutationOptions as Loose)(queryClient, client, type, resource, ...opts),
        rel: (name) =>
          relationMutationApi(queryClient, client, descriptor, type, id, name) as never,
        actions: actionMutations(client, descriptor, type, 'resource', resource),
      }
    },
    actions: actionMutations(client, descriptor, type, 'collection'),
  }
}

/** Build a singleton's bound mutation option factories, which address it with no id. */
function singletonMutationApi<D extends ApiDescriptor, A, W, T extends TypeName<D>>(
  queryClient: QueryClient,
  client: WriteClient<D, A, W>,
  descriptor: D,
  type: T,
): SingletonMutationApi<D, A, W, T> {
  const id = undefined as ResourceId<D, T>
  return {
    update: (...opts) =>
      (updateMutationOptions as Loose)(queryClient, client, descriptor, type, id, ...opts),
    rel: (name) => relationMutationApi(queryClient, client, descriptor, type, id, name) as never,
    actions: actionMutations(client, descriptor, type, 'resource'),
  }
}

// ── Running a write outside a component ──────────────────────────────────────────────────────

/** The variables argument of a write: optional where they may be `undefined`. */
export type VariablesArg<V> = undefined extends V ? [variables?: V] : [variables: V]

/**
 * Run a write where no component's `useMutation` or `injectMutation` holds it: in a service, a
 * store effect or a script. It goes through the QueryClient's mutation cache, so its upkeep runs,
 * pending filters see it, and it settles once the reads it invalidated have refetched.
 *
 * ```ts
 * const album = await runMutation(queryClient, writes.albums.id('1').update(), { title: 'Kid A' })
 * ```
 */
export function runMutation<TData, TVars, E = MutationError>(
  queryClient: QueryClient,
  options: MutationOptions<TData, TVars, E>,
  ...[variables]: VariablesArg<TVars>
): Promise<TData> {
  return queryClient
    .getMutationCache()
    .build(queryClient, options as never)
    .execute(variables as never) as Promise<TData>
}
