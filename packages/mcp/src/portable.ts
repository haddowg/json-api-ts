/**
 * Convert document schemas into tool input schemas every major model API accepts: OpenAI's strict
 * function calling and Anthropic's strict tool use. That means no `oneOf`, `allOf`, `if`, `then`
 * or `$ref`, every object closed with `additionalProperties: false` and listing all its
 * properties as required, an optional property made nullable instead, and no numeric, length or
 * pattern keywords. Constraints that can't stay as keywords move into the description, and a
 * value with no portable shape, such as a free-form object or one open to undeclared members, is
 * taken as JSON text.
 *
 * Each schema comes with a {@link Decoder} that turns the arguments a model sends back into the
 * value the API expects: a `null` the conversion added is dropped, and JSON text is parsed.
 */
import { isObject, type JsonSchema, type OpenApiDocument, resolvePointer } from './openapi'

/** The string formats both APIs accept. */
export const PORTABLE_FORMATS: ReadonlySet<string> = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'uuid',
])

/** Objects may nest this deep before a value is taken as JSON text instead. */
const MAX_DEPTH = 6

export type Decoder =
  | { kind: 'value' }
  | { kind: 'json' }
  | { kind: 'object'; props: Readonly<Record<string, PropertyDecoder>> }
  | { kind: 'array'; items: Decoder }
  | {
      kind: 'union'
      /** The member whose value picks the branch. */
      discriminator: string
      branches: readonly UnionBranch[]
    }

/** A union branch, picked when the discriminator member equals `value`. */
export interface UnionBranch {
  value: string | number | boolean
  decoder: Decoder
}

export interface PropertyDecoder {
  decoder: Decoder
  /** The conversion made this property nullable, so `null` means "not given". */
  nullMeansOmit: boolean
}

export interface Portable {
  schema: JsonSchema
  decoder: Decoder
}

const VALUE: Decoder = { kind: 'value' }

/** Thrown when a model's argument can't be decoded, such as JSON text that doesn't parse. */
export class ArgumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArgumentError'
  }
}

/** Turn a model's argument back into the value the API expects. */
export function decode(value: unknown, decoder: Decoder, path = 'value'): unknown {
  if (value === null || value === undefined) {
    return value
  }
  switch (decoder.kind) {
    case 'json':
      if (typeof value !== 'string') {
        return value
      }
      try {
        return JSON.parse(value) as unknown
      } catch {
        throw new ArgumentError(`${path} must be JSON text`)
      }
    case 'array':
      return Array.isArray(value)
        ? value.map((item, index) => decode(item, decoder.items, `${path}[${index}]`))
        : value
    case 'object': {
      if (!isObject(value)) {
        return value
      }
      const out: Record<string, unknown> = {}
      for (const [key, member] of Object.entries(value)) {
        const prop = decoder.props[key]
        if (prop === undefined) {
          out[key] = member
        } else if (!(member === null && prop.nullMeansOmit)) {
          out[key] = decode(member, prop.decoder, `${path}.${key}`)
        }
      }
      return out
    }
    case 'union': {
      // A value no branch matches goes through as sent, so the server reports what's wrong.
      const branch = isObject(value)
        ? decoder.branches.find((b) => b.value === value[decoder.discriminator])
        : undefined
      return branch === undefined ? value : decode(value, branch.decoder, path)
    }
    default:
      return value
  }
}

/** Add `null` to a portable schema's allowed values. */
export function nullable(schema: JsonSchema): JsonSchema {
  const out = { ...schema }
  if (Array.isArray(out['anyOf'])) {
    const branches = out['anyOf'] as JsonSchema[]
    if (!branches.some((b) => b['type'] === 'null')) {
      out['anyOf'] = [...branches, { type: 'null' }]
    }
    return out
  }
  const type = out['type']
  if (typeof type === 'string' && type !== 'null') {
    out['type'] = [type, 'null']
  } else if (Array.isArray(type) && !type.includes('null')) {
    out['type'] = [...(type as string[]), 'null']
  }
  if (Array.isArray(out['enum']) && !(out['enum'] as unknown[]).includes(null)) {
    out['enum'] = [...(out['enum'] as unknown[]), null]
  }
  return out
}

/** A portable schema no longer allowing the `null` {@link nullable} added. */
function withoutNull(schema: JsonSchema): JsonSchema {
  const type = schema['type']
  if (!Array.isArray(type)) {
    return schema
  }
  const types = (type as string[]).filter((t) => t !== 'null')
  return { ...schema, type: types.length === 1 ? types[0] : types }
}

