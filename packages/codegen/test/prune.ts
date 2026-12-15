const PREFIX = '#/components/schemas/'

/**
 * A copy of an OpenAPI document without the schema components nothing reaches, as a server that
 * leaves them out projects it. A schema is reached from everything outside `components.schemas`
 * and from `keep`, following `$ref`s, discriminator `mapping` values and any component a vendor
 * extension names. Read a pinned document that is already pruned instead once one is published.
 */
export function pruneUnreferencedSchemas<T>(
  document: T,
  keep: readonly string[] = ['ErrorDocument'],
): T {
  const doc = structuredClone(document) as Record<string, unknown>
  const components = (doc['components'] ?? {}) as Record<string, unknown>
  const bodies = (components['schemas'] ?? {}) as Record<string, unknown>
  const reached = new Set<string>()
  const queue: string[] = []
  const reach = (name: string): void => {
    if (!reached.has(name) && Object.hasOwn(bodies, name)) {
      reached.add(name)
      queue.push(name)
    }
  }
  const collect = (node: unknown, named: boolean): void => {
    if (typeof node !== 'object' || node === null) {
      return
    }
    for (const [key, value] of Object.entries(node)) {
      const naming = named || key === 'mapping' || key.startsWith('x-')
      if (typeof value !== 'string') {
        collect(value, naming)
      } else if (value.startsWith(PREFIX)) {
        if (key === '$ref' || naming) {
          const segment = value.slice(PREFIX.length).split('/')[0]!
          reach(segment.replaceAll('~1', '/').replaceAll('~0', '~'))
        }
      } else if (naming) {
        reach(value)
      }
    }
  }
  keep.forEach(reach)
  for (const [key, value] of Object.entries(doc)) {
    if (key !== 'components') {
      collect({ [key]: value }, false)
    }
  }
  for (const [key, value] of Object.entries(components)) {
    if (key !== 'schemas') {
      collect({ [key]: value }, false)
    }
  }
  while (queue.length > 0) {
    collect(bodies[queue.pop()!], false)
  }
  if (components['schemas'] !== undefined) {
    components['schemas'] = Object.fromEntries(
      Object.entries(bodies).filter(([name]) => reached.has(name)),
    )
  }
  return doc as T
}
