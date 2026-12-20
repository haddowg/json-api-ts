/**
 * Each tool's input schema, and the plan the call handler follows to turn a model's arguments
 * back into a client call. Every schema is portable (see ./portable.ts): a parameter the API
 * doesn't require is nullable, and `null` at the top level means "not given".
 */
import {
  type ActionDescriptor,
  type ApiDescriptor,
  type CountableDescriptor,
  isPolymorphic,
  type PaginatorDescriptor,
  type RelationDescriptor,
  resolvePaginator,
} from '@haddowg/json-api-client'
import {
  deref,
  isObject,
  type JsonSchema,
  type OpenApiDocument,
  type OperationObject,
  type ParameterObject,
  type RequestBodyObject,
} from './openapi'
import { capIncludePaths, includePaths, keyName, outputSchema, resourceSchemas } from './outputs'
import {
  allowsNull,
  closedObject,
  type Decoder,
  type Discriminated,
  discriminate,
  isDeprecated,
  joinText,
  markDeprecated,
  nullable,
  type PropertyDecoder,
  toPortable,
} from './portable'

/** The include description, for a tool capped at `depth` relationships or uncapped. */
export function includeDescription(depth: number | null): string {
  const reach =
    depth === null
      ? ''
      : depth === 1
        ? ' Only direct relationships can be included, so relations of an included resource come back as ids.'
        : ` Paths reach at most ${depth} relationships deep, and relations below that come back as ids.`
  return `Relationship paths to include in the result (JSON:API compound documents). An included relation comes back as the related resource in place of its id.${reach} An included to-many relationship holds only the first page of its members, so read the rest with the tool that lists that relationship. Leave null to include nothing.`
}

export const FIELDS_DESCRIPTION =
  'Sparse fieldsets (JSON:API): per resource type, the attribute and relationship names to return. A relationship only has a value in the result when it is also included. Leave a type null for its default fields.'

/**
 * How a type's fields list selects single keys of the attributes that allow it, under the Nested
 * Fieldsets profile, given each attribute's key pattern, the paths into its nested objects and the
 * values among them that take one of several shapes.
 */
function nestedFieldsetDescription(
  fieldsets: Readonly<Record<string, string>>,
  paths: Readonly<Record<string, readonly (readonly string[])[]>> = {},
  unions: readonly UnionSite[] = [],
): string {
  const objects = Object.entries(fieldsets).filter(([, pattern]) => pattern !== ITEMS)
  const lists = Object.entries(fieldsets).filter(([, pattern]) => pattern === ITEMS)
  const sentences: string[] = []
  if (objects.length > 0) {
    sentences.push(
      `Besides whole fields, list \`<attribute>.<key>\` to return that attribute with only the named keys, for ${joined(objects.map(([name, pattern]) => keyList(name, pattern)))}. A resource without a named key leaves it out. List the attribute itself to return all of it.`,
    )
  }
  if (lists.length > 0) {
    // A list whose items are one of several variants has one key pattern per variant.
    const patterns = lists.map(
      ([name]) =>
        [
          name,
          (paths[name] ?? [])
            .filter((path) => path.length === 2 && path[0] === ITEMS)
            .map((path) => path[1]!),
        ] as const,
    )
    const items = patterns.map(([name, keys]) => keyList(`${name}.*.<key>`, ...keys))
    sentences.push(
      `${objects.length > 0 ? 'A list' : 'Besides whole fields, a list'} returns every item, in order, with only the named keys when you list \`<attribute>.*.<key>\`, for ${joined(items)}. An item without a named key leaves it out. List the attribute itself to return all of it.`,
    )
  }
  // A union has one key pattern per variant at the same path, listed together.
  const deeper = new Map<string, { through: boolean; patterns: string[] }>()
  for (const [name, list] of Object.entries(paths)) {
    for (const path of list) {
      if (path[path.length - 1] === ITEMS || (path.length === 2 && path[0] === ITEMS)) {
        continue
      }
      const keys = path.slice(0, -1).map((segment) => keyName(segment) ?? '<key>')
      const label = `${[name, ...keys].join('.')}.<key>`
      const entry = deeper.get(label) ?? { through: false, patterns: [] }
      entry.through ||= path.indexOf(ITEMS) > 0
      entry.patterns.push(path[path.length - 1]!)
      deeper.set(label, entry)
    }
  }
  if (deeper.size > 0) {
    const nested = [...deeper].map(([label, entry]) => keyList(label, ...entry.patterns))
    const throughLists = [...deeper.values()].some((entry) => entry.through)
    sentences.push(
      `A key holding an object takes its own keys the same way, one more \`.<key>\` per level${throughLists ? ', and a key holding a list takes `.*` before the keys of its items' : ''}, for ${joined(nested)}; listing the key itself returns all of it.`,
    )
  }
  if (unions.length > 0) {
    const sites = unions.map((site) => {
      const shapes =
        site.discriminated === undefined
          ? ''
          : `, whose \`${site.discriminated.member}\` is ${orList(site.discriminated.values.map((value) => `\`${String(value)}\``))}`
      return `${site.label}${shapes}`
    })
    sentences.push(
      `${unions.length === 1 ? 'One value takes' : 'Some values take'} one of several shapes: ${joined(sites)}. Such a value returns only the named keys its own shape takes, beside the member naming its shape.`,
    )
  }
  return sentences.join(' ')
}

/** A value a nested fieldset reaches that takes one of several shapes. */
interface UnionSite {
  /** How the description names it, such as `` `hero` `` or ``each item of `sections` ``. */
  label: string
  discriminated: Discriminated | undefined
}

/**
 * The values the nested fieldsets of `type` reach that are unions of objects: an attribute, an
 * item of a list or a key of an object, read from the type's attributes in the document.
 */
function unionSites(
  doc: OpenApiDocument,
  type: string,
  fieldsets: Readonly<Record<string, string>>,
  paths: Readonly<Record<string, readonly (readonly string[])[]>> = {},
): UnionSite[] {
  const resource = resourceSchemas(doc).get(type)
  const props = isObject(resource?.['properties']) ? resource['properties'] : {}
  const attributes = outputSchema(doc, props['attributes'])
  const members = isObject(attributes['properties']) ? attributes['properties'] : {}
  const sites: UnionSite[] = []
  const seen = new Set<string>()
  for (const name of Object.keys(fieldsets)) {
    const prefixes = [[], ...(paths[name] ?? []).map((path) => path.slice(0, -1))]
    for (const prefix of prefixes) {
      const key = [name, ...prefix].join('\u0000')
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      let node: unknown = members[name]
      for (const segment of prefix) {
        node = isObject(node) ? stepInto(node, segment) : undefined
      }
      const union = isObject(node) ? objectUnion(node) : undefined
      if (union === undefined) {
        continue
      }
      const items = prefix[prefix.length - 1] === ITEMS
      const keys = (items ? prefix.slice(0, -1) : prefix).map(
        (segment) => keyName(segment) ?? '<key>',
      )
      const named = `\`${[name, ...keys].join('.')}\``
      sites.push({
        label: items ? `each item of ${named}` : named,
        discriminated: union ?? undefined,
      })
    }
  }
  return sites
}

