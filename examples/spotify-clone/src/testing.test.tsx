import { createJsonApiTesting, type JsonApiTesting } from '@haddowg/json-api-query/testing'
import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { createContext, useContext } from 'react'
import { expect, it, vi } from 'vitest'
import {
  type createClient,
  mockCollection,
  mockResource,
  type ResourceData,
  resourceMap,
} from './generated/music-catalog.gen'

/** The context the testing guide (docs/testing.md) recommends. */
type Api = Pick<JsonApiTesting<ReturnType<typeof createClient>>, 'reads' | 'writes'>

const ApiContext = createContext<Api | undefined>(undefined)
const ApiProvider = ApiContext.Provider

function useApi(): Api {
  const api = useContext(ApiContext)
  if (api === undefined) {
    throw new Error('useApi needs an ApiProvider')
  }
  return api
}

function AlbumTitles() {
  const { reads, writes } = useApi()
  const albums = useQuery(reads.albums.list())
  const rename = useMutation(writes.albums.update())
  return albums.data?.map((album) => (
    <button
      key={album.id}
      type="button"
      onClick={() => rename.mutate({ id: album.id, title: 'OKNOTOK' })}
    >
      {album.title}
    </button>
  ))
}

const album = (title: string) => ({ type: 'albums', id: '1', title }) as ResourceData<'albums'>

it('shows a write on a component’s read, over a fake with only what it calls', async () => {
  const list = vi.fn().mockResolvedValue(mockCollection('albums', [album('OK Computer')]))
  const update = vi.fn().mockResolvedValue(mockResource(album('OKNOTOK')))
  const api = createJsonApiTesting(resourceMap, { albums: { list, id: () => ({ update }) } })
  render(
    <QueryClientProvider client={api.queryClient}>
      <ApiProvider value={api}>
        <AlbumTitles />
      </ApiProvider>
    </QueryClientProvider>,
  )

  fireEvent.click(await screen.findByRole('button', { name: 'OK Computer' }))

  expect(await screen.findByRole('button', { name: 'OKNOTOK' })).toBeInTheDocument()
  expect(update.mock.calls).toEqual([[{ title: 'OKNOTOK' }]])
  expect(list).toHaveBeenCalledTimes(1)
})
