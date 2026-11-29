/**
 * A single-resource read's placeholder, taken from a copy of the resource another cached query
 * holds: `albums.get('1')` shows album 1 from the album list while its own request runs.
 */
import { edgeViewOf } from '@haddowg/json-api-client'
import { hashKey, type QueryClient, type QueryKey } from '@tanstack/query-core'
import { installedDescriptor } from './install'
import { scopeOf } from './keys'
import { adoptRecord } from './normalize'
import { resolveMember } from './resolve'
import { describeQuery, viewShape } from './view-shape'

/**
 * Generic, as TanStack's `keepPreviousData` is, so it never becomes a site the query's data is
 * inferred from: TanStack calls it with the read's own data type, which the key and `queryFn` set.
 */
export type CachedPlaceholder = <T>(
  previousData: T | undefined,
  previousQuery?: unknown,
) => T | undefined

/** The placeholder each read last showed, by the cached copy it was taken from, then by query. */
const shown = new WeakMap<object, Map<string, Record<string, unknown>>>()

/**
 * `options` for a single-resource read (`getQueryOptions`, or a bound `.get(id)`), with a
 * `placeholderData` taken from the cache: while the read has no data of its own, it shows the
 * resource from another cached query that holds every attribute its fieldset selects and every
 * relation its `include` hydrates. TanStack marks the result `isPlaceholderData` until the read's
 * own response lands.
 *
 * The cache is searched through the scope's normalisation, so the QueryClient needs
 * {@link installNormalization} for the read's scope; without it, or when no cached copy fits, the
 * read has no placeholder. A placeholder has the attributes and relations the read selects, read
 * from the copy it was taken from: its `$count` answers only for relations that copy counted, and
 * its `$document` is that copy's.
 */
export function withCachedPlaceholder<O extends { readonly queryKey: QueryKey }>(
  queryClient: QueryClient,
  options: O,
): O & { placeholderData: CachedPlaceholder } {
  const placeholderData = (() => placeholderOf(queryClient, options.queryKey)) as CachedPlaceholder
  return { ...options, placeholderData }
}

function placeholderOf(queryClient: QueryClient, queryKey: QueryKey): object | undefined {
  const scope = scopeOf(queryKey)
  const descriptor = installedDescriptor(queryClient, scope)
  if (descriptor === undefined) {
    return undefined
  }
  const description = describeQuery(queryKey, descriptor)
  if (
    description === undefined ||
    description.skipped ||
    description.operation !== 'fetchOne' ||
    description.id === undefined
  ) {
    return undefined
  }
  const { id } = description
  const type = description.types[0]!
  const shape = viewShape(description, descriptor)
  if (shape.kind !== 'resources') {
    return undefined
  }
  const found = resolveMember(queryClient, type, id, shape, descriptor, { scope })
  if (typeof found !== 'object' || found === null) {
    return undefined
  }
  const source = found as Record<string, unknown>
  const hash = hashKey(queryKey)
  const byQuery = shown.get(source) ?? new Map<string, Record<string, unknown>>()
  shown.set(source, byQuery)
  const last = byQuery.get(hash)
  // The same object while the copy is unchanged, so a component memoising on it doesn't re-run.
  if (last !== undefined && Object.keys(last).every((key) => last[key] === source[key])) {
    return last
  }
  const attributes = shape.attributes.get(type)
  const relations = shape.rendered.get(type)
  const view = edgeViewOf(
    source,
    { type, id },
    (key) => attributes?.has(key) === true || relations?.has(key) === true,
  ) as Record<string, unknown>
  adoptRecord(view, source)
  byQuery.set(hash, view)
  return view
}