/** Whether a document schema is marked deprecated. */
export function isDeprecated(schema: unknown): boolean {
  return isObject(schema) && schema['deprecated'] === true
}

/**
 * Note in a portable schema's description that the API marks it deprecated, so a model avoids
 * it. The `deprecated` keyword itself isn't portable, so the note is all a model sees.
 */
export function markDeprecated(schema: JsonSchema): JsonSchema {
  return { ...schema, description: joinText('Deprecated.', schema['description'] as string) }
}

/** Whether a portable schema already allows `null`. */
export function allowsNull(schema: JsonSchema): boolean {
  const type = schema['type']
  if (type === 'null' || (Array.isArray(type) && type.includes('null'))) {
    return true
  }
  return Array.isArray(schema['anyOf']) && (schema['anyOf'] as JsonSchema[]).some(allowsNull)
}

/** A closed object schema listing every property as required, as strict mode wants. */
export function closedObject(
  properties: Record<string, JsonSchema>,
  description?: string,
): JsonSchema {
  const schema: JsonSchema = {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  }
  if (description !== undefined && description !== '') {
    schema['description'] = description
  }
  return schema
}

const jsonText = (description: string | undefined): Portable => ({
  schema: {
    type: 'string',
    description: joinText(description, 'Send the value as JSON text.'),
  },
  decoder: { kind: 'json' },
})

/**
 * Sentences joined into one description. A part that starts or ends with a markdown table, such
 * as an enum's value table, is set apart by a blank line so the table still renders.
 */
export function joinText(...parts: (string | undefined)[]): string {
  const kept = parts
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .map((part) => part.trim())
  if (kept.length === 0) {
    return ''
  }
  return kept.reduce((text, part) => {
    const table = text.split('\n').at(-1)!.startsWith('|') || part.startsWith('|')
    return `${text}${table ? '\n\n' : ' '}${part}`
  })
}

/** The non-null `type` keys a schema names. */
function typeKeys(schema: JsonSchema): { types: string[]; nullable: boolean } {
  const raw = schema['type']
  const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? (raw as string[]) : []
  return { types: list.filter((t) => t !== 'null'), nullable: list.includes('null') }
}

function inferType(values: readonly unknown[]): string | undefined {
  const types = new Set(
    values
      .filter((v) => v !== null)
      .map((v) =>
        typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v,
      ),
  )
  if (types.size === 1) {
    return [...types][0]
  }
  if (types.size === 2 && types.has('integer') && types.has('number')) {
    return 'number'
  }
  return undefined
}

/** A range as a sentence, such as `Between 1 and 200 characters.` */
function bounds(
  min: number | undefined,
  max: number | undefined,
  unit: string,
): string | undefined {
  const suffix = unit === '' ? '' : ` ${unit}`
  if (min !== undefined && max !== undefined) return `Between ${min} and ${max}${suffix}.`
  if (min !== undefined) return `At least ${min}${suffix}.`
  if (max !== undefined) return `At most ${max}${suffix}.`
  return undefined
}

/** The constraints a schema states that can't stay as keywords, as sentences. */
function constraintNote(schema: JsonSchema): string | undefined {
  const notes = constraintNotes(schema)
  return notes.length === 0 ? undefined : notes.join(' ')
}

/** Each constraint a schema states that can't stay as a keyword, as a sentence of its own. */
function constraintNotes(schema: JsonSchema): string[] {
  const num = (key: string): number | undefined =>
    typeof schema[key] === 'number' ? schema[key] : undefined
  const notes = [
    bounds(num('minLength'), num('maxLength'), 'characters'),
    bounds(num('minimum'), num('maximum'), ''),
    num('exclusiveMinimum') === undefined ? undefined : `Greater than ${num('exclusiveMinimum')}.`,
    num('exclusiveMaximum') === undefined ? undefined : `Less than ${num('exclusiveMaximum')}.`,
    num('multipleOf') === undefined ? undefined : `A multiple of ${num('multipleOf')}.`,
    bounds(num('minItems'), num('maxItems'), 'items'),
    bounds(num('minProperties'), num('maxProperties'), 'members'),
    typeof schema['pattern'] === 'string'
      ? `Matches the pattern \`${schema['pattern']}\`.`
      : undefined,
    typeof schema['format'] === 'string' && !PORTABLE_FORMATS.has(schema['format'])
      ? `Format: ${schema['format']}.`
      : undefined,
    schema['default'] === undefined
      ? undefined
      : `Defaults to ${JSON.stringify(schema['default'])}.`,
    alternativesNote(schema['anyOf'], 'at least one'),
    alternativesNote(schema['oneOf'], 'exactly one'),
    ...(isConstraints(schema['allOf'], 'allOf')
      ? schema['allOf'].map((entry) => constraintNote(entry))
      : []),
    notNote(schema['not']),
  ]
  return notes.filter((note): note is string => note !== undefined)
}

