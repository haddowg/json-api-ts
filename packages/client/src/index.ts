/**
 * @haddowg/json-api-client — the generic, framework-agnostic runtime.
 *
 * Parameterised by the generated descriptor (see ./descriptor.ts):
 * createClient builds the fluent, id-scoped read/write surface; materialise turns a
 * compound document into the hydrated graph (flatten + $-accessors + per-edge views +
 * augmented arrays); errors/transport/serialize-write/validate/atomic are the seams it
 * composes. The optional TanStack binding + normalization live in @haddowg/json-api-query.
 */
export {
  type Accepted,
  isAccepted,
  parseRetryAfter,
  type PollOptions,
  PollTimeoutError,
} from './accepted'
export * from './atomic'
export * from './client'
export * from './descriptor'
export * from './errors'
export * from './field-errors'
export * from './input-validation'
export * from './filters'
export { type NestedFieldset, nestedFieldset } from './nested-fieldset'
export * from './load-all'
export * from './location'
export * from './materialise'
export * from './mock'
export * from './pagination'
export * from './request'
export { nextRequestStamp, requestStampOf } from './request-stamp'
export * from './result-types'
export * from './serialize-write'
export * from './transport'
export * from './types'
export * from './validate'

export { descriptorOfClient } from './client-descriptor'
