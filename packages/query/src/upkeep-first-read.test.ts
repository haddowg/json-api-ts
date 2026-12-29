import { QueryObserver } from '@tanstack/query-core'
import { describe, expect, it } from 'vitest'
import { harness } from './lifecycle-harness.test-support'
import { createMutationApi, runMutation } from './mutate'
import { createQueryApi } from './read'

describe('a write settling while a list’s first read is in flight', () => {
  it('reads the list again, so it holds what the write made', async () => {
    const h = harness()
    const reads = createQueryApi(h.client)
    const writes = createMutationApi(h.queryClient, h.client, {} as never)
    const first = h.hold('GET /tracks')
    const observer = new QueryObserver(h.queryClient, reads.tracks.list())
    const stop = observer.subscribe(() => {})
    await first.started

    await runMutation(h.queryClient, writes.tracks.create(), { title: 'Let Down' } as never)
    first.release()
    await new Promise((resolve) => setTimeout(resolve))

    expect(h.requests.filter((r) => r === 'GET /tracks')).toHaveLength(2)
    expect(observer.getCurrentResult().data?.map((t) => (t as { title?: string }).title)).toContain(
      'Let Down',
    )
    stop()
  })

  it('hands whoever awaits the first read the new one, not a cancellation', async () => {
    const h = harness()
    const reads = createQueryApi(h.client)
    const writes = createMutationApi(h.queryClient, h.client, {} as never)
    const first = h.hold('GET /tracks')
    const awaited = h.queryClient.fetchQuery(reads.tracks.list())
    const stop = h.observe(reads.tracks.list())
    await first.started

    await runMutation(h.queryClient, writes.tracks.id('t3').delete())
    first.release()

    expect((await awaited).map((t) => t.id)).toEqual(['t1', 't2'])
    stop()
  })

  it('leaves a read nothing observes to finish', async () => {
    const h = harness()
    const reads = createQueryApi(h.client)
    const writes = createMutationApi(h.queryClient, h.client, {} as never)
    const first = h.hold('GET /tracks')
    const awaited = h.queryClient.fetchQuery(reads.tracks.list())
    await first.started

    await runMutation(h.queryClient, writes.tracks.id('t3').delete())
    first.release()

    expect(await awaited).toHaveLength(3)
    expect(h.requests.filter((r) => r === 'GET /tracks')).toHaveLength(1)
  })
})