/** A sentence as a clause of a longer one: lower case first, no closing full stop. */
const clause = (note: string): string => `${note.charAt(0).toLowerCase()}${note.slice(1, -1)}`

/**
 * A `not` as a sentence: ``Must not be `"x"`.`` for the values it lists, else the constraints a
 * value must not meet, such as `Must not meet: at least 3 characters.`, or `Must not meet all
 * of: …` when it states several.
 */
function notNote(refused: unknown): string | undefined {
  if (!isObject(refused)) {
    return undefined
  }
  const values = Array.isArray(refused['enum'])
    ? (refused['enum'] as unknown[])
    : refused['const'] !== undefined
      ? [refused['const']]
      : undefined
  const notes = constraintNotes(refused)
  if (values !== undefined && notes.length === 0) {
    return `Must not be ${orList(values.map((v) => `\`${JSON.stringify(v)}\``))}.`
  }
  const clauses = [
    ...(values === undefined ? [] : [clause(valuesNote({ enum: values })!)]),
    ...notes.map(clause),
  ]
  if (clauses.length === 0) {
    return undefined
  }
  return clauses.length === 1
    ? `Must not meet: ${clauses[0]!}.`
    : `Must not meet all of: ${clauses.join('; ')}.`
}

/** The members a constraint on an object requires, as a sentence such as ``Has the `email` member.`` */
function requiredNote(schema: JsonSchema): string | undefined {
  const names = Array.isArray(schema['required']) ? (schema['required'] as unknown[]) : []
  if (names.length === 0) {
    return undefined
  }
  const listed = names.map((name) => `\`${String(name)}\``)
  const joined =
    listed.length === 1 ? listed[0]! : `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)!}`
  return `Has the ${joined} ${listed.length === 1 ? 'member' : 'members'}.`
}

/** The values an alternative constraint lists, as a clause such as ``exactly `"x"` ``. */
function valuesNote(schema: JsonSchema): string | undefined {
  const values = Array.isArray(schema['enum']) ? (schema['enum'] as unknown[]) : undefined
  if (values === undefined) {
    return undefined
  }
  const listed = values.map((v) => `\`${JSON.stringify(v)}\``)
  return listed.length === 1 ? `Exactly ${listed[0]!}.` : `One of ${orList(listed)}.`
}

/** The keywords that only rule out some values of a type, and a `not` beside them. */
const VALUE_KEYWORDS: ReadonlySet<string> = new Set([
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
  'not',
])

/**
 * Whether an `anyOf`, `oneOf` or `allOf` lists constraints on one value rather than a union of
 * values: each entry holds only keywords that rule out values, further such lists, and, in an
 * `anyOf` or `oneOf`, an `enum` of the values that meet it or the `required` members of an object.
 * That is how a value that must meet at least one, exactly one or all of several constraints is
 * written.
 */
function isConstraints(entries: unknown, keyword: string): entries is JsonSchema[] {
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every(
      (entry) =>
        isObject(entry) &&
        Object.keys(entry).length > 0 &&
        Object.entries(entry).every(
          ([key, value]) =>
            VALUE_KEYWORDS.has(key) ||
            key === 'description' ||
            (keyword !== 'allOf' && key === 'enum' && Array.isArray(value)) ||
            (keyword !== 'allOf' && key === 'required' && Array.isArray(value)) ||
            ((key === 'anyOf' || key === 'oneOf' || key === 'allOf') && isConstraints(value, key)),
        ),
    )
  )
}

/** Whether an `anyOf` or `oneOf` lists alternative constraints on one value. */
const isAlternatives = (branches: unknown): branches is JsonSchema[] =>
  isConstraints(branches, 'anyOf')

/**
 * Alternative constraints as one sentence, such as `Meets at least one of: at least 8
 * characters; at most 5 characters.`, or `Meets exactly one of: …` for a `oneOf`.
 */
