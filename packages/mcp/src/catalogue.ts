import type { ActionDescriptor, ApiDescriptor, PaginatorDescriptor } from '@haddowg/json-api-client'
import {
  actionInput,
  collectionInput,
  createInput,
  deleteInput,
  type InputContext,
  relationshipInput,
  type RelationWriteNotes,
  singleInput,
  updateInput,
  updateTakesRelation,
  type ToolInput,
} from './inputs'
import { MCP_EXTENSION, type McpToolOverrides, readMcpExtension } from './extension'
import {
  checkToolNames,
  parseLinkageOperationId,
  parseOperationId,
  parseRelationshipWriteId,
  type ParsedOperationId,
  toolName,
} from './names'
import {
  HTTP_METHODS,
  isObject,
  type JsonSchema,
  type OpenApiDocument,
  operationParameters,
  type OperationObject,
  type ParameterObject,
} from './openapi'
import {
  collectionOutput,
  declaredMetaSentence,
  deletedOutput,
  LOOSE_OUTPUT,
  locationOutput,
  metaOutput,
  orLocation,
  orAccepted,
  orMetaOutput,
  type OutputContext,
  capIncludePaths,
  includePaths,
  linkageOutput,
  relationshipWriteOutput,
  resourceLinkNames,
  resourceOutput,
  withoutAccepted,
  resourceSchemas,
} from './outputs'
import { type ActionSafety, readActionSafety } from './safety'
import { descriptorScopes } from './scopes'
import type { McpOperation, McpTool, McpToolAnnotations, SkippedOperation } from './types'

/** How the handler shapes a call's result. */
export type ResultShape =
  | 'collection'
  | 'resource'
  | 'item'
  | 'deleted'
  | 'meta'
  | 'location'
  | 'none'
  | 'raw'
  | 'loose'

/** One tool and everything its handler needs. */
export interface CatalogueEntry {
  op: McpOperation
  tool: McpTool
  input: ToolInput
  result: ResultShape
  /**
   * An action's key in the type's descriptor `actions`: its name for the preferred method, the
   * name plus the method for the others.
   */
  actionKey?: string
}

export interface Catalogue {
  entries: CatalogueEntry[]
  skipped: SkippedOperation[]
  /** The names of the links each type names, for the types that name any. */
  resourceLinks: Record<string, string[]>
}

