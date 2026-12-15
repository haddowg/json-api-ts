import type { SchemaObject, SchemaOrBool } from './openapi'

const isSchema = (value: SchemaOrBool | undefined): value is SchemaObject =>
  typeof value === 'object' && value !== null

const typeConst = (schema: SchemaOrBool | undefined): string | undefined => {
  const type = isSchema(schema) ? schema.properties?.['type'] : undefined
  return isSchema(type) && typeof type.const === 'string' ? type.const : undefined
}

/**
 * The wire type a resource schema declares: one whose name ends in `Resource` (but not
 * `ResourceIdentifier`) and carries `properties.type.const`. The type is never inferred from the
 * schema name.
 */
export function resourceType(name: string, schema: SchemaObject): string | undefined {
  if (!name.endsWith('Resource') || name.endsWith('ResourceIdentifier')) {
    return undefined
  }
  return typeConst(schema)
}

/**
 * The components that name a type no response renders, by their suffix, and where each carries
 * the type: a write request under `data`, an atomic resource object on itself.
 */
const WRITE_COMPONENTS: readonly [
  suffix: string,
  type: (schema: SchemaObject) => string | undefined,
][] = [
  ['CreateRequest', (schema) => typeConst(schema.properties?.['data'])],
  ['UpdateRequest', (schema) => typeConst(schema.properties?.['data'])],
  ['AtomicAdd', typeConst],
  ['AtomicUpdate', typeConst],
]

/**
 * The types a document declares no `<Base>Resource` for but takes in a write, each mapped to its
 * `Base`: a type that is only a custom action's document input, or one whose writes answer with no
 * resource. A server leaves out the resource schema of a type nothing renders, and such a type's
 * write components are then the only ones that carry its `type`.
 */
export function writeOnlyBases(
  schemas: Readonly<Record<string, SchemaObject>>,
  rendered: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [suffix, typeOf] of WRITE_COMPONENTS) {
    for (const [name, schema] of Object.entries(schemas)) {
      if (!name.endsWith(suffix) || name.length === suffix.length) {
        continue
      }
      const type = typeOf(schema)
      if (type !== undefined && !rendered.has(type) && !out.has(type)) {
        out.set(type, name.slice(0, -suffix.length))
      }
    }
  }
  return out
}

/**
 * Map each wire type the document declares to the `Base` its components are named from: the
 * `<Base>Resource` name minus `Resource`, or the base of its write components for a type no
 * response renders (see {@link writeOnlyBases}).
 */
export function indexBases(schemas: Readonly<Record<string, SchemaObject>>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [name, schema] of Object.entries(schemas)) {
    const type = resourceType(name, schema)
    if (type !== undefined) {
      out.set(type, name.slice(0, -'Resource'.length))
    }
  }
  for (const [type, base] of writeOnlyBases(schemas, new Set(out.keys()))) {
    out.set(type, base)
  }
  return out
}