function alternativesNote(branches: unknown, quantity: string): string | undefined {
  if (!isAlternatives(branches)) {
    return undefined
  }
  const notes = branches
    .map((branch) => joinText(valuesNote(branch), requiredNote(branch), constraintNote(branch)))
    .filter((note) => note !== '')
    .map(clause)
  return notes.length === 0 ? undefined : `Meets ${quantity} of: ${notes.join('; ')}.`
}

/** An enum's cases without those a `not: { enum }` beside them refuses. */
function withoutRefused(node: JsonSchema): JsonSchema {
  const refused = isObject(node['not']) ? node['not']['enum'] : undefined
  if (!Array.isArray(node['enum']) || !Array.isArray(refused)) {
    return node
  }
  const { not: _not, ...rest } = node
  const cases = (node['enum'] as unknown[]).filter((value) => !refused.includes(value))
  return narrowCases(rest, cases)
}

const ARTICLES: Readonly<Record<string, string>> = {
  string: 'a string',
  integer: 'an integer',
  number: 'a number',
  boolean: 'a boolean',
  object: 'an object',
  array: 'an array',
}

/** The keywords that constrain only a value of one JSON type, which a union lists beside its types. */
const SCOPED: Readonly<Record<string, readonly string[]>> = {
  string: ['format', 'minLength', 'maxLength', 'pattern'],
  number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
  integer: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
  boolean: [],
  array: ['items', 'minItems', 'maxItems', 'uniqueItems'],
  object: ['properties', 'required', 'additionalProperties', 'minProperties', 'maxProperties'],
}

/** One type of a schema listing several, with only the keywords that constrain that type. */
function scopedTo(node: JsonSchema, type: string): JsonSchema {
  const out: JsonSchema = { type }
  for (const key of SCOPED[type] ?? []) {
    if (node[key] !== undefined) {
      out[key] = node[key]
    }
  }
  return out
}

/**
 * The branches of a union of primitive types: one schema per type of a `type` list, or the
 * non-null `oneOf`/`anyOf` branches, each followed through its `$ref`. `undefined` when the
 * schema isn't such a union, or one of its branches is an object or can't be followed.
 */
function primitiveBranches(
  doc: OpenApiDocument,
  node: JsonSchema,
  stack: readonly string[],
): JsonSchema[] | undefined {
  const { types } = typeKeys(node)
  const raw = (node['oneOf'] ?? node['anyOf']) as unknown[] | undefined
  const branches =
    types.length > 1
      ? types.map((type) => scopedTo(node, type))
      : Array.isArray(raw) && types.length === 0
        ? raw.filter((b) => !isNull(b)).map((b) => follow(doc, b, stack)?.node)
        : []
  if (branches.length < 2) {
    return undefined
  }
  const primitive = branches.every((branch) => {
    if (branch === undefined) {
      return false
    }
    const own = typeKeys(branch).types
    return own.length > 0
      ? !own.includes('object')
      : Array.isArray(branch['enum']) || branch['const'] !== undefined
  })
  return primitive ? (branches as JsonSchema[]) : undefined
}

/** A union branch for a sentence, such as `a string, at most 200 characters` or `` `auto` or `off` ``. */
function branchNote(branch: JsonSchema): string {
  const values = Array.isArray(branch['enum'])
    ? (branch['enum'] as unknown[])
    : branch['const'] !== undefined
      ? [branch['const']]
      : undefined
  const { types } = typeKeys(branch)
  const items = isObject(branch['items']) ? typeKeys(branch['items']).types : []
  const kind =
    values !== undefined
      ? values.map((v) => `\`${JSON.stringify(v)}\``).join(' or ')
      : types.includes('array') && items.length > 0
        ? `an array of ${items.join(', ')} values`
        : types.map((type) => ARTICLES[type] ?? type).join(' or ')
  const note = constraintNote(branch)
  return note === undefined ? kind : `${kind}, ${note.charAt(0).toLowerCase()}${note.slice(1, -1)}`
}

/**
 * What an open object's undeclared members take, as a sentence, such as `Any member other than
 * \`Key\` is a string or null. At most 200 characters.` `undefined` when the member schema
 * names no type.
 */