function annotations(op: McpOperation): McpToolAnnotations | undefined {
  switch (op.kind) {
    case 'list':
    case 'get':
    case 'related':
    case 'linkage':
      return { readOnlyHint: true }
    case 'create':
    case 'update':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
    case 'delete':
    case 'remove':
      return { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
    case 'add':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
    case 'action': {
      const safety = actionSafety(op)
      const out: McpToolAnnotations = {}
      if (safety.readOnly !== undefined) out.readOnlyHint = safety.readOnly
      if (safety.destructive !== undefined) out.destructiveHint = safety.destructive
      if (safety.idempotent !== undefined) out.idempotentHint = safety.idempotent
      return Object.keys(out).length > 0 ? out : undefined
    }
  }
}

/**
 * An action's declared safety: the flags its descriptor entry carries, with the operation's own
 * `x-safety` winning where both say. A codegen descriptor mirrors `x-safety`, so they agree.
 */
function actionSafety(op: McpOperation): ActionSafety {
  const safety: ActionSafety = {}
  const declared = op.actionDescriptor
  for (const key of ['readOnly', 'destructive', 'idempotent'] as const) {
    const value = declared?.[key]
    if (typeof value === 'boolean') {
      safety[key] = value
    }
  }
  return { ...safety, ...readActionSafety(op.operation) }
}

/** The descriptor entry an action operation calls: the one at its path and method. */
function findAction(op: McpOperation): [string, ActionDescriptor] | undefined {
  const entries = Object.entries(op.resource.actions ?? {})
  return entries.find(
    ([, action]) => action.path === op.path && (action.method ?? 'POST') === op.method,
  )
}

function actionResult(action: ActionDescriptor): ResultShape {
  if (action.output === 'location') {
    return 'location'
  }
  if (action.output === 'none') {
    return action.rawOutput !== undefined && action.rawOutput.length > 0 ? 'raw' : 'none'
  }
  if (action.output === 'meta') {
    return 'meta'
  }
  if (action.outputType === undefined) {
    return 'loose'
  }
  return action.outputCardinality === 'many' ? 'collection' : 'resource'
}

/**
 * An action's output schema. One that may answer with a URL instead of its usual result takes
 * either; one that only answers with a URL takes the URL.
 */
function actionOutput(ctx: OutputContext, action: ActionDescriptor): JsonSchema | undefined {
  const output = locatedOutput(withoutAccepted(ctx), action)
  // An action answering with no document has no output schema, so neither does its job.
  return output === undefined || action.accepted === undefined
    ? output
    : orAccepted(ctx, output, action.accepted)
}

function locatedOutput(ctx: OutputContext, action: ActionDescriptor): JsonSchema | undefined {
  const usual = documentOutput(ctx, action)
  if (action.location === undefined) {
    return usual
  }
  return usual === undefined
    ? locationOutput(action.location.mediaType)
    : orLocation(usual, action.location.mediaType)
}

function documentOutput(ctx: OutputContext, action: ActionDescriptor): JsonSchema | undefined {
  switch (actionResult(action)) {
    case 'collection':
      return collectionOutput(ctx, [action.outputType!])
    case 'resource':
      // A `metaResult` action's `200` is meta-only, so its resource comes with another status.
      return action.metaResult === true
        ? orMetaOutput(
            ctx,
            resourceOutput(
              { ...ctx, statuses: (status) => status !== '200' },
              [action.outputType!],
              'The resource the action returned.',
            ),
          )
        : resourceOutput(ctx, [action.outputType!], 'The resource the action returned.')
    case 'meta':
      return metaOutput(ctx)
    case 'loose':
      return LOOSE_OUTPUT
    default:
      return undefined
  }
}

/** Build every tool the document and descriptor describe. Throws on a naming problem. */
export function buildCatalogue(
  doc: OpenApiDocument,
  descriptor: ApiDescriptor,
  defaultPageSize: number,
  includeDepth: number | null = null,
): Catalogue {
  const entries: CatalogueEntry[] = []
  const skipped: SkippedOperation[] = []
  const schemas = resourceSchemas(doc)
  const resourceLinks = resourceLinkNames(doc, descriptor, schemas)
  const relatedReads = relatedReadIds(doc)
  const reads = relationReads(doc, descriptor)
  const readTools = unrenderedRelationTools(descriptor, reads)
  const updates = updateOperations(doc)
  const relationNotes = relationWriteNotes(doc, descriptor, updates)

  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method]
      const operationId = operation?.operationId
      if (operation === undefined || typeof operationId !== 'string') {
        continue
      }
      const write = parseRelationshipWriteId(operationId)
      const parsed =
        parseOperationId(operationId) ?? linkageRead(operationId, relatedReads) ?? write
      if (parsed === undefined) {
        continue
      }
      const overrides = readMcpExtension(operation, operationId)
      if (overrides === false) {
        skipped.push({ operationId, reason: 'excluded by x-mcp' })
        continue
      }
      if (write !== undefined && !isRelationshipWriteTool(doc, updates, operation, write)) {
        continue
      }
      const resource = descriptor[parsed.type]
      if (resource === undefined) {
        skipped.push({ operationId, reason: `the descriptor has no type "${parsed.type}"` })
        continue
      }
      const op: McpOperation = {
        operationId,
        toolName: overrides.name ?? toolName(parsed, descriptor),
        kind: parsed.kind,
        type: parsed.type,
        method: method.toUpperCase(),
        path,
        resource,
        operation,
        security: operation.security ?? doc.security ?? [],
      }
      const inputCtx: InputContext = {
        doc,
        descriptor,
        params: operationParameters(doc, item, operation),
        operation,
        defaultPageSize,
        includeDepth,
        relationNotes,
      }
      const outputCtx: OutputContext = {
        doc,
        descriptor,
        schemas,
        operation,
        includes: capIncludePaths(includePaths(doc, operation), includeDepth),
        readTools,
      }
      if (parsed.kind === 'update' && resource.singleton === true) {
        // The update tool reads the singleton first for the id its body needs.
        const read = readOperation(doc, resource.paths['fetchOne'])
        if (read?.operationId !== undefined) {
          op.reads = {
            operationId: read.operationId,
            security: read.security ?? doc.security ?? [],
          }
        }
      }
      const built = buildEntry(op, parsed, inputCtx, outputCtx, descriptor, overrides, {
        paged: relationNotes.get(`${parsed.type}.${parsed.relation ?? ''}`)?.paged === true,
        tool: readToolName(descriptor, reads.get(`${parsed.type}.${parsed.relation ?? ''}`)),
      })
      if (typeof built === 'string') {
        skipped.push({ operationId, reason: built })
        continue
      }
      entries.push(built)
    }
  }

  checkToolNames(entries.map((e) => ({ name: e.tool.name, operationId: e.op.operationId })))
  // oxlint-disable-next-line no-array-sort -- sorting the freshly built array
  entries.sort((a, b) => a.tool.name.localeCompare(b.tool.name))
  return { entries, skipped, resourceLinks }
}

