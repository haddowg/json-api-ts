import type { ApiDescriptor, PivotDescriptor, RelationDescriptor } from '@haddowg/json-api-client'
import { DescriptorBuilder } from './build-descriptor'
import { indexBases, isSchema, refName, schemaTypes, typeStem, writeComponents } from './emit'
import type { OpenApiDocument, SchemaObject, SchemaOrBool } from './openapi'
import { deriveProvenance, provenanceLines } from './provenance'
import { propertyKey, stringLiteral } from './source'
import { unwrapRefs } from './unwrap-refs'

/** Keywords that only annotate a schema, which a Zod schema has no need of. */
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
  '$id',
  '$schema',
  'contentEncoding',
  'contentMediaType',
])

/** Keywords {@link ZodMapper} turns into Zod. */
const MAPPED = new Set([
  '$ref',
  'type',
  'const',
  'enum',
  'not',
  'anyOf',
  'oneOf',
  'allOf',
  'discriminator',
  'properties',
  'required',
  'additionalProperties',
  'minProperties',
  'maxProperties',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
])

/**
 * The keywords beside an enum or `const`, inline or referenced, that rule out some of its values.
 * An `anyOf` there holds constraints a value must meet one of.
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
])

/** The JSON type of an enum's cases, read from the cases when the component declares none. */
function casesType(cases: readonly unknown[]): string[] {
  const types = new Set(
    cases
      .filter((value) => value !== null)
      .map((value) =>
        typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value,
      ),
  )
  if (types.has('number')) {
    types.delete('integer')
  }
  return [...types]
}

/**
 * The keywords an entry of a list of constraints may hold besides {@link VALUE_KEYWORDS}: a `not`,
 * and those that constrain an object's members without naming its type.
 */
const ENTRY_KEYWORDS = new Set(['not', 'required', 'properties', 'minProperties', 'maxProperties'])

/**
 * Whether an `anyOf`, `oneOf` or `allOf` holds only entries of {@link VALUE_KEYWORDS},
 * {@link ENTRY_KEYWORDS} and further such combinators, as a value that must meet one, exactly one
 * or all of several constraints is written. An `anyOf` or `oneOf` entry may list the values that
 * meet it in an `enum`.
 */
function onlyConstraints(entries: unknown, keyword: string): boolean {
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every(
      (entry) =>
        isSchema(entry as SchemaOrBool) &&
        Object.keys(entry as object).length > 0 &&
        Object.entries(entry as object).every(
          ([key, value]) =>
            VALUE_KEYWORDS.has(key) ||
            ENTRY_KEYWORDS.has(key) ||
            ANNOTATIONS.has(key) ||
            (keyword !== 'allOf' && key === 'enum' && Array.isArray(value)) ||
            (COMBINATORS.has(key) && onlyConstraints(value, key)),
        ),
    )
  )
}

const COMBINATORS = new Set(['anyOf', 'oneOf', 'allOf'])

/** Splits an enum or `const` node into the keywords that rule out some of its values and the rest. */
function splitValueKeywords(schema: Record<string, unknown>): {
  constraints: Record<string, unknown>
  rest: Record<string, unknown>
} {
  const constraints: Record<string, unknown> = {}
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (VALUE_KEYWORDS.has(key) || (COMBINATORS.has(key) && onlyConstraints(value, key))) {
      constraints[key] = value
    } else {
      rest[key] = value
    }
  }
  return { constraints, rest }
}

/** The Zod v4 schema each mapped string `format` starts from. */
const FORMATS: Readonly<Record<string, string>> = {
  email: 'z.email()',
  uri: 'z.url()',
  url: 'z.url()',
  uuid: 'z.uuid()',
  // RFC 3339 requires an offset or `Z`, and allows any offset.
  'date-time': 'z.iso.datetime({ offset: true })',
  date: 'z.iso.date()',
  time: 'z.iso.time()',
  duration: 'z.iso.duration()',
  ipv4: 'z.ipv4()',
  ipv6: 'z.ipv6()',
}

const UNIQUE_ITEMS =
  ".refine((items) => new Set(items.map((item) => JSON.stringify(item))).size === items.length, 'Items must be unique')"

/** Called with a message for each keyword the mapping skips. */
export type ZodWarn = (message: string) => void

const defaultWarn: ZodWarn = (message) => {
  console.warn(`[json-api-codegen] ${message}`)
}

function isNullSchema(schema: SchemaObject): boolean {
  const types = schemaTypes(schema)
  return types.length === 1 && types[0] === 'null' && schema.$ref === undefined
}