function memberNote(
  doc: OpenApiDocument,
  extra: unknown,
  declared: readonly string[],
  stack: readonly string[],
): string | undefined {
  const followed = follow(doc, extra, stack)
  if (followed === undefined) {
    return undefined
  }
  const others =
    declared.length === 0 ? '' : ` other than ${declared.map((name) => `\`${name}\``).join(', ')}`
  const union = primitiveBranches(doc, followed.node, followed.stack)
  if (union !== undefined) {
    const nulls = typeKeys(followed.node).nullable || allowsNullBranch(followed.node)
    return `Any member${others} is one of: ${[...union.map(branchNote), ...(nulls ? ['null'] : [])].join('; ')}.`
  }
  const { types, nullable: isNullable } = typeKeys(followed.node)
  if (types.length === 0) {
    return undefined
  }
  const kinds = types.map((type) => ARTICLES[type] ?? type)
  return joinText(
    `Any member${others} is ${[...kinds, ...(isNullable ? ['null'] : [])].join(' or ')}.`,
    constraintNote(followed.node),
  )
}

/**
 * An enum component narrowed to the cases a use of it lists beside its `$ref`: its `enum` cut to
 * those of `listed` it holds, its `x-enum-descriptions` kept in step, and the rows of the
 * generated value table in its description for the dropped cases left out. A model reading the
 * schema then never sees a case the server refuses there.
 */
export function narrowCases(component: JsonSchema, listed: readonly unknown[]): JsonSchema {
  const cases = Array.isArray(component['enum']) ? (component['enum'] as unknown[]) : []
  const kept = [...new Set(listed)].filter((value) => cases.includes(value))
  const out: JsonSchema = { ...component, enum: kept }
  const notes = component['x-enum-descriptions']
  if (Array.isArray(notes) && notes.length === cases.length) {
    out['x-enum-descriptions'] = kept.map((value) => notes[cases.indexOf(value)])
  }
  const description = component['description']
  if (typeof description === 'string') {
    const dropped = new Set(
      cases.filter((value) => !kept.includes(value)).map((value) => `| \`${String(value)}\` |`),
    )
    const lines = description
      .split('\n')
      .filter((line) => ![...dropped].some((row) => line.startsWith(row)))
    out['description'] = lines.join('\n')
  }
  return out
}

/**
 * Merge an `allOf` into one schema: the members' keywords, then the outer node's own. A member
 * that only rules out values stays in an `allOf` beside them, so a keyword it repeats, such as a
 * second `pattern`, isn't lost.
 */
function mergeAllOf(
  doc: OpenApiDocument,
  node: JsonSchema,
  stack: readonly string[],
): JsonSchema | undefined {
  const all = node['allOf'] as unknown[]
  const kept = all.filter((member) => isConstraints([member], 'allOf'))
  const members = all.filter((member) => !kept.includes(member))
  const merged: JsonSchema = {}
  let narrowedTo: unknown[] | undefined
  const properties: Record<string, unknown> = {}
  const required = new Set<string>()
  for (const member of members) {
    const resolved = follow(doc, member, stack)
    if (resolved === undefined) {
      return undefined
    }
    const whole = Array.isArray(resolved.node['allOf'])
      ? mergeAllOf(doc, resolved.node, resolved.stack)
      : resolved.node
    if (whole === undefined) {
      return undefined
    }
    // An `enum` beside the `allOf` keeps some of the cases of the enum it wraps.
    const inner =
      Array.isArray(node['enum']) && Array.isArray(whole['enum'])
        ? narrowCases(whole, node['enum'] as unknown[])
        : whole
    if (inner !== whole) {
      narrowedTo = inner['enum'] as unknown[]
    }
    Object.assign(properties, isObject(inner['properties']) ? inner['properties'] : {})
    for (const key of Array.isArray(inner['required']) ? (inner['required'] as string[]) : []) {
      required.add(key)
    }
    Object.assign(merged, inner)
  }
  const { allOf: _allOf, ...own } = node
  Object.assign(merged, own)
  if (kept.length > 0) {
    merged['allOf'] = kept
  }
  if (narrowedTo !== undefined) {
    merged['enum'] = narrowedTo
  }
  if (Object.keys(properties).length > 0) {
    merged['properties'] = {
      ...properties,
      ...(isObject(own['properties']) ? own['properties'] : {}),
    }
  }
  if (required.size > 0 || Array.isArray(own['required'])) {
    merged['required'] = [
      ...required,
      ...(Array.isArray(own['required']) ? (own['required'] as string[]) : []),
    ]
  }
  return merged
}

/**
 * The keywords a use carries beside its `$ref` that constrain the value: a required use's
 * non-empty keyword, such as `minLength: 1` on a union with a string member, or any keyword that
 * only rules out values beside a reference to an enum component.
 */
const USE_KEYWORDS = [...VALUE_KEYWORDS] as const

