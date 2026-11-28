import type { ApiDescriptor } from './descriptor'
import { materialise, type MaterialiseContext } from './materialise'
import type { Document } from './request'

/** One resource as plain data: `type`, `id`, attributes, and relation values by name. */
export interface MockData {
  readonly type: string
  readonly id: string
}

type DataObject = MockData & Readonly<Record<string, unknown>>

/** The members a linkage member carries beside its identity, which never become attributes. */
const MEMBER_KEYS = new Set(['type', 'id', 'meta', '$pivot'])

/**
 * Build a materialised resource from its plain data, as a read returns it: the relations the data
 * nests hydrate, the identifiers stay identifiers, and each member's `$pivot` lands on its linkage
 * `meta.pivot`, so `$pivot`, `$edge`, `$rel` and `$count` all work. For tests and stories; the
 * generated client binds it to its descriptor and types it.
 */
export function mockResource(descriptor: ApiDescriptor, data: MockData): object {
  return materialise(mockDocument(descriptor, data), mockContext(descriptor)) as object
}

/** {@link mockResource} for a collection of type `type`, as a list read returns it. */
export function mockCollection(
  descriptor: ApiDescriptor,
  type: string,
  data: readonly MockData[],
): object {
  return materialise(mockDocument(descriptor, data), mockContext(descriptor), false, type) as object
}

function mockContext(descriptor: ApiDescriptor): MaterialiseContext {
  return {
    descriptor,
    navigate: () =>
      Promise.reject(new Error('A mock resource has no server to follow its links to.')),
  }
}

/** The JSON:API document plain data stands for: the primary data, and every nested resource in `included`. */
export function mockDocument(
  descriptor: ApiDescriptor,
  data: MockData | readonly MockData[],
): Document {
  const primary = new Set<string>()
  const included = new Map<string, Record<string, unknown>>()
  const toResource = (value: DataObject): Record<string, unknown> => {
    const relations = descriptor[value.type]?.relations ?? {}
    const attributes: Record<string, unknown> = {}
    const relationships: Record<string, unknown> = {}
    for (const [key, member] of Object.entries(value)) {
      if (key === 'type' || key === 'id') {
        continue
      }
      if (key in relations) {
        if (member !== undefined) {
          relationships[key] = { data: linkageOf(member) }
        }
      } else if (key !== 'meta' && key !== '$pivot') {
        attributes[key] = member
      }
    }
    return {
      type: value.type,
      id: value.id,
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
      ...(Object.keys(relationships).length > 0 ? { relationships } : {}),
      ...(value['meta'] !== undefined ? { meta: value['meta'] } : {}),
    }
  }
  const linkageOf = (value: unknown): unknown => {
    if (value === null) {
      return null
    }
    if (Array.isArray(value)) {
      return value.map((member: DataObject) => identifierOf(member))
    }
    return identifierOf(value as DataObject)
  }
  const identifierOf = (member: DataObject): Record<string, unknown> => {
    const id = `${member.type}:${member.id}`
    if (isFullResource(member) && !primary.has(id) && !included.has(id)) {
      // Reserve the slot first so a nested cycle back to this member stops here.
      included.set(id, {})
      included.set(id, toResource(member))
    }
    const pivot = (member as { $pivot?: unknown }).$pivot
    const meta = member['meta'] as Record<string, unknown> | undefined
    const linkageMeta = pivot === undefined ? meta : { ...meta, pivot }
    return {
      type: member.type,
      id: member.id,
      ...(linkageMeta !== undefined ? { meta: linkageMeta } : {}),
    }
  }
  const list = (Array.isArray(data) ? data : [data]) as readonly DataObject[]
  for (const value of list) {
    primary.add(`${value.type}:${value.id}`)
  }
  const resources = list.map(toResource)
  return {
    data: Array.isArray(data) ? resources : resources[0],
    ...(included.size > 0 ? { included: [...included.values()] } : {}),
  }
}

/** Whether a relation member carries more than its identity, so it stands for an included resource. */
function isFullResource(member: DataObject): boolean {
  return Object.keys(member).some((key) => !MEMBER_KEYS.has(key))
}