/** The `operationId` of every related read the document declares. */
function relatedReadIds(doc: OpenApiDocument): Set<string> {
  const out = new Set<string>()
  for (const item of Object.values(doc.paths ?? {})) {
    const id = item.get?.operationId
    if (typeof id === 'string' && id.startsWith('fetchRelated.')) {
      out.add(id)
    }
  }
  return out
}

/**
 * A relationship read as a linkage read, when its relation has no related endpoint, so the
 * relation's members are readable through exactly one tool.
 */
function linkageRead(
  operationId: string,
  relatedReads: ReadonlySet<string>,
): ParsedOperationId | undefined {
  const parsed = parseLinkageOperationId(operationId)
  return parsed === undefined || relatedReads.has(`fetchRelated.${parsed.type}.${parsed.relation!}`)
    ? undefined
    : parsed
}

/**
 * The `parentLinkage` an operation's `x-mcp` object declares, read without checking the rest of
 * the object, since a relationship endpoint that isn't a tool keeps its `x-mcp` unread.
 */
function parentLinkage(operation: OperationObject | undefined): boolean | undefined {
  const raw = operation?.[MCP_EXTENSION]
  const value = isObject(raw) ? raw['parentLinkage'] : undefined
  return typeof value === 'boolean' ? value : undefined
}

/** A relation's reads, as the document declares them. */
interface RelationReads {
  related?: OperationObject
  linkage?: OperationObject
}

/** The related and relationship read of every relation the descriptor has, keyed `<type>.<relation>`. */
function relationReads(
  doc: OpenApiDocument,
  descriptor: ApiDescriptor,
): Map<string, RelationReads> {
  const reads = new Map<string, RelationReads>()
  for (const item of Object.values(doc.paths ?? {})) {
    const operation = item.get
    const operationId = operation?.operationId
    if (operation === undefined || typeof operationId !== 'string') {
      continue
    }
    const related = parseOperationId(operationId)
    const parsed = related?.kind === 'related' ? related : parseLinkageOperationId(operationId)
    if (
      parsed === undefined ||
      descriptor[parsed.type]?.relations[parsed.relation!] === undefined
    ) {
      continue
    }
    const key = `${parsed.type}.${parsed.relation!}`
    const entry = reads.get(key) ?? {}
    entry[parsed.kind === 'related' ? 'related' : 'linkage'] = operation
    reads.set(key, entry)
  }
  return reads
}

/**
 * The tool reading a relation's members, under the name the catalogue gives it: its related read
 * where it has one, else its linkage read. `undefined` when its `x-mcp` hides that tool, or the
 * relation has no read.
 */