/**
 * Follow a node's `$ref`s, keeping the outermost description and the {@link USE_KEYWORDS} beside
 * each `$ref`, the outermost first, and an `anyOf` of alternative constraints. `undefined` on a
 * cycle, which the caller then takes as JSON text.
 */
function follow(
  doc: OpenApiDocument,
  value: unknown,
  stack: readonly string[],
): { node: JsonSchema; stack: readonly string[] } | undefined {
  let node: unknown = value
  let description: string | undefined
  const use: JsonSchema = {}
  let listed: unknown[] | undefined
  let path = stack
  while (isObject(node) && typeof node['$ref'] === 'string') {
    const ref = node['$ref']
    if (description === undefined && typeof node['description'] === 'string') {
      description = node['description']
    }
    if (listed === undefined && Array.isArray(node['enum'])) {
      listed = node['enum'] as unknown[]
    }
    for (const keyword of USE_KEYWORDS) {
      if (!(keyword in use) && node[keyword] !== undefined) {
        use[keyword] = node[keyword]
      }
    }
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
      if (!(keyword in use) && isConstraints(node[keyword], keyword)) {
        use[keyword] = node[keyword]
      }
    }
    if (path.includes(ref)) {
      return undefined
    }
    path = [...path, ref]
    node = resolvePointer(doc, ref)
  }
  if (node === true) {
    return { node: {}, stack: path }
  }
  if (!isObject(node)) {
    return undefined
  }
  const target =
    listed !== undefined && Array.isArray(node['enum']) ? narrowCases(node, listed) : node
  for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
    if (keyword in target) {
      delete use[keyword]
    }
  }
  return {
    node: { ...target, ...use, ...(description === undefined ? {} : { description }) },
    stack: path,
  }
}

/**
 * The one value a branch's member allows, such as a discriminator's const, read from a `const`
 * or an `enum` of one value.
 */
function constOf(branch: JsonSchema, member: string): string | number | boolean | undefined {
  const props = branch['properties']
  const prop = isObject(props) ? props[member] : undefined
  if (!isObject(prop)) {
    return undefined
  }
  const values =
    prop['const'] !== undefined
      ? [prop['const']]
      : Array.isArray(prop['enum'])
        ? (prop['enum'] as unknown[]).filter((v) => v !== null)
        : []
  const only = values[0]
  return values.length === 1 &&
    (typeof only === 'string' || typeof only === 'number' || typeof only === 'boolean')
    ? only
    : undefined
}

/** A union's object branches told apart by one member, with the value each branch fixes it to. */
export interface Discriminated {
  member: string
  values: (string | number | boolean)[]
}

/**
 * The member telling a union's object branches apart: the `discriminator.propertyName`, else a
 * member every branch fixes to its own value. `undefined` when there's no such member.
 */
export function discriminate(
  node: JsonSchema,
  objects: readonly JsonSchema[],
): Discriminated | undefined {
  if (objects.length === 0) {
    return undefined
  }
  const declared = isObject(node['discriminator'])
    ? node['discriminator']['propertyName']
    : undefined
  const candidates =
    typeof declared === 'string'
      ? [declared]
      : Object.keys(isObject(objects[0]!['properties']) ? objects[0]!['properties'] : {})
  for (const member of candidates) {
    const values: (string | number | boolean)[] = []
    for (const branch of objects) {
      const value = constOf(branch, member)
      if (value !== undefined && !values.includes(value)) {
        values.push(value)
      }
    }
    if (values.length === objects.length) {
      return { member, values }
    }
  }
  return undefined
}

/**
 * A sentence naming the shapes of a union of two or more objects and the member that tells them
 * apart, such as ``One of these shapes, told apart by its `kind` member: `image` or `video`.``
 * An exclusive union nothing tells apart is `One of these shapes.`, with what to send when the
 * value is an input. `undefined` for any other union.
 */
export function unionNote(
  discriminated: Discriminated | undefined,
  objects: number,
  exclusive: boolean,
  input = true,
): string | undefined {
  if (objects < 2) {
    return undefined
  }
  if (discriminated === undefined) {
    if (!exclusive) {
      return undefined
    }
    return input ? 'One of these shapes. Send the members of exactly one.' : 'One of these shapes.'
  }
  const values = discriminated.values.map((v) => `\`${String(v)}\``)
  return `One of these shapes, told apart by its \`${discriminated.member}\` member: ${orList(values)}.`
}

