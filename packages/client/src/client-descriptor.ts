import type { ApiDescriptor } from './descriptor'

const descriptors = new WeakMap<object, ApiDescriptor>()

/** Note the descriptor `client` was built over, and return the client. @internal */
export function describeClient<C extends object>(client: C, descriptor: ApiDescriptor): C {
  descriptors.set(client, descriptor)
  return client
}

/**
 * The descriptor a client from `createClient` was built over, so a binding needn't be handed it
 * twice. `undefined` for anything else, such as a test's fake.
 *
 * @internal
 */
export function descriptorOfClient(client: unknown): ApiDescriptor | undefined {
  return typeof client === 'object' && client !== null ? descriptors.get(client) : undefined
}
