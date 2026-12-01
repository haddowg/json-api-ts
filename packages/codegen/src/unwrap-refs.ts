import type { OpenApiDocument } from './openapi'

/**
 * Keywords that annotate a schema without constraining it. A single-entry `allOf` wrapper is
 * read as its `$ref` only when the wrapper carries nothing else, plus any `x-` extension and
 * the non-empty keywords below.
 */
const ANNOTATIONS = new Set([
  'title',
  'description',
  'example',
  'examples',
  'default',
  'deprecated',
  'readOnly',
  'writeOnly',
  '$comment',
])

/**
 * The non-empty keywords a required use of a named shape carries beside its `$ref`. They narrow
 * the value without changing its type, so a wrapper holding them still reads as its `$ref`.
 */
const NON_EMPTY = new Set(['minLength', 'minItems', 'minProperties'])

/**
 * The keywords that only rule out some values of a type. Beside a reference to an enum component
 * they can't admit a value the component doesn't list, so the node still reads as the reference
 * and keeps them for the Zod schemas.
 */
const VALUE_KEYWORDS = new Set([
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'not',
])

const unwrapped = new WeakMap<OpenApiDocument, OpenApiDocument>()

/**
 * The document with every `{ allOf: [{ $ref }], ...annotations }` node rewritten as
 * `{ $ref, ...annotations }`. From generator contract 9 the projector wraps a `$ref` that
 * carries an `example`, `examples` or `default` this way, because OAS 3.0 tooling ignores a
 * `$ref`'s siblings. Reading the wrapper as its `$ref` keeps every lookup that follows a `$ref`
 * working, and keeps the annotations for the TSDoc. The input is not modified.
 *
 * From contract 38 a reference to a named value shape also carries its component's JSON `type`,
 * as `{ type, allOf: [{ $ref }] }` or, nullable, `{ type: [..., 'null'], anyOf: [{ $ref },
 * { type: 'null' }] }`. That `type` repeats the component's, so it is dropped and the node reads
 * as the reference. It stays when it disagrees with the component's own `type`.
 *
 * A reference to an enum component may carry an `enum` beside it, which narrows the value to
 * those of the component's cases. It reads as `{ $ref, enum }`, the `enum` cut to the cases the
 * component lists, or as the bare `$ref` when it keeps every case. A `not` refusing some of the
 * cases folds into that `enum`. Keywords that only rule out values, such as `minLength`, `pattern`,
 * `minimum` or another `not`, and an `anyOf`, `oneOf` or `allOf` of them, stay beside such a
 * reference without stopping it from reading as one. A reference sharing an `allOf` with such
 * entries reads the same way, the other entries left in an `allOf` beside it.
 *
 * A nullable value limited to literals may be written `{ type: [..., 'null'], anyOf: [{ type:
 * 'null' }, { const }] }`, or with an `enum` in place of the `const`. It reads as `{ type, enum }`
 * with `null` ending the cases, as an inline nullable enum is written.
 */
export function unwrapRefs(doc: OpenApiDocument): OpenApiDocument {
  let out = unwrapped.get(doc)
  if (out === undefined) {
    const schemas = (doc.components?.schemas ?? {}) as Record<string, unknown>
    out = unwrapNode(doc, schemas) as OpenApiDocument
    unwrapped.set(doc, out)
    unwrapped.set(out, out)
  }
  return out
}

type Schemas = Record<string, unknown>

function unwrapNode(node: unknown, schemas: Schemas): unknown {
  if (Array.isArray(node)) {
    return node.map((entry) => unwrapNode(entry, schemas))
  }
  if (typeof node !== 'object' || node === null) {
    return node
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    out[key] = unwrapNode(value, schemas)
  }
  if (
    typeof out['$ref'] === 'string' &&
    ('enum' in out ||
      (refusedCases(out) !== undefined && enumCases(out['$ref'], schemas) !== undefined))
  ) {
    const types = typeList(out['type'])
    const typed =
      types !== undefined && !types.includes('null') && agrees(types, out['$ref'], schemas)
    const { type: _type, ...rest } = out
    return narrowed(typed ? rest : out, out['$ref'], schemas)
  }
  const shared = sharedRef(out, schemas)
  if (shared !== undefined) {
    return narrowed(shared, shared['$ref'] as string, schemas)
  }
  if (nullableTypedRef(out, schemas)) {
    const { type: _type, ...rest } = out
    return rest
  }
  const literals = nullableLiterals(out)
  if (literals !== undefined) {
    return literals
  }
  const ref = wrappedRef(out, schemas)
  if (ref === undefined) {
    return out
  }
  const { allOf: _allOf, type: _type, ...annotations } = out
  return 'enum' in annotations || refusedCases(annotations) !== undefined
    ? narrowed({ $ref: ref, ...annotations }, ref, schemas)
    : { $ref: ref, ...annotations }
}

/**
 * A node whose `allOf` lists a reference to an enum component beside entries that only rule out
 * values, such as `{ type, allOf: [{ $ref: Status }, { pattern }] }`, read as the reference with
 * the other entries in an `allOf` beside it. Its own keywords must also only rule out values or
 * narrow the enum.
 */
