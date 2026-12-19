/**
 * The generated artefact the runtime reads: everything a host needs to serve the tools, built
 * from the OpenAPI document at build time. It is plain JSON, so any host can load it, and it
 * carries the client's descriptor because the client can't make a call without one.
 */
import type { ApiDescriptor } from '@haddowg/json-api-client'
import type { ResultShape } from './catalogue'
import { MAXIMUM_CONTRACT, MINIMUM_CONTRACT } from './contract'
import type { ActionBodyPlan, QueryPlan, RelationMembers, WritePlan } from './inputs'
import type { Decoder } from './portable'
import { isObject, type OperationObject, type SecurityRequirement } from './openapi'
import type { McpOperationKind, McpTool, SkippedOperation } from './types'

/** The artefact's own format. A runtime refuses a format it doesn't know. */
export const MODEL_FORMAT = 5

/**
 * Every format this runtime reads. Format 1 has no `credentialSchemes`. Formats 1 and 2 have no
 * `includeDepth`, and store each operation's `scopes` and the `security` of its operation object.
 * Formats 1 to 3 have no `resourceLinks`, and their output schemas describe the results before
 * the envelope, which the runtime still returns for them. Formats 1 to 4 have no relationship add
 * or remove tools, and take a pivot only on the members of a polymorphic relation.
 */
const READABLE_FORMATS: readonly number[] = [1, 2, 3, 4, MODEL_FORMAT]

/** The package that writes the artefact. */
export const MODEL_GENERATOR = '@haddowg/json-api-mcp'

/** One operation, as hooks see it, without the descriptor entries the runtime adds back. */
export interface McpModelOperation {
  operationId: string
  toolName: string
  kind: McpOperationKind
  type: string
  relation?: string
  action?: string
  /** The action's key in the type's descriptor `actions`. */
  actionKey?: string
  method: string
  path: string
  /**
   * The operation object, extensions included, without its `parameters`, `requestBody` and
   * `responses`: the tool already holds what those say, and they can refer to components the
   * artefact doesn't carry. From format 3 it has no `security` either: the runtime puts back
   * the `security` below.
   */
  operation: OperationObject
  /**
   * The operation's own `security`, else the document's. From format 3 it is absent when the
   * operation declares none, and the runtime takes the model's `security`.
   */
  security?: readonly SecurityRequirement[]
  /**
   * The operation the tool calls first, as {@link McpOperation.reads} describes it, with its
   * `security` absent when the read declares none, as above.
   */
  reads?: { operationId: string; security?: readonly SecurityRequirement[] }
  /**
   * Formats 1 and 2: the OAuth scopes the descriptor says the operation needs. From format 3
   * the runtime reads them from the descriptor.
   */
  scopes?: readonly string[]
}

/** How the handler turns one tool's arguments into a client call. */
export interface McpModelPlan {
  query?: QueryPlan
  write?: WritePlan
  action?: ActionBodyPlan
  /** Format 5: how to read the `members` argument of a relationship add or remove. */
  relationship?: RelationMembers
  /** How to read the `meta` argument of a write whose request document declares it. */
  meta?: Decoder
}

export interface McpModelTool {
  operation: McpModelOperation
  tool: McpTool
  plan: McpModelPlan
  result: ResultShape
}

/** The generated artefact. */
export interface McpModel {
  /** Marks the written file as generated. The runtime ignores it. */
  readonly $comment?: string
  format: 1 | 2 | 3 | 4 | typeof MODEL_FORMAT
  generator: typeof MODEL_GENERATOR
  /** The generator contract the source document declared. */
  contract: number
  /** Which document it was built from. */
  source: { title: string; hash: string }
  /** The document's first server URL, the default base URL. */
  baseUrl?: string
  /**
   * The security schemes an MCP caller authenticates with: the document's `oauth2` schemes.
   * Empty when it has none. A format 1 model doesn't carry it.
   */
  credentialSchemes?: string[]
  /**
   * Format 3: the document's `security`, which an operation declaring none of its own takes.
   * Absent when the document declares none.
   */
  security?: readonly SecurityRequirement[]
  /**
   * How many relationships deep a tool's `include` may reach; null for every path the document
   * declares. Formats 1 and 2 don't carry it and set no cap.
   */
  includeDepth?: number | null
  /**
   * From format 4: the links each type names, its declared links and action links, for the types that
   * name any. A flattened resource carries these under `links`.
   */
  resourceLinks?: Record<string, string[]>
  /** The json-api-ts descriptor the client calls through. */
  descriptor: ApiDescriptor
  tools: McpModelTool[]
  skipped: SkippedOperation[]
}

/** Thrown when an artefact can't be read: another format, or a contract out of range. */
export class McpModelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpModelError'
  }
}

/** Check a parsed artefact before the runtime trusts it. */
export function assertModel(value: unknown): McpModel {
  if (!isObject(value) || value['generator'] !== MODEL_GENERATOR) {
    throw new McpModelError(
      `This isn't a model written by ${MODEL_GENERATOR}. Generate one with the json-api-mcp CLI.`,
    )
  }
  if (typeof value['format'] !== 'number' || !READABLE_FORMATS.includes(value['format'])) {
    throw new McpModelError(
      `The model is format ${String(value['format'])} and this runtime reads formats ${READABLE_FORMATS.slice(0, -1).join(', ')} and ${MODEL_FORMAT}. Regenerate it with the same version of ${MODEL_GENERATOR} the server runs.`,
    )
  }
  const contract = value['contract']
  if (typeof contract !== 'number' || contract < MINIMUM_CONTRACT || contract > MAXIMUM_CONTRACT) {
    throw new McpModelError(
      `The model was built from a document with generator contract ${String(contract)}, and this runtime reads contracts ${MINIMUM_CONTRACT} to ${MAXIMUM_CONTRACT}.`,
    )
  }
  if (!isObject(value['descriptor']) || !Array.isArray(value['tools'])) {
    throw new McpModelError('The model has no descriptor or tools; regenerate it.')
  }
  const credentialSchemes = value['credentialSchemes']
  if (
    value['format'] !== 1 &&
    (!Array.isArray(credentialSchemes) || !credentialSchemes.every((s) => typeof s === 'string'))
  ) {
    throw new McpModelError('The model has no credentialSchemes list; regenerate it.')
  }
  const includeDepth = value['includeDepth']
  if (
    (value['format'] as number) >= 3 &&
    includeDepth !== null &&
    !(typeof includeDepth === 'number' && Number.isInteger(includeDepth) && includeDepth >= 0)
  ) {
    throw new McpModelError('The model has no includeDepth; regenerate it.')
  }
  const resourceLinks = value['resourceLinks']
  if (
    (value['format'] as number) >= 4 &&
    !(
      isObject(resourceLinks) &&
      Object.values(resourceLinks).every(
        (names) => Array.isArray(names) && names.every((name) => typeof name === 'string'),
      )
    )
  ) {
    throw new McpModelError('The model has no resourceLinks; regenerate it.')
  }
  return value as unknown as McpModel
}

/**
 * The schemes a format 1 model's caller is taken to authenticate with, since it doesn't record
 * them: every scheme some operation lists scopes under.
 */
export function inferCredentialSchemes(model: McpModel): string[] {
  const schemes = new Set<string>()
  for (const tool of model.tools) {
    const security = [...(tool.operation.security ?? []), ...(tool.operation.reads?.security ?? [])]
    for (const requirement of security) {
      for (const [scheme, scopes] of Object.entries(requirement)) {
        if (scopes.length > 0) schemes.add(scheme)
      }
    }
  }
  return [...schemes]
}