/** The schema one segment of a key path leads to, through any union the schema is. */
function stepInto(schema: JsonSchema, segment: string): unknown {
  const branches = (schema['oneOf'] ?? schema['anyOf']) as unknown[] | undefined
  if (Array.isArray(branches)) {
    for (const branch of branches) {
      const found = isObject(branch) ? stepInto(branch, segment) : undefined
      if (found !== undefined) {
        return found
      }
    }
    return undefined
  }
  if (segment === ITEMS) {
    return schema['items']
  }
  const name = keyName(segment)
  const properties = schema['properties']
  if (name !== undefined) {
    return isObject(properties) ? properties[name] : undefined
  }
  return schema['additionalProperties']
}

/**
 * How a union of two or more objects tells its shapes apart: the member and its values, or `null`
 * when nothing does. `undefined` when the schema isn't such a union.
 */
function objectUnion(schema: JsonSchema): Discriminated | null | undefined {
  const branches = (schema['oneOf'] ?? schema['anyOf']) as unknown[] | undefined
  if (!Array.isArray(branches)) {
    return undefined
  }
  const objects = branches.filter(
    (branch): branch is JsonSchema => isObject(branch) && isObject(branch['properties']),
  )
  return objects.length < 2 ? undefined : (discriminate(schema, objects) ?? null)
}

/** Entries joined into one list, the last after `or`. */
function orList(entries: readonly string[]): string {
  return entries.length === 1
    ? entries[0]!
    : `${entries.slice(0, -1).join(', ')} or ${entries[entries.length - 1]!}`
}

/**
 * A member as the description names it, with its key patterns unless any key goes. A
 * list of a union has one pattern per variant.
 */