function sharedRef(
  node: Record<string, unknown>,
  schemas: Schemas,
): Record<string, unknown> | undefined {
  const allOf = node['allOf']
  if (!Array.isArray(allOf) || allOf.length < 2 || '$ref' in node) {
    return undefined
  }
  const refs = allOf.map(bareRef)
  const at = refs.findIndex((ref) => ref !== undefined && enumCases(ref, schemas) !== undefined)
  const ref = refs[at]
  if (ref === undefined || refs.filter((entry) => entry !== undefined).length > 1) {
    return undefined
  }
  const others = allOf.filter((_, index) => index !== at)
  if (!rulesOut('allOf', others)) {
    return undefined
  }
  const { allOf: _allOf, type, ...rest } = node
  const keeps = Object.entries(rest).every(
    ([key, value]) => key === 'enum' || annotates(key) || rulesOut(key, value),
  )
  const types = typeList(type)
  if (
    !keeps ||
    (type !== undefined &&
      (types === undefined || types.includes('null') || !agrees(types, ref, schemas)))
  ) {
    return undefined
  }
  return { $ref: ref, ...rest, allOf: others }
}

/**
 * A reference whose sibling `enum` or `not: { enum }` narrows an enum component: the `enum` cut to
 * the values the component lists less those the `not` refuses, in the sibling's order, or dropped
 * when it keeps every one of them.
 */
function narrowed(
  node: Record<string, unknown>,
  ref: string,
  schemas: Schemas,
): Record<string, unknown> {
  const cases = enumCases(ref, schemas)
  const refused = refusedCases(node)
  const listed = node['enum'] ?? (refused === undefined ? undefined : cases)
  if (cases === undefined || !Array.isArray(listed)) {
    return node
  }
  const kept = [...new Set(listed)].filter(
    (value) => cases.includes(value) && !(refused ?? []).includes(value),
  )
  const { enum: _enum, ...rest } = node
  if (refused !== undefined) {
    delete rest['not']
  }
  return cases.every((value) => kept.includes(value)) ? rest : { ...rest, enum: kept }
}

/**
 * The cases a `not` holding only an `enum` refuses, as core writes a value that mustn't be one of
 * them. Beside an enum reference they read as the reference narrowed to the cases left.
 */
function refusedCases(node: Record<string, unknown>): unknown[] | undefined {
  const not = node['not']
  if (typeof not !== 'object' || not === null) {
    return undefined
  }
  const { enum: refused, ...rest } = not as Record<string, unknown>
  return Array.isArray(refused) && Object.keys(rest).every((key) => ANNOTATIONS.has(key))
    ? refused
    : undefined
}

/** The cases of the enum component a local `$ref` names, or undefined when it names no enum. */
function enumCases(ref: string, schemas: Schemas): unknown[] | undefined {
  const prefix = '#/components/schemas/'
  const component = ref.startsWith(prefix) ? schemas[ref.slice(prefix.length)] : undefined
  if (typeof component !== 'object' || component === null) {
    return undefined
  }
  const cases = (component as Record<string, unknown>)['enum']
  return Array.isArray(cases) ? cases : undefined
}

/** Whether a key only annotates or narrows a reference, leaving its type alone. */
function annotates(key: string): boolean {
  return ANNOTATIONS.has(key) || NON_EMPTY.has(key) || key.startsWith('x-')
}

/** The `$ref` a node wraps in a single-entry `allOf`, when that is all the node constrains. */
function wrappedRef(node: Record<string, unknown>, schemas: Schemas): string | undefined {
  const allOf = node['allOf']
  if (!Array.isArray(allOf) || allOf.length !== 1 || '$ref' in node) {
    return undefined
  }
  const ref = bareRef(allOf[0])
  if (ref === undefined) {
    return undefined
  }
  const narrows = enumCases(ref, schemas) !== undefined
  const annotationsOnly = Object.keys(node).every(
    (key) =>
      key === 'allOf' ||
      key === 'type' ||
      annotates(key) ||
      (narrows && (key === 'enum' || rulesOut(key, node[key]))),
  )
  if (!annotationsOnly) {
    return undefined
  }
  if ('type' in node) {
    const types = typeList(node['type'])
    if (types === undefined || types.includes('null') || !agrees(types, ref, schemas)) {
      return undefined
    }
  }
  return ref
}

/**
 * Whether a node is a nullable reference written `{ type: [..., 'null'], anyOf: [{ $ref },
 * { type: 'null' }] }` whose `type` agrees with the referenced component, so dropping it leaves
 * the same nullable reference.
 */
function nullableTypedRef(node: Record<string, unknown>, schemas: Schemas): boolean {
  const anyOf = node['anyOf']
  const types = typeList(node['type'])
  if (!Array.isArray(anyOf) || anyOf.length !== 2 || types === undefined || '$ref' in node) {
    return false
  }
  if (
    !types.includes('null') ||
    !Object.keys(node).every((key) => key === 'anyOf' || key === 'type' || annotates(key))
  ) {
    return false
  }
  const ref = bareRef(anyOf[0]) ?? narrowedRef(anyOf[0], schemas)
  if (ref === undefined || !isNullSchema(anyOf[1])) {
    return false
  }
  return agrees(
    types.filter((type) => type !== 'null'),
    ref,
    schemas,
  )
}