function readToolName(
  descriptor: ApiDescriptor,
  reads: RelationReads | undefined,
): string | undefined {
  const read = reads?.related ?? reads?.linkage
  const operationId = read?.operationId
  if (read === undefined || operationId === undefined) {
    return undefined
  }
  const overrides = readMcpExtension(read, operationId)
  if (overrides === false) {
    return undefined
  }
  const parsed =
    reads?.related === undefined
      ? parseLinkageOperationId(operationId)!
      : parseOperationId(operationId)!
  return overrides.name ?? toolName(parsed, descriptor)
}

/**
 * The tool a parent read points each relation it never renders to, keyed `<type>.<relation>`:
 * the relation's related read where it has one, else its linkage read, under the name the
 * catalogue gives it. The server marks such a relation with `x-mcp` `parentLinkage: false` on its
 * relationship or related read; a `true` there, a hidden tool or no mark at all gives no pointer.
 */
function unrenderedRelationTools(
  descriptor: ApiDescriptor,
  reads: ReadonlyMap<string, RelationReads>,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, entry] of reads) {
    const marks = [parentLinkage(entry.related), parentLinkage(entry.linkage)]
    if (!marks.includes(false) || marks.includes(true)) {
      continue
    }
    const name = readToolName(descriptor, entry)
    if (name !== undefined) {
      out.set(key, name)
    }
  }
  return out
}

/** Each type's update operation, by type. */
function updateOperations(doc: OpenApiDocument): Map<string, OperationObject> {
  const out = new Map<string, OperationObject>()
  for (const item of Object.values(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method]
      const parsed =
        typeof operation?.operationId === 'string'
          ? parseOperationId(operation.operationId)
          : undefined
      if (operation !== undefined && parsed?.kind === 'update') {
        out.set(parsed.type, operation)
      }
    }
  }
  return out
}

/**
 * Whether a relationship add or remove becomes a tool, once its `x-mcp` hasn't excluded it. It
 * does when the type's update request leaves the relation out, since the update tool then can't
 * write it, and when the operation declares an `x-mcp`, which asks for the tool.
 */
function isRelationshipWriteTool(
  doc: OpenApiDocument,
  updates: ReadonlyMap<string, OperationObject>,
  operation: OperationObject,
  parsed: ParsedOperationId,
): boolean {
  return (
    operation[MCP_EXTENSION] !== undefined ||
    !updateTakesRelation(doc, updates.get(parsed.type), parsed.relation!)
  )
}

/** Why a relationship add or remove can't be a tool, when the descriptor doesn't offer the write. */
function relationshipWriteProblem(
  descriptor: ApiDescriptor,
  parsed: ParsedOperationId,
): string | undefined {
  const relation = descriptor[parsed.type]?.relations[parsed.relation!]
  if (relation === undefined) {
    return `the descriptor has no relation "${parsed.relation}" on "${parsed.type}"`
  }
  if (relation.cardinality !== 'many') {
    return `the descriptor's relation "${parsed.relation}" on "${parsed.type}" is not a to-many`
  }
  const verb = parsed.kind as 'add' | 'remove'
  if (relation.mutations !== undefined && relation.mutations[verb] !== true) {
    return `the descriptor's relation "${parsed.relation}" on "${parsed.type}" takes no ${verb}`
  }
  return undefined
}

const takesPage = (parameters: readonly ParameterObject[]): boolean =>
  parameters.some((parameter) => parameter.name === 'page' || parameter.name.startsWith('page['))

/**
 * What an update's relation arguments say of their relations, keyed `<type>.<relation>`: whether
 * a read of the relation pages, and the add and remove tools the catalogue gives it.
 */
