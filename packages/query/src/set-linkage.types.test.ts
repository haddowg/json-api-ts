import { type ApiDescriptor, createClient } from '@haddowg/json-api-client'
import { QueryClient } from '@tanstack/query-core'
import { describe, expectTypeOf, it } from 'vitest'
import { createMutationApi, setRelationshipMutationOptions } from './mutate'

// A descriptor shaped like codegen output: an update may clear the `mentor` but never re-point it,
// may re-point the `owner` but never clear it, and may do either to the `lead`.
const descriptor = {
  teams: {
    attributes: { name: 'string' },
    relations: {
      mentor: {
        cardinality: 'one',
        types: ['users'],
        nullOnlyOn: ['update'],
        mutations: { set: true },
      },
      owner: {
        cardinality: 'one',
        types: ['users'],
        nonNullOn: ['update'],
        mutations: { set: true },
      },
      lead: { cardinality: 'one', types: ['users'], mutations: { set: true } },
    },
    paths: { fetchOne: '/teams/{id}', update: '/teams/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
  users: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/users/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor

const client = createClient(descriptor, {
  baseUrl: 'https://api.example',
  transport: async () => {
    throw new Error('no request is sent')
  },
})
const queryClient = new QueryClient()
const user = { type: 'users', id: '1' } as const

/** The variables a mutation's `mutationFn` takes. */
type Variables<O> = O extends { mutationFn?: (variables: infer V, ...rest: never[]) => unknown }
  ? V
  : never

describe('a to-one set mutation', () => {
  it('takes what the relation’s update takes, from the bound API', () => {
    const team = createMutationApi(queryClient, client, descriptor).teams.id('1')
    const mentor = team.rel('mentor').set()
    const owner = team.rel('owner').set()
    const lead = team.rel('lead').set()
    expectTypeOf<Variables<typeof mentor>>().toEqualTypeOf<null>()
    expectTypeOf<null>().not.toMatchTypeOf<Variables<typeof owner>>()
    expectTypeOf<null>().toMatchTypeOf<Variables<typeof lead>>()
    const probe = async (): Promise<void> => {
      await mentor.mutationFn!(null, undefined as never)
      // @ts-expect-error a set can only clear the mentor
      await mentor.mutationFn!(user, undefined as never)
      await owner.mutationFn!(user, undefined as never)
      // @ts-expect-error a set can't clear the owner
      await owner.mutationFn!(null, undefined as never)
      await lead.mutationFn!(user, undefined as never)
      await lead.mutationFn!(null, undefined as never)
    }
    void probe
  })

  it('takes the same from the standalone factory', () => {
    const set = <R extends 'mentor' | 'owner' | 'lead'>(rel: R) =>
      setRelationshipMutationOptions(queryClient, client, descriptor, 'teams', '1', rel)
    const mentor = set('mentor')
    const owner = set('owner')
    expectTypeOf<Variables<typeof mentor>>().toEqualTypeOf<null>()
    expectTypeOf<null>().not.toMatchTypeOf<Variables<typeof owner>>()
    // An optimistic function reads the same variables.
    setRelationshipMutationOptions(queryClient, client, descriptor, 'teams', '1', 'mentor', {
      meta: (ref) => {
        expectTypeOf(ref).toEqualTypeOf<null>()
        return {}
      },
    })
  })
})
