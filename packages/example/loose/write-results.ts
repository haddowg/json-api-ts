/**
 * Type-checked with `strictNullChecks` off (../tsconfig.loose.json), as many Angular and older apps
 * compile. There `undefined` is assignable to everything, so a conditional type that asks whether an
 * absent option extends `true` answers yes. Nothing runs here.
 */
import { createMutationApi } from '@haddowg/json-api-query'
import type { QueryClient } from '@tanstack/query-core'
import { createClient, resourceMap } from '../src/generated/music-catalog.gen'

declare const queryClient: QueryClient

type Resolved<T> = T extends { mutationFn: (...args: never[]) => Promise<infer R> } ? R : never

const client = createClient({ baseUrl: '/api' })
const writes = createMutationApi(queryClient, client, resourceMap)

const update = writes.albums.id('1').update({ include: ['artist'], fields: { artists: ['name'] } })
export const artistName: string = (null as unknown as Resolved<typeof update>).artist.name

const create = writes.albums.create({ include: ['artist'] })
export const createdArtistName: string = (null as unknown as Resolved<typeof create>).artist.name

export const direct = async (): Promise<string> =>
  (await client.albums.id('1').update({ title: 'Kid A' }, { include: ['artist'] })).artist.name