function relationWriteNotes(
  doc: OpenApiDocument,
  descriptor: ApiDescriptor,
  updates: ReadonlyMap<string, OperationObject>,
): Map<string, RelationWriteNotes> {
  const notes = new Map<string, RelationWriteNotes>()
  const note = (parsed: ParsedOperationId): RelationWriteNotes => {
    const key = `${parsed.type}.${parsed.relation!}`
    const entry = notes.get(key) ?? { paged: false }
    notes.set(key, entry)
    return entry
  }
  for (const item of Object.values(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method]
      const operationId = operation?.operationId
      if (operation === undefined || typeof operationId !== 'string') {
        continue
      }
      const related = parseOperationId(operationId)
      const read = related?.kind === 'related' ? related : parseLinkageOperationId(operationId)
      if (read !== undefined) {
        if (takesPage(operationParameters(doc, item, operation))) {
          note(read).paged = true
        }
        continue
      }
      const write = parseRelationshipWriteId(operationId)
      if (write === undefined || relationshipWriteProblem(descriptor, write) !== undefined) {
        continue
      }
      const overrides = readMcpExtension(operation, operationId)
      if (overrides !== false && isRelationshipWriteTool(doc, updates, operation, write)) {
        note(write)[write.kind as 'add' | 'remove'] = overrides.name ?? toolName(write, descriptor)
      }
    }
  }
  return notes
}

/** The `GET` operation at a path of the document, such as a singleton's single read. */
export function readOperation(
  doc: OpenApiDocument,
  path: string | undefined,
): OperationObject | undefined {
  return path === undefined ? undefined : doc.paths?.[path]?.get
}