/** Entries joined into one list, the last after `or`. */
function orList(entries: readonly string[]): string {
  return entries.length === 1
    ? entries[0]!
    : `${entries.slice(0, -1).join(', ')} or ${entries[entries.length - 1]!}`
}

/**
 * A decoder picking an object branch by its discriminator, so the nulls the conversion added
 * inside the branch are dropped. A pass-through when no member tells the branches apart.
 */
function unionDecoder(node: JsonSchema, converted: readonly Portable[]): Decoder {
  const objects = converted.filter((c) => c.decoder.kind === 'object')
  const discriminated = discriminate(
    node,
    objects.map((c) => c.schema),
  )
  if (discriminated === undefined) {
    return VALUE
  }
  return {
    kind: 'union',
    discriminator: discriminated.member,
    branches: objects.map((c, index) => ({
      value: discriminated.values[index]!,
      decoder: c.decoder,
    })),
  }
}

/**
 * A union's converted branches and its description, each object branch named by the value its
 * discriminator takes, and the union's own description naming its shapes.
 */
function describeUnion(
  node: JsonSchema,
  converted: readonly Portable[],
  description: string,
): { schemas: JsonSchema[]; description: string } {
  const objects = converted.filter((c) => c.decoder.kind === 'object')
  const discriminated = discriminate(
    node,
    objects.map((c) => c.schema),
  )
  const schemas = converted.map((c) => {
    const at = objects.indexOf(c)
    if (discriminated === undefined || at < 0 || objects.length < 2) {
      return c.schema
    }
    const value = discriminated.values[at]!
    const properties = c.schema['properties'] as Record<string, JsonSchema>
    return {
      ...c.schema,
      // OpenAPI has a discriminator always sent, so it never takes the null an optional
      // member does.
      properties: {
        ...properties,
        [discriminated.member]: withoutNull({
          ...properties[discriminated.member],
          enum: [value],
        }),
      },
      description: joinText(
        `The \`${String(value)}\` shape.`,
        c.schema['description'] as string | undefined,
      ),
    }
  })
  const exclusive = Array.isArray(node['oneOf']) && !isAlternatives(node['oneOf'])
  return {
    schemas,
    description: joinText(description, unionNote(discriminated, objects.length, exclusive)),
  }
}

const isNull = (b: unknown): boolean => isObject(b) && b['type'] === 'null'

const allowsNullBranch = (node: JsonSchema): boolean =>
  [node['oneOf'], node['anyOf']].some(
    (branches) => Array.isArray(branches) && branches.some(isNull),
  )

