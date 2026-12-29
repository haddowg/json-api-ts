// ESM resolution smoke for the built dist. `node` resolves these bare specifiers
// through each package's `exports` map under the `import` condition (-> dist/*.mjs),
// so this proves the ESM build + the `./ajv` sub-path export load and run as published.
import assert from 'node:assert/strict'
// Angular's packages are partially compiled; plain Node needs the JIT compiler to link them.
import '@angular/compiler'

import { createClient, materialise, serializeQuery } from '@haddowg/json-api-client'
import { createAjvValidator } from '@haddowg/json-api-client/ajv'
import {
  httpClientTransport,
  jsonApiMutation,
  jsonApiResource,
  loadAll,
  provideJsonApiClient,
} from '@haddowg/json-api-angular'
import {
  asJsonApiError,
  injectJsonApiReads,
  injectJsonApiWrites,
  JsonApiErrorPipe,
  provideJsonApiQuery,
} from '@haddowg/json-api-angular/query'
import { createJsonApiMcp, readActionSafety } from '@haddowg/json-api-mcp'
import { generateMcpModel, writeMcpModel } from '@haddowg/json-api-mcp/generate'
import {
  createQueryApi,
  JsonApiMutationCache,
  keyFor,
  listQueryOptions,
} from '@haddowg/json-api-query'
import { createJsonApiTesting } from '@haddowg/json-api-query/testing'
import { provideJsonApiTesting, settle } from '@haddowg/json-api-angular/testing'

for (const [name, fn] of [
  ['createClient', createClient],
  ['materialise', materialise],
  ['serializeQuery', serializeQuery],
  ['createAjvValidator', createAjvValidator],
  ['createQueryApi', createQueryApi],
  ['keyFor', keyFor],
  ['listQueryOptions', listQueryOptions],
  ['httpClientTransport', httpClientTransport],
  ['provideJsonApiClient', provideJsonApiClient],
  ['jsonApiResource', jsonApiResource],
  ['jsonApiMutation', jsonApiMutation],
  ['loadAll', loadAll],
  ['provideJsonApiQuery', provideJsonApiQuery],
  ['injectJsonApiReads', injectJsonApiReads],
  ['injectJsonApiWrites', injectJsonApiWrites],
  ['asJsonApiError', asJsonApiError],
  ['JsonApiErrorPipe', JsonApiErrorPipe],
  ['createJsonApiTesting', createJsonApiTesting],
  ['provideJsonApiTesting', provideJsonApiTesting],
  ['settle', settle],
  ['createJsonApiMcp', createJsonApiMcp],
  ['readActionSafety', readActionSafety],
  ['generateMcpModel', generateMcpModel],
  ['writeMcpModel', writeMcpModel],
]) {
  assert.equal(typeof fn, 'function', `[esm] expected ${name} to be a function`)
}

// The testing entry must build on the main entry's own classes, not a second copy of them.
assert.equal(
  createJsonApiTesting({}).queryClient.getMutationCache().constructor,
  JsonApiMutationCache,
)

console.log(
  '[esm] @haddowg/json-api-client, /ajv, -query, -query/testing, -angular, -angular/query, -angular/testing, -mcp and -mcp/generate resolved from dist OK',
)