function keyList(name: string, ...patterns: string[]): string {
  if (patterns.length === 0 || patterns.some((pattern) => ANY_KEYS.has(pattern))) {
    return `\`${name}\``
  }
  return `\`${name}\`, whose keys match ${patterns.map((pattern) => `\`${pattern}\``).join(' or ')}`
}

/** Entries joined into one list, the last after `and`. */
function joined(entries: readonly string[]): string {
  const last = entries[entries.length - 1]!
  return entries.length === 1 ? last : `${entries.slice(0, -1).join('; ')}; and ${last}`
}

/**
 * The key patterns a server documents when any key up to the next full stop may be selected: the
 * current one, which stops at a `*` too, and the one documents projected before lists took `*`.
 */
const ANY_KEYS = new Set(['[^.,*]+', '[^.,]+'])

/** The key pattern of a list, whose one key `*` stands for every item. */
const ITEMS = '\\*'

/** The Countable profile's token for counting the collection itself. */
export const SELF_COUNT = '_self_'

export const WITH_COUNT_DESCRIPTION =
  'Set true to have the total number of results counted and returned in meta. Counting can be slow on a large collection, so leave it null unless the total is needed.'

export const PAGE_LINK_DESCRIPTION =
  'A pagination link (first, prev, next or last) copied from the links of an earlier result of this same tool, to fetch that page. When given, every other argument is ignored.'

/** How the handler reads a read tool's query arguments. */
export interface QueryPlan {
  filter?: Decoder
  /**
   * The filter families the `filter` argument takes, by prefix. Each is the `<prefix>.` member of
   * that argument, a list of `{ name, value }` entries the handler sends as
   * `filter[<prefix>.<name>]`.
   */
  filterFamilies?: readonly string[]
  sort: boolean
  include: boolean
  /**
   * The include paths the tool accepts, the ones its input lists. A model before format 3
   * doesn't carry them and its tools accept any path.
   */
  includePaths?: readonly string[]
  fields: readonly string[]
  /** The wire key `pageSize` maps to, when the endpoint paginates by a size. */
  sizeKey?: string
  maxPageSize?: number
  defaultPageSize?: number
  /** Whether `pageLink` is offered: the endpoint paginates at all. */
  paginated: boolean
  /**
   * Whether `withCount` is offered: the endpoint counts its own collection under the Countable
   * profile, sent as `withCount=_self_` with this profile negotiated.
   */
  countProfile?: string
}

/**
 * How the handler reads a member of a relation a write sets: a plain id, `{ id, pivot }` for a
 * relation with a `pivot`, or `{ type, id }` with any `pivot` for a polymorphic one.
 */
export interface RelationMembers {
  types: readonly string[]
  polymorphic?: boolean
  /**
   * How to read the `pivot` each member may carry, sent as its `meta.pivot`. Absent when the
   * write takes no pivot.
   */
  pivot?: Decoder
}

/** One top-level write field: an attribute, or a relation sent as ids. */
export interface WriteField {
  relation?: RelationMembers & { cardinality: 'one' | 'many' }
  property: PropertyDecoder
}

/** How the handler reads a create, update or flat document action's arguments. */
export interface WritePlan {
  fields: Readonly<Record<string, WriteField>>
  /** The client id argument: whether the body takes one. */
  clientId: 'none' | 'optional' | 'required'
  /** Fields `clear` may name, for an update. */
  clearable: readonly string[]
  /**
   * How to read the `resourceMeta` argument, sent as the resource object's `meta`, for a type
   * declaring what its writes take there. Absent when the write takes none.
   */
  resourceMeta?: Decoder
}

/** How the handler reads a custom action's body. */
export type ActionBodyPlan =
  | { kind: 'none' }
  | { kind: 'flat'; write: WritePlan }
  | {
      kind: 'body'
      decoder: Decoder
      required: boolean
      /** The request media type the body goes out as. */
      mediaType: string
      mediaKind: 'document' | 'json' | 'text' | 'form'
    }

export interface ToolInput {
  schema: JsonSchema & { type: 'object' }
  query?: QueryPlan
  write?: WritePlan
  action?: ActionBodyPlan
  /** How to read the `members` argument of a relationship add or remove. */
  relationship?: RelationMembers
  /**
   * How to read the `meta` argument, sent as the request document's top-level `meta`, for a write
   * whose request document declares it. Absent when it declares none.
   */
  meta?: Decoder
}

const nullableString = (description: string): JsonSchema =>
  nullable({ type: 'string', description })

const idSchema = (description: string): JsonSchema => ({ type: 'string', description })

/**
 * The `filter[...]` parameters as one closed object, each member nullable. A filter that takes a
 * list is one array member, from its `filter[<key>][]` parameter, whatever other form it also
 * takes. Each filter family is a `<prefix>.` member listing `{ name, value }` entries, since a
 * strict tool schema can't take keys it doesn't name.
 */
function filterInput(
  doc: OpenApiDocument,
  params: readonly ParameterObject[],
): { schema: JsonSchema; decoder: Decoder; families: readonly string[] } | undefined {
  const properties: Record<string, JsonSchema> = {}
  const props: Record<string, PropertyDecoder> = {}
  const listKeys = new Set(params.flatMap((param) => listFilterKey(param) ?? []))
  const families: string[] = []
  let defaulted = false
  for (const param of params) {
    if (param.in !== 'query') {
      continue
    }
    if (param.name === 'filter') {
      families.push(...familyMembers(param, properties, props))
      continue
    }
    const listKey = listFilterKey(param)
    const match = /^filter\[(.+)\]$/.exec(param.name)
    const key = listKey ?? (match === null || param.name.endsWith('][]') ? undefined : match[1]!)
    if (key === undefined || (listKey === undefined && listKeys.has(key))) {
      continue
    }
    defaulted ||= deref<JsonSchema>(doc, param.schema)?.['default'] !== undefined
    const converted = toPortable(doc, param.schema ?? {}, [], 1)
    const schema = { ...converted.schema }
    if (typeof param.description === 'string' && schema['description'] === undefined) {
      schema['description'] = param.description
    } else if (typeof param.description === 'string') {
      schema['description'] = joinText(param.description, String(schema['description']))
    }
    const addNull = !allowsNull(schema)
    const property = addNull ? nullable(schema) : schema
    properties[key] = isDeprecated(param) ? markDeprecated(property) : property
    props[key] = { decoder: converted.decoder, nullMeansOmit: true }
  }
  if (Object.keys(properties).length === 0) {
    return undefined
  }
  return {
    schema: nullable(
      closedObject(
        properties,
        // The server applies a filter's default when the request sends nothing for it.
        defaulted
          ? 'Filters to apply. Leaving a filter null sends nothing for it, and leaving the whole object null sends none. A filter with a default then applies its default.'
          : 'Filters to apply. Leave a filter null to not apply it, or the whole object null for none.',
      ),
    ),
    decoder: { kind: 'object', props },
    families,
  }
}

/** The key a `filter[<key>][]` parameter carries the list of, from its `x-filter-list`. */
function listFilterKey(param: ParameterObject): string | undefined {
  const list = param['x-filter-list']
  return isObject(list) && typeof list['key'] === 'string' ? list['key'] : undefined
}

/**
 * Add a `<prefix>.` member per family the `filter` parameter's `x-filter-families` lists, and
 * return the prefixes. The suffix pattern goes into the description, since a pattern keyword isn't
 * portable.
 */
function familyMembers(
  param: ParameterObject,
  properties: Record<string, JsonSchema>,
  props: Record<string, PropertyDecoder>,
): string[] {
  const declared = param.schema?.['x-filter-families']
  const prefixes: string[] = []
  for (const family of Array.isArray(declared) ? (declared as unknown[]) : []) {
    if (
      !isObject(family) ||
      typeof family['prefix'] !== 'string' ||
      typeof family['suffixPattern'] !== 'string'
    ) {
      continue
    }
    const { prefix, suffixPattern } = family
    const value: JsonSchema =
      family['list'] === true
        ? {
            type: 'array',
            items: { type: 'string' },
            description: 'The values to match, any of them.',
          }
        : { type: 'string', description: 'The value to match.' }
    const entry = closedObject({
      name: {
        type: 'string',
        description: `The part of the key after \`${prefix}.\`, matching the regular expression \`${suffixPattern}\`.`,
      },
      value,
    })
    const example = familyExample(prefix, family['list'] === true, family['example'])
    const property = nullable({
      type: 'array',
      items: entry,
      description: [
        typeof family['description'] === 'string' ? family['description'].trim() : '',
        `Filters on keys of the form \`${prefix}.<name>\`, one entry per key${example === undefined ? '' : `, such as \`${example}\``}.`,
        'Leave null to apply none.',
      ]
        .filter((part) => part !== '')
        .join(' '),
    })
    properties[`${prefix}.`] = isDeprecated(family) ? markDeprecated(property) : property
    props[`${prefix}.`] = { decoder: { kind: 'value' }, nullMeansOmit: true }
    prefixes.push(prefix)
  }
  return prefixes
}

/**
 * A family's `x-filter-families` example, whole keys and their values, as the entries the tool's
 * `<prefix>.` member takes. A list family's string value is its comma-separated members.
 * `undefined` when the example names no key of the family.
 */
function familyExample(prefix: string, list: boolean, example: unknown): string | undefined {
  if (!isObject(example)) {
    return undefined
  }
  const entries = Object.entries(example).flatMap(([key, value]) => {
    if (!key.startsWith(`${prefix}.`) || key.length === prefix.length + 1) {
      return []
    }
    const sent = list && typeof value === 'string' ? value.split(',') : value
    return [{ name: key.slice(prefix.length + 1), value: sent }]
  })
  return entries.length === 0 ? undefined : JSON.stringify(entries)
}

/** The page parameter's size bound and default for the strategy that answers by default. */
function pageBounds(
  doc: OpenApiDocument,
  params: readonly ParameterObject[],
  kind: string,
  sizeKey: string,
): { max?: number; default?: number } {
  const param = params.find((p) => p.in === 'query' && p.name === 'page')
  let schema = deref<JsonSchema>(doc, param?.schema)
  const branches = schema?.['oneOf'] ?? schema?.['anyOf']
  if (Array.isArray(branches)) {
    schema = branches
      .map((b) => deref<JsonSchema>(doc, b as JsonSchema))
      .find((b) => isObject(b?.['x-paginator']) && b['x-paginator']['strategy'] === kind)
  }
  const size = isObject(schema?.['properties']) ? schema['properties'][sizeKey] : undefined
  if (!isObject(size)) {
    return {}
  }
  const out: { max?: number; default?: number } = {}
  if (typeof size['maximum'] === 'number') out.max = size['maximum']
  if (typeof size['default'] === 'number') out.default = size['default']
  return out
}

/**
 * The item schema of a `sort` argument: the enum of fixed keys, and per sort family a string
 * branch whose description gives the prefix and the suffix pattern, since a pattern keyword isn't
 * portable. The keys the API marks deprecated, in both directions, get an enum branch of their
 * own, and a deprecated family's description says so. A key the API describes in
 * `x-sort-descriptions` is listed in its branch's description, and a described family's branch
 * adds its description. `undefined` when the parameter offers neither.
 */
function sortItems(doc: OpenApiDocument, schema: JsonSchema | undefined): JsonSchema | undefined {
  const items = deref<JsonSchema>(doc, schema?.['items'] as JsonSchema | undefined)
  const branches = Array.isArray(items?.['anyOf'])
    ? (items['anyOf'] as JsonSchema[]).map((branch) => deref<JsonSchema>(doc, branch))
    : [items]
  const tokens = branches.flatMap((branch) =>
    Array.isArray(branch?.['enum'])
      ? (branch['enum'] as unknown[]).filter((v): v is string => typeof v === 'string')
      : [],
  )
  const listed = schema?.['x-deprecated-sorts']
  const deprecatedKeys = new Set(
    (Array.isArray(listed) ? listed : []).filter((key): key is string => typeof key === 'string'),
  )
  const isDeprecatedToken = (token: string): boolean =>
    deprecatedKeys.has(token.startsWith('-') ? token.slice(1) : token)
  const current = tokens.filter((token) => !isDeprecatedToken(token))
  const deprecated = tokens.filter(isDeprecatedToken)
  const described = isObject(schema?.['x-sort-descriptions']) ? schema['x-sort-descriptions'] : {}
  const enumBranch = (keys: string[]): JsonSchema => {
    const lines = keys.flatMap((key) => {
      const text = key.startsWith('-') ? undefined : described[key]
      return typeof text === 'string' && text.trim() !== '' ? [`- \`${key}\`: ${text.trim()}`] : []
    })
    return lines.length === 0
      ? { type: 'string', enum: keys }
      : {
          type: 'string',
          enum: keys,
          description: `What each sort orders by, in either direction:\n${lines.join('\n')}`,
        }
  }
  const out: JsonSchema[] = current.length > 0 ? [enumBranch(current)] : []
  if (deprecated.length > 0) {
    out.push(markDeprecated(enumBranch(deprecated)))
  }
  const families = schema?.['x-sort-families']
  for (const family of Array.isArray(families) ? (families as JsonSchema[]) : []) {
    const { prefix, suffixPattern } = family
    if (typeof prefix === 'string' && typeof suffixPattern === 'string') {
      const about =
        typeof family['description'] === 'string' && family['description'].trim() !== ''
          ? ` ${family['description'].trim()}`
          : ''
      const branch: JsonSchema = {
        type: 'string',
        description: `\`${prefix}.\` followed by a name matching the regular expression \`${suffixPattern}\`, optionally with a leading \`-\`.${about}`,
      }
      out.push(isDeprecated(family) ? markDeprecated(branch) : branch)
    }
  }
  return out.length > 1 ? { anyOf: out } : out[0]
}