/** Convert one document schema into a portable input schema and its decoder. */
export function toPortable(
  doc: OpenApiDocument,
  raw: unknown,
  stack: readonly string[] = [],
  depth = 0,
): Portable {
  const outerDescription =
    isObject(raw) && typeof raw['description'] === 'string' ? raw['description'] : undefined
  const followed = follow(doc, raw, stack)
  if (followed === undefined) {
    return jsonText(outerDescription)
  }
  let node = followed.node
  const path = followed.stack
  if (Array.isArray(node['allOf']) && !isConstraints(node['allOf'], 'allOf')) {
    const merged = mergeAllOf(doc, node, path)
    if (merged === undefined) {
      return jsonText(outerDescription)
    }
    node = merged
  }
  node = withoutRefused(node)
  const description = typeof node['description'] === 'string' ? node['description'] : undefined

  // An `anyOf` or `oneOf` of alternative constraints on one value is a note, not a union of values.
  const keyword = (['oneOf', 'anyOf'] as const).find(
    (key) => node[key] !== undefined && !isAlternatives(node[key]),
  )
  const branches = keyword === undefined ? undefined : (node[keyword] as unknown[])
  if (keyword !== undefined && Array.isArray(branches)) {
    const { [keyword]: _branches, ...rest } = node
    const others = branches.filter((b) => !isNull(b))
    const withNull = others.length < branches.length
    if (others.length === 1) {
      const resolved = follow(doc, others[0], path)
      if (resolved === undefined) {
        return jsonText(description)
      }
      const single = toPortable(doc, { ...resolved.node, ...rest }, resolved.stack, depth)
      return withNull ? { ...single, schema: nullable(single.schema) } : single
    }
    // A union of primitive types stays shallow however deep it sits, so it never becomes JSON
    // text, where a string member's value would be ambiguous.
    const primitive = primitiveBranches(doc, node, path) !== undefined
    if (depth >= MAX_DEPTH && !primitive) {
      return jsonText(description)
    }
    const next = primitive ? Math.min(depth + 1, MAX_DEPTH - 1) : depth + 1
    const converted = others.map((b) => toPortable(doc, b, path, next))
    const union = describeUnion(node, converted, joinText(description, constraintNote(node)))
    const schema: JsonSchema = {
      anyOf: withNull ? [...union.schemas, { type: 'null' }] : union.schemas,
    }
    if (union.description !== '') {
      schema['description'] = union.description
    }
    return { schema, decoder: unionDecoder(node, converted) }
  }

  let { types, nullable: isNullable } = typeKeys(node)
  // A `const` beside an `enum`, such as a union variant's discriminator beside the enum it is
  // bound to, is the narrower of the two.
  const enumValues =
    node['const'] !== undefined
      ? [node['const']]
      : Array.isArray(node['enum'])
        ? (node['enum'] as unknown[])
        : undefined
  if (enumValues !== undefined && enumValues.includes(null)) {
    isNullable = true
  }
  if (types.length === 0) {
    const inferred =
      enumValues !== undefined
        ? inferType(enumValues)
        : isObject(node['properties'])
          ? 'object'
          : node['items'] !== undefined
            ? 'array'
            : undefined
    if (inferred === undefined) {
      return jsonText(description)
    }
    types = [inferred]
  }
  if (types.length > 1) {
    // Each type becomes its own branch holding the keywords that constrain it, so a list
    // member keeps its items and a string member its length.
    const next = types.includes('object') ? depth + 1 : Math.min(depth + 1, MAX_DEPTH - 1)
    const converted = types.map((type) => toPortable(doc, scopedTo(node, type), path, next))
    const schema: JsonSchema = {
      anyOf: [...converted.map((c) => c.schema), ...(isNullable ? [{ type: 'null' }] : [])],
    }
    if (description !== undefined) {
      schema['description'] = description
    }
    return { schema, decoder: unionDecoder(node, converted) }
  }

  const type = types[0]!
  const text = joinText(description, constraintNote(node))
  let result: Portable

  if (type === 'object') {
    const props = isObject(node['properties']) ? node['properties'] : {}
    const writable = Object.entries(props).filter(
      ([, prop]) => !(isObject(prop) && prop['readOnly'] === true),
    )
    // Strict mode closes every object, so one whose undeclared members take a typed schema,
    // such as rows keyed by a spreadsheet's headers, is taken as JSON text like a free-form
    // object. A permissive `{}` beside declared members leaves them as they are.
    const extra = node['additionalProperties']
    if (isObject(extra) && Object.keys(extra).length > 0) {
      const note = memberNote(
        doc,
        extra,
        writable.map(([key]) => key),
        path,
      )
      return jsonText(joinText(text, note))
    }
    if (writable.length === 0 || depth >= MAX_DEPTH) {
      return jsonText(text)
    }
    const required = new Set(Array.isArray(node['required']) ? (node['required'] as string[]) : [])
    const properties: Record<string, JsonSchema> = {}
    const decoders: Record<string, PropertyDecoder> = {}
    for (const [key, prop] of writable) {
      const converted = toPortable(doc, prop, path, depth + 1)
      const optional = !required.has(key)
      const addNull = optional && !allowsNull(converted.schema)
      const schema = addNull ? nullable(converted.schema) : converted.schema
      properties[key] = isDeprecated(prop) ? markDeprecated(schema) : schema
      decoders[key] = { decoder: converted.decoder, nullMeansOmit: addNull }
    }
    result = {
      schema: closedObject(properties, text),
      decoder: { kind: 'object', props: decoders },
    }
  } else if (type === 'array') {
    if (node['items'] === undefined || node['items'] === true || depth >= MAX_DEPTH) {
      return jsonText(text)
    }
    const items = toPortable(doc, node['items'], path, depth + 1)
    result = {
      schema: { type: 'array', items: items.schema },
      decoder: { kind: 'array', items: items.decoder },
    }
    if (text !== '') {
      result.schema['description'] = text
    }
  } else {
    const schema: JsonSchema = { type }
    if (text !== '') {
      schema['description'] = text
    }
    if (enumValues !== undefined) {
      schema['enum'] = enumValues.filter((v) => v !== null)
    }
    if (
      type === 'string' &&
      typeof node['format'] === 'string' &&
      PORTABLE_FORMATS.has(node['format'])
    ) {
      schema['format'] = node['format']
    }
    result = { schema, decoder: VALUE }
  }

  return isNullable ? { ...result, schema: nullable(result.schema) } : result
}
