import {
  type ActionDescriptor,
  type ApiDescriptor,
  type AtomicDescriptor,
  HANDLE_RESERVED,
  type PivotDescriptor,
  type ResourceDescriptor,
} from '@haddowg/json-api-client'
import {
  ATOMIC_RELATIONSHIP_KINDS,
  atomicRelationshipOperations,
  buildAtomic,
  isResultStatus,
} from './build-descriptor'
import { type DeclaredLink, readDeclaredLinks } from './declared-links'
import { codeList, Deprecations, splitSunset } from './deprecation'
import { actionOperation, operationExamples } from './build-examples'
import { readsNamedComponents } from './contract'
import { emitErrorCodes, readErrorCatalogue } from './error-codes'
import type { OpenApiDocument, OperationObject, SchemaObject, SchemaOrBool } from './openapi'
import { deriveProvenance, provenanceLines, type Provenance } from './provenance'
import { filterDefaultsDoc, filterFamilyDocs, sortFamilyDocs, sortKeysDoc } from './query-docs'
import { commentLines, isTypeName, propertyKey, stringLiteral } from './source'
import { indexBases } from './type-bases'
import { unwrapRefs } from './unwrap-refs'

const REF_PREFIX = '#/components/schemas/'
const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

/** A loose JSON:API document shape — the fallback an action body/result types as when its component can't be resolved. */
const LOOSE_DOCUMENT = 'Record<string, unknown>'

/** The per-action alias names wired into `ActionTypes`. */
interface ActionAliasNames {
  input?: string
  output?: string
  /** JSON-like raw response media type -> its alias. */
  responses?: Map<string, string>
  /** JSON-like request media type -> its alias. */
  requests?: Map<string, string>
}

/** A relation name that will later collide with a fluent-surface verb. */
export interface VerbCollision {
  type: string
  relation: string
}

/**
 * The reserved relation names: the members the read handle actually shadows (kept in sync
 * via the runtime's {@link HANDLE_RESERVED}) plus the future Phase-3 write verbs. A relation
 * named like any of these must route through `.rel(name)`, so the codegen warns at build time.
 * (`type`/`id` from {@link HANDLE_RESERVED} can never be JSON:API relation names.)
 */
const RESERVED_VERBS = new Set<string>([
  ...HANDLE_RESERVED,
  'update',
  'delete',
  'create',
  'list',
  'actions',
])

/**
 * Find relations whose name shadows a reserved fluent-surface member (a handle accessor or a
 * future write verb). Such relations are routed via `.rel(name)`; the codegen warns at build time.
 */
export function detectVerbCollisions(descriptor: ApiDescriptor): VerbCollision[] {
  const collisions: VerbCollision[] = []
  for (const type of Object.keys(descriptor)) {
    for (const relation of Object.keys(descriptor[type]!.relations)) {
      if (RESERVED_VERBS.has(relation)) {
        collisions.push({ type, relation })
      }
    }
  }
  return collisions
}

export function refName(ref: string): string | undefined {
  return ref.startsWith(REF_PREFIX) ? ref.slice(REF_PREFIX.length) : undefined
}

export function isSchema(value: SchemaOrBool | undefined): value is SchemaObject {
  return typeof value === 'object' && value !== null
}

/** A schema's JSON types as a list: `type: 'string'` is `['string']`, no `type` is `[]`. */
export function schemaTypes(schema: SchemaObject): string[] {
  const type = schema.type
  return typeof type === 'string' ? [type] : [...(type ?? [])]
}

/** An enum value as a TS literal type: a string quoted, a number, boolean or `null` as it is. */
function enumLiteral(value: unknown): string {
  return typeof value === 'number' || typeof value === 'boolean' || value === null
    ? String(value)
    : stringLiteral(String(value))
}

/** An inline object schema that admits only the members it declares. */
function isClosedObject(schema: SchemaObject): boolean {
  return (
    schema.type === 'object' &&
    schema.properties !== undefined &&
    schema['additionalProperties'] === false
  )
}

/** The members the other branches of a union declare and `branch` does not. */
function foreignMembers(branch: SchemaObject, branches: readonly SchemaObject[]): string[] {
  const own = new Set(Object.keys(branch.properties ?? {}))
  const foreign = new Set<string>()
  for (const other of branches) {
    if (other === branch) {
      continue
    }
    for (const name of Object.keys(other.properties ?? {})) {
      if (!own.has(name)) {
        foreign.add(name)
      }
    }
  }
  return [...foreign]
}

export { indexBases }

/** One write's attribute component, as the generated write types and Zod schemas read it. */
export interface WriteComponent {
  readonly properties: SchemaObject['properties']
  /** The property keys, sorted: the document gives no other order for write fields. */
  readonly fields: readonly string[]
  /** The attributes the write requires: the component's `required` on create, none on update. */
  readonly required: ReadonlySet<string>
}

/** The `<Base>CreateAttributes` and `<Base>UpdateAttributes` components of a type, for each the document has. */
export function writeComponents(
  schemas: Readonly<Record<string, SchemaObject>>,
  base: string | undefined,
): { create?: WriteComponent; update?: WriteComponent } {
  const out: { create?: WriteComponent; update?: WriteComponent } = {}
  if (base === undefined) {
    return out
  }
  for (const write of ['create', 'update'] as const) {
    const component = schemas[`${base}${write === 'create' ? 'Create' : 'Update'}Attributes`]
    if (component !== undefined) {
      out[write] = {
        properties: component.properties,
        // oxlint-disable-next-line no-array-sort -- sorting a freshly-created key array
        fields: Object.keys(component.properties ?? {}).sort(),
        required: new Set(write === 'create' ? (component.required ?? []) : []),
      }
    }
  }
  return out
}

/** A `{ … }` object literal of pre-rendered entry lines, or `{}` when there are none. */
function objectBody(lines: readonly string[]): string {
  return lines.length === 0 ? '{}' : `{\n${lines.join('\n')}\n}`
}

/** The `kind` const a page strategy menu arm is selected by. */
function armKind(arm: SchemaObject): string | undefined {
  const kind = arm.properties?.['kind']
  return isSchema(kind) && typeof kind.const === 'string' ? kind.const : undefined
}

/**
 * The strategies a page schema offers, as a tuple literal, read from the `x-paginator` stamp: a
 * single strategy's name, or a menu's arm kinds with its stamped default first. `undefined` when
 * the schema is absent, unstamped, or a menu whose default is not one of its arms.
 */
function pageKinds(schema: SchemaObject | undefined): string | undefined {
  const stamp = schema?.['x-paginator']
  if (typeof stamp !== 'object' || stamp === null) {
    return undefined
  }
  const { strategy, default: fallback } = stamp as Record<string, unknown>
  let kinds: string[]
  if (strategy === 'multi') {
    const arms = (schema?.oneOf ?? []).flatMap((arm) => armKind(arm) ?? [])
    if (typeof fallback !== 'string' || !arms.includes(fallback)) {
      return undefined
    }
    kinds = [fallback, ...arms.filter((kind) => kind !== fallback)]
  } else if (typeof strategy === 'string') {
    kinds = [strategy]
  } else {
    return undefined
  }
  return `[${kinds.map((kind) => stringLiteral(kind)).join(', ')}]`
}

/** PascalCase a JSON:API wire type for use in a TS identifier (e.g. `public-profiles` -> `PublicProfiles`). */
function pascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

/** The identifier stem for a wire type's interfaces, `Type`-prefixed when it would start with a digit. */
export function typeStem(type: string): string {
  const pascal = pascalCase(type)
  return /^[A-Za-z]/.test(pascal) ? pascal : `Type${pascal}`
}

/** The generated names of one pivot relation's `read`, `pending` and `write` pivot interfaces. */
interface RelationPivotNames {
  type: string
  relation: string
  names: { read: string; pending?: string; write?: string }
}

/**
 * The pivot relations of `type` and the interface names each one's pivots take. A relation gets a
 * `pending` pivot only where it differs from `read`: it renders its pivot on every member and
 * requires a field there that no write has to send.
 */
function pivotNames(type: string, spec: ResourceDescriptor): RelationPivotNames[] {
  const out: RelationPivotNames[] = []
  for (const [relation, rel] of Object.entries(spec.relations)) {
    const read = rel.readPivot ?? (rel.pivotFields ? { fields: rel.pivotFields } : undefined)
    if (read === undefined) {
      continue
    }
    const stem = `${typeStem(type)}${pascalCase(relation)}`
    const names: RelationPivotNames['names'] = { read: `${stem}Pivot` }
    const readRequired = read.required ?? Object.keys(read.fields)
    const writeRequired = rel.writePivot?.required ?? Object.keys(rel.writePivot?.fields ?? {})
    if (rel.pivotRendered === true && readRequired.some((f) => !writeRequired.includes(f))) {
      names.pending = `${stem}PendingPivot`
    }
    if (
      (rel.writePivot !== undefined && takesAnyMember(rel.writePivot)) ||
      rel.pivotFields !== undefined
    ) {
      names.write = `${stem}WritePivot`
    }
    out.push({ type, relation, names })
  }
  return out
}

/** Whether a pivot descriptor takes some member: a field, or members it is open to. */
function takesAnyMember(pivot: PivotDescriptor): boolean {
  return Object.keys(pivot.fields).length > 0 || pivot.additional !== undefined
}

/** Names the generated module declares or imports, which an enum or named shape must not take. */
const MODULE_NAMES = [
  'ActionTypes',
  'ApiDescriptor',
  'Attributes',
  'ClientOptions',
  'Collection',
  'ErrorCode',
  'ErrorCodeByOperation',
  'ErrorCodeByStatus',
  'ErrorCodeGuard',
  'ErrorCodes',
  'ErrorFinder',
  'ErrorMetaByCode',
  'Extract',
  'Included',
  'IncludedResource',
  'Links',
  'ListQuery',
  'ListQueryOf',
  'Record',
  'RelatedIncluded',
  'RelatedIncludedResource',
  'RelatedListQuery',
  'RelatedListQueryOf',
  'IncludePath',
  'PendingPivotOf',
  'Pivot',
  'PivotFieldsOf',
  'Pivots',
  'ReadTypes',
  'RelationName',
  'ResourceLinks',
  'Resource',
  'ResourceData',
  'ResourceDataOf',
  'ResourceMap',
  'ResourceMapLiteral',
  'ResourceObjectView',
  'ResourceType',
  'TypeName',
  'WriteAttributes',
  'WritePivot',
  'WritePivotOf',
]

/**
 * Render a description as a JSDoc comment at the given indent — single-line when it fits,
 * a block otherwise. Returns `undefined` for empty text. Neutralises any `*\/` so a
 * description can never terminate the comment early.
 */
function jsDoc(text: string | undefined, indent: string): string | undefined {
  const trimmed = text?.trim()
  if (!trimmed) {
    return undefined
  }
  const lines = commentLines(trimmed)
  if (lines.length === 1) {
    return `${indent}/** ${lines[0]} */`
  }
  return [
    `${indent}/**`,
    ...lines.map((line) => `${indent} * ${line}`.trimEnd()),
    `${indent} */`,
  ].join('\n')
}

/** The validation keywords a member's TSDoc states, each as a tag of the same name. */
const CONSTRAINT_KEYWORDS = [
  'format',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
] as const

/** A tag value as TSDoc text: strings bare, a pattern or anything structured as code. */
function tagValue(keyword: string, value: unknown): string {
  if (keyword === 'pattern' || (typeof value !== 'string' && typeof value !== 'number')) {
    return `\`${typeof value === 'string' ? value : JSON.stringify(value)}\``
  }
  return String(value)
}