/** A read tool's query arguments, read from the operation's own parameters. */
function queryInput(
  ctx: InputContext,
  paginator: PaginatorDescriptor | undefined,
  collection: boolean,
): { properties: Record<string, JsonSchema>; plan: QueryPlan } {
  const { doc, params, defaultPageSize, includeDepth } = ctx
  const properties: Record<string, JsonSchema> = {}
  const plan: QueryPlan = { sort: false, include: false, fields: [], paginated: false }

  if (collection) {
    const filter = filterInput(doc, params)
    if (filter !== undefined) {
      properties['filter'] = filter.schema
      plan.filter = filter.decoder
      if (filter.families.length > 0) {
        plan.filterFamilies = filter.families
      }
    }
    const sort = params.find((p) => p.in === 'query' && p.name === 'sort')
    const items = sortItems(doc, deref<JsonSchema>(doc, sort?.schema))
    if (items !== undefined) {
      properties['sort'] = nullable({
        type: 'array',
        items,
        description:
          'Fields to sort by, in order. A leading `-` sorts that field descending. Leave null for the default order.',
      })
      plan.sort = true
    }
  }

  const includable = params.some((p) => p.in === 'query' && p.name === 'include')
  const paths = includable ? capIncludePaths(includePaths(doc, ctx.operation), includeDepth) : []
  if (paths.length > 0) {
    properties['include'] = nullable({
      type: 'array',
      items: { type: 'string', enum: paths },
      description: includeDescription(includeDepth),
    })
    plan.include = true
    plan.includePaths = paths
  }

  const fieldTypes = params
    .map((p) => (p.in === 'query' ? /^fields\[(.+)\]$/.exec(p.name)?.[1] : undefined))
    .filter((t): t is string => t !== undefined)
  if (fieldTypes.length > 0) {
    const members: Record<string, JsonSchema> = {}
    for (const type of fieldTypes) {
      const fieldsets = ctx.descriptor[type]?.nestedFieldsets
      members[type] = nullable({
        type: 'array',
        items: { type: 'string' },
        ...(fieldsets === undefined
          ? {}
          : {
              description: nestedFieldsetDescription(
                fieldsets,
                ctx.descriptor[type]?.nestedFieldsetPaths,
                unionSites(doc, type, fieldsets, ctx.descriptor[type]?.nestedFieldsetPaths),
              ),
            }),
      })
    }
    properties['fields'] = nullable(closedObject(members, FIELDS_DESCRIPTION))
    plan.fields = fieldTypes
  }

  if (collection && paginator !== undefined) {
    const resolved = resolvePaginator(paginator)
    if (resolved.kind !== 'none') {
      plan.paginated = true
      const sizeKey = resolved.keys.size ?? resolved.keys.limit
      if (sizeKey !== undefined) {
        const bounds = pageBounds(doc, params, resolved.kind, sizeKey)
        const fallback = Math.min(defaultPageSize, bounds.max ?? defaultPageSize)
        plan.sizeKey = sizeKey
        plan.defaultPageSize = fallback
        if (bounds.max !== undefined) plan.maxPageSize = bounds.max
        const range = bounds.max === undefined ? 'at least 1' : `1 to ${bounds.max}`
        properties['pageSize'] = nullable({
          type: 'integer',
          description: `How many results a page holds, ${range}. Leave null for ${fallback}.`,
        })
      }
      properties['pageLink'] = nullableString(PAGE_LINK_DESCRIPTION)
    }
  }

  return { properties, plan }
}

/** The `data` member's schema of a write request body. */
function requestData(doc: OpenApiDocument, schema: unknown): JsonSchema | undefined {
  const body = deref<JsonSchema>(doc, requestDocument(doc, schema).body as JsonSchema)
  const data = isObject(body?.['properties']) ? body['properties']['data'] : undefined
  return deref<JsonSchema>(doc, data as JsonSchema)
}

/**
 * A write's request document, read through the narrowing of its top-level `meta` a document
 * marked `x-request-meta` carries: the shared document it narrows, or none for a meta-only one,
 * and the `meta` it declares, with whether the document requires it.
 */
function requestDocument(
  doc: OpenApiDocument,
  schema: unknown,
): { body: unknown; meta?: unknown; metaRequired: boolean } {
  const resolved = deref<JsonSchema>(doc, schema as JsonSchema)
  if (resolved?.['x-request-meta'] !== true) {
    return { body: schema, metaRequired: false }
  }
  const allOf = Array.isArray(resolved['allOf']) ? (resolved['allOf'] as JsonSchema[]) : undefined
  const narrowing = allOf === undefined ? resolved : deref<JsonSchema>(doc, allOf[1])
  const props = isObject(narrowing?.['properties']) ? narrowing['properties'] : {}
  const required = Array.isArray(narrowing?.['required']) ? (narrowing['required'] as string[]) : []
  return {
    body: allOf?.[0],
    meta: props['meta'],
    metaRequired: required.includes('meta'),
  }
}

/** The description of a write's `meta` argument. */
const META_DESCRIPTION =
  "The request's top-level `meta`, carrying the members this operation declares for it."

/** The description of a write's `resourceMeta` argument. */
const RESOURCE_META_DESCRIPTION =
  "The resource object's own `meta`, carrying the members its type declares for this write."

/** An argument's description, followed by what its converted schema says, such as how to send it. */
const describe = (description: string, converted: { schema: JsonSchema }): string =>
  typeof converted.schema['description'] === 'string'
    ? `${description} ${converted.schema['description']}`
    : description

/**
 * Add the `meta` argument of a write whose request document declares it to `properties`, required
 * when the document requires it. Throws when the write already takes an argument called `meta`.
 */
