import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AtomicRelationshipTarget, AtomicTarget } from './atomic'
import { createClient } from './client'
import type { ApiDescriptor } from './descriptor'
import type { TransportRequest } from './transport'

// `ledgers` is left out of every atomic kind, as codegen records a type whose persister can't
// join the batch's transaction. `notes` may be created and updated in a batch but not deleted, and
// its relationships may be replaced but not added to or removed from.
const descriptor = {
  albums: {
    attributes: { title: 'string' },
    relations: {
      ledger: { cardinality: 'one', types: ['ledgers'], pivot: false },
    },
    paths: { create: '/albums', update: '/albums/{id}', delete: '/albums/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
  ledgers: {
    attributes: { total: 'number' },
    relations: {
      albums: { cardinality: 'many', types: ['albums'], pivot: false },
    },
    paths: { create: '/ledgers', update: '/ledgers/{id}', delete: '/ledgers/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
    atomicExcluded: [
      'create',
      'update',
      'delete',
      'addRelationship',
      'updateRelationship',
      'removeRelationship',
    ],
  },
  notes: {
    attributes: { body: 'string' },
    relations: {
      albums: { cardinality: 'many', types: ['albums'], pivot: false },
    },
    paths: { create: '/notes', update: '/notes/{id}', delete: '/notes/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
    atomicExcluded: ['delete', 'addRelationship', 'removeRelationship'],
  },
} as const satisfies ApiDescriptor

type Map = typeof descriptor

function client() {
  const requests: TransportRequest[] = []
  const api = createClient(descriptor, {
    baseUrl: 'https://music.example',
    transport: async (req) => {
      requests.push(req)
      return { status: 200, headers: {}, body: JSON.stringify({ 'atomic:results': [] }) }
    },
    atomic: { path: '/operations' },
  })
  return { api, requests }
}

describe('atomic batches narrowed to the types the server lets them write', () => {
  it('types an excluded target as the message that refuses it', () => {
    expectTypeOf<AtomicTarget<Map, 'albums', 'create'>>().toEqualTypeOf<'albums'>()
    expectTypeOf<
      AtomicTarget<Map, 'ledgers', 'create'>
    >().toEqualTypeOf<"atomic batches can't create ledgers">()
    expectTypeOf<
      AtomicTarget<Map, 'notes', 'delete'>
    >().toEqualTypeOf<"atomic batches can't delete notes">()
    expectTypeOf<AtomicTarget<Map, 'notes', 'update'>>().toEqualTypeOf<'notes'>()
    expectTypeOf<AtomicRelationshipTarget<Map, 'notes'>>().toEqualTypeOf<'notes'>()
    expectTypeOf<
      AtomicRelationshipTarget<Map, 'ledgers'>
    >().toEqualTypeOf<"atomic batches can't change relationships of ledgers">()
  })

  it('accepts every operation on a type the server lets a batch write', () => {
    const { api } = client()
    void api
      .atomic((tx) => {
        const album = tx.create({ type: 'albums', title: 'Kid A' })
        expectTypeOf(album.type).toEqualTypeOf<'albums'>()
        tx.update({ type: 'albums', id: '1', title: 'Amnesiac' })
        tx.delete({ type: 'albums', id: '2' })
        tx.rel({ type: 'albums', id: '1' }, 'ledger').set(null)
      })
      .catch(() => undefined)
  })

  it('refuses at compile time what the server leaves out of a batch', () => {
    const { api } = client()
    void api
      .atomic((tx) => {
        // @ts-expect-error -- ledgers can't be created in a batch.
        tx.create({ type: 'ledgers', total: 1 })
        // @ts-expect-error -- nor updated.
        tx.update({ type: 'ledgers', id: '1', total: 2 })
        // @ts-expect-error -- nor deleted.
        tx.delete({ type: 'ledgers', id: '1' })
        // @ts-expect-error -- nor can their relationships change.
        tx.rel({ type: 'ledgers', id: '1' }, 'albums')
        tx.create({ type: 'notes', body: 'liner' })
        tx.update({ type: 'notes', id: '1', body: 'sleeve' })
        // @ts-expect-error -- notes can be written but not deleted.
        tx.delete({ type: 'notes', id: '1' })
        tx.rel({ type: 'notes', id: '1' }, 'albums').replace([])
        // @ts-expect-error -- their members can be replaced, not added to.
        tx.rel({ type: 'notes', id: '1' }, 'albums').add([])
        // @ts-expect-error -- nor removed from.
        tx.rel({ type: 'notes', id: '1' }, 'albums').remove([])
      })
      .catch(() => undefined)
  })

  it('keeps each handle narrowed to its own type in a returned tuple', async () => {
    const { api } = client()
    const results = api.atomic((tx) => [
      tx.create({ type: 'albums', title: 'Kid A' }),
      tx.update({ type: 'notes', id: '1', body: 'sleeve' }),
    ])
    expectTypeOf<Awaited<typeof results>[0]['data']['type']>().toEqualTypeOf<'albums'>()
    expectTypeOf<Awaited<typeof results>[1]['data']['type']>().toEqualTypeOf<'notes'>()
    await results.catch(() => undefined)
  })

  it('refuses an excluded operation before sending anything', async () => {
    const { api, requests } = client()
    const loose = api.atomic as unknown as (build: (tx: Record<string, never>) => void) => unknown
    await expect(
      Promise.resolve().then(() =>
        loose((tx) => {
          ;(tx.create as unknown as (input: object) => void)({ type: 'ledgers', total: 1 })
        }),
      ),
    ).rejects.toThrow(`Atomic batches can't create "ledgers"`)
    await expect(
      Promise.resolve().then(() =>
        loose((tx) => {
          ;(tx.delete as unknown as (ref: object) => void)({ type: 'notes', id: '1' })
        }),
      ),
    ).rejects.toThrow(`Atomic batches can't delete "notes"`)
    await expect(
      Promise.resolve().then(() =>
        loose((tx) => {
          ;(
            tx.rel as unknown as (
              ref: object,
              name: string,
            ) => { add: (members: unknown[]) => void }
          )({ type: 'notes', id: '1' }, 'albums').add([])
        }),
      ),
    ).rejects.toThrow(`Atomic batches can't add relationship members of "notes"`)
    expect(requests).toHaveLength(0)
  })

  it('sends the operations the server allows', async () => {
    const { api, requests } = client()
    await api.atomic((tx) => {
      tx.update({ type: 'notes', id: '1', body: 'sleeve' })
      tx.rel({ type: 'notes', id: '1' }, 'albums').replace([{ type: 'albums', id: '2' }])
    })
    expect(JSON.parse(requests[0]!.body!)).toEqual({
      'atomic:operations': [
        {
          op: 'update',
          ref: { type: 'notes', id: '1' },
          data: { type: 'notes', id: '1', attributes: { body: 'sleeve' } },
        },
        {
          op: 'update',
          ref: { type: 'notes', id: '1', relationship: 'albums' },
          data: [{ type: 'albums', id: '2' }],
        },
      ],
    })
  })
})