/** One value as `z.literal`; several as `z.enum` when every one is a string, else a multi-value `z.literal`. */
function literals(values: readonly unknown[]): string {
  const unique = [...new Set(values)]
  if (unique.length > 1 && unique.every((value) => typeof value === 'string')) {
    return `z.enum([${unique.map((value) => stringLiteral(value)).join(', ')}])`
  }
  const rendered = unique.map((value) =>
    typeof value === 'string' ? stringLiteral(value) : String(value),
  )
  return rendered.length === 1 ? `z.literal(${rendered[0]})` : `z.literal([${rendered.join(', ')}])`
}

function isLiteralValue(value: unknown): boolean {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

function union(members: readonly string[]): string {
  const unique = [...new Set(members)]
  return unique.length === 1 ? unique[0]! : `z.union([${unique.join(', ')}])`
}

function nullable(expression: string, isNullable: boolean): string {
  return isNullable ? `${expression}.nullable()` : expression
}

/** An object member, wrapped in `z.exactOptional` unless required. */
function member(name: string, value: string, required: boolean): string {
  return `${propertyKey(name)}: ${required ? value : `z.exactOptional(${value})`}`
}

/**
 * Declared once in a generated module that needs it, so a `[T, ...T[]]` list builds its item
 * schema once.
 */
const NON_EMPTY = 'const nonEmpty = <T extends z.ZodType>(item: T) => z.tuple([item], item)'

/**
 * Declared once in a generated module that needs it: a `oneOf` of constraints, which a value must
 * meet exactly one of. The union reports a value meeting none; the refinement one meeting several.
 */
export const EXACTLY_ONE = [
  'const exactlyOne = <const T extends readonly [z.ZodType, z.ZodType, ...z.ZodType[]]>(...branches: T) =>',
  "  z.union(branches).refine((value) => branches.filter((branch) => branch.safeParse(value).success).length === 1, 'Must meet exactly one of the oneOf constraints, not several')",
].join('\n')

/**
 * Declared once in a generated module that needs it: a `not`, which refuses a value its schema
 * accepts.
 */
export const REFUSING = [
  'const refusing = <T extends z.ZodType>(schema: T, refused: z.ZodType) =>',
  "  schema.refine((value) => !refused.safeParse(value).success, 'Must not meet the not constraint')",
].join('\n')

/**
 * Turns JSON Schema nodes from a document's `components.schemas` into Zod v4 source, keyword by
 * keyword, following the same `$ref`s and unions the TypeScript emitter reads. A keyword with no
 * Zod counterpart, or a `pattern` JavaScript can't compile, is left out with a warning.
 */
export class ZodMapper {
  /** Component names mid-expansion, so a self-referential `$ref` stops instead of recursing. */
  private readonly expanding = new Set<string>()
  /** Whether a mapped schema calls the module's `nonEmpty` helper. */
  usesNonEmpty = false
  /** Whether a mapped schema calls the module's `exactlyOne` helper. */
  usesExactlyOne = false
  /** Whether a mapped schema calls the module's `refusing` helper. */
  usesRefusing = false
  /** How many keywords the mapping has skipped, so a `not` can tell its schema lost one. */
  private skipped = 0

  constructor(
    private readonly schemas: Readonly<Record<string, SchemaObject>>,
    private readonly warn: ZodWarn = defaultWarn,
  ) {}

  private skip(message: string): void {
    this.skipped++
    this.warn(message)
  }

  /** The Zod expression validating `schema`; `path` names the node in warnings. */
  map(schema: SchemaOrBool | undefined, path: string): string {
    if (schema === false) {
      return 'z.never()'
    }
    if (!isSchema(schema)) {
      return 'z.unknown()'
    }
    if ('not' in schema) {
      const { not: refused, ...rest } = schema as SchemaObject & { not?: SchemaOrBool }
      return this.refusing(rest, refused, path)
    }
    this.warnUnmapped(schema, path)

    if (typeof schema.$ref === 'string') {
      return this.reference(schema, path)
    }
    if ('const' in schema || (Array.isArray(schema.enum) && schema.enum.length > 0)) {
      return this.cases(schema, path)
    }

    // An `anyOf` and a `oneOf` side by side both apply, as does each `allOf` entry.
    const combined: string[] = []
    for (const keyword of ['anyOf', 'oneOf'] as const) {
      const branches = schema[keyword]
      if (branches !== undefined && branches.length > 0) {
        combined.push(this.union(schema, branches, keyword, path))
      }
    }
    for (const [i, entry] of (schema.allOf ?? []).entries()) {
      combined.push(this.map(this.inherit(schema, entry), `${path}.allOf[${i}]`))
    }
    if (combined.length === 0) {
      return this.typed(schema, path)
    }
    // The node's own keywords still apply beside its combinators; its `type` already reached
    // each branch through inherit().
    const own = Object.keys(schema).filter(
      (key) =>
        MAPPED.has(key) &&
        !['type', 'anyOf', 'oneOf', 'allOf', 'discriminator'].includes(key) &&
        !(key === 'additionalProperties' && this.isOpen(schema['additionalProperties'])),
    )
    if (own.length > 0) {
      combined.unshift(this.typed(schema, path))
    }
    return combined.reduce((left, right) => `z.intersection(${left}, ${right})`)
  }

  private warnUnmapped(schema: SchemaObject, path: string): void {
    for (const key of Object.keys(schema)) {
      if (!MAPPED.has(key) && !ANNOTATIONS.has(key) && !key.startsWith('x-')) {
        this.skip(`zod: ${path} uses "${key}", which has no Zod mapping; the schema skips it.`)
      }
    }
  }

  /** A `$ref` expanded in place, with the keywords beside it applied on top of the component's. */
  private reference(schema: SchemaObject, path: string): string {
    const target = refName(schema.$ref!)
    const resolved = target === undefined ? undefined : this.schemas[target]
    if (target === undefined || resolved === undefined) {
      this.skip(`zod: ${path} refers to ${schema.$ref}, which the document doesn't define.`)
      return 'z.unknown()'
    }
    if (this.expanding.has(target)) {
      this.skip(
        `zod: ${path} refers to ${target} inside itself; the schema accepts any value there.`,
      )
      return 'z.unknown()'
    }
    // map() already warned about the siblings it can't map, so they don't reach it twice.
    const siblings = Object.fromEntries(
      Object.entries(schema).filter(
        ([key]) =>
          key !== '$ref' && (MAPPED.has(key) || ANNOTATIONS.has(key) || key.startsWith('x-')),
      ),
    )
    if (Array.isArray(resolved.enum)) {
      const cases = (siblings['enum'] ?? resolved.enum) as unknown[]
      return cases.length === 0 ? 'z.never()' : this.map({ ...resolved, ...siblings }, path)
    }
    this.expanding.add(target)
    const expression = this.map({ ...resolved, ...siblings }, path)
    this.expanding.delete(target)
    return expression
  }

  /**
   * A node with a `not`: the rest of the node, refusing a value the `not` schema accepts. That
   * schema takes the node's type without `null`, or the type of its cases, so `not: { minLength:
   * 3 }` on a string refuses a string of three or more characters. When Zod would skip one of its
   * keywords the refusal would reach too far, so the `not` is left out with a warning.
   */
  private refusing(schema: SchemaObject, refused: SchemaOrBool | undefined, path: string): string {
    const expression = this.map(schema, path)
    if (refused === undefined || refused === false) {
      return expression
    }
    if (refused === true) {
      return 'z.never()'
    }
    const values = 'const' in schema ? [schema['const']] : (schema.enum ?? [])
    const own = schemaTypes(schema).filter((type) => type !== 'null')
    const types = own.length > 0 ? own : casesType(values)
    const parent: SchemaObject =
      types.length === 0 ? {} : { type: types.length === 1 ? types[0]! : types }
    const inner = this.inherit(parent, refused)
    const skipped = this.skipped
    const check = this.map(inner, `${path}.not`)
    const constrains = Object.keys(refused).some((key) => key !== 'type' && !ANNOTATIONS.has(key))
    const bare = this.map(inner.type === undefined ? {} : { type: inner.type }, path)
    if (this.skipped !== skipped || (constrains && check === bare)) {
      this.skip(`zod: ${path} uses "not", which has no Zod mapping; the schema skips it.`)
      return expression
    }
    this.usesRefusing = true
    return `refusing(${expression}, ${check})`
  }

  /**
   * An enum or `const`, inline or merged from a reference: its cases intersected with the keywords
   * beside them that rule out values, as JSON Schema checks both. A `null` case stays outside the
   * intersection, since those keywords don't apply to it.
   */
  private cases(schema: SchemaObject, path: string): string {
    const { constraints, rest } = splitValueKeywords(schema)
    let nonNull: unknown[]
    let isNullable = false
    if ('const' in rest) {
      const value = rest['const']
      if (!isLiteralValue(value)) {
        this.skip(`zod: ${path} has a non-scalar "const"; the schema accepts any value there.`)
        return 'z.unknown()'
      }
      if (value === null) {
        return 'z.null()'
      }
      nonNull = [value]
    } else {
      const values = rest['enum'] as unknown[]
      const scalar = values.filter(isLiteralValue)
      if (scalar.length !== values.length) {
        this.skip(`zod: ${path} has non-scalar "enum" values; the schema skips them.`)
      }
      nonNull = scalar.filter((value) => value !== null)
      isNullable = scalar.includes(null) || schemaTypes(schema).includes('null')
      if (nonNull.length === 0) {
        return isNullable ? 'z.null()' : 'z.never()'
      }
    }
    const values = literals(nonNull)
    if (Object.keys(constraints).length === 0) {
      return nullable(values, isNullable)
    }
    const declared = schemaTypes(schema).filter((entry) => entry !== 'null')
    const type = declared.length > 0 ? declared : casesType(nonNull)
    const checks = this.map({ type, ...constraints }, path)
    // A keyword of another JSON type, such as minLength beside integers, or a format Zod can't
    // check, which mapping the checks warned about, leaves the cases alone.
    if (checks === this.map({ type }, path)) {
      return nullable(values, isNullable)
    }
    return nullable(`z.intersection(${checks}, ${values})`, isNullable)
  }

  /**
   * A branch with no type of its own takes its parent's, as JSON Schema applies both, and passes
   * it on to the entries of its own `anyOf`, `oneOf` or `allOf`.
   */
  private inherit(parent: SchemaObject, branch: SchemaObject): SchemaObject {
    if (
      parent.type === undefined ||
      branch.type !== undefined ||
      branch.$ref !== undefined ||
      'const' in branch ||
      branch.enum !== undefined
    ) {
      return branch
    }
    return { ...branch, type: parent.type }
  }

  private isOpen(extra: unknown): boolean {
    return (
      extra === undefined ||
      extra === true ||
      (isSchema(extra as SchemaOrBool) &&
        Object.keys(extra as object).every((key) => ANNOTATIONS.has(key) || key.startsWith('x-')))
    )
  }

  /**
   * An `anyOf`/`oneOf`: a discriminated union when every branch carries the discriminator. With a
   * `null` branch the others take the parent's type less `null`, which the union adds once.
   */
  private union(
    parent: SchemaObject,
    branches: readonly SchemaObject[],
    keyword: 'anyOf' | 'oneOf',
    path: string,
  ): string {
    if (keyword === 'oneOf' && onlyConstraints(branches, keyword)) {
      return this.exclusive(parent, branches, path)
    }
    const isNullable = branches.some(isNullSchema)
    const rest = branches.filter((branch) => !isNullSchema(branch))
    if (rest.length === 0) {
      return 'z.null()'
    }
    const types = schemaTypes(parent).filter((type) => type !== 'null')
    const inherited: SchemaObject =
      isNullable && types.length > 0
        ? { ...parent, type: types.length === 1 ? types[0]! : types }
        : parent
    const members = [
      ...new Set(
        rest.map((branch, i) =>
          this.map(this.inherit(inherited, branch), `${path}.${keyword}[${i}]`),
        ),
      ),
    ]
    const discriminator = parent['discriminator'] as { propertyName?: unknown } | undefined
    const property = discriminator?.propertyName
    if (
      typeof property === 'string' &&
      rest.length > 1 &&
      rest.every((branch) => this.discriminates(branch, property))
    ) {
      return nullable(
        `z.discriminatedUnion(${stringLiteral(property)}, [${members.join(', ')}])`,
        isNullable,
      )
    }
    return nullable(union(members), isNullable)
  }

  /**
   * A `oneOf` of constraints, which a value must meet exactly one of. The branches check the
   * parent's type without `null`, and a nullable parent adds `.nullable()` outside, since the
   * constraints don't apply to `null` and it would otherwise meet every branch.
   */
  private exclusive(parent: SchemaObject, branches: readonly SchemaObject[], path: string): string {
    const all = schemaTypes(parent)
    const types = all.filter((type) => type !== 'null')
    const inherited: SchemaObject =
      types.length > 0 ? { ...parent, type: types.length === 1 ? types[0]! : types } : parent
    const members = branches.map((branch, i) =>
      this.map(this.inherit(inherited, branch), `${path}.oneOf[${i}]`),
    )
    const isNullable = all.includes('null')
    if (members.length === 1) {
      return nullable(members[0]!, isNullable)
    }
    // A branch whose keywords Zod skips checks nothing more than the type, so it would count as
    // met by every value and the count can't be trusted.
    const bare = this.map(this.inherit(inherited, {}), path)
    if (new Set(members).size !== members.length || members.includes(bare)) {
      this.skip(
        `zod: ${path}.oneOf has branches Zod can't tell apart; the schema accepts a value meeting more than one of them.`,
      )
      return nullable(union(members), isNullable)
    }
    this.usesExactlyOne = true
    return nullable(`exactlyOne(${members.join(', ')})`, isNullable)
  }

  /** Whether a branch maps to a plain object whose `property` is a required literal. */
  private discriminates(branch: SchemaObject, property: string): boolean {
    const resolved =
      typeof branch.$ref === 'string' ? this.schemas[refName(branch.$ref) ?? ''] : branch
    if (
      resolved === undefined ||
      resolved.anyOf !== undefined ||
      resolved.oneOf !== undefined ||
      resolved.allOf !== undefined ||
      !(resolved.required ?? []).includes(property)
    ) {
      return false
    }
    const types = schemaTypes(resolved)
    if (types.length !== 1 || types[0] !== 'object') {
      return false
    }
    const prop = resolved.properties?.[property]
    if (!isSchema(prop)) {
      return false
    }
    return (
      (prop['const'] !== null && isLiteralValue(prop['const'])) ||
      (Array.isArray(prop.enum) && prop.enum.length > 0 && prop.enum.every(isLiteralValue))
    )
  }

  /** A node by its `type`(s): each JSON type's schema, as a union when there are several. */
  private typed(schema: SchemaObject, path: string): string {
    const types = schemaTypes(schema)
    const isNullable = types.includes('null')
    const rest = types.filter((type) => type !== 'null')
    if (rest.length === 0) {
      return isNullable ? 'z.null()' : 'z.unknown()'
    }
    const members = rest.map((type) => this.scalarOrComposite(schema, type, path))
    return nullable(union(members), isNullable)
  }

  private scalarOrComposite(schema: SchemaObject, type: string, path: string): string {
    switch (type) {
      case 'string': {
        return this.string(schema, path)
      }
      case 'number':
      case 'integer': {
        return this.number(schema, type === 'integer')
      }
      case 'boolean': {
        return 'z.boolean()'
      }
      case 'object': {
        return this.object(schema, path)
      }
      case 'array': {
        return this.array(schema, path)
      }
      default: {
        this.skip(`zod: ${path} has an unknown type "${type}"; the schema accepts any value there.`)
        return 'z.unknown()'
      }
    }
  }

  private string(schema: SchemaObject, path: string): string {
    let out = 'z.string()'
    const format = schema.format
    if (typeof format === 'string') {
      const mapped = FORMATS[format]
      if (mapped === undefined) {
        this.skip(
          `zod: ${path} has format "${format}", which has no Zod mapping; the schema skips it.`,
        )
      } else {
        out = mapped
      }
    }
    if (typeof schema['minLength'] === 'number') {
      out += `.min(${schema['minLength']})`
    }
    if (typeof schema['maxLength'] === 'number') {
      out += `.max(${schema['maxLength']})`
    }
    const pattern = schema['pattern']
    if (typeof pattern === 'string') {
      const flags = this.regexFlags(pattern)
      if (flags === undefined) {
        this.skip(
          `zod: ${path} has a pattern JavaScript can't compile (${stringLiteral(pattern)}); the schema skips it.`,
        )
      } else {
        out += `.regex(new RegExp(${stringLiteral(pattern)}${flags === '' ? '' : `, '${flags}'`}))`
      }
    }
    return out
  }

  /** `u` when the pattern compiles as a Unicode regex (as JSON Schema reads it), `''` when only without it. */
  private regexFlags(pattern: string): string | undefined {
    for (const flags of ['u', '']) {
      try {
        return new RegExp(pattern, flags).flags
      } catch {
        // try the next flag set
      }
    }
    return undefined
  }

  private number(schema: SchemaObject, integer: boolean): string {
    let out = integer ? 'z.int()' : 'z.number()'
    const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = schema as Record<
      string,
      unknown
    >
    if (typeof minimum === 'number') {
      out += exclusiveMinimum === true ? `.gt(${minimum})` : `.gte(${minimum})`
    }
    if (typeof exclusiveMinimum === 'number') {
      out += `.gt(${exclusiveMinimum})`
    }
    if (typeof maximum === 'number') {
      out += exclusiveMaximum === true ? `.lt(${maximum})` : `.lte(${maximum})`
    }
    if (typeof exclusiveMaximum === 'number') {
      out += `.lt(${exclusiveMaximum})`
    }
    if (typeof multipleOf === 'number') {
      out += `.multipleOf(${multipleOf})`
    }
    return out
  }

  private object(schema: SchemaObject, path: string): string {
    const extra = schema['additionalProperties'] as SchemaOrBool | undefined
    const open = this.isOpen(extra)
    const catchall =
      !open && extra !== false ? this.map(extra, `${path}.additionalProperties`) : undefined
    const props = schema.properties
    let out: string
    if (props === undefined || Object.keys(props).length === 0) {
      out =
        extra === false
          ? 'z.strictObject({})'
          : `z.record(z.string(), ${catchall ?? 'z.unknown()'})`
    } else {
      const required = new Set(schema.required ?? [])
      const members = Object.entries(props).map(([name, prop]) => {
        return member(name, this.map(prop, `${path}.${name}`), required.has(name))
      })
      const shape = `{ ${members.join(', ')} }`
      out =
        extra === false
          ? `z.strictObject(${shape})`
          : catchall === undefined
            ? `z.looseObject(${shape})`
            : `z.object(${shape}).catchall(${catchall})`
    }
    // A required member the node doesn't declare, as a constraint on an open object is written.
    const undeclared = (schema.required ?? []).filter((name) => !isSchema(props?.[name]))
    if (undeclared.length > 0) {
      const names = undeclared.map((name) => `'${name}'`)
      const listed =
        names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
      const message = `Must have the ${listed} ${names.length === 1 ? 'member' : 'members'}`
      const check =
        undeclared.length === 1
          ? `${stringLiteral(undeclared[0]!)} in value`
          : `${JSON.stringify(undeclared)}.every((key) => key in value)`
      out += `.refine((value) => ${check}, ${stringLiteral(message)})`
    }
    const { minProperties, maxProperties } = schema as Record<string, unknown>
    if (typeof minProperties === 'number') {
      out += `.refine((value) => Object.keys(value).length >= ${minProperties}, 'Too few properties: expected at least ${minProperties}')`
    }
    if (typeof maxProperties === 'number') {
      out += `.refine((value) => Object.keys(value).length <= ${maxProperties}, 'Too many properties: expected at most ${maxProperties}')`
    }
    return out
  }

  private array(schema: SchemaObject, path: string): string {
    const items = schema.items as SchemaOrBool | readonly SchemaObject[] | undefined
    let item: string
    if (Array.isArray(items)) {
      this.skip(
        `zod: ${path} lists "items" as a tuple, which has no Zod mapping; the schema skips it.`,
      )
      item = 'z.unknown()'
    } else {
      item = this.map(items as SchemaOrBool | undefined, `${path}.items`)
    }
    const { minItems, maxItems, uniqueItems } = schema as Record<string, unknown>
    let out: string
    // A non-empty list is a `[T, ...T[]]` tuple, as the generated TypeScript types it.
    if (typeof minItems === 'number' && minItems >= 1) {
      this.usesNonEmpty = true
      out = `nonEmpty(${item})`
      if (minItems > 1) {
        out += `.check(z.minLength(${minItems}))`
      }
      if (typeof maxItems === 'number') {
        out += `.check(z.maxLength(${maxItems}))`
      }
    } else {
      out = `z.array(${item})`
      if (typeof maxItems === 'number') {
        out += `.max(${maxItems})`
      }
    }
    if (uniqueItems === true) {
      out += UNIQUE_ITEMS
    }
    return out
  }
}

/** A meta or pivot member's value from its descriptor hint and listed values. */
function hintValue(hint: string, values: readonly unknown[] | undefined): string {
  if (values !== undefined && values.length > 0) {
    return hint === 'array' ? `z.array(${literals(values)})` : literals(values)
  }
  switch (hint) {
    case 'integer': {
      return 'z.int()'
    }
    case 'number': {
      return 'z.number()'
    }
    case 'boolean': {
      return 'z.boolean()'
    }
    case 'object': {
      return 'z.record(z.string(), z.unknown())'
    }
    case 'array': {
      return 'z.array(z.unknown())'
    }
    case 'unknown': {
      return 'z.unknown()'
    }
    default: {
      return 'z.string()'
    }
  }
}

/**
 * A meta or pivot object schema, closed unless it says what other members it takes, as the
 * client types an object whose descriptor records no `additional`.
 */
function closedObject(schema: SchemaObject): SchemaObject {
  return schema['additionalProperties'] === undefined
    ? { ...schema, additionalProperties: false }
    : schema
}

/** Whether a meta descriptor requires a member, so the object carrying it must be sent. */
function requiresMember(descriptor: PivotDescriptor): boolean {
  return (descriptor.required ?? Object.keys(descriptor.fields)).length > 0
}

/**
 * The object a meta or pivot descriptor describes, as the client types it: each declared field,
 * required when listed (every field when `required` is absent), and the undeclared members an
 * open object takes. Anything else closes the object.
 */
function descriptorObject(descriptor: PivotDescriptor): string {
  const required = new Set(descriptor.required ?? Object.keys(descriptor.fields))
  const nullableFields = new Set(descriptor.nullable ?? [])
  const members = Object.entries(descriptor.fields).map(([name, hint]) => {
    const value = nullable(hintValue(hint, descriptor.values?.[name]), nullableFields.has(name))
    return member(name, value, required.has(name))
  })
  const shape = `{ ${members.join(', ')} }`
  const additional = descriptor.additional
  if (additional === undefined || additional === false) {
    return `z.strictObject(${shape})`
  }
  const extra = nullable(
    hintValue(additional.format, additional.values),
    additional.nullable === true,
  )
  return `z.object(${shape}).catchall(${extra})`
}

const LOOSE_RECORD = 'z.record(z.string(), z.unknown())'

/**
 * The `$pivot` a to-many member may carry, typed as the client's `WritePivotOf`: its write pivot
 * component mapped in full, else, for an older document that has none, the descriptor's hints
 * and listed values.
 */
function pivotSchema(
  relation: RelationDescriptor,
  schema: SchemaObject | undefined,
  mapper: ZodMapper,
  path: string,
): string {
  const write = relation.writePivot
  if (
    write !== undefined &&
    Object.keys(write.fields).length === 0 &&
    write.additional === undefined
  ) {
    // A write pivot taking no member refuses any `$pivot`, as `WritePivotOf` types it `never`.
    return 'z.never()'
  }
  if (relation.writePivot !== undefined) {
    return schema === undefined
      ? descriptorObject(relation.writePivot)
      : mapper.map(closedObject(schema), path)
  }
  const legacy = relation.pivotFields
  if (legacy !== undefined) {
    const members = Object.entries(legacy).map(
      ([name, hint]) => `${propertyKey(name)}: ${hintValue(hint, undefined)}`,
    )
    return `z.object({ ${members.join(', ')} })`
  }
  return LOOSE_RECORD
}

/**
 * One linkage reference: `{ type, id }` (with optional identifier `meta`) or `{ type, lid }`, one
 * object per related type as the client's ref type distributes over them. A to-many member may
 * carry `$pivot`.
 */
function refSchema(types: readonly string[], pivot: string | undefined): string {
  const extra = pivot === undefined ? '' : `, $pivot: z.exactOptional(${pivot})`
  const members = types.flatMap((related) => {
    const type = `z.literal(${stringLiteral(related)})`
    return [
      `z.object({ type: ${type}, id: z.string(), meta: z.exactOptional(${LOOSE_RECORD})${extra} })`,
      `z.object({ type: ${type}, lid: z.string()${extra} })`,
    ]
  })
  return union(members)
}

type Write = 'create' | 'update'

/**
 * A relation's input slot in write `write`, from its shared ref schema (`undefined` when it relates
 * to no type the document declares): a ref, or `null` unless the write refuses it, to-one, and
 * `null` alone where the write takes nothing else; a list of refs to-many, non-empty where the
 * write refuses an empty one. A relation the write refuses takes nothing. As in the client's types,
 * a relation to no declared type takes only `null` or an empty list.
 */
function relationSlot(relation: RelationDescriptor, ref: string | undefined, write: Write): string {
  if (relation.refusedOn?.includes(write) === true) {
    return 'z.never()'
  }
  const item = ref ?? 'z.never()'
  if (relation.cardinality === 'many') {
    const nonEmpty =
      relation.nonEmptyOn?.includes(write) === true ||
      (write === 'create' && relation.requiredOnCreate === true)
    return nonEmpty ? `nonEmpty(${item})` : `z.array(${item})`
  }
  if (relation.nullOnlyOn?.includes(write) === true) {
    return 'z.null()'
  }
  return relation.nonNullOn?.includes(write) === true
    ? item
    : ref === undefined
      ? 'z.null()'
      : `${ref}.nullable()`
}

/** Whether `slot` calls the module's `nonEmpty` helper. */
const callsNonEmpty = (slot: string): boolean => slot.startsWith('nonEmpty(')

const WRITE_NAME = { create: 'Create', update: 'Update' } as const

/** The schema-name stem of a wire type: its TS identifier stem, camelCased. */
function schemaStem(type: string): string {
  const stem = typeStem(type)
  return stem.charAt(0).toLowerCase() + stem.slice(1)
}

/** The name the create or update input schema of `type` is exported under. */
export function zodSchemaName(type: string, write: 'create' | 'update'): string {
  return `${schemaStem(type)}${WRITE_NAME[write]}Schema`
}

/**
 * Emit Zod v4 schemas for each writable type's flat create and update input, the shape the
 * client's `CreateInput`/`UpdateInput` type: the attributes, one optional slot per relation,
 * `id` per the type's client-id policy on create (and always on a singleton's update), and
 * `$meta`. Every update attribute is optional, as the update attributes component declares.
 *
 * ```ts
 * export const albumsCreateSchema = z.object({ … })
 * export const inputSchemas = { albums: { create: albumsCreateSchema, update: … }, … } as const
 * ```
 */
export function emitZod(
  source: OpenApiDocument,
  descriptor: ApiDescriptor,
  warn: ZodWarn = defaultWarn,
): string {
  const doc = unwrapRefs(source)
  const schemas = doc.components?.schemas ?? {}
  const bases = indexBases(schemas)
  const mapper = new ZodMapper(schemas, warn)
  const builder = new DescriptorBuilder(source)
  const known = new Set(Object.keys(descriptor))

  const declarations: string[] = []
  const entries: string[] = []
  let usesNonEmpty = false
  for (const type of Object.keys(descriptor)) {
    const resource = descriptor[type]!
    const components = writeComponents(schemas, bases.get(type))
    const writes = (['create', 'update'] as const).filter(
      (write) => components[write] !== undefined,
    )
    if (writes.length === 0) {
      continue
    }
    const writeSchemas = builder.writeSchemas(type)
    // Each relation's ref union, declared once for the type's create and update schemas.
    const refsName = `${schemaStem(type)}Refs`
    const refs: string[] = []
    const refOf = new Map<string, string>()
    for (const [relation, spec] of Object.entries(resource.relations)) {
      const types = spec.types.filter((related) => known.has(related))
      if (types.length > 0) {
        const pivot =
          spec.cardinality === 'many'
            ? pivotSchema(
                spec,
                writeSchemas.pivots[relation],
                mapper,
                `${refsName}.${relation}.$pivot`,
              )
            : undefined
        refs.push(`  ${propertyKey(relation)}: ${refSchema(types, pivot)},`)
        refOf.set(relation, `${refsName}[${stringLiteral(relation)}]`)
      }
    }
    if (refs.length > 0) {
      declarations.push(`const ${refsName} = {\n${refs.join('\n')}\n}`)
    }

    const pair: string[] = []
    for (const write of writes) {
      const component = components[write]!
      const name = zodSchemaName(type, write)
      const lines: string[] = []
      for (const field of component.fields) {
        const value = mapper.map(component.properties![field], `${name}.${field}`)
        lines.push(member(field, value, component.required.has(field)))
      }
      for (const [relation, spec] of Object.entries(resource.relations)) {
        const slot = relationSlot(spec, refOf.get(relation), write)
        usesNonEmpty ||= callsNonEmpty(slot)
        lines.push(member(relation, slot, write === 'create' && spec.requiredOnCreate === true))
      }
      if (write === 'create') {
        const policy = resource.clientId
        lines.push(
          member('id', policy === 'forbidden' ? 'z.never()' : 'z.string()', policy === 'required'),
        )
      } else if (resource.singleton === true) {
        lines.push('id: z.string()')
      }
      const meta = resource.resourceMeta?.[write]
      const metaSchema = writeSchemas.meta[write]
      const metaValue =
        meta === undefined
          ? LOOSE_RECORD
          : metaSchema === undefined
            ? descriptorObject(meta)
            : mapper.map(closedObject(metaSchema), `${name}.$meta`)
      lines.push(member('$meta', metaValue, meta !== undefined && requiresMember(meta)))
      declarations.push(
        `export const ${name} = z.object({\n${lines.map((line) => `  ${line},`).join('\n')}\n})`,
      )
      pair.push(`${write}: ${name}`)
    }
    entries.push(`  ${propertyKey(type)}: { ${pair.join(', ')} },`)
  }

  const header = [
    '/**',
    ' * AUTO-GENERATED by @haddowg/json-api-codegen — do not edit by hand.',
    " * Zod schemas for each writable type's create and update input; regenerate from the source",
    ' * OpenAPI document. Needs `zod` 4.3 or later installed beside the client.',
    ' *',
    ...provenanceLines(deriveProvenance(source)),
    ' */',
  ].join('\n')
  const map =
    entries.length === 0
      ? 'export const inputSchemas = {} as const'
      : `export const inputSchemas = {\n${entries.join('\n')}\n} as const`
  const helpers = [
    ...(usesNonEmpty || mapper.usesNonEmpty ? [NON_EMPTY] : []),
    ...(mapper.usesExactlyOne ? [EXACTLY_ONE] : []),
    ...(mapper.usesRefusing ? [REFUSING] : []),
  ]
  return `${[header, "import { z } from 'zod'", ...helpers, ...declarations, map].join('\n\n')}\n`
}