function withRequestMeta(
  doc: OpenApiDocument,
  schema: unknown,
  properties: Record<string, JsonSchema>,
  required: string[],
  label: string,
): Decoder | undefined {
  const { meta, metaRequired } = requestDocument(doc, schema)
  if (meta === undefined) {
    return undefined
  }
  if ('meta' in properties) {
    throw new Error(
      `${label} declares its request meta and also takes an argument called meta, which a tool can't tell apart`,
    )
  }
  const converted = toPortable(doc, meta, [], 1)
  properties['meta'] = { ...converted.schema, description: describe(META_DESCRIPTION, converted) }
  if (metaRequired) {
    required.push('meta')
  }
  return converted.decoder
}

/**
 * A write's relationship object: the shared one it references, and what the write narrows its
 * `data` to. A write narrowing the shared shape, with a to-many's item bounds or a required
 * to-one's refusal of `null`, puts the reference first in an `allOf` and the narrowing after it.
 */
function writeRelationship(
  doc: OpenApiDocument,
  raw: unknown,
): { relationship: JsonSchema | undefined; data: JsonSchema[] } {
  const node = deref<JsonSchema>(doc, raw as JsonSchema)
  const parts = Array.isArray(node?.['allOf']) ? (node['allOf'] as JsonSchema[]) : undefined
  if (parts === undefined) {
    return { relationship: node, data: [] }
  }
  const data = parts.slice(1).flatMap((part) => {
    const props = deref<JsonSchema>(doc, part)?.['properties']
    const narrowed = isObject(props)
      ? deref<JsonSchema>(doc, props['data'] as JsonSchema)
      : undefined
    return narrowed === undefined ? [] : [narrowed]
  })
  return { relationship: deref<JsonSchema>(doc, parts[0]), data }
}

/** What `clear` says of the relations an update can clear but has no argument to set. */
function clearOnlyNote(names: readonly string[]): string {
  if (names.length === 0) {
    return ''
  }
  const quoted = names.map((name) => `\`${name}\``)
  const list =
    quoted.length < 3
      ? quoted.join(' and ')
      : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`
  return names.length === 1
    ? ` The ${list} relationship has no argument of its own: an update can clear it here, and can't point it at another resource.`
    : ` The ${list} relationships have no arguments of their own: an update can clear them here, and can't point them at another resource.`
}

/** Whether a write narrows a relationship's linkage to `null` alone. */
const isNullOnly = (narrowed: JsonSchema): boolean => {
  const type = narrowed['type']
  return type === 'null' || (Array.isArray(type) && type.length === 1 && type[0] === 'null')
}

/**
 * The writable `meta.pivot` a write request's relationship takes on each member: the pivot node of
 * its linkage identifiers' `allOf`, or `undefined` when its members carry none.
 */
function writePivotSchema(doc: OpenApiDocument, relationship: unknown): JsonSchema | undefined {
  const rel = deref<JsonSchema>(doc, relationship as JsonSchema)
  const data = deref<JsonSchema>(
    doc,
    (isObject(rel?.['properties']) ? rel['properties']['data'] : undefined) as JsonSchema,
  )
  const items = deref<JsonSchema>(doc, data?.['items'] as JsonSchema)
  const parts = Array.isArray(items?.['allOf']) ? (items['allOf'] as JsonSchema[]) : []
  for (const part of parts) {
    const props = deref<JsonSchema>(doc, part)?.['properties']
    const meta = deref<JsonSchema>(doc, (isObject(props) ? props['meta'] : undefined) as JsonSchema)
    const pivot = isObject(meta?.['properties']) ? meta['properties']['pivot'] : undefined
    if (pivot !== undefined) {
      return pivot as JsonSchema
    }
  }
  return undefined
}

const PIVOT_STORED = 'The values stored on this membership, sent as its `meta.pivot`.'

/**
 * What a member's `pivot` says of leaving it null. Where the write pivot requires a field, the
 * API refuses a new member sent without it and keeps the stored values of a member already there.
 */
function pivotDescription(
  write: 'create' | 'update' | 'add' | 'action',
  required: boolean,
): string {
  if (!required || write === 'action') {
    return `${PIVOT_STORED} Leave null to send none.`
  }
  return write === 'create'
    ? `${PIVOT_STORED} Every member needs it, since the API refuses a new member without its required values.`
    : `${PIVOT_STORED} A member not already in the relationship needs it, since the API refuses a new member without its required values. Leave null to keep the stored values of a member already there.`
}

/**
 * The `pivot` a write's relationship takes on each member, as the member's portable schema and
 * its decoder. A write pivot with no writable field takes nothing, so the member has no `pivot`.
 */
function writePivot(
  doc: OpenApiDocument,
  relationship: unknown,
  write: 'create' | 'update' | 'add' | 'action',
): { schema: JsonSchema; decoder: Decoder } | undefined {
  const node = writePivotSchema(doc, relationship)
  const resolved = node === undefined ? undefined : deref<JsonSchema>(doc, node)
  if (node === undefined || (resolved !== undefined && isClosedEmpty(resolved))) {
    return undefined
  }
  const required = Array.isArray(resolved?.['required']) && resolved['required'].length > 0
  const { schema, decoder } = toPortable(doc, node, [], 2)
  return {
    schema: nullable({ ...schema, description: pivotDescription(write, required) }),
    decoder,
  }
}

/**
 * One member of a relation in a write: its id, `{ id, pivot }` when the write takes a pivot, or
 * `{ type, id }` with any `pivot` for a polymorphic relation.
 */
function memberSchema(relation: RelationDescriptor, pivot?: JsonSchema): JsonSchema {
  const pivotMember = pivot === undefined ? {} : { pivot }
  if (isPolymorphic(relation)) {
    return closedObject({
      type: { type: 'string', enum: [...relation.types] },
      id: { type: 'string' },
      ...pivotMember,
    })
  }
  return pivot === undefined
    ? { type: 'string' }
    : closedObject({ id: { type: 'string' }, ...pivotMember })
}

/** How the handler reads the members {@link memberSchema} describes. */
function memberPlan(relation: RelationDescriptor, pivot?: Decoder): RelationMembers {
  return {
    types: relation.types,
    ...(isPolymorphic(relation) ? { polymorphic: true } : {}),
    ...(pivot === undefined ? {} : { pivot }),
  }
}

/** What the catalogue knows of a relation that its update argument's description says. */
export interface RelationWriteNotes {
  /** Whether the relation's related or relationship read takes a `page` parameter. */
  paged: boolean
  /** The relation's add tool, as the catalogue names it, when it has one. */
  add?: string
  /** The relation's remove tool, as the catalogue names it, when it has one. */
  remove?: string
}

/** What an update's to-many argument says after naming its members: how the list is applied. */
function replacementNote(notes: RelationWriteNotes | undefined): string {
  const replaces =
    ' The list replaces every member, so a member left out is removed. Leave null to keep the members as they are.'
  const paged = notes?.paged === true ? ' A read may show only the first page of the members.' : ''
  let tools = ''
  if (notes?.add !== undefined && notes.remove !== undefined) {
    tools = ` To change some of the members, use the \`${notes.add}\` and \`${notes.remove}\` tools.`
  } else if (notes?.add !== undefined) {
    tools = ` To add members and keep the others, use the \`${notes.add}\` tool.`
  } else if (notes?.remove !== undefined) {
    tools = ` To remove some of the members, use the \`${notes.remove}\` tool.`
  }
  return `${replaces}${paged}${tools}`
}

