# Testing

`@haddowg/json-api-query/testing` gives a test a query cache of its own over a fake client, and `@haddowg/json-api-angular/testing` provides the same to Angular's `TestBed`. Every write's [cache upkeep](tanstack-query.md#the-patch-vs-invalidate-split) runs as it does in the app, so a test can check that a save shows up in the list beside it.

## Fake or real client

- **A fake client** suits a component or service: say what `albums.list` answers, and check what the screen shows and what `update` was called with.
- **The real client over a mock transport** suits code whose requests matter: the filters, the `include`, the request body, or how an error document is handled. Give `createClient` a `transport` that answers with fixtures, or in Angular provide the real client over `provideHttpClientTesting()`.

## Building results

Answer reads with the builders [the codegen writes](includes-and-sparse-fieldsets.md) into your client, not with plain objects:

```ts
import { mockCollection, mockResource } from './api/music-catalog.gen'

const album = mockResource({ type: 'albums', id: '1', title: 'Kid A' })
const albums = mockCollection('albums', [{ type: 'albums', id: '1', title: 'Kid A' }])
```

They build what the client returns: `$page`, `$rel` and the other accessors work, and a write patches them in the cache. A plain object has no identity the cache can match, so it keeps its old values after an update, and the test fails for a reason the app never would.

## A cache for a test

`createJsonApiTesting(resourceMap, fake)` returns `{ client, queryClient, reads, writes }`. The fake holds only the methods the code under test calls:

```ts
import { runMutation } from '@haddowg/json-api-query'
import { createJsonApiTesting } from '@haddowg/json-api-query/testing'
import { resourceMap } from './api/music-catalog.gen'

const update = vi.fn().mockResolvedValue(mockResource({ type: 'albums', id: '1', title: 'Amnesiac' }))
const api = createJsonApiTesting(resourceMap, { albums: { id: () => ({ update }) } })

await runMutation(api.queryClient, api.writes.albums.id('1').update(), { title: 'Amnesiac' })
expect(update).toHaveBeenCalledWith({ title: 'Amnesiac' })
```

- The QueryClient never retries, so a failed read shows its error at once.
- The fake isn't type-checked. A misspelled method shows as a failing test, not a compile error.
- `reads` and `writes` are untyped, so they fit any code. To type them, name your client's type: `createJsonApiTesting<ReturnType<typeof createClient>>(…)`.
- Make a new one for each test, so no cached data leaks between them.

## Writes are sent a moment later

A mutation runs its cache upkeep before its request, so the request leaves shortly after the call, not during it. Wait for it:

```ts
const saved = service.rename('1', 'Amnesiac')
await vi.waitFor(() => expect(update).toHaveBeenCalled())
```

With `HttpTestingController`, wrap `expectOne` the same way: `const req = await vi.waitFor(() => http.expectOne('/albums/1'))`. The write's promise settles only once the reads it invalidated have refetched, so answer those requests too before you await it.

## Angular

`provideJsonApiTesting(resourceMap, fake)` replaces `provideJsonApiClient`, `provideTanStackQuery` and `provideJsonApiQuery`. This runs under `pnpm test` in [testing.test.ts](../packages/angular/src/testing/testing.test.ts):

```ts
import { provideJsonApiTesting, settle } from '@haddowg/json-api-angular/testing'

TestBed.configureTestingModule({
  providers: [provideJsonApiTesting(resourceMap, { albums: { list, id: () => ({ update }) } })],
})
const fixture = TestBed.createComponent(AlbumTitles)
await settle(fixture)
expect(fixture.nativeElement.textContent).toBe('OK Computer')
```

For an app with several clients, pass `{ token }` to provide the fake under one of them. Pass `{ queryClient }`, a function returning a QueryClient, to use your own.

### `settle()`, not `whenStable()`

`settle(fixture)` runs change detection and lets the reads and writes it starts finish. Use it wherever you would write `fixture.detectChanges()` followed by `await fixture.whenStable()`.

`whenStable()` can wait for ever. TanStack Query marks a query as finished from an effect, effects run during change detection, and nothing runs change detection while the test waits, unless the fixture detects changes automatically.

- A read the test holds open doesn't hold `settle()` up, so it can check a loading state.
- It runs four rounds of change detection. A longer chain, where each read waits for the one before, needs more: `settle(fixture, 8)`.
- It uses real timers. In a test that fakes them, leave `setTimeout` real: `vi.useFakeTimers({ toFake: ['Date'] })`.

## React

Render with TanStack's own provider, and wait with Testing Library's `findBy…` and `waitFor`, which need no helper from here.

A component that imports `reads` and `writes` from a module always gets the real ones. Hand them down through a context instead, and a test can give it others:

```tsx
import type { JsonApiTesting } from '@haddowg/json-api-query/testing'

type Api = Pick<JsonApiTesting<ReturnType<typeof createClient>>, 'reads' | 'writes'>

const ApiContext = createContext<Api | undefined>(undefined)
export const ApiProvider = ApiContext.Provider

export function useApi(): Api {
  const api = useContext(ApiContext)
  if (api === undefined) {
    throw new Error('useApi needs an ApiProvider')
  }
  return api
}
```

The app renders `<ApiProvider value={{ reads, writes }}>` once, beside its `QueryClientProvider`. A test renders both over its own cache. This runs under `pnpm test` in [testing.test.tsx](../examples/spotify-clone/src/testing.test.tsx):

```tsx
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
```

Vue, Svelte and Solid work the same way: give the framework's own provider `api.queryClient`.