function buildEntry(
  op: McpOperation,
  parsed: ParsedOperationId,
  inputCtx: InputContext,
  outputCtx: OutputContext,
  descriptor: ApiDescriptor,
  overrides: McpToolOverrides,
  relationRead: { paged: boolean; tool: string | undefined },
): CatalogueEntry | string {
  let input: ToolInput | undefined
  let output: JsonSchema | undefined
  let result: ResultShape
  let key: string | undefined
  // A singleton's paths carry no id, so neither do its tools.
  const singleton = op.resource.singleton === true

  switch (parsed.kind) {
    case 'list':
      input = collectionInput(inputCtx, op.resource.paginator, undefined, op.resource.countable)
      output = collectionOutput(outputCtx, [op.type])
      result = 'collection'
      break
    case 'get':
      input = singleInput(
        inputCtx,
        singleton ? undefined : `The id of the \`${op.type}\` resource to get.`,
      )
      output = resourceOutput(outputCtx, [op.type])
      result = 'item'
      break
    case 'create':
    case 'update': {
      input =
        parsed.kind === 'create' ? createInput(inputCtx, op.type) : updateInput(inputCtx, op.type)
      const accepted = op.resource.accepted?.[parsed.kind]
      output =
        accepted === undefined
          ? resourceOutput(outputCtx, [op.type])
          : orAccepted(outputCtx, resourceOutput(withoutAccepted(outputCtx), [op.type]), accepted)
      result = 'resource'
      break
    }
    case 'delete':
      input = deleteInput(inputCtx, op.type)
      output = deletedOutput(outputCtx)
      result = 'deleted'
      break
    case 'related': {
      const relation = op.resource.relations[parsed.relation!]
      if (relation === undefined) {
        return `the descriptor has no relation "${parsed.relation}" on "${op.type}"`
      }
      op.relation = parsed.relation!
      op.relationDescriptor = relation
      if (relation.cardinality === 'many') {
        const paginator: PaginatorDescriptor | undefined =
          relation.paginator ?? descriptor[relation.types[0] ?? '']?.paginator
        input = collectionInput(
          inputCtx,
          paginator,
          singleton ? undefined : { type: op.type, relation: parsed.relation! },
          relation.countable,
        )
        output = collectionOutput(outputCtx, relation.types)
        result = 'collection'
      } else {
        input = singleInput(
          inputCtx,
          singleton
            ? undefined
            : `The id of the \`${op.type}\` resource whose ${parsed.relation} to get.`,
        )
        output =
          relation.guaranteed === true
            ? resourceOutput(outputCtx, relation.types)
            : resourceOutput(
                outputCtx,
                relation.types,
                'The related resource, or null when there is none.',
              )
        result = 'item'
      }
      break
    }
    case 'linkage': {
      const relation = op.resource.relations[parsed.relation!]
      if (relation === undefined) {
        return `the descriptor has no relation "${parsed.relation}" on "${op.type}"`
      }
      op.relation = parsed.relation!
      op.relationDescriptor = relation
      if (relation.cardinality === 'many') {
        const paginator: PaginatorDescriptor | undefined =
          relation.paginator ?? descriptor[relation.types[0] ?? '']?.paginator
        input = collectionInput(
          inputCtx,
          paginator,
          singleton ? undefined : { type: op.type, relation: parsed.relation! },
          relation.countable,
        )
        result = 'collection'
      } else {
        input = singleInput(
          inputCtx,
          singleton
            ? undefined
            : `The id of the \`${op.type}\` resource whose ${parsed.relation} to get.`,
        )
        result = 'item'
      }
      output = linkageOutput(outputCtx, relation)
      break
    }
    case 'add':
    case 'remove': {
      const problem = relationshipWriteProblem(descriptor, parsed)
      if (problem !== undefined) {
        return problem
      }
      const relation = op.resource.relations[parsed.relation!]!
      op.relation = parsed.relation!
      op.relationDescriptor = relation
      input = relationshipInput(inputCtx, op.type, parsed.relation!, relation, parsed.kind)
      if (relation.mutationMeta?.[parsed.kind] !== undefined) {
        output = metaOutput(outputCtx)
        result = 'meta'
        break
      }
      output = relationshipWriteOutput(
        outputCtx,
        relation,
        relationRead.paged ? { tool: relationRead.tool } : undefined,
      )
      result = output === undefined ? 'none' : 'collection'
      break
    }
    case 'action': {
      const found = findAction(op)
      if (found === undefined) {
        return `the descriptor has no ${op.method} action at "${op.path}" on "${op.type}"`
      }
      const [actionKey, action] = found
      op.action = parsed.action!
      op.actionDescriptor = action
      key = actionKey
      input = actionInput(inputCtx, op.type, parsed.action!, action)
      if (input === undefined) {
        return 'every request media type it accepts is one a model cannot send, such as a binary upload'
      }
      output = actionOutput(outputCtx, action)
      result = actionResult(action)
      break
    }
  }

  const scopes = descriptorScopes(op)
  if (scopes !== undefined) {
    op.scopes = scopes
  }

  const tool: McpTool = { name: op.toolName, inputSchema: input.schema }
  const operation: OperationObject = op.operation
  const title = overrides.title ?? operation.summary
  if (typeof title === 'string') {
    tool.title = title
  }
  // An x-mcp description replaces the generated prose, the declared meta sentence included.
  const description = joinSentences(
    toolDescription(
      overrides.description ?? operation.description ?? operation.summary,
      operation.deprecated === true,
    ),
    overrides.description === undefined ? declaredMetaSentence(outputCtx) : undefined,
  )
  if (description !== undefined) {
    tool.description = description
  }
  if (output !== undefined) {
    tool.outputSchema = output as McpTool['outputSchema'] & object
  }
  const hints = annotations(op)
  if (hints !== undefined) {
    tool.annotations = hints
  }
  // oxlint-disable-next-line no-underscore-dangle -- MCP names the field `_meta`
  tool._meta = { operationId: op.operationId }
  return key === undefined
    ? { op, tool, input, result }
    : { op, tool, input, result, actionKey: key }
}

/** Two pieces of prose as one paragraph, either of which may be missing. */
function joinSentences(first: string | undefined, second: string | undefined): string | undefined {
  if (first === undefined || first.trim() === '') {
    return second ?? first
  }
  return second === undefined ? first : `${first.trimEnd()} ${second}`
}

/**
 * A tool's description, starting with `Deprecated.` when the API marks its operation deprecated.
 * That holds for an `x-mcp` description too, since the override replaces the prose but not the
 * fact, unless the author's text already opens with the word.
 */
function toolDescription(description: unknown, deprecated: boolean): string | undefined {
  const text = typeof description === 'string' ? description : undefined
  if (!deprecated || (text !== undefined && /^deprecated\b/i.test(text.trim()))) {
    return text
  }
  return text === undefined || text.trim() === '' ? 'Deprecated.' : `Deprecated. ${text}`
}