/**
 * A relation's write argument: an id, ids, `{ id, pivot }` members for a relation writing a pivot,
 * or `{ type, id }` objects for a polymorphic one. Its description says how the argument is read,
 * then what the API's author wrote of the relation at this write, when they wrote anything.
 */
function relationArgument(
  name: string,
  relation: RelationDescriptor,
  allowNull: boolean,
  options: {
    pivot?: JsonSchema
    /** Set for an update, whose to-many list replaces the members. */
    update?: { notes: RelationWriteNotes | undefined }
    /** The description the document writes beside the relation at this write. */
    authored?: string
  } = {},
): JsonSchema {
  const { pivot, authored } = options
  const polymorphic = isPolymorphic(relation)
  const one = memberSchema(relation, pivot)
  const target = polymorphic ? relation.types.join(' or ') : relation.types[0]
  const described = (sentence: string): string =>
    authored === undefined || authored.trim() === '' ? sentence : `${sentence} ${authored.trim()}`
  if (relation.cardinality === 'many') {
    const members = polymorphic
      ? `The ${name} relationship: every related resource, as its type (${target}) and id${pivot === undefined ? '' : ', with any values stored on its membership'}.`
      : pivot === undefined
        ? `The ${name} relationship: the ids of the related \`${target}\` resources.`
        : `The ${name} relationship: every related \`${target}\` resource, as its id with any values stored on its membership.`
    return {
      type: 'array',
      items: one,
      description: described(
        options.update === undefined
          ? members
          : `${members}${replacementNote(options.update.notes)}`,
      ),
    }
  }
  const schema: JsonSchema = {
    ...one,
    description: described(
      polymorphic
        ? `The ${name} relationship: the related resource's type (${target}) and id.`
        : `The ${name} relationship: the id of the related \`${target}\` resource.`,
    ),
  }
  return allowNull ? nullable(schema) : schema
}

/**
 * A flat write input from a JSON:API write request body: the attributes and relationships as
 * one object, the API's required members required, the rest nullable.
 */
function writeInput(
  doc: OpenApiDocument,
  descriptor: ApiDescriptor,
  type: string,
  bodySchema: unknown,
  mode: 'create' | 'update' | 'action',
  relationNotes?: ReadonlyMap<string, RelationWriteNotes>,
): {
  properties: Record<string, JsonSchema>
  required: string[]
  plan: WritePlan
  /** The to-ones an update may clear but never point at another resource, each in `clearable`. */
  clearOnly: string[]
} {
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  const fields: Record<string, WriteField> = {}
  const clearable: string[] = []
  const clearOnly: string[] = []
  const data = requestData(doc, bodySchema)
  const dataProps = isObject(data?.['properties']) ? data['properties'] : {}

  const attributes = deref<JsonSchema>(doc, dataProps['attributes'] as JsonSchema)
  const converted = attributes === undefined ? undefined : toPortable(doc, attributes, [], 0)
  if (converted !== undefined && converted.decoder.kind === 'object') {
    const attrRequired = new Set(
      Array.isArray(attributes!['required']) ? (attributes!['required'] as string[]) : [],
    )
    const attrProps = converted.schema['properties'] as Record<string, JsonSchema>
    for (const [name, prop] of Object.entries(converted.decoder.props)) {
      const schema = attrProps[name]!
      // The converted object already made every optional member nullable.
      properties[name] = schema
      const isRequired = mode !== 'update' && attrRequired.has(name)
      // At the top level null means "not given", except for a required member the API lets be null.
      fields[name] = { property: { decoder: prop.decoder, nullMeansOmit: !isRequired } }
      if (isRequired) {
        required.push(name)
      }
      if (!prop.nullMeansOmit && allowsNull(schema)) {
        clearable.push(name)
      }
    }
  }

  const relationships = deref<JsonSchema>(doc, dataProps['relationships'] as JsonSchema)
  const relProps = isObject(relationships?.['properties']) ? relationships['properties'] : {}
  const relRequired = new Set(
    Array.isArray(relationships?.['required']) ? (relationships['required'] as string[]) : [],
  )
  for (const [name, raw] of Object.entries(relProps)) {
    const relation = descriptor[type]?.relations[name]
    if (relation === undefined || name in properties) {
      continue
    }
    const { relationship: relSchema, data: narrowings } = writeRelationship(doc, raw)
    const linkage = isObject(relSchema?.['properties'])
      ? relSchema['properties']['data']
      : undefined
    // A narrowing typing the linkage refuses whatever type it leaves out, `null` included.
    const linkageAllowsNull =
      relation.cardinality === 'one' &&
      JSON.stringify(deref(doc, linkage) ?? {}).includes('"null"') &&
      narrowings.every((narrowed) => narrowed['type'] === undefined || allowsNull(narrowed))
    if (relation.cardinality === 'one' && narrowings.some(isNullOnly)) {
      // It takes no value but null, so it has no argument of its own: an update names it in `clear`.
      if (mode === 'update') {
        clearable.push(name)
        clearOnly.push(name)
      }
      continue
    }
    const isRequired = mode !== 'update' && relRequired.has(name)
    const pivot = relation.cardinality === 'many' ? writePivot(doc, relSchema, mode) : undefined
    // Only the description at this write counts: the shared component's describes reads.
    const authored = isObject(raw) ? raw['description'] : undefined
    const argument = relationArgument(name, relation, linkageAllowsNull, {
      ...(pivot === undefined ? {} : { pivot: pivot.schema }),
      ...(mode === 'update' ? { update: { notes: relationNotes?.get(`${type}.${name}`) } } : {}),
      ...(typeof authored === 'string' ? { authored } : {}),
    })
    const schema = isRequired || allowsNull(argument) ? argument : nullable(argument)
    properties[name] = isDeprecated(raw) ? markDeprecated(schema) : schema
    fields[name] = {
      relation: { cardinality: relation.cardinality, ...memberPlan(relation, pivot?.decoder) },
      property: { decoder: { kind: 'value' }, nullMeansOmit: !isRequired },
    }
    if (isRequired) {
      required.push(name)
    }
    if (linkageAllowsNull) {
      clearable.push(name)
    }
  }

  let resourceMeta: Decoder | undefined
  const metaNode = deref<JsonSchema>(doc, dataProps['meta'] as JsonSchema)
  if (metaNode?.['x-resource-meta'] === true && !isClosedEmpty(metaNode)) {
    if ('resourceMeta' in properties) {
      throw new Error(
        `"${type}" declares its resource meta and also has a field called resourceMeta, which a tool can't tell apart`,
      )
    }
    const portable = toPortable(doc, metaNode, [], 1)
    const argument = {
      ...portable.schema,
      description: describe(RESOURCE_META_DESCRIPTION, portable),
    }
    // A write whose resource meta has a required member requires `data.meta`.
    if (Array.isArray(data?.['required']) && data['required'].includes('meta')) {
      properties['resourceMeta'] = argument
      required.push('resourceMeta')
    } else {
      properties['resourceMeta'] = nullable(argument)
    }
    resourceMeta = portable.decoder
  }

  let clientId: WritePlan['clientId'] = 'none'
  if (mode === 'create') {
    const idProp = dataProps['id']
    const dataRequired = Array.isArray(data?.['required']) ? (data['required'] as string[]) : []
    if (idProp !== undefined && idProp !== false) {
      clientId = dataRequired.includes('id') ? 'required' : 'optional'
    }
  }

  return {
    properties,
    required,
    plan: {
      fields,
      clientId,
      clearable: mode === 'update' ? clearable : [],
      ...(resourceMeta === undefined ? {} : { resourceMeta }),
    },
    clearOnly,
  }
}

