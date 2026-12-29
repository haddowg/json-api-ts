/**
 * @haddowg/json-api-query/testing: a query cache to test code over, whichever framework renders it.
 * See docs/testing.md.
 */
import type { ApiDescriptor, ClientTypes, ErrorCodeOf } from '@haddowg/json-api-client'
import {
  createMutationApi,
  createQueryApi,
  installNormalization,
  JsonApiMutationCache,
  type MutationApi,
  type QueryApi,
  type ScopeOption,
} from '@haddowg/json-api-query'
import { QueryClient } from '@tanstack/query-core'

type CodesByOperation<C> = C extends { readonly '~errorCodesByOperation'?: infer O }
  ? O
  : Record<never, never>

/** `T`, or `any` for a client type that wasn't given, so its factories fit code typed with the real ones. */
// oxlint-disable-next-line typescript/no-explicit-any
type Typed<C, T> = 0 extends 1 & C ? any : T

/** What {@link createJsonApiTesting} returns, its factories typed by client type `C`. */
export interface JsonApiTesting<C> {
  /** The fake, or real, client it was given. */
  readonly client: C
  /** A QueryClient of its own that never retries, with every write's cache upkeep running. */
  readonly queryClient: QueryClient
  readonly reads: Typed<
    C,
    C extends { readonly '~types'?: ClientTypes<infer D, infer A> }
      ? QueryApi<D, A, ErrorCodeOf<C>, CodesByOperation<C>, C>
      : never
  >
  readonly writes: Typed<
    C,
    C extends {
      readonly '~types'?: ClientTypes<infer D, infer A, infer W, infer Act>
    }
      ? MutationApi<D, A, W, ErrorCodeOf<C>, CodesByOperation<C>, Act>
      : never
  >
}

/**
 * A query cache for a test, over a fake client holding only the methods the code under test calls:
 *
 * ```ts
 * const list = vi.fn().mockResolvedValue(mockCollection('albums', [album]))
 * const api = createJsonApiTesting(resourceMap, { albums: { list } })
 * ```
 *
 * `api.reads` and `api.writes` are untyped unless you name your client's type, as in
 * `createJsonApiTesting<Client>(...)`. The fake is never type-checked. To test the requests
 * themselves, pass a real client over a mock transport.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export function createJsonApiTesting<C = any>(
  resourceMap: ApiDescriptor,
  client: object = {},
  options: ScopeOption = {},
): JsonApiTesting<C> {
  const queryClient = new QueryClient({
    mutationCache: new JsonApiMutationCache(),
    // Nothing is collected mid-test, and no timer keeps the test process alive.
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { gcTime: Number.POSITIVE_INFINITY },
    },
  })
  installNormalization(queryClient, resourceMap, options)
  return {
    client,
    queryClient,
    reads: createQueryApi(client, { ...options, descriptor: resourceMap }),
    writes: createMutationApi(queryClient, client, resourceMap, options),
  } as unknown as JsonApiTesting<C>
}