/**
 * The TSDoc for an attribute: its description, then a tag per constraint the schema declares
 * (`@minLength 1`, `@pattern …`), its `@defaultValue`, any `@example` and `@deprecated`. Each
 * schema states the constraints of the context it describes, so a read member and its create
 * and update counterparts can document different bounds. The keywords are read off the member and
 * each inline `allOf` entry, all of which apply, so a repeated keyword gets a tag per value. Failing
 * those, they're read off the first typed inline `anyOf`/`oneOf` branch that has one. A branch with
 * no type of its own is one of several constraints a value meets at least one of, so it's left out.
 * A `$ref`'d component documents itself.
 */
function memberDoc(schema: SchemaObject): string | undefined {
  const layers = [schema, ...(schema.allOf ?? []).filter((entry) => entry.$ref === undefined)]
  const branches = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].filter(
    (branch) => branch.$ref === undefined && branch.type !== undefined,
  )
  const tags: string[] = []
  for (const keyword of CONSTRAINT_KEYWORDS) {
    const stated = (layer: SchemaObject): boolean =>
      layer[keyword] !== undefined && layer[keyword] !== false
    const values = [
      ...new Set(
        (layers.some(stated) ? layers.filter(stated) : branches.filter(stated).slice(0, 1)).map(
          (layer) => layer[keyword],
        ),
      ),
    ]
    for (const value of values) {
      tags.push(value === true ? `@${keyword}` : `@${keyword} ${tagValue(keyword, value)}`)
    }
  }
  if ('default' in schema) {
    tags.push(`@defaultValue \`${JSON.stringify(schema['default'])}\``)
  }
  const examples = Array.isArray(schema['examples']) ? [...(schema['examples'] as unknown[])] : []
  if ('example' in schema && !examples.includes(schema['example'])) {
    examples.unshift(schema['example'])
  }
  for (const example of examples) {
    tags.push(`@example ${typeof example === 'string' ? example : JSON.stringify(example)}`)
  }
  if (schema['deprecated'] === true) {
    tags.push('@deprecated')
  }
  const description = schema.description?.trim()
  if (tags.length === 0) {
    return description
  }
  return description ? `${description}\n\n${tags.join('\n')}` : tags.join('\n')
}

/**
 * The `meta` members of each JSON:API document an operation's 2xx responses answer with, keyed by
 * status, for the documents marked `x-document-meta`.
 */
function declaredMetaMembers(
  op: OperationObject | undefined,
  schemas: Readonly<Record<string, SchemaObject>>,
): Map<string, Record<string, SchemaOrBool>> {
  const out = new Map<string, Record<string, SchemaOrBool>>()
  for (const [code, response] of Object.entries(op?.responses ?? {})) {
    const schema = isResultStatus(code)
      ? response.content?.[JSON_API_MEDIA_TYPE]?.schema
      : undefined
    const ref = schema?.$ref ?? schema?.oneOf?.find((arm) => typeof arm.$ref === 'string')?.$ref
    const component = typeof ref === 'string' ? schemas[refName(ref) ?? ''] : undefined
    if (component?.['x-document-meta'] !== true) {
      continue
    }
    for (const entry of (component.allOf ?? []).slice(1)) {
      const meta = entry.properties?.['meta']
      if (isSchema(meta) && meta.properties !== undefined) {
        out.set(code, meta.properties)
        break
      }
    }
  }
  return out
}

/** The members of the `meta` an operation's `202` job document declares, when it declares any. */
function acceptedMetaMembers(
  op: OperationObject | undefined,
  schemas: Readonly<Record<string, SchemaObject>>,
): Record<string, SchemaOrBool> | undefined {
  const ref = op?.responses?.['202']?.content?.[JSON_API_MEDIA_TYPE]?.schema?.$ref
  const component = typeof ref === 'string' ? schemas[refName(ref) ?? ''] : undefined
  if (component?.['x-document-meta'] !== true) {
    return undefined
  }
  for (const entry of (component.allOf ?? []).slice(1)) {
    const meta = entry.properties?.['meta']
    if (isSchema(meta)) {
      return meta.properties
    }
  }
  return undefined
}

/**
 * The members of the `meta` an operation's JSON:API request document declares, for a document
 * marked `x-request-meta`: its narrowing's in an `allOf`, else its own.
 */
function requestMetaMembers(
  op: OperationObject | undefined,
  schemas: Readonly<Record<string, SchemaObject>>,
): Record<string, SchemaOrBool> | undefined {
  const ref = op?.requestBody?.content?.[JSON_API_MEDIA_TYPE]?.schema?.$ref
  const component = typeof ref === 'string' ? schemas[refName(ref) ?? ''] : undefined
  if (component?.['x-request-meta'] !== true) {
    return undefined
  }
  for (const entry of component.allOf === undefined ? [component] : component.allOf.slice(1)) {
    const meta = entry.properties?.['meta']
    if (isSchema(meta)) {
      return meta.properties
    }
  }
  return undefined
}

/** The members a `meta` node declares, followed through a `$ref` to its component. */
function metaMembers(
  meta: SchemaOrBool | undefined,
  schemas: Readonly<Record<string, SchemaObject>>,
): Record<string, SchemaOrBool> | undefined {
  if (!isSchema(meta)) {
    return undefined
  }
  const resolved = typeof meta.$ref === 'string' ? schemas[refName(meta.$ref) ?? ''] : meta
  return resolved?.properties
}

/** Each relationship write verb, and the operation id prefix it reads. */
const RELATIONSHIP_WRITES: Readonly<Record<string, string>> = {
  add: 'addRelationship',
  remove: 'removeRelationship',
  replace: 'updateRelationship',
  set: 'updateRelationship',
}

/** An `ActionTypes` media map: `{ 'text/csv': Alias; … }`. */
function mediaMap(aliases: Map<string, string>): string {
  const entries = [...aliases].map(([mediaType, alias]) => `${stringLiteral(mediaType)}: ${alias}`)
  return `{ ${entries.join('; ')} }`
}

/** The schema of `mediaType` under an operation's first 2xx response that lists it. */
function firstSuccessSchema(
  op: OperationObject | undefined,
  mediaType: string,
): SchemaObject | undefined {
  for (const [code, response] of Object.entries(op?.responses ?? {})) {
    const media = isResultStatus(code) ? response.content?.[mediaType] : undefined
    if (media !== undefined) {
      return media.schema
    }
  }
  return undefined
}

/**
 * An action's summary and description as JSDoc, leaving out the prose the projector writes for an
 * action whose author gave none ("Invoke the `name` action", "Invokes the `name` custom action on
 * …"), which says nothing the name doesn't.
 */
function actionDoc(name: string, op: OperationObject | undefined): string | undefined {
  const summary = op?.summary?.trim()
  // A deprecated action's sunset sentence goes in its `@deprecated` tag instead.
  const description = (
    op?.deprecated === true ? splitSunset(op.description).description : op?.description
  )?.trim()
  const parts: string[] = []
  if (summary && summary !== `Invoke the \`${name}\` action`) {
    parts.push(summary)
  }
  const generated = new RegExp(`^Invokes the \`${escapeRegExp(name)}\` custom action on [^.]*\\.$`)
  if (description && !generated.test(description)) {
    parts.push(description)
  }
  return parts.length === 0 ? undefined : parts.join('\n\n')
}

/**
 * What an action declares about its effects (generator contract 15), as one sentence, or
 * `undefined` when it declares nothing.
 */
function safetyDoc(action: ActionDescriptor): string | undefined {
  const flags: [boolean | undefined, string][] = [
    [action.readOnly, 'read-only'],
    [action.destructive, 'destructive'],
    [action.idempotent, 'idempotent'],
  ]
  const words = flags
    .filter(([value]) => value !== undefined)
    .map(([value, word]) => (value === true ? word : `not ${word}`))
  if (words.length === 0) {
    return undefined
  }
  const list =
    words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`
  return `The server declares this action ${list}.`
}

/**
 * What an action that answers with a URL returns (generator contract 17), as JSDoc, or
 * `undefined` for any other action.
 */
function locationDoc(action: ActionDescriptor): string | undefined {
  if (action.location === undefined) {
    return undefined
  }
  if (isOctetStream(action.location.mediaType)) {
    const varying = "a URL whose media type isn't known in advance"
    const typed = "an `ActionLocation`, whose `type` carries the URL's actual media type"
    return action.output === 'location'
      ? `Returns ${varying} as ${typed}. The client doesn't follow it.`
      : `May return ${varying} instead, as ${typed}. The client doesn't follow it.`
  }
  const serving = `a URL serving \`${action.location.mediaType}\``
  return action.output === 'location'
    ? `Returns ${serving} as an \`ActionLocation\`. The client doesn't follow it.`
    : `May return ${serving} instead, as an \`ActionLocation\`. The client doesn't follow it.`
}

/** Whether a declared media type is `application/octet-stream`, the type of a URL that varies. */
function isOctetStream(mediaType: string): boolean {
  return mediaType.split(';')[0]!.trim().toLowerCase() === 'application/octet-stream'
}

/** The sentence naming the OAuth scopes an operation needs (generator contract 16). */
function scopeDoc(scopes: readonly string[] | undefined): string | undefined {
  if (scopes === undefined || scopes.length === 0) {
    return undefined
  }
  return `Needs the OAuth ${scopes.length === 1 ? 'scope' : 'scopes'} ${codeList(scopes)}.`
}

/** JSDoc paragraphs joined, leaving out the missing ones; `undefined` when none is left. */
function joinDoc(...parts: (string | undefined)[]): string | undefined {
  const present = parts.filter((part) => part !== undefined)
  return present.length === 0 ? undefined : present.join('\n\n')
}

/** The sort and filter keys a type, relation or action records, which carry query JSDoc. */
interface QuerySpec {
  readonly sortable?: readonly string[]
  readonly sortFamilies?: readonly { prefix: string }[]
  readonly filterable?: readonly string[]
  readonly filterFamilies?: readonly { prefix: string }[]
}

/** The descriptor's `paths` keys, by the operation whose scopes they carry. */
const PATH_OPERATIONS: Readonly<Record<string, string>> = {
  fetchMany: 'fetchCollection',
  create: 'create',
  fetchOne: 'fetchOne',
  update: 'update',
  delete: 'delete',
}

/** A relation's operations, in the order its JSDoc lists their scopes. */
/** Each operation a type's `documentMeta` is keyed by, and the operation id prefix it reads. */
const META_OPERATIONS: Readonly<Record<string, string>> = {
  fetchMany: 'fetchCollection',
  fetchOne: 'fetchOne',
  create: 'create',
  update: 'update',
  delete: 'delete',
}

const RELATION_OPERATIONS = [
  'fetchRelated',
  'fetchRelationship',
  'updateRelationship',
  'addRelationship',
  'removeRelationship',
] as const

/** A relation's endpoints that write it. A deprecated read says nothing of a write input. */
const RELATION_WRITE_OPERATIONS = [
  'updateRelationship',
  'addRelationship',
  'removeRelationship',
] as const

/** The OAuth scopes each of a relation's endpoints needs, one line per operation, or `undefined`. */
function relationScopeDoc(
  scopes: Readonly<Record<string, readonly string[]>> | undefined,
  relation: string,
): string | undefined {
  const lines = RELATION_OPERATIONS.flatMap((operation) => {
    const needed = scopes?.[`${operation}.${relation}`]
    return needed === undefined || needed.length === 0
      ? []
      : [`- \`${operation}\` needs ${codeList(needed)}`]
  })
  return lines.length === 0 ? undefined : ['OAuth scopes:', '', ...lines].join('\n')
}

/** Each operation of a document, by the operationId the projector stamps on it. */
function operationsById(doc: OpenApiDocument): Map<string, OperationObject> {
  const out = new Map<string, OperationObject>()
  for (const item of Object.values(doc.paths ?? {})) {
    for (const op of Object.values(item) as (OperationObject | undefined)[]) {
      if (typeof op?.operationId === 'string') {
        out.set(op.operationId, op)
      }
    }
  }
  return out
}