/**
 * A node `{ type: [..., 'null'], anyOf: [{ type: 'null' }, { const }] }`, or with an `enum` of
 * non-null values in place of the `const`, as `{ type, enum: [...values, null] }`. The branch's
 * annotations are kept under the node's own.
 */
function nullableLiterals(node: Record<string, unknown>): Record<string, unknown> | undefined {
  const anyOf = node['anyOf']
  const types = typeList(node['type'])
  const note = (key: string): boolean => ANNOTATIONS.has(key) || key.startsWith('x-')
  if (
    !Array.isArray(anyOf) ||
    anyOf.length !== 2 ||
    types === undefined ||
    !types.includes('null') ||
    !Object.keys(node).every((key) => key === 'anyOf' || key === 'type' || note(key))
  ) {
    return undefined
  }
  const at = anyOf.findIndex(isNullSchema)
  const branch = anyOf[1 - at]
  if (at < 0 || typeof branch !== 'object' || branch === null) {
    return undefined
  }
  const { const: constant, enum: listed, ...notes } = branch as Record<string, unknown>
  const values = 'const' in branch ? [constant] : Array.isArray(listed) ? listed : undefined
  if (
    values === undefined ||
    values.length === 0 ||
    ('const' in branch && 'enum' in branch) ||
    values.some((value) => value === null || typeof value === 'object') ||
    !Object.keys(notes).every(note)
  ) {
    return undefined
  }
  const { anyOf: _anyOf, ...rest } = node
  return { ...notes, ...rest, enum: [...values, null] }
}

/** The `$ref` of an entry that holds nothing else. */
function bareRef(entry: unknown): string | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined
  }
  const ref = (entry as Record<string, unknown>)['$ref']
  return Object.keys(entry).length === 1 && typeof ref === 'string' ? ref : undefined
}

/**
 * The `$ref` of an entry naming an enum component beside nothing but an `enum` narrowing it, the
 * keywords that only rule out values and annotations.
 */
function narrowedRef(entry: unknown, schemas: Schemas): string | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined
  }
  const { $ref: ref, ...rest } = entry as Record<string, unknown>
  if (typeof ref !== 'string' || enumCases(ref, schemas) === undefined) {
    return undefined
  }
  return Object.entries(rest).every(
    ([key, value]) => key === 'enum' || annotates(key) || rulesOut(key, value),
  )
    ? ref
    : undefined
}

/**
 * Whether a keyword only rules out values: one of {@link VALUE_KEYWORDS}, or an `anyOf`, `oneOf`
 * or `allOf` whose every entry holds nothing else, as a value that must meet one, exactly one or
 * all of several constraints is written. An entry of an `anyOf` or `oneOf` may list the values
 * that meet it in an `enum`.
 */
function rulesOut(key: string, value: unknown): boolean {
  if (VALUE_KEYWORDS.has(key)) {
    return true
  }
  return (
    (key === 'anyOf' || key === 'oneOf' || key === 'allOf') &&
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (branch) =>
        typeof branch === 'object' &&
        branch !== null &&
        Object.keys(branch).length > 0 &&
        Object.entries(branch).every(
          ([inner, v]) =>
            annotates(inner) ||
            rulesOut(inner, v) ||
            (key !== 'allOf' && inner === 'enum' && Array.isArray(v)),
        ),
    )
  )
}

function isNullSchema(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) {
    return false
  }
  return Object.keys(entry).length === 1 && (entry as Record<string, unknown>)['type'] === 'null'
}

/** A `type` keyword as a list of names, or undefined when it is neither a name nor a list of them. */
function typeList(type: unknown): string[] | undefined {
  if (typeof type === 'string') {
    return [type]
  }
  if (Array.isArray(type) && type.length > 0 && type.every((entry) => typeof entry === 'string')) {
    return type as string[]
  }
  return undefined
}

/**
 * Whether a sibling `type` agrees with the component a local `$ref` names: the component declares
 * no `type`, as an enum component doesn't, or it declares the same set of JSON types, ignoring
 * `null`. A `$ref` that resolves to no local component never agrees.
 */
function agrees(types: readonly string[], ref: string, schemas: Schemas): boolean {
  const prefix = '#/components/schemas/'
  if (!ref.startsWith(prefix)) {
    return false
  }
  const component = schemas[ref.slice(prefix.length)]
  if (typeof component !== 'object' || component === null) {
    return false
  }
  if (!('type' in component)) {
    return true
  }
  const own = typeList((component as Record<string, unknown>)['type'])
  if (own === undefined) {
    return false
  }
  const expected = new Set(own.filter((type) => type !== 'null'))
  const given = new Set(types)
  return expected.size === given.size && [...given].every((type) => expected.has(type))
}