/** Whether an object schema takes no member at all: no properties, and closed. */
const isClosedEmpty = (schema: JsonSchema): boolean =>
  (!isObject(schema['properties']) || Object.keys(schema['properties']).length === 0) &&
  schema['additionalProperties'] === false

/** Close a root object: every property required, the optional ones already nullable. */
function root(
  properties: Record<string, JsonSchema>,
  required: readonly string[],
): JsonSchema & { type: 'object' } {
  const out: Record<string, JsonSchema> = {}
  for (const [name, schema] of Object.entries(properties)) {
    out[name] = required.includes(name) || allowsNull(schema) ? schema : nullable(schema)
  }
  return closedObject(out) as JsonSchema & { type: 'object' }
}

export interface InputContext {
  doc: OpenApiDocument
  descriptor: ApiDescriptor
  params: readonly ParameterObject[]
  operation: OperationObject
  defaultPageSize: number
  /** How many relationships deep `include` may reach; null for every declared path. */
  includeDepth: number | null
  /** What an update's relation arguments say of their relations, keyed `<type>.<relation>`. */
  relationNotes?: ReadonlyMap<string, RelationWriteNotes>
}

/** A list or to-many related read. */
export function collectionInput(
  ctx: InputContext,
  paginator: PaginatorDescriptor | undefined,
  parent: { type: string; relation: string } | undefined,
  countable: CountableDescriptor | undefined,
): ToolInput {
  const { properties, plan } = queryInput(ctx, paginator, true)
  if (countable !== undefined && countable.tokens.includes(SELF_COUNT)) {
    properties['withCount'] = nullable({ type: 'boolean', description: WITH_COUNT_DESCRIPTION })
    plan.countProfile = countable.profile
  }
  const props: Record<string, JsonSchema> = {}
  const required: string[] = []
  if (parent !== undefined) {
    props['id'] = idSchema(
      `The id of the \`${parent.type}\` resource whose ${parent.relation} to list.`,
    )
    required.push('id')
  }
  return { schema: root({ ...props, ...properties }, required), query: plan }
}

/**
 * A get or to-one related read, taking the resource's id described as `description`. A
 * singleton's read takes no id, so it passes `undefined`.
 */
export function singleInput(ctx: InputContext, description: string | undefined): ToolInput {
  const { properties, plan } = queryInput(ctx, undefined, false)
  if (description === undefined) {
    return { schema: root(properties, []), query: plan }
  }
  return { schema: root({ id: idSchema(description), ...properties }, ['id']), query: plan }
}

/** A create, from the type's create request body. */
export function createInput(ctx: InputContext, type: string): ToolInput {
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const schema = body?.content?.['application/vnd.api+json']?.schema
  const write = writeInput(ctx.doc, ctx.descriptor, type, schema, 'create')
  const properties: Record<string, JsonSchema> = {}
  const required = [...write.required]
  if (write.plan.clientId !== 'none') {
    properties['id'] = idSchema(`The id to give the new \`${type}\` resource.`)
    if (write.plan.clientId === 'required') {
      required.push('id')
    }
  }
  const all = { ...properties, ...write.properties }
  const meta = withRequestMeta(ctx.doc, schema, all, required, `The create of "${type}"`)
  return {
    schema: root(all, required),
    write: write.plan,
    ...(meta === undefined ? {} : { meta }),
  }
}

/**
 * An update, from the type's update request body. A singleton's update takes no id: the tool
 * reads the resource first and sends the id the server answers with.
 */
export function updateInput(ctx: InputContext, type: string): ToolInput {
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const schema = body?.content?.['application/vnd.api+json']?.schema
  const write = writeInput(ctx.doc, ctx.descriptor, type, schema, 'update', ctx.relationNotes)
  const singleton = ctx.descriptor[type]?.singleton === true
  const properties: Record<string, JsonSchema> = singleton
    ? {}
    : { id: idSchema(`The id of the \`${type}\` resource to update.`) }
  const clearable = 'clear' in write.properties ? [] : write.plan.clearable
  const extra: Record<string, JsonSchema> = {}
  if (clearable.length > 0) {
    extra['clear'] = nullable({
      type: 'array',
      items: { type: 'string', enum: [...clearable] },
      description: `Fields to set to null. Every other argument left null keeps its current value.${clearOnlyNote(write.clearOnly)}`,
    })
  }
  const all = { ...properties, ...write.properties, ...extra }
  const required = singleton ? [] : ['id']
  const meta = withRequestMeta(ctx.doc, schema, all, required, `The update of "${type}"`)
  return {
    schema: root(all, required),
    write: { ...write.plan, clearable },
    ...(meta === undefined ? {} : { meta }),
  }
}

/** Whether a type's update request takes a relation, so the update tool can write it. */
export function updateTakesRelation(
  doc: OpenApiDocument,
  update: OperationObject | undefined,
  relation: string,
): boolean {
  const body = deref<RequestBodyObject>(doc, update?.requestBody)
  const data = requestData(doc, body?.content?.['application/vnd.api+json']?.schema)
  const dataProps = isObject(data?.['properties']) ? data['properties'] : {}
  const relationships = deref<JsonSchema>(doc, dataProps['relationships'] as JsonSchema)
  return isObject(relationships?.['properties']) && relation in relationships['properties']
}

/**
 * A relationship add or remove: the parent's id, which a singleton leaves out, the members, and
 * the `meta` its request document declares. An add's members carry the pivot the relation writes.
 * A remove's never do, since it only names the members to drop.
 */
export function relationshipInput(
  ctx: InputContext,
  type: string,
  name: string,
  relation: RelationDescriptor,
  verb: 'add' | 'remove',
): ToolInput {
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const schema = body?.content?.['application/vnd.api+json']?.schema
  const pivot =
    verb === 'add' ? writePivot(ctx.doc, requestDocument(ctx.doc, schema).body, 'add') : undefined
  const polymorphic = isPolymorphic(relation)
  const target = polymorphic ? relation.types.join(' or ') : relation.types[0]
  const direction = verb === 'add' ? 'add to' : 'remove from'
  const stored = pivot === undefined ? '' : ' with the values to store on its membership'
  const shape = polymorphic
    ? `The resources to ${direction} the ${name} relationship, each as its type (${target}) and id${stored}.`
    : pivot === undefined
      ? `The \`${target}\` resources to ${direction} the ${name} relationship, as their ids.`
      : `The \`${target}\` resources to ${direction} the ${name} relationship, each as its id${stored}.`
  const upserts =
    pivot === undefined ? '' : ' A member already in the relationship has those values updated.'
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  if (ctx.descriptor[type]?.singleton !== true) {
    properties['id'] = idSchema(`The id of the \`${type}\` resource whose ${name} to ${direction}.`)
    required.push('id')
  }
  properties['members'] = {
    type: 'array',
    items: memberSchema(relation, pivot?.schema),
    description: `${shape}${upserts}`,
  }
  required.push('members')
  const label = `The ${verb} on the ${name} relationship of "${type}"`
  const meta = withRequestMeta(ctx.doc, schema, properties, required, label)
  return {
    schema: root(properties, required),
    relationship: memberPlan(relation, pivot?.decoder),
    ...(meta === undefined ? {} : { meta }),
  }
}

