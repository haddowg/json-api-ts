/**
 * @haddowg/json-api-angular/testing: what a spec needs to run code that reads and writes through
 * `@haddowg/json-api-angular/query`. See docs/testing.md.
 */
import {
  type EnvironmentProviders,
  type InjectionToken,
  makeEnvironmentProviders,
  NgZone,
} from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { ApiDescriptor } from '@haddowg/json-api-client'
import { createJsonApiTesting } from '@haddowg/json-api-query/testing'
import { provideTanStackQuery, QueryClient } from '@tanstack/angular-query'
import { JSON_API_CLIENT } from '../provide'
import { provideJsonApiQuery } from '../query/provide'

/** Options for {@link provideJsonApiTesting}. */
export interface JsonApiTestingOptions {
  /** The token the client is provided under, for an app with more than one. */
  token?: InjectionToken<never> | undefined
  /** The QueryClient: `createJsonApiTesting`'s, which never retries, by default. */
  queryClient?: (() => QueryClient) | undefined
}

/**
 * Provide a fake client and the query cache over it, in place of `provideJsonApiClient`,
 * `provideTanStackQuery` and `provideJsonApiQuery`. The fake holds only the methods the test's code
 * calls:
 *
 * ```ts
 * const list = vi.fn().mockResolvedValue(mockCollection('albums', [{ type: 'albums', id: '1', title: 'Kid A' }]))
 * TestBed.configureTestingModule({ providers: [provideJsonApiTesting(resourceMap, { albums: { list } })] })
 * ```
 *
 * To test the requests themselves, provide the real client over `provideHttpClientTesting()` instead.
 */
export function provideJsonApiTesting(
  resourceMap: ApiDescriptor,
  client: object = {},
  options: JsonApiTestingOptions = {},
): EnvironmentProviders {
  const token = (options.token ?? JSON_API_CLIENT) as InjectionToken<unknown>
  return makeEnvironmentProviders([
    { provide: token, useValue: client },
    provideTanStackQuery(
      options.queryClient ?? (() => createJsonApiTesting(resourceMap, client).queryClient),
    ),
    provideJsonApiQuery(resourceMap, { client: token }),
  ])
}

/** Anything whose change detection a test runs, such as a `ComponentFixture`. */
export interface Detectable {
  detectChanges(): void
}

/**
 * Run change detection, and the reads and writes it starts, until what they resolved is on screen.
 * Pass the test's fixture, or nothing to run the TestBed's effects alone.
 *
 * Use it in place of `fixture.whenStable()`, which waits for ever on a fixture without automatic
 * change detection: a query counts as pending until an effect says otherwise, and no effect runs
 * while the test waits. A read the test holds open doesn't hold this up. It uses real timers, so
 * leave `setTimeout` out of the ones a test fakes.
 */
export async function settle(fixture?: Detectable, rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    if (fixture === undefined) {
      // In the zone, as the app's own ticks are: a query's effects re-enter it, and doing so from
      // outside would start a second tick inside this one.
      TestBed.inject(NgZone).run(() => TestBed.tick())
    } else {
      fixture.detectChanges()
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve)
    })
  }
  fixture?.detectChanges()
}