/**
 * The sentence naming the order the server reads a relation's members in when a read names no
 * `sort`: the `default` of the `sort` parameter on its related or relationship read, or
 * `undefined` when neither declares one. The client sends nothing for it.
 */
function defaultOrderDoc(
  operations: ReadonlyMap<string, OperationObject>,
  type: string,
  relation: string,
): string | undefined {
  for (const operation of ['fetchRelated', 'fetchRelationship']) {
    const sort = operations
      .get(`${operation}.${type}.${relation}`)
      ?.parameters?.find((param) => param.in === 'query' && param.name === 'sort')
    const declared: unknown = sort?.schema?.default
    const tokens = typeof declared === 'string' ? declared.split(',') : declared
    if (
      Array.isArray(tokens) &&
      tokens.length > 0 &&
      tokens.every((token): token is string => typeof token === 'string' && token !== '')
    ) {
      const order = tokens.map((token) => `\`${token}\``).join(', then ')
      return `Without a \`sort\`, the server reads its members ordered by ${order}.`
    }
  }
  return undefined
}

/** The most lines of example JSON an action's `@example` shows; a longer one is left out. */
export const EXAMPLE_DOC_MAX_LINES = 80

/** Whether a media type carries JSON: JSON:API, `application/json` or a `+json` suffix. */
function isJsonMedia(mediaType: string): boolean {
  const essence = mediaType.split(';')[0]!.trim().toLowerCase()
  return essence === 'application/json' || essence.endsWith('+json')
}

/** The media type to show: JSON:API when it has an example, else the first that does. */
function shownMedia(examples: Readonly<Record<string, unknown>>): string | undefined {
  return JSON_API_MEDIA_TYPE in examples ? JSON_API_MEDIA_TYPE : Object.keys(examples)[0]
}

/**
 * An `@example` for an action: its request body when it declares one, else its first success
 * response, as a fenced block of pretty-printed JSON (a text body as is). A body over
 * {@link EXAMPLE_DOC_MAX_LINES} lines is named but not shown. The fence is longer than any run of
 * backticks in the body, so the body can't close it.
 */