/** A delete, with the `meta` its request document declares, if it declares any. */
export function deleteInput(ctx: InputContext, type: string): ToolInput {
  const properties = { id: idSchema(`The id of the \`${type}\` resource to delete.`) }
  const required = ['id']
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const schema = body?.content?.['application/vnd.api+json']?.schema
  const meta = withRequestMeta(ctx.doc, schema, properties, required, `The delete of "${type}"`)
  return { schema: root(properties, required), ...(meta === undefined ? {} : { meta }) }
}

/** The request media type a model can send to an action, in order of preference. */
function pickBody(
  ctx: InputContext,
):
  | { mediaType: string; schema: unknown; kind: 'document' | 'json' | 'text' | 'form' }
  | 'none'
  | undefined {
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const content = Object.entries(body?.content ?? {})
  if (content.length === 0) {
    return 'none'
  }
  const find = (test: (mediaType: string) => boolean) =>
    content.find(([mediaType]) => test(mediaType.toLowerCase()))
  const document = find((m) => m === 'application/vnd.api+json')
  if (document !== undefined) {
    return { mediaType: document[0], schema: document[1].schema, kind: 'document' }
  }
  const json = find((m) => m === 'application/json' || m.endsWith('+json'))
  if (json !== undefined) {
    return { mediaType: json[0], schema: json[1].schema, kind: 'json' }
  }
  const text = find((m) => m.startsWith('text/'))
  if (text !== undefined) {
    return { mediaType: text[0], schema: { type: 'string' }, kind: 'text' }
  }
  const form = content.find(([mediaType, media]) => {
    const m = mediaType.toLowerCase()
    const schema = deref<JsonSchema>(ctx.doc, media.schema)
    return (
      (m === 'application/x-www-form-urlencoded' || m.startsWith('multipart/')) &&
      isObject(schema?.['properties']) &&
      Object.keys(schema['properties']).length > 0
    )
  })
  if (form !== undefined) {
    return { mediaType: form[0], schema: form[1].schema, kind: 'form' }
  }
  return undefined
}

/**
 * A custom action's input: the resource id at resource scope, except on a singleton, then the
 * body. A JSON:API body
 * whose type the descriptor knows is flat, like a create; any other body is one `body` argument.
 * A collection action that takes filters also takes `filter`, as a list tool does, and an action
 * answering with a resource document takes the `include` and `fields` a read of it takes.
 * `undefined` when every media type the action takes is one a model can't send, such as binary.
 */
export function actionInput(
  ctx: InputContext,
  type: string,
  name: string,
  action: ActionDescriptor,
): ToolInput | undefined {
  const input = actionBodyInput(ctx, type, name, action)
  if (input === undefined) {
    return undefined
  }
  const filter = action.scope === 'collection' ? filterInput(ctx.doc, ctx.params) : undefined
  const shape = queryInput(ctx, undefined, false)
  const properties = input.schema['properties'] as Record<string, JsonSchema>
  const extra: Record<string, JsonSchema> = {}
  if (filter !== undefined) {
    if ('filter' in properties) {
      throw new Error(
        `the ${name} action of "${type}" takes filters and a body member named filter, which a tool can't tell apart`,
      )
    }
    extra['filter'] = filter.schema
  }
  // A body member of the same name keeps the argument, so the tool leaves that option out.
  const include = shape.properties['include'] !== undefined && !('include' in properties)
  const fields = shape.properties['fields'] !== undefined && !('fields' in properties)
  if (include) {
    extra['include'] = shape.properties['include']!
  }
  if (fields) {
    extra['fields'] = shape.properties['fields']!
  }
  if (Object.keys(extra).length === 0) {
    return input
  }
  return {
    ...input,
    schema: closedObject({ ...properties, ...extra }) as ToolInput['schema'],
    query: {
      ...(filter === undefined ? {} : { filter: filter.decoder }),
      ...(filter !== undefined && filter.families.length > 0
        ? { filterFamilies: filter.families }
        : {}),
      sort: false,
      include,
      ...(include && shape.plan.includePaths !== undefined
        ? { includePaths: shape.plan.includePaths }
        : {}),
      fields: fields ? shape.plan.fields : [],
      paginated: false,
    },
  }
}

function actionBodyInput(
  ctx: InputContext,
  type: string,
  name: string,
  action: ActionDescriptor,
): ToolInput | undefined {
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  if (action.scope === 'resource' && ctx.descriptor[type]?.singleton !== true) {
    properties['id'] = idSchema(`The id of the \`${type}\` resource to run ${name} on.`)
    required.push('id')
  }
  const picked = pickBody(ctx)
  if (picked === undefined) {
    return undefined
  }
  if (picked === 'none') {
    return { schema: root(properties, required), action: { kind: 'none' } }
  }
  const body = deref<RequestBodyObject>(ctx.doc, ctx.operation.requestBody)
  const bodyRequired = body?.required === true
  const label = `The ${name} action of "${type}"`
  // A meta-only request document takes no body, only the meta the action declares.
  if (picked.kind === 'document' && action.requestMeta !== undefined && action.input === 'none') {
    const meta = withRequestMeta(ctx.doc, picked.schema, properties, required, label)
    return {
      schema: root(properties, required),
      action: { kind: 'none' },
      ...(meta === undefined ? {} : { meta }),
    }
  }
  if (picked.kind === 'document' && action.inputType !== undefined) {
    const write = writeInput(ctx.doc, ctx.descriptor, action.inputType, picked.schema, 'action')
    for (const [key, schema] of Object.entries(write.properties)) {
      if (!(key in properties)) {
        properties[key] = schema
      }
    }
    const all = [...required, ...write.required.filter((r) => r !== 'id')]
    const meta = withRequestMeta(ctx.doc, picked.schema, properties, all, label)
    return {
      schema: root(properties, all),
      action: { kind: 'flat', write: write.plan },
      ...(meta === undefined ? {} : { meta }),
    }
  }

  const converted = toPortable(ctx.doc, picked.schema ?? {}, [], 1)
  const description =
    typeof body?.description === 'string'
      ? body.description
      : `The request body, as ${picked.mediaType}.`
  properties['body'] = {
    ...converted.schema,
    description:
      converted.schema['description'] === undefined
        ? description
        : `${description} ${String(converted.schema['description'])}`,
  }
  if (bodyRequired) {
    required.push('body')
  }
  return {
    schema: root(properties, required),
    action: {
      kind: 'body',
      decoder: converted.decoder,
      required: bodyRequired,
      mediaType: picked.mediaType,
      mediaKind: picked.kind,
    },
  }
}
