import { describe, expectTypeOf, it } from 'vitest'
import type { AtomicCreateInput, AtomicUpdateInput } from './atomic'
import { createClient } from './client'
import type { ApiDescriptor } from './descriptor'
import type { CreateInput, UpdateInput } from './result-types'

// A descriptor shaped like codegen output from a document whose writes restrict relations: an
// update may clear the `mentor` but never re-point it, only a create sets the `founder` and the
// `members`, and no write sets the `auditor`. An update may re-point the `owner` but never clear
// it. The `lead` is unrestricted. The `mentor`, `owner` and `lead` each have a relationship PATCH.
const map = {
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
      founder: {
        cardinality: 'one',
        types: ['users'],
        refusedOn: ['update'],
        mutations: {},
      },
      members: {
        cardinality: 'many',
        types: ['users'],
        refusedOn: ['update'],
        mutations: { add: true, remove: true },
      },
      auditor: {
        cardinality: 'one',
        types: ['users'],
        refusedOn: ['create', 'update'],
        mutations: {},
      },
      lead: {
        cardinality: 'one',
        types: ['users'],
        mutations: { set: true },
      },
    },
    paths: { create: '/teams', update: '/teams/{id}' },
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

type Map = typeof map

interface WriteAttributes {
  teams: { create: { name: string }; update: { name?: string } }
}

type Create = CreateInput<Map, WriteAttributes, 'teams'>
type Update = UpdateInput<Map, WriteAttributes, 'teams'>
type AtomicUpdate = AtomicUpdateInput<Map, WriteAttributes, 'teams'>

const user = { type: 'users', id: '1' } as const

describe('relations a write restricts', () => {
  it('take only null where the write can only clear them', () => {
    expectTypeOf<Update['mentor']>().toEqualTypeOf<null | undefined>()
    const clear: Update = { mentor: null }
    // @ts-expect-error an update can't re-point the mentor
    const repoint: Update = { mentor: user }
    const atomic: AtomicUpdate = { type: 'teams', id: '1', mentor: null }
    const atomicRepoint: AtomicUpdate = {
      type: 'teams',
      id: '1',
      // @ts-expect-error nor can an atomic update
      mentor: user,
    }
    void [clear, repoint, atomic, atomicRepoint]
  })

  it('still take a reference or null in the other write', () => {
    const set: Create = { name: 'Core', mentor: user }
    const unset: Create = { name: 'Core', mentor: null }
    const add: AtomicCreateInput<Map, WriteAttributes, 'teams'> = {
      type: 'teams',
      name: 'Core',
      mentor: { type: 'users', lid: 'u' },
    }
    void [set, unset, add]
  })

  it('take nothing in a write that refuses them', () => {
    expectTypeOf<Update['founder']>().toEqualTypeOf<undefined>()
    expectTypeOf<Update['members']>().toEqualTypeOf<undefined>()
    const create: Create = { name: 'Core', founder: user, members: [user] }
    // @ts-expect-error only a create sets the founder
    const founder: Update = { founder: user }
    // @ts-expect-error not even to clear it
    const cleared: Update = { founder: null }
    // @ts-expect-error only a create sets the members
    const members: Update = { members: [] }
    // @ts-expect-error no write sets the auditor
    const auditor: Create = { name: 'Core', auditor: user }
    const atomic: AtomicUpdate = {
      type: 'teams',
      id: '1',
      // @ts-expect-error an atomic update refuses the founder too
      founder: user,
    }
    const rest: Update = { name: 'Platform', lead: user }
    void [create, founder, cleared, members, auditor, atomic, rest]
  })

  it('leave a relation with neither flag as it was', () => {
    const set: Update = { lead: user }
    const clear: Update = { lead: null }
    void [set, clear]
  })

  it('type a relationship set as the update types the relation', () => {
    const api = createClient(map, {
      baseUrl: 'https://api.example',
      transport: async () => never(),
    })
    const team = api.teams.id('1')
    const probe = async (): Promise<void> => {
      await team.rel('mentor').set(null)
      // @ts-expect-error a set can only clear the mentor
      await team.rel('mentor').set(user)
      await team.rel('owner').set(user)
      // @ts-expect-error a set can't clear the owner
      await team.rel('owner').set(null)
      await team.rel('lead').set(user)
      await team.rel('lead').set(null)
      await api.atomic((tx) => {
        const target = { type: 'teams', id: '1' } as const
        tx.rel(target, 'mentor').set(null)
        // @ts-expect-error nor can a batch re-point the mentor
        tx.rel(target, 'mentor').set(user)
        tx.rel(target, 'owner').set(user)
        // @ts-expect-error or clear the owner
        tx.rel(target, 'owner').set(null)
        tx.rel(target, 'lead').set(null)
      })
    }
    void probe
  })
})

function never(): never {
  throw new Error('no request is sent')
}