function exampleDoc(op: OperationObject | undefined): string | undefined {
  const examples = operationExamples(op)
  if (examples === undefined) {
    return undefined
  }
  let label: string
  let media: Readonly<Record<string, unknown>>
  if (examples.request !== undefined) {
    label = 'Request body'
    media = examples.request
  } else {
    const first = Object.entries(examples.responses ?? {})[0]
    if (first === undefined) {
      return undefined
    }
    label = `Response \`${first[0]}\``
    media = first[1]
  }
  const mediaType = shownMedia(media)
  if (mediaType === undefined) {
    return undefined
  }
  if (mediaType !== JSON_API_MEDIA_TYPE) {
    label += ` as \`${mediaType}\``
  }
  const value = media[mediaType]
  const raw = typeof value === 'string' && !isJsonMedia(mediaType)
  const text = raw ? value.replace(/(?:\r\n|\r|\n)+$/, '') : JSON.stringify(value, null, 2)
  const lines = text.split(/\r\n|\r|\n/).length
  if (lines > EXAMPLE_DOC_MAX_LINES) {
    return `@example ${label}\nThe example is ${lines} lines long, too long to show here.`
  }
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  const language = raw ? '' : 'json'
  return `@example ${label}\n${fence}${language}\n${text}\n${fence}`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether a TS type has a `|` or `&` outside its braces, brackets and string literals. */
function hasTopLevelOperator(type: string): boolean {
  let depth = 0
  let quoted = false
  for (let i = 0; i < type.length; i++) {
    const char = type[i]
    if (quoted) {
      if (char === '\\') {
        i++
      } else if (char === '"') {
        quoted = false
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === '{' || char === '[' || char === '(' || char === '<') {
      depth++
    } else if (char === '}' || char === ']' || char === ')' || char === '>') {
      depth--
    } else if (depth === 0 && (char === '|' || char === '&')) {
      return true
    }
  }
  return false
}

export class Emitter {
  private readonly schemas: Record<string, SchemaObject>
  /** Wire type -> the schema `Base` (the `<Base>Resource` name minus `Resource`). */
  private readonly baseByType: Map<string, string>
  /** Enum component names referenced by an attribute, in first-seen order. */
  private readonly usedEnums = new Map<string, SchemaObject>()
  /**
   * Component-schema names whose dedicated interface is emitted (e.g. `AlbumsAttributes`,
   * `AlbumsCreateAttributes`). A `$ref` to one of these resolves to the interface name
   * rather than being re-expanded structurally — so an action envelope nests the precise,
   * already-named attribute type. Populated as interfaces are emitted.
   */
  private readonly emittedInterfaces = new Set<string>()
  /** Enum component name -> the alias name it's emitted under. */
  private readonly enumNames = new Map<string, string>()
  /** Named shape component name -> the type name it's emitted under. */
  private readonly shapeNames = new Map<string, string>()
  /** Named shape component name -> its declaration, in first-seen order. */
  private readonly shapeDeclarations = new Map<string, string>()
  /** Whether a non-enum component a schema `$ref`s is emitted as a named shape type. */
  private readonly namedShapes: boolean
  /** Type names already spoken for: the module's own, the per-type interfaces and enum aliases. */
  private readonly takenNames: Set<string>
  /** Component names mid-expansion in {@link tsType} — a cycle guard for self/mutually-referential `$ref`s. */
  private readonly expanding = new Set<string>()
  /**
   * The per-action alias names actually emitted, keyed `type -> actionName -> { input?; output? }`.
   * Populated by {@link actionTypeAliases}; consumed by {@link actionTypesMap} so the action
   * type-map only references aliases that exist (a `none` input/output contributes neither).
   */
  private readonly actionAliasNames = new Map<string, Map<string, ActionAliasNames>>()
  /** Raw body components already emitted as a named alias, by component name. */
  private readonly rawBodyAliases = new Map<string, string>()
  /** JSDoc for entries of the `resourceMap` literal, keyed by their path joined with `/`. */
  private readonly literalDocs = new Map<string, string>()

  /** Wire type -> the links it declares, for the types that declare any. */
  private readonly declaredLinks = new Map<string, DeclaredLink[]>()

  /** Wire type -> relation -> the JSDoc of its write input, for the relations a write describes. */
  private readonly writeRelationDocs = new Map<string, Map<string, string>>()

  /** Provenance of the source document, stamped into the generated header for drift tracking. */
  private readonly provenance: Provenance

  private readonly doc: OpenApiDocument

  constructor(
    source: OpenApiDocument,
    private readonly descriptor: ApiDescriptor,
    private readonly atomic: AtomicDescriptor | null,
  ) {
    this.doc = unwrapRefs(source)
    this.schemas = this.doc.components?.schemas ?? {}
    this.baseByType = indexBases(this.schemas)
    this.provenance = deriveProvenance(source)
    this.takenNames = new Set(MODULE_NAMES)
    this.namedShapes = readsNamedComponents(this.doc)
    const deprecations = new Deprecations(this.doc, this.schemas, this.baseByType)
    const operations = operationsById(this.doc)
    for (const type of Object.keys(descriptor)) {
      const base = this.baseByType.get(type)
      const links =
        base === undefined ? [] : readDeclaredLinks(this.schemas[`${base}ResourceLinks`])
      if (links.length > 0) {
        this.declaredLinks.set(type, links)
      }
      const writeDocs = this.readWriteRelationDocs(type, deprecations)
      if (writeDocs.size > 0) {
        this.writeRelationDocs.set(type, writeDocs)
        this.takenNames.add(`${typeStem(type)}WriteRelations`)
      }
    }
    for (const type of Object.keys(descriptor)) {
      const stem = typeStem(type)
      for (const suffix of ['Attributes', 'CreateAttributes', 'UpdateAttributes', 'Links']) {
        this.takenNames.add(`${stem}${suffix}`)
      }
      for (const pivot of pivotNames(type, descriptor[type]!)) {
        for (const name of Object.values(pivot.names)) {
          this.takenNames.add(name)
        }
      }
      for (const [name, action] of Object.entries(descriptor[type]?.actions ?? {})) {
        this.takenNames.add(`${stem}${pascalCase(name)}Input`)
        this.takenNames.add(`${stem}${pascalCase(name)}Output`)
        for (const { mediaType } of action.rawOutput ?? []) {
          this.takenNames.add(`${stem}${pascalCase(name)}${pascalCase(mediaType)}Output`)
        }
        for (const { mediaType } of action.inputMedia ?? []) {
          this.takenNames.add(`${stem}${pascalCase(name)}${pascalCase(mediaType)}Input`)
        }
        const single = action.contentType
        if (
          single !== undefined &&
          (single.startsWith('multipart/') || single === 'application/x-www-form-urlencoded')
        ) {
          this.takenNames.add(`${stem}${pascalCase(name)}${pascalCase(single)}Input`)
        }
        const op = actionOperation(this.doc, action)
        // A multi-method action's other methods are keyed apart from the name the server prose uses.
        const wireName = action.path.slice(action.path.lastIndexOf('/') + 1)
        const parts = [
          actionDoc(wireName, op),
          locationDoc(action),
          safetyDoc(action),
          scopeDoc(action.scopes),
          deprecations.tag(op),
          exampleDoc(op),
        ].filter((part) => part !== undefined)
        const doc = parts.length === 0 ? undefined : parts.join('\n\n')
        if (doc !== undefined) {
          this.literalDocs.set(`${type}/actions/${name}`, doc)
        }
        const filterDoc = joinDoc(filterDefaultsDoc(op), deprecations.operationFilters(op))
        if (filterDoc !== undefined && action.filterable !== undefined) {
          this.literalDocs.set(`${type}/actions/${name}/filterable`, filterDoc)
        }
        const familyDoc = deprecations.operationFilterFamilies(op)
        if (familyDoc !== undefined && action.filterFamilies !== undefined) {
          this.literalDocs.set(`${type}/actions/${name}/filterFamilies`, familyDoc)
        }
        this.familyDocs(`${type}/actions/${name}`, action, op)
        for (const [status, members] of declaredMetaMembers(op, this.schemas)) {
          this.metaDocs(`${type}/actions/${name}/documentMeta/${status}`, members)
        }
        this.metaDocs(`${type}/actions/${name}/requestMeta`, requestMetaMembers(op, this.schemas))
        this.metaDocs(
          `${type}/actions/${name}/accepted/meta`,
          acceptedMetaMembers(op, this.schemas),
        )
      }
      const scopes = descriptor[type]?.scopes
      for (const [key, operation] of Object.entries(PATH_OPERATIONS)) {
        const doc = joinDoc(scopeDoc(scopes?.[operation]), deprecations.operation(type, operation))
        if (doc !== undefined && descriptor[type]?.paths[key] !== undefined) {
          this.literalDocs.set(`${type}/paths/${key}`, doc)
        }
      }
      for (const [relation, spec] of Object.entries(descriptor[type]?.relations ?? {})) {
        const reads =
          operations.get(`fetchRelated.${type}.${relation}`) ??
          operations.get(`fetchRelationship.${type}.${relation}`)
        this.queryDocs(`${type}/relations/${relation}`, spec, reads)
        const doc = joinDoc(
          this.relationshipDescription(type, relation),
          defaultOrderDoc(operations, type, relation),
          relationScopeDoc(scopes, relation),
          deprecations.relation(type, relation, RELATION_OPERATIONS),
        )
        if (doc !== undefined) {
          this.literalDocs.set(`${type}/relations/${relation}`, doc)
        }
      }
      for (const [key, operation] of Object.entries(META_OPERATIONS)) {
        const members = declaredMetaMembers(operations.get(`${operation}.${type}`), this.schemas)
        const first = [...members.values()][0]
        if (first !== undefined) {
          this.metaDocs(`${type}/documentMeta/${key}`, first)
        }
      }
      for (const relation of Object.keys(descriptor[type]?.relations ?? {})) {
        const op = operations.get(`fetchRelated.${type}.${relation}`)
        const first = [...declaredMetaMembers(op, this.schemas).values()][0]
        if (first !== undefined) {
          this.metaDocs(`${type}/relations/${relation}/documentMeta`, first)
        }
        for (const [verb, operation] of Object.entries(RELATIONSHIP_WRITES)) {
          const write = operations.get(`${operation}.${type}.${relation}`)
          const path = `${type}/relations/${relation}`
          this.metaDocs(`${path}/requestMeta/${verb}`, requestMetaMembers(write, this.schemas))
          const response = [...declaredMetaMembers(write, this.schemas).values()][0]
          this.metaDocs(`${path}/mutationMeta/${verb}`, response)
        }
      }
      for (const key of ['create', 'update', 'delete'] as const) {
        const op = operations.get(`${key}.${type}`)
        this.metaDocs(`${type}/requestMeta/${key}`, requestMetaMembers(op, this.schemas))
        if (key !== 'delete') {
          this.metaDocs(`${type}/accepted/${key}/meta`, acceptedMetaMembers(op, this.schemas))
        }
      }
      const base = this.baseByType.get(type)
      if (base !== undefined) {
        const kinds = { create: 'Add', update: 'Update', delete: 'Remove' }
        for (const [key, kind] of Object.entries(kinds)) {
          const meta = this.schemas[`${base}Atomic${kind}Operation`]?.properties?.['meta']
          this.metaDocs(`${type}/atomicRequestMeta/${key}`, metaMembers(meta, this.schemas))
        }
        for (const [relation, kinds] of atomicRelationshipOperations(this.schemas, base, type)) {
          for (const [verb, kind] of Object.entries(ATOMIC_RELATIONSHIP_KINDS)) {
            this.metaDocs(
              `${type}/relations/${relation}/atomicRequestMeta/${verb}`,
              metaMembers(kinds[kind]?.properties?.['meta'], this.schemas),
            )
          }
        }
        const dataMeta = (component: string): SchemaOrBool | undefined => {
          const data = this.schemas[component]?.properties?.['data']
          return isSchema(data) ? data.properties?.['meta'] : undefined
        }
        const resourceMeta: Record<string, SchemaOrBool | undefined> = {
          read: this.schemas[`${base}Resource`]?.properties?.['meta'],
          create: dataMeta(`${base}CreateRequest`),
          update: dataMeta(`${base}UpdateRequest`),
          atomicCreate: this.schemas[`${base}AtomicAdd`]?.properties?.['meta'],
          atomicUpdate: this.schemas[`${base}AtomicUpdate`]?.properties?.['meta'],
        }
        for (const [key, meta] of Object.entries(resourceMeta)) {
          this.metaDocs(`${type}/resourceMeta/${key}`, metaMembers(meta, this.schemas))
        }
      }
      const typeDoc = deprecations.type(type)
      if (typeDoc !== undefined) {
        this.literalDocs.set(type, typeDoc)
      }
      const collection = operations.get(`fetchCollection.${type}`)
      this.queryDocs(type, descriptor[type] ?? {}, collection, {
        filterable: deprecations.filters(type),
        sortable: deprecations.sorts(type),
        sortFamilies: deprecations.sortFamilies(type),
        filterFamilies: deprecations.filterFamilies(type),
      })
    }
  }

  /**
   * JSDoc for the sort and filter keys of a type, relation or action read from the operation that
   * takes them: what each sort orders by, the filter defaults, and each family's description and
   * example on its entry. `deprecated` adds the deprecation sentence for each key.
   */
  private queryDocs(
    path: string,
    spec: QuerySpec,
    op: OperationObject | undefined,
    deprecated: Readonly<Partial<Record<keyof QuerySpec, string | undefined>>> = {},
  ): void {
    const docs: [keyof QuerySpec, string | undefined][] = [
      ['filterable', joinDoc(filterDefaultsDoc(op), deprecated.filterable)],
      ['sortable', joinDoc(sortKeysDoc(op), deprecated.sortable)],
      ['sortFamilies', deprecated.sortFamilies],
      ['filterFamilies', deprecated.filterFamilies],
    ]
    for (const [key, doc] of docs) {
      if (doc !== undefined && spec[key] !== undefined) {
        this.literalDocs.set(`${path}/${key}`, doc)
      }
    }
    this.familyDocs(path, spec, op)
  }

  /** JSDoc on each declared meta member that describes or exemplifies itself. */
  private metaDocs(
    path: string,
    members: Readonly<Record<string, SchemaOrBool>> | undefined,
  ): void {
    for (const [name, member] of Object.entries(members ?? {})) {
      const doc = isSchema(member) ? memberDoc(member) : undefined
      if (doc !== undefined) {
        this.literalDocs.set(`${path}/fields/${name}`, doc)
      }
    }
  }

  /** JSDoc on each sort and filter family entry that the operation describes or exemplifies. */
  private familyDocs(path: string, spec: QuerySpec, op: OperationObject | undefined): void {
    const lists: [string, readonly { prefix: string }[] | undefined, Map<string, string>][] = [
      ['sortFamilies', spec.sortFamilies, sortFamilyDocs(op)],
      ['filterFamilies', spec.filterFamilies, filterFamilyDocs(op)],
    ]
    for (const [key, families, docs] of lists) {
      for (const [index, family] of (families ?? []).entries()) {
        const doc = docs.get(family.prefix)
        if (doc !== undefined) {
          this.literalDocs.set(`${path}/${key}/${index}`, doc)
        }
      }
    }
  }

  /**
   * The alias an enum component is emitted under: its own name when that's a usable type name,
   * else one derived from it (with a warning), kept clear of every other name in the module.
   */
  private enumName(component: string): string {
    const known = this.enumNames.get(component)
    if (known !== undefined) {
      return known
    }
    let name = component
    if (!isTypeName(component) || this.takenNames.has(component)) {
      // A derived enum name leaves a named shape's component name to that shape.
      name = this.derivedName(
        component,
        'Enum',
        (candidate) => this.namedShapes && candidate in this.schemas,
      )
      console.warn(
        `Enum component ${stringLiteral(component)} can't be used as a TypeScript type name; emitting it as ${name}.`,
      )
    }
    this.takenNames.add(name)
    this.enumNames.set(component, name)
    return name
  }

  /**
   * The type a named shape is emitted under: its component name when that's a usable type name
   * no other name in the module takes, else one derived from it with a `Shape` suffix (with a
   * warning). A derived name also stays clear of every component name in the document, so it
   * never depends on which components the module reaches first.
   */
  private shapeName(component: string): string {
    let name = component
    if (!isTypeName(component) || this.takenNames.has(component)) {
      name = this.derivedName(component, 'Shape', (candidate) => candidate in this.schemas)
      console.warn(
        `Schema component ${stringLiteral(component)} ${isTypeName(component) ? 'clashes with a type name the generated module declares' : "can't be used as a TypeScript type name"}; emitting it as ${name}.`,
      )
    }
    this.takenNames.add(name)
    return name
  }

  /**
   * A type name derived from a component's: PascalCased, prefixed with `suffix` when it would
   * start with a digit, suffixed with it when that is taken too, then numbered.
   */
  private derivedName(
    component: string,
    suffix: string,
    reserved: (name: string) => boolean,
  ): string {
    const free = (name: string): boolean =>
      isTypeName(name) && !this.takenNames.has(name) && !reserved(name)
    const pascal = pascalCase(component)
    let stem = /^[A-Za-z]/.test(pascal) ? pascal : `${suffix}${pascal}`
    if (!free(stem)) {
      stem = `${stem}${suffix}`
    }
    let name = stem
    for (let n = 2; !free(name); n++) {
      name = `${stem}${n}`
    }
    return name
  }

  /**
   * The type a named shape component is referenced by, declaring it the first time. The name is
   * recorded before the body renders, so a shape that refers to itself refers to its own name.
   */
  private namedShape(component: string, schema: SchemaObject): string {
    const known = this.shapeNames.get(component)
    if (known !== undefined) {
      return known
    }
    const name = this.shapeName(component)
    this.shapeNames.set(component, name)
    this.shapeDeclarations.set(component, this.shapeDeclaration(name, schema))
    return name
  }

  /**
   * A named shape's declaration: an interface for an object of declared members, each with its
   * own JSDoc, else a type alias. The component's description and constraints are its JSDoc.
   */
  private shapeDeclaration(name: string, schema: SchemaObject): string {
    const doc = jsDoc(memberDoc(schema), '')
    const props = schema.properties
    const extra = schema['additionalProperties'] as SchemaOrBool | undefined
    let declaration: string
    if (
      schema.type === 'object' &&
      props !== undefined &&
      Object.keys(props).length > 0 &&
      !isSchema(extra)
    ) {
      const required = new Set(schema.required ?? [])
      const lines: string[] = []
      for (const [field, prop] of Object.entries(props)) {
        if (!isSchema(prop)) {
          continue
        }
        const memberJsDoc = jsDoc(memberDoc(prop), '  ')
        if (memberJsDoc !== undefined) {
          lines.push(memberJsDoc)
        }
        lines.push(`  ${propertyKey(field)}${required.has(field) ? '' : '?'}: ${this.tsType(prop)}`)
      }
      declaration = `export interface ${name} {\n${lines.join('\n')}\n}`
    } else {
      declaration = `export type ${name} = ${this.tsType(schema)}`
    }
    return doc === undefined ? declaration : `${doc}\n${declaration}`
  }

  emit(): string {
    // Resolve enums first so the alias block (which depends on `usedEnums`) is populated.
    const interfaces = Object.keys(this.descriptor).map((type) => this.attributeInterface(type))
    const writeInterfaces = Object.keys(this.descriptor).flatMap((type) =>
      this.writeAttributeInterfaces(type),
    )
    const writeRelationInterfaces = [...this.writeRelationDocs].map(([type, docs]) =>
      this.writeRelationsInterface(type, docs),
    )
    const linkInterfaces = [...this.declaredLinks].map(([type, links]) =>
      this.linksInterface(type, links),
    )
    // Action input/output aliases reference component schemas; resolve them (this also
    // records any enums they reach) before the enum block is emitted.
    const actionAliases = this.actionTypeAliases()
    const errorCodes = emitErrorCodes(readErrorCatalogue(this.doc), (schema) => this.tsType(schema))
    // Every named shape is declared by now, and declaring one records the enums it reaches.
    const shapes = this.shapeBlock()
    const enums = this.enumAliases()

    const parts = [
      this.header(),
      this.imports(),
      ...(enums ? [enums] : []),
      ...(shapes ? [shapes] : []),
      ...interfaces,
      ...writeInterfaces,
      ...writeRelationInterfaces,
      ...linkInterfaces,
      ...actionAliases,
      this.attributesMap(),
      this.writeAttributesMap(),
      this.linksMap(),
      this.actionTypesMap(),
      this.resourceMap(),
      this.namedMaps(),
      this.boundAliases(),
      this.includedAliases(),
      this.atomicConst(),
      this.pageLimitsConst(),
      this.relatedPageLimitsConst(),
      this.pageKindsConst(),
      this.relatedPageKindsConst(),
      errorCodes,
      this.boundFactory(),
      this.boundMocks(),
    ]
    return `${parts.join('\n\n')}\n`
  }

  private header(): string {
    return [
      '/**',
      ' * AUTO-GENERATED by @haddowg/json-api-codegen — do not edit by hand.',
      ' * Regenerate from the source OpenAPI document instead.',
      ' *',
      ...provenanceLines(this.provenance),
      ' */',
    ].join('\n')
  }

  private imports(): string {
    return [
      'import {',
      '  type ApiDescriptor,',
      '  type ClientOptions,',
      '  type Collection,',
      '  createClient as createClientRuntime,',
      '  type ErrorCodeGuard,',
      '  type ErrorFinder,',
      '  findError as findErrorRuntime,',
      '  hasErrorCode as hasErrorCodeRuntime,',
      '  mockCollection as mockCollectionRuntime,',
      '  mockResource as mockResourceRuntime,',
      '  type IncludedResource,',
      '  type IncludePath,',
      '  type ListQueryOf,',
      ...(this.hasPivots() ? ['  type PendingPivotOf,', '  type PivotFieldsOf,'] : []),
      '  type RelatedIncludedResource,',
      '  type RelatedListQueryOf,',
      '  type RelationName,',
      '  type ResourceDataOf,',
      ...(this.declaredLinks.size > 0 ? ['  type ResourceLinks,'] : []),
      '  type ResourceObjectView,',
      '  type TypeName,',
      ...(this.hasPivots() ? ['  type WritePivotOf,'] : []),
      "} from '@haddowg/json-api-client'",
    ].join('\n')
  }

  /**
   * `ResourceMap` and `ReadTypes` as interfaces. An editor prints an interface by its name, where
   * it would print the whole `as const` descriptor for `typeof resourceMap`.
   */
  private hasPivots(): boolean {
    return Object.entries(this.descriptor).some(([type, spec]) => pivotNames(type, spec).length > 0)
  }

  private namedMaps(): string {
    const pivots = Object.entries(this.descriptor).flatMap(([type, spec]) => pivotNames(type, spec))
    return [
      'type ResourceMapLiteral = typeof resourceMap',
      '',
      '/** The type of {@link resourceMap}: every type the API declares and how to read and write it. */',
      'export interface ResourceMap extends ResourceMapLiteral {}',
      ...pivots.flatMap((pivot) => this.pivotInterfaces(pivot)),
      '',
      this.pivotsMap(pivots),
      '',
      '/**',
      ' * The read-side type maps a client threads to its results: attributes, declared links and',
      ' * named pivots.',
      ' */',
      'export interface ReadTypes extends Attributes {',
      '  readonly $declaredLinks: Links',
      '  readonly $declaredPivots: Pivots',
      '}',
    ].join('\n')
  }

  /** The descriptor-bound aliases for naming a resource, its plain data and its pivots by hand. */
  private boundAliases(): string {
    return [
      '/** Every wire type the API declares. */',
      'export type ResourceType = TypeName<ResourceMap>',
      '',
      '/**',
      ' * A type `T` resource as a read with include paths `Inc` returns it, e.g.',
      " * `Resource<'albums', 'artist' | 'tracks.album'>`.",
      ' */',
      'export type Resource<',
      '  T extends ResourceType,',
      '  Inc extends IncludePath<ResourceMap, T> = never,',
      '> = ResourceObjectView<ResourceMap, ReadTypes, T, Inc>',
      '',
      '/**',
      ' * The plain data of a {@link Resource}, without its `$`-accessors: for a mock, a fixture or',
      " * another library's input. A read result of the same include can be passed wherever one is taken.",
      ' */',
      'export type ResourceData<',
      '  T extends ResourceType,',
      '  Inc extends IncludePath<ResourceMap, T> = never,',
      '> = ResourceDataOf<ResourceMap, ReadTypes, T, Inc>',
      '',
      '/**',
      " * Any query type `T`'s `list` takes, for code that builds one apart from the call, e.g.",
      " * `ListQuery<'albums'>`. Name the `include` at the call to read included resources.",
      ' */',
      'export type ListQuery<T extends ResourceType> = ListQueryOf<ResourceMap, T>',
      '',
      '/**',
      " * Any query the related read of type `T`'s relation `R` takes, e.g.",
      " * `RelatedListQuery<'albums', 'tracks'>`.",
      ' */',
      'export type RelatedListQuery<',
      '  T extends ResourceType,',
      '  R extends RelationName<ResourceMap, T>,',
      '> = RelatedListQueryOf<ResourceMap, T, R>',
      '',
      '/** The `meta.pivot` a response renders on each member of relation `R` of type `T`. */',
      'export type Pivot<T extends keyof Pivots, R extends keyof Pivots[T]> = Pivots[T][R] extends {',
      '  read: infer P',
      '}',
      '  ? P',
      '  : never',
      '',
      '/** The `meta.pivot` a request sends on each member of relation `R` of type `T`. */',
      'export type WritePivot<T extends keyof Pivots, R extends keyof Pivots[T]> = Pivots[T][R] extends {',
      '  write: infer P',
      '}',
      '  ? P',
      '  : never',
    ].join('\n')
  }

  /** The named interfaces of one relation's pivots, each extending the type the descriptor computes. */
  private pivotInterfaces(pivot: RelationPivotNames): string[] {
    const args = `ResourceMap, ${stringLiteral(pivot.type)}, ${stringLiteral(pivot.relation)}`
    const where = `\`${pivot.type}.${pivot.relation}\``
    const lines = [
      '',
      `/** The \`meta.pivot\` a response renders on each ${where} member. */`,
      `export interface ${pivot.names.read} extends PivotFieldsOf<${args}> {}`,
    ]
    if (pivot.names.pending !== undefined) {
      lines.push(
        '',
        `/** The \`meta.pivot\` of a ${where} member an optimistic write is still adding: what it sent. */`,
        `export interface ${pivot.names.pending} extends PendingPivotOf<${args}> {}`,
      )
    }
    if (pivot.names.write !== undefined) {
      lines.push(
        '',
        `/** The \`meta.pivot\` a request sends on each ${where} member. */`,
        `export interface ${pivot.names.write} extends WritePivotOf<${args}> {}`,
      )
    }
    return lines
  }

  /** `Pivots`: each relation's named pivot interfaces, by type and relation. */
  private pivotsMap(pivots: readonly RelationPivotNames[]): string {
    const byType = new Map<string, RelationPivotNames[]>()
    for (const pivot of pivots) {
      byType.set(pivot.type, [...(byType.get(pivot.type) ?? []), pivot])
    }
    if (byType.size === 0) {
      return 'export interface Pivots {}'
    }
    const lines = ['export interface Pivots {']
    for (const [type, relations] of byType) {
      lines.push(`  ${propertyKey(type)}: {`)
      for (const { relation, names } of relations) {
        lines.push(`    ${propertyKey(relation)}: {`)
        for (const [side, name] of Object.entries(names)) {
          if (name !== undefined) {
            lines.push(`      ${side}: ${name}`)
          }
        }
        lines.push('    }')
      }
      lines.push('  }')
    }
    lines.push('}')
    return lines.join('\n')
  }

  /**
   * The typed `included` of each read: a resource union discriminated by `type` over the types
   * the document's typed `included` lists, or over every type when the document doesn't type it.
   */
  private includedAliases(): string {
    return [
      '/**',
      " * One resource of a compound document's `included` for a read of type `T`, discriminated by",
      ' * `type` over the types its `include` paths reach.',
      ' */',
      'export type Included<T extends TypeName<ResourceMap>> = IncludedResource<ResourceMap, ReadTypes, T>',
      '',
      '/**',
      " * One resource of the `included` of relation `R`'s related read on type `T`, discriminated by",
      ' * `type` over the types its `include` paths reach.',
      ' */',
      'export type RelatedIncluded<',
      '  T extends TypeName<ResourceMap>,',
      '  R extends RelationName<ResourceMap, T>,',
      '> = RelatedIncludedResource<ResourceMap, ReadTypes, T, R>',
    ].join('\n')
  }

  /**
   * The links interface of a type that declares links, e.g. `ImagesLinks`: each declared link an
   * optional member, since the server leaves a link out when its href resolves to `null`. It
   * extends the loose `ResourceLinks`, so `self` and any link the type doesn't declare stay
   * reachable as before.
   */
  private linksInterface(type: string, links: readonly DeclaredLink[]): string {
    const lines: string[] = []
    for (const link of links) {
      const doc = jsDoc(memberDoc(link.schema), '  ')
      if (doc !== undefined) {
        lines.push(doc)
      }
      const value = link.kind === 'bare' ? 'string' : this.linkObjectType(link.schema, '  ')
      lines.push(`  ${propertyKey(link.name)}?: ${value}`)
    }
    return `export interface ${typeStem(type)}Links extends ResourceLinks {\n${lines.join('\n')}\n}`
  }

  /**
   * A declared link object as a multi-line type: `href`, each static member as its `const`, and a
   * `meta` object whose members are typed as attributes are, each with its own TSDoc.
   */
  private linkObjectType(schema: SchemaObject, indent: string): string {
    return this.documentedObject(schema, indent, (name, member) =>
      name === 'meta'
        ? this.documentedObject(member, `${indent}  `, (_, field) => this.tsType(field))
        : this.constOrType(member),
    )
  }

  /** An object type with one line, and its TSDoc, per property. */
  private documentedObject(
    schema: SchemaObject,
    indent: string,
    type: (name: string, member: SchemaObject) => string,
  ): string {
    const required = new Set(schema.required ?? [])
    const inner = `${indent}  `
    const lines: string[] = []
    for (const [name, member] of Object.entries(schema.properties ?? {})) {
      if (!isSchema(member)) {
        continue
      }
      const doc = jsDoc(memberDoc(member), inner)
      if (doc !== undefined) {
        lines.push(doc)
      }
      lines.push(
        `${inner}${propertyKey(name)}${required.has(name) ? '' : '?'}: ${type(name, member)}`,
      )
    }
    return lines.length === 0 ? 'Record<string, unknown>' : `{\n${lines.join('\n')}\n${indent}}`
  }

  /** A static link member's `const` as a literal type, else its schema's type. */
  private constOrType(schema: SchemaObject): string {
    const value = schema['const']
    return typeof value === 'string' ? stringLiteral(value) : this.tsType(schema)
  }

  /** Per-type attribute interface, e.g. `export interface AlbumsAttributes { ... }`. */
  private attributeInterface(type: string): string {
    const base = this.baseByType.get(type)
    const props = base ? this.schemas[`${base}Attributes`]?.properties : undefined
    // Drive field order off the (sorted) descriptor so output stays deterministic; read
    // attributes are always present (every member required, no optional marker).
    const fields = Object.keys(this.descriptor[type]!.attributes)
    return this.renderInterface(`${typeStem(type)}Attributes`, props, fields, () => true)
  }

  /**
   * The per-type WRITE attribute interfaces — `<Pascal>CreateAttributes` and
   * `<Pascal>UpdateAttributes` — from the `<Base>CreateAttributes`/`<Base>UpdateAttributes`
   * components (readOnly fields are already excluded vs the read attributes by the bundle).
   * Create marks a field required iff it sits in the component's `required`; Update makes
   * every field optional. A read-only type (no create/update component) contributes nothing.
   */
  private writeAttributeInterfaces(type: string): string[] {
    const pascal = typeStem(type)
    const writes = writeComponents(this.schemas, this.baseByType.get(type))
    return (['create', 'update'] as const).flatMap((write) => {
      const component = writes[write]
      return component === undefined
        ? []
        : [
            this.renderInterface(
              `${pascal}${write === 'create' ? 'Create' : 'Update'}Attributes`,
              component.properties,
              component.fields,
              (field) => component.required.has(field),
            ),
          ]
    })
  }

  /**
   * What a type's create and update requests say about each relation they take: the description
   * beside the relation's reference there, then the deprecation of the relation itself or of
   * the endpoints that write it. A relation neither
   * request describes is left out, so its write input keeps the descriptor's JSDoc. The create
   * request's text wins where the two differ.
   */
  private readWriteRelationDocs(type: string, deprecations: Deprecations): Map<string, string> {
    const out = new Map<string, string>()
    const base = this.baseByType.get(type)
    if (base === undefined) {
      return out
    }
    const sites = ['CreateRequest', 'UpdateRequest'].map((suffix) => {
      const data = this.schemas[`${base}${suffix}`]?.properties?.['data']
      const relationships =
        typeof data === 'object' && data !== null ? data.properties?.['relationships'] : undefined
      return typeof relationships === 'object' && relationships !== null
        ? (relationships.properties ?? {})
        : {}
    })
    for (const relation of Object.keys(this.descriptor[type]?.relations ?? {})) {
      const texts = sites.flatMap((properties) => {
        const property = properties[relation]
        const text =
          typeof property === 'object' && property !== null ? property.description : undefined
        return typeof text === 'string' && text.trim() !== '' ? [text] : []
      })
      if (texts[0] === undefined) {
        continue
      }
      if (texts[1] !== undefined && texts[1] !== texts[0]) {
        console.warn(
          `The create and update requests of ${stringLiteral(type)} describe the ${stringLiteral(relation)} relation differently; its write input shows the create request's description.`,
        )
      }
      const doc = joinDoc(
        texts[0],
        deprecations.relation(type, relation, RELATION_WRITE_OPERATIONS),
      )
      out.set(relation, doc ?? texts[0])
    }
    return out
  }

  /**
   * The `<Pascal>WriteRelations` interface: one member per relation a write describes, carrying
   * that description as its JSDoc. The client reads only the keys and their JSDoc, to show on the
   * relation in a create, update or atomic write input.
   */
  private writeRelationsInterface(type: string, docs: ReadonlyMap<string, string>): string {
    const members = [...docs].map(
      ([relation, doc]) => `${jsDoc(doc, '  ')}\n  ${propertyKey(relation)}: unknown`,
    )
    return `export interface ${typeStem(type)}WriteRelations {\n${members.join('\n')}\n}`
  }

  /**
   * Per-action input/output type aliases for every type that declares custom actions. An
   * action whose `input`/`output` resolves to a component schema gets a named alias
   * (`<Pascal><Action>Input` / `<Pascal><Action>Output`) expanding that component via the
   * shared {@link tsType} machinery — a `none` input/output (no body / a `204`) contributes
   * no alias. Deterministic order: types, then action names (the descriptor is sorted).
   */
  private actionTypeAliases(): string[] {
    const out: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const actions = this.descriptor[type]?.actions
      if (actions === undefined) {
        continue
      }
      const pascal = typeStem(type)
      for (const [actionName, action] of Object.entries(actions)) {
        const member = `${pascal}${pascalCase(actionName)}`
        const names: ActionAliasNames = {}
        const inputType = this.actionBodyType(action, 'input')
        if (inputType !== undefined) {
          out.push(`export type ${member}Input = ${inputType}`)
          names.input = `${member}Input`
        }
        const outputType = this.actionBodyType(action, 'output')
        if (outputType !== undefined) {
          out.push(`export type ${member}Output = ${outputType}`)
          names.output = `${member}Output`
        }
        const op = actionOperation(this.doc, action)
        for (const { mediaType, kind } of action.rawOutput ?? []) {
          if (kind === 'json') {
            const schema = firstSuccessSchema(op, mediaType)
            names.responses ??= new Map()
            names.responses.set(
              mediaType,
              this.rawBodyAlias(schema, `${member}${pascalCase(mediaType)}Output`, out),
            )
          }
        }
        const single = action.input === 'raw' && action.inputMedia === undefined
        const singleKind = !single
          ? undefined
          : action.contentType?.startsWith('multipart/') === true
            ? 'multipart'
            : action.contentType === 'application/x-www-form-urlencoded'
              ? 'form'
              : undefined
        const listed =
          action.inputMedia ??
          (singleKind === undefined || action.contentType === undefined
            ? []
            : [{ mediaType: action.contentType, kind: singleKind }])
        for (const { mediaType, kind } of listed) {
          const schema = op?.requestBody?.content?.[mediaType]?.schema
          if (kind === 'json') {
            names.requests ??= new Map()
            names.requests.set(
              mediaType,
              this.rawBodyAlias(schema, `${member}${pascalCase(mediaType)}Input`, out),
            )
          } else if (kind === 'multipart' || kind === 'form') {
            const fields = this.formFieldsType(schema, kind)
            if (fields !== undefined) {
              const alias = `${member}${pascalCase(mediaType)}Input`
              const doc = schema === undefined ? undefined : jsDoc(schema.description, '')
              const declaration = `export type ${alias} = ${fields}`
              out.push(doc === undefined ? declaration : `${doc}\n${declaration}`)
              names.requests ??= new Map()
              names.requests.set(mediaType, alias)
            }
          }
        }
        if (
          names.input !== undefined ||
          names.output !== undefined ||
          names.responses !== undefined ||
          names.requests !== undefined
        ) {
          let byAction = this.actionAliasNames.get(type)
          if (byAction === undefined) {
            byAction = new Map()
            this.actionAliasNames.set(type, byAction)
          }
          byAction.set(actionName, names)
        }
      }
    }
    return out
  }

  /**
   * The alias a JSON-like raw body is typed by. A `$ref` to a component is emitted once under the
   * component's own name when that name is free; anything else gets `fallback`. The alias source
   * is pushed onto `out` the first time.
   */
  private rawBodyAlias(schema: SchemaObject | undefined, fallback: string, out: string[]): string {
    const target = typeof schema?.$ref === 'string' ? refName(schema.$ref) : undefined
    const resolved = target === undefined ? undefined : this.schemas[target]
    if (target !== undefined && resolved !== undefined) {
      const known = this.rawBodyAliases.get(target)
      if (known !== undefined) {
        return known
      }
      if (isTypeName(target) && !this.takenNames.has(target) && !Array.isArray(resolved.enum)) {
        this.takenNames.add(target)
        this.rawBodyAliases.set(target, target)
        out.push(this.rawBodyDeclaration(target, resolved))
        this.emittedInterfaces.add(target)
        return target
      }
    }
    out.push(this.rawBodyDeclaration(fallback, schema))
    return fallback
  }

  /**
   * The typed fields of a multipart or URL-encoded request body whose object schema lists
   * `properties`, which the client encodes into a `FormData` or `URLSearchParams`. `undefined`
   * when the schema lists none, so the body stays a raw `FormData` or `URLSearchParams`.
   */
  private formFieldsType(
    schema: SchemaObject | undefined,
    kind: 'multipart' | 'form',
  ): string | undefined {
    let target = schema
    if (typeof target?.$ref === 'string') {
      target = this.schemas[refName(target.$ref) ?? '']
    }
    const props = target?.properties
    if (target === undefined || props === undefined) {
      return undefined
    }
    const required = new Set(target.required ?? [])
    const members: string[] = []
    const valueTypes: string[] = []
    for (const [name, prop] of Object.entries(props)) {
      if (!isSchema(prop)) {
        continue
      }
      const type = this.formFieldType(prop, kind)
      valueTypes.push(type)
      members.push(`${propertyKey(name)}${required.has(name) ? '' : '?'}: ${type}`)
    }
    if (members.length === 0) {
      return undefined
    }
    const extra = target['additionalProperties']
    if (extra === true || isSchema(extra as SchemaOrBool | undefined)) {
      // An index signature must admit every declared member's type too.
      const additional = isSchema(extra as SchemaOrBool | undefined)
        ? this.formFieldType(extra as SchemaObject, kind)
        : this.formFieldType({}, kind)
      const all = [...new Set([...valueTypes, additional].flatMap((type) => type.split(' | ')))]
      members.push(`[field: string]: ${all.join(' | ')} | undefined`)
    }
    return `{ ${members.join('; ')} }`
  }

  /**
   * One form field's type: `Blob | File` for a binary part of a multipart body, an array of
   * its item type for an array, else the scalar's own type. A field with no usable type takes
   * any scalar a form can carry.
   */
  private formFieldType(schema: SchemaObject, kind: 'multipart' | 'form'): string {
    const any =
      kind === 'multipart' ? 'string | number | boolean | Blob' : 'string | number | boolean'
    let target = schema
    if (typeof target.$ref === 'string') {
      const resolved = this.schemas[refName(target.$ref) ?? '']
      if (resolved !== undefined && !Array.isArray(resolved.enum)) {
        target = resolved
      }
    }
    if (kind === 'multipart' && target.format === 'binary') {
      return 'Blob | File'
    }
    if (target.type === 'array') {
      const item = target.items === undefined ? any : this.formFieldType(target.items, kind)
      return item.includes(' ') ? `(${item})[]` : `${item}[]`
    }
    const type = this.tsType(target)
    return type === 'unknown' || type.includes('{') || type.startsWith('Record<') ? any : type
  }

  /** `export type Name = …` for a raw body schema, with its description as JSDoc. */
  private rawBodyDeclaration(name: string, schema: SchemaObject | undefined): string {
    const type = schema === undefined ? 'unknown' : this.tsType(schema)
    const doc = schema === undefined ? undefined : jsDoc(schema.description, '')
    const declaration = `export type ${name} = ${type}`
    return doc === undefined ? declaration : `${doc}\n${declaration}`
  }

  /**
   * Emit the `ActionTypes` interface wiring the emitted per-action aliases onto the typed
   * action surface — `type -> actionName -> { input?; output? }`, the client's fourth type
   * argument. So `client.albums.id(id).actions.reissue(body)` takes `AlbumsReissueInput` and
   * resolves `AlbumsReissueOutput` rather than a loose `Record<string,unknown>` / `unknown`.
   * Only actions whose alias was emitted appear (a `none`-input/output action contributes the
   * absent side, which the runtime types fall back to loosely). Emits `{}` when none exist.
   */
  private actionTypesMap(): string {
    const typeLines: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const byAction = this.actionAliasNames.get(type)
      if (byAction === undefined || byAction.size === 0) {
        continue
      }
      const actionLines: string[] = []
      for (const [actionName, names] of byAction) {
        const members: string[] = []
        if (names.input !== undefined) {
          members.push(`input: ${names.input}`)
        }
        if (names.output !== undefined) {
          members.push(`output: ${names.output}`)
        }
        if (names.responses !== undefined) {
          members.push(`responses: ${mediaMap(names.responses)}`)
        }
        if (names.requests !== undefined) {
          members.push(`requests: ${mediaMap(names.requests)}`)
        }
        actionLines.push(`    ${propertyKey(actionName)}: { ${members.join('; ')} }`)
      }
      typeLines.push(`  ${propertyKey(type)}: {\n${actionLines.join('\n')}\n  }`)
    }
    if (typeLines.length === 0) {
      return 'export interface ActionTypes {}'
    }
    return `export interface ActionTypes {\n${typeLines.join('\n')}\n}`
  }

  /**
   * The TS type alias (if any) for an action's request body.
   *
   * An action's RESULT and its FLAT input are derived at the type level from the descriptor
   * (`outputType`/`outputCardinality` → the materialised resource view; `inputType` → the
   * `CreateInput` of that type), so no `output` alias is emitted and a `document` input whose
   * resource type resolves emits no `input` alias either. Only a bespoke command document (a
   * `document` input with no resolvable `inputType`) keeps a raw-envelope alias as its typed body,
   * expanded via {@link tsType} (falling back to a loose JSON:API document shape).
   */
  private actionBodyType(action: ActionDescriptor, side: 'input' | 'output'): string | undefined {
    if (side === 'output' || action.input !== 'document' || action.inputType !== undefined) {
      return undefined
    }
    const op = this.doc.paths?.[action.path]?.post
    const ref = op?.requestBody?.content?.[JSON_API_MEDIA_TYPE]?.schema?.$ref
    if (typeof ref !== 'string') {
      return LOOSE_DOCUMENT
    }
    const target = refName(ref)
    const resolved = target ? this.schemas[target] : undefined
    return resolved ? this.tsType(resolved) : LOOSE_DOCUMENT
  }

  /** Emit the server-level atomic capability constant (`{ path }` or `null`). */
  private atomicConst(): string {
    const atomicScopes = scopeDoc(this.atomic?.scopes)
    const doc = [
      '/**',
      ' * The server-level Atomic Operations endpoint (the atomic ext media type), or `null`',
      ' * when this server exposes none. The runtime `client.atomic` builder posts the batch here.',
      ...(atomicScopes === undefined ? [] : [' *', ` * ${atomicScopes}`]),
      ' */',
    ].join('\n')
    const value = this.atomic === null ? 'null' : `${this.literal(this.atomic, 0)} as const`
    return `${doc}\nexport const atomic = ${value}`
  }

  /**
   * The description of the relationship object a type's resource renders for `relation`: the
   * one beside its `$ref`, else its component's, such as a paginated to-many's note that its
   * `data` is the first page of its members. `undefined` when it has none, or the relation is
   * write-only and no resource renders it.
   */
  private relationshipDescription(type: string, relation: string): string | undefined {
    const base = this.baseByType.get(type)
    const relationships = base === undefined ? undefined : this.schemas[`${base}Resource`]
    const container = relationships?.properties?.['relationships']
    const property =
      typeof container === 'object' && container !== null
        ? container.properties?.[relation]
        : undefined
    if (typeof property !== 'object' || property === null) {
      return undefined
    }
    if (typeof property.description === 'string' && property.description !== '') {
      return property.description
    }
    const ref = typeof property.$ref === 'string' ? property.$ref : undefined
    const component = ref?.startsWith('#/components/schemas/')
      ? this.schemas[ref.slice('#/components/schemas/'.length)]
      : undefined
    const description = component?.description
    return typeof description === 'string' && description !== '' ? description : undefined
  }

  /**
   * The `pageLimits` const: per collection, the `default`, `minimum` and `maximum` each `page`
   * member declares. A menu nests them under each arm's `kind`. Members declaring none, and
   * collections with no such member, are left out. The client never clamps a `page` argument
   * to these.
   */
  private pageLimitsConst(): string {
    const typeLines: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const body = this.pageLimitLines(
        this.pageSchema(this.descriptor[type]!.paths['fetchMany']),
        2,
      )
      if (body.length > 0) {
        typeLines.push(`  ${propertyKey(type)}: {\n${body.join('\n')}\n  },`)
      }
    }
    const doc = [
      '/**',
      " * The bounds each collection's `page` parameter declares, keyed by type, then by strategy for a",
      ' * collection offering several, then by wire key. `default` is what the server uses when the key',
      ' * is absent and `maximum` is the largest value it serves. The client sends the `page` you pass',
      ' * unchanged, so read these to bound a page-size picker.',
      ' */',
    ].join('\n')
    return `${doc}\nexport const pageLimits = ${objectBody(typeLines)} as const`
  }

  /**
   * The `relatedPageLimits` const: the `pageLimits` shape for each related collection
   * (`GET /{type}/{id}/{rel}`), keyed by parent type, then by relation name. Relations with no
   * bounded member, and parents left with none, are left out.
   */
  private relatedPageLimitsConst(): string {
    const lines = this.byRelation((path) => {
      const body = this.pageLimitLines(this.pageSchema(path), 3)
      return body.length === 0 ? undefined : `{\n${body.join('\n')}\n    }`
    })
    const doc = [
      '/**',
      " * The bounds each related collection's `page` parameter declares, keyed by parent type, then by",
      ' * relation name, then as in `pageLimits`: by strategy for a related collection offering several,',
      ' * then by wire key. Relations whose related endpoint declares no bounds are left out.',
      ' */',
    ].join('\n')
    return `${doc}\nexport const relatedPageLimits = ${objectBody(lines)} as const`
  }

  /**
   * The `pageKinds` const: per paginated collection, the strategies its `page` parameter offers,
   * the server's default first.
   */
  private pageKindsConst(): string {
    const lines: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const kinds = pageKinds(this.pageSchema(this.descriptor[type]!.paths['fetchMany']))
      if (kinds !== undefined) {
        lines.push(`  ${propertyKey(type)}: ${kinds},`)
      }
    }
    const doc = [
      '/**',
      ' * The pagination strategies each collection offers, keyed by type. A single strategy is a',
      " * one-entry tuple; a menu lists its arms' `kind` values with the one the server uses when the",
      ' * request names none first. Unpaginated collections are left out.',
      ' */',
    ].join('\n')
    return `${doc}\nexport const pageKinds = ${objectBody(lines)} as const`
  }

  /**
   * The `relatedPageKinds` const: `pageKinds` for each related collection, keyed by parent type,
   * then by relation name.
   */
  private relatedPageKindsConst(): string {
    const lines = this.byRelation((path) => pageKinds(this.pageSchema(path)))
    const doc = [
      '/**',
      ' * The pagination strategies each related collection offers, keyed by parent type, then by',
      ' * relation name, in the same form as `pageKinds`. Unpaginated relations are left out.',
      ' */',
    ].join('\n')
    return `${doc}\nexport const relatedPageKinds = ${objectBody(lines)} as const`
  }

  /**
   * One line per parent type holding `render`'s value for each relation whose related endpoint
   * it answers for. Relations it skips, and parents left with none, are left out.
   */
  private byRelation(render: (path: string) => string | undefined): string[] {
    const lines: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const resource = this.descriptor[type]!
      const template = resource.paths['fetchRelated']
      if (template === undefined) {
        continue
      }
      const relLines: string[] = []
      for (const [name, relation] of Object.entries(resource.relations)) {
        if (relation.related === false) {
          continue
        }
        const value = render(template.replace('{rel}', relation.uriField ?? name))
        if (value !== undefined) {
          relLines.push(`    ${propertyKey(name)}: ${value},`)
        }
      }
      if (relLines.length > 0) {
        lines.push(`  ${propertyKey(type)}: {\n${relLines.join('\n')}\n  },`)
      }
    }
    return lines
  }

  /** The `page` parameter schema of the GET at `path`, if it has one. */
  private pageSchema(path: string | undefined): SchemaObject | undefined {
    const params = path === undefined ? undefined : this.doc.paths?.[path]?.get?.parameters
    return params?.find((param) => param.name === 'page')?.schema
  }

  /**
   * A page schema's bounded members as literal lines at `depth` (two spaces per level): flat for
   * one strategy, nested under each arm's `kind` for a menu.
   */
  private pageLimitLines(schema: SchemaObject | undefined, depth: number): string[] {
    if (schema === undefined) {
      return []
    }
    const indent = '  '.repeat(depth)
    if (schema.oneOf === undefined) {
      return this.pageMemberLimits(schema, indent)
    }
    const lines: string[] = []
    for (const arm of schema.oneOf) {
      const kind = armKind(arm)
      const members = this.pageMemberLimits(arm, `${indent}  `)
      if (kind !== undefined && members.length > 0) {
        lines.push(`${indent}${propertyKey(kind)}: {\n${members.join('\n')}\n${indent}},`)
      }
    }
    return lines
  }

  /** One page schema's members that declare a `default`, `minimum` or `maximum`, as literal lines. */
  private pageMemberLimits(schema: SchemaObject, indent: string): string[] {
    const lines: string[] = []
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      if (!isSchema(prop) || name === 'kind') {
        continue
      }
      const limits: string[] = []
      for (const keyword of ['default', 'minimum', 'maximum'] as const) {
        if (typeof prop[keyword] === 'number') {
          limits.push(`${keyword}: ${String(prop[keyword])}`)
        }
      }
      if (limits.length === 0) {
        continue
      }
      const doc = jsDoc(memberDoc(prop), indent)
      if (doc !== undefined) {
        lines.push(doc)
      }
      lines.push(`${indent}${propertyKey(name)}: { ${limits.join(', ')} },`)
    }
    return lines
  }

  /**
   * Render an attribute interface from a property map, a field order, and a `required`
   * predicate (true => no `?`). Shared by the read and write attribute interfaces so the
   * tsType/JSDoc logic stays in one place.
   */
  private renderInterface(
    name: string,
    props: Record<string, SchemaOrBool> | undefined,
    fields: readonly string[],
    required: (field: string) => boolean,
  ): string {
    const lines: string[] = []
    for (const field of fields) {
      const schema = props?.[field]
      const tsType = isSchema(schema) ? this.tsType(schema) : 'unknown'
      const doc = isSchema(schema) ? jsDoc(memberDoc(schema), '  ') : undefined
      if (doc) {
        lines.push(doc)
      }
      const optional = required(field) ? '' : '?'
      lines.push(`  ${propertyKey(field)}${optional}: ${tsType}`)
    }

    this.emittedInterfaces.add(name)
    if (lines.length === 0) {
      return `export interface ${name} {}`
    }
    return `export interface ${name} {\n${lines.join('\n')}\n}`
  }

  /** Map a JSON Schema attribute node to a precise TypeScript type. */
  private tsType(schema: SchemaObject): string {
    // A reference: an enum -> its emitted union alias; an emitted attribute interface ->
    // its interface name (so an action envelope nests precise attribute types); a named
    // shape (generator contract 32) -> its own emitted type; else, in an older document,
    // structural expansion of the referenced component, falling back to unknown. A
    // `expanding` guard breaks any cyclic/self-referential component chain.
    if (typeof schema.$ref === 'string') {
      const target = refName(schema.$ref)
      const resolved = target ? this.schemas[target] : undefined
      if (target && resolved && Array.isArray(resolved.enum)) {
        this.usedEnums.set(target, resolved)
        const name = this.enumName(target)
        // A sibling `enum` keeps some of the component's cases: the alias stays the named type.
        if (Array.isArray(schema.enum)) {
          const kept = [...new Set(schema.enum.map(enumLiteral))]
          return kept.length === 0 ? 'never' : `Extract<${name}, ${kept.join(' | ')}>`
        }
        return name
      }
      if (target && this.emittedInterfaces.has(target)) {
        return target
      }
      if (target && resolved && this.namedShapes) {
        return this.namedShape(target, resolved)
      }
      if (resolved === undefined || target === undefined || this.expanding.has(target)) {
        return 'unknown'
      }
      this.expanding.add(target)
      const expanded = this.tsType(resolved)
      this.expanding.delete(target)
      return expanded
    }

    // A union of branches, as `anyOf: [{ $ref: Enum }, { type: 'null' }]` for a nullable enum.
    const branches = schema.anyOf ?? schema.oneOf
    if (schema.type === undefined && branches !== undefined && branches.length > 0) {
      const exclusive = schema.oneOf !== undefined && schema['discriminator'] === undefined
      const members = branches.map((branch) =>
        exclusive && isClosedObject(branch)
          ? this.objectType(branch, foreignMembers(branch, branches))
          : this.tsType(branch),
      )
      const nullable = members.includes('null')
      const rest = [...new Set(members.filter((member) => member !== 'null'))]
      if (rest.length === 0) {
        return 'null'
      }
      return nullable ? `${rest.join(' | ')} | null` : rest.join(' | ')
    }

    const types = schemaTypes(schema)
    if (types.length === 1 && types[0] === 'null') {
      return 'null'
    }
    // An inline enum listing `null` already ends its literals with it.
    const listsNull =
      schema['const'] === undefined && Array.isArray(schema.enum) && schema.enum.includes(null)
    const nullable = types.includes('null') && !listsNull
    const base = this.baseTsType(
      schema,
      types.filter((t) => t !== 'null'),
    )
    return nullable ? `${base} | null` : base
  }

  /** The non-nullable TS type for the declared JSON type(s). */
  private baseTsType(schema: SchemaObject, types: readonly string[]): string {
    // A `const`, such as the discriminator value on a branch of a structured union.
    const constant = schema['const']
    if (typeof constant === 'string') {
      return stringLiteral(constant)
    }
    if (typeof constant === 'number' || typeof constant === 'boolean') {
      return String(constant)
    }
    // An inline enum, such as a union member's `["auto", "off"]` or an integer's `[1, 2]`.
    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      return [...new Set(schema.enum.map(enumLiteral))].join(' | ')
    }
    if (types.length === 0) {
      return 'unknown'
    }
    const mapped = types.map((t) => this.scalarOrComposite(schema, t))
    // De-dupe while preserving order.
    return [...new Set(mapped)].join(' | ')
  }

  private scalarOrComposite(schema: SchemaObject, type: string): string {
    switch (type) {
      case 'string': {
        return 'string'
      }
      case 'number':
      case 'integer': {
        return 'number'
      }
      case 'boolean': {
        return 'boolean'
      }
      case 'object': {
        return this.objectType(schema)
      }
      case 'array': {
        return this.arrayType(schema)
      }
      default: {
        return 'unknown'
      }
    }
  }

  /** A nested object type from its `properties` (falls back to an index signature). */
  /**
   * An object's members, plus `never` for each name in `excluded`: the members of the other
   * branches of an undiscriminated union, which a closed branch rejects. Without them a write
   * could mix two branches, since TypeScript checks a literal's extra members against the union
   * as a whole.
   *
   * An object whose `additionalProperties` is a schema takes members it does not declare, each
   * of that schema's type, so its declared members are intersected with a `Record` of it, or the
   * `Record` stands alone when it declares none, as a map does.
   */
  private objectType(schema: SchemaObject, excluded: readonly string[] = []): string {
    const extra = schema['additionalProperties'] as SchemaOrBool | undefined
    const open = isSchema(extra) ? `Record<string, ${this.tsType(extra)}>` : undefined
    const props = schema.properties
    if (props === undefined) {
      return open ?? 'Record<string, unknown>'
    }
    const required = new Set(schema.required ?? [])
    const members: string[] = []
    for (const [name, prop] of Object.entries(props)) {
      if (!isSchema(prop)) {
        continue
      }
      const optional = required.has(name) ? '' : '?'
      members.push(`${propertyKey(name)}${optional}: ${this.tsType(prop)}`)
    }
    for (const name of excluded) {
      members.push(`${propertyKey(name)}?: never`)
    }
    if (members.length === 0) {
      return open ?? 'Record<string, unknown>'
    }
    const declared = `{ ${members.join('; ')} }`
    return open === undefined ? declared : `${declared} & ${open}`
  }

  private arrayType(schema: SchemaObject): string {
    const items = schema.items
    const element = isSchema(items) ? this.tsType(items) : 'unknown'
    // Wrap unions so `(A | B)[]` reads correctly.
    const list = hasTopLevelOperator(element) ? `(${element})[]` : `${element}[]`
    // `minItems` of 1 or more: the server never sends, or accepts, an empty list.
    const minItems = schema['minItems']
    return typeof minItems === 'number' && minItems >= 1 ? `[${element}, ...${list}]` : list
  }

  /** The declarations of every named shape the module references, sorted by type name. */
  private shapeBlock(): string | undefined {
    if (this.shapeDeclarations.size === 0) {
      return undefined
    }
    // oxlint-disable-next-line no-array-sort -- sorting a freshly-created entry array
    const entries = [...this.shapeDeclarations].sort(([a], [b]) => {
      const left = this.shapeNames.get(a)!
      const right = this.shapeNames.get(b)!
      return left < right ? -1 : left > right ? 1 : 0
    })
    return entries.map(([, declaration]) => declaration).join('\n\n')
  }

  /** Union aliases for every enum component an attribute referenced, sorted by name. */
  private enumAliases(): string | undefined {
    if (this.usedEnums.size === 0) {
      return undefined
    }
    // oxlint-disable-next-line no-array-sort -- sorting a freshly-created key array
    const names = [...this.usedEnums.keys()].sort()
    return names
      .map((name) => {
        const schema = this.usedEnums.get(name)!
        const values = schema.enum ?? []
        const union = [...new Set(values.map(enumLiteral))].join(' | ')
        const alias = `export type ${this.enumName(name)} = ${union}`
        const doc = jsDoc(this.enumDoc(schema), '')
        return doc ? `${doc}\n${alias}` : alias
      })
      .join('\n\n')
  }

  /**
   * Documentation for an enum alias: a per-value list built from `x-enum-descriptions`
   * (the richest hover DX, since a union alias can't carry per-member JSDoc), falling
   * back to the component's own `description`.
   */
  private enumDoc(schema: SchemaObject): string | undefined {
    const values = schema.enum ?? []
    const descriptions = schema['x-enum-descriptions']
    if (Array.isArray(descriptions) && descriptions.length === values.length && values.length > 0) {
      return values
        .map((value, i) => `- \`${String(value)}\` — ${String(descriptions[i])}`)
        .join('\n')
    }
    return schema.description
  }

  /**
   * Emit the `Attributes` interface mapping each wire type to its per-type attribute
   * interface. The runtime descriptor only carries coarse format hints; this is how the
   * precise per-type attribute types reach the bound client (passed as the second type
   * argument to the runtime factory).
   */
  private attributesMap(): string {
    const lines = Object.keys(this.descriptor).map(
      (type) => `  ${propertyKey(type)}: ${typeStem(type)}Attributes`,
    )
    return `export interface Attributes {\n${lines.join('\n')}\n}`
  }

  /**
   * Emit the `Links` interface mapping each type that declares links to its links interface. The
   * runtime threads it beside the `Attributes` map, so a read result's `$links` carries the
   * declared links. A type absent from it keeps the loose `ResourceLinks`. Passed as the sixth
   * type argument to the runtime factory.
   */
  private linksMap(): string {
    const lines = [...this.declaredLinks.keys()].map(
      (type) => `  ${propertyKey(type)}: ${typeStem(type)}Links`,
    )
    if (lines.length === 0) {
      return 'export interface Links {}'
    }
    return `export interface Links {\n${lines.join('\n')}\n}`
  }

  /**
   * Emit the `WriteAttributes` interface mapping each writable wire type to its
   * `{ create; update }` attribute pair. A read-only type (no create/update component)
   * contributes no entry, so the bound client only exposes writes where the API allows
   * them. A type whose writes describe a relation adds `relations`, the interface carrying
   * those descriptions. Passed as the third type argument to the runtime factory.
   */
  private writeAttributesMap(): string {
    const lines: string[] = []
    for (const type of Object.keys(this.descriptor)) {
      const writes = writeComponents(this.schemas, this.baseByType.get(type))
      const documented = this.writeRelationDocs.has(type)
      if (writes.create === undefined && writes.update === undefined && !documented) {
        continue
      }
      const pascal = typeStem(type)
      const members: string[] = []
      if (writes.create !== undefined) {
        members.push(`create: ${pascal}CreateAttributes`)
      }
      if (writes.update !== undefined) {
        members.push(`update: ${pascal}UpdateAttributes`)
      }
      if (documented) {
        // The open pair the client gives a type with no entry, so its attributes stay as loose.
        if (members.length === 0) {
          members.push('create: Record<string, unknown>', 'update: Record<string, unknown>')
        }
        members.push(`relations: ${pascal}WriteRelations`)
      }
      lines.push(`  ${propertyKey(type)}: { ${members.join('; ')} }`)
    }
    if (lines.length === 0) {
      return 'export interface WriteAttributes {}'
    }
    return `export interface WriteAttributes {\n${lines.join('\n')}\n}`
  }

  /** Emit the descriptor as a literal `as const satisfies ApiDescriptor`. */
  private resourceMap(): string {
    const body = this.literal(this.descriptor as Record<string, unknown>, 0, '')
    return `export const resourceMap = ${body} as const satisfies ApiDescriptor`
  }

  /** Render a JSON-serialisable descriptor value as deterministic TS object-literal source. */
  private literal(value: unknown, depth: number, path?: string): string {
    const indent = '  '.repeat(depth)
    const inner = '  '.repeat(depth + 1)

    if (Array.isArray(value)) {
      if (value.length === 0) {
        return '[]'
      }
      const items = value.map((item, index) => {
        const childPath = path === undefined ? undefined : `${path}/${index}`
        const line = `${inner}${this.literal(item, depth + 1, childPath)}`
        const doc = childPath === undefined ? undefined : this.literalDocs.get(childPath)
        return doc === undefined ? line : `${jsDoc(doc, inner)}\n${line}`
      })
      return `[\n${items.join(',\n')}\n${indent}]`
    }

    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
      if (entries.length === 0) {
        return '{}'
      }
      const lines = entries.map(([key, v]) => {
        const childPath = path === undefined ? undefined : path === '' ? key : `${path}/${key}`
        const line = `${inner}${propertyKey(key)}: ${this.literal(v, depth + 1, childPath)}`
        const doc = childPath === undefined ? undefined : this.literalDocs.get(childPath)
        return doc === undefined ? line : `${jsDoc(doc, inner)}\n${line}`
      })
      return `{\n${lines.join(',\n')}\n${indent}}`
    }

    return typeof value === 'string' ? stringLiteral(value) : JSON.stringify(value)
  }

  /** `mockResource` / `mockCollection` bound to the descriptor and typed by the include they mock. */
  private boundMocks(): string {
    return [
      '/**',
      ' * A materialised resource built from its plain data, as a read with `include` returns it: for',
      " * tests and stories. Nested data hydrates, each member's `$pivot` reads back, and its links",
      ' * lead nowhere.',
      ' */',
      'export const mockResource = <',
      '  T extends ResourceType,',
      '  const Inc extends readonly IncludePath<ResourceMap, T>[] = [],',
      '>(',
      '  data: ResourceData<T, Inc[number]>,',
      '  _options?: { include?: Inc },',
      '): Resource<T, Inc[number]> =>',
      '  mockResourceRuntime(resourceMap, data) as Resource<T, Inc[number]>',
      '',
      '/** {@link mockResource} for a list of type `type`, as a collection read returns it. */',
      'export const mockCollection = <',
      '  T extends ResourceType,',
      '  const Inc extends readonly IncludePath<ResourceMap, T>[] = [],',
      '>(',
      '  type: T,',
      '  data: readonly ResourceData<T, Inc[number]>[],',
      '  _options?: { include?: Inc },',
      '): Collection<Resource<T, Inc[number]>> =>',
      '  mockCollectionRuntime(resourceMap, type, data) as Collection<Resource<T, Inc[number]>>',
    ].join('\n')
  }

  private boundFactory(): string {
    return [
      '/**',
      ' * Descriptor-bound client factory; wraps the generic runtime with this API’s `resourceMap`.',
      ' * The server-level `atomic` capability is threaded in by default so `client.atomic` is wired',
      ' * (a caller may still override it via `options.atomic`). The client type carries `ErrorCode`',
      ' * and `ErrorCodeByOperation`, so bindings that only see the client type its errors.',
      ' */',
      'export const createClient = (options: ClientOptions) =>',
      '  createClientRuntime<',
      '    ResourceMap,',
      '    ReadTypes,',
      '    WriteAttributes,',
      '    ActionTypes,',
      '    ErrorCode,',
      '    Record<never, never>,',
      '    ErrorCodeByOperation',
      '  >(',
      '    resourceMap,',
      '    {',
      '      atomic,',
      '      ...options,',
      '    },',
      '  )',
    ].join('\n')
  }
}

/**
 * Generate the full source of the client module for a document + its built descriptor.
 * The server-level atomic capability is derived from the document (override via `atomic`).
 */
export function emit(
  doc: OpenApiDocument,
  descriptor: ApiDescriptor,
  atomic: AtomicDescriptor | null = buildAtomic(doc),
): string {
  return new Emitter(doc, descriptor, atomic).emit()
}

/** Re-export so callers can reference the resource descriptor shape if needed. */
export type { ResourceDescriptor }
