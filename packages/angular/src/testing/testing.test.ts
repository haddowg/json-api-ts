import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Injectable,
  Injector,
  NgZone,
  type Type,
} from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { mockCollection, mockResource } from '@haddowg/json-api-client'
import { injectQuery } from '@tanstack/angular-query'
import { describe, expect, it, vi } from 'vitest'
import { injectJsonApiReads, injectJsonApiWrites, injectRunMutation } from '../query/index'
import { descriptor } from '../test-api'
import { provideJsonApiTesting, settle } from './index'

class AlbumService {
  private readonly writes = injectJsonApiWrites()
  readonly run = injectRunMutation()

  rename(id: string, title: string) {
    return this.run(this.writes.albums.id(id).update(), { title })
  }
}
Injectable({ providedIn: 'root' })(AlbumService as Type<unknown>)

class AlbumTitles {
  private readonly reads = injectJsonApiReads()
  readonly albums = injectQuery(() => this.reads.albums.list())
}
Component({
  selector: 'app-album-titles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (album of albums.data(); track album.id) {<li>{{ album.title }}</li>}`,
})(AlbumTitles as Type<unknown>)

const row = (id: string, title: string) => ({ type: 'albums', id, title })

describe('provideJsonApiTesting and settle', () => {
  it('shows a service’s write on the component’s read, over a fake with only what they call', async () => {
    const list = vi
      .fn()
      .mockResolvedValue(mockCollection(descriptor, 'albums', [row('1', 'OK Computer')]))
    const update = vi.fn().mockResolvedValue(mockResource(descriptor, row('1', 'OKNOTOK')))
    TestBed.configureTestingModule({
      providers: [provideJsonApiTesting(descriptor, { albums: { list, id: () => ({ update }) } })],
    })
    const fixture = TestBed.createComponent(AlbumTitles)
    const text = () => (fixture.nativeElement as HTMLElement).textContent
    await settle(fixture)
    expect(text()).toBe('OK Computer')

    await TestBed.inject(AlbumService).rename('1', 'OKNOTOK')
    await settle(fixture)

    expect(text()).toBe('OKNOTOK')
    expect(update.mock.calls).toEqual([[{ title: 'OKNOTOK' }]])
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('doesn’t wait for a read the test holds open', async () => {
    const list = vi.fn(() => new Promise(() => {}))
    TestBed.configureTestingModule({
      providers: [provideJsonApiTesting(descriptor, { albums: { list } })],
    })
    const fixture = TestBed.createComponent(AlbumTitles)

    await settle(fixture)

    expect(list).toHaveBeenCalledTimes(1)
  })
})

describe('settle without a fixture', () => {
  it('runs the TestBed’s effects inside the zone, which a read’s own effects re-enter', async () => {
    const list = vi
      .fn()
      .mockResolvedValue(mockCollection(descriptor, 'albums', [row('1', 'OK Computer')]))
    TestBed.configureTestingModule({
      providers: [provideJsonApiTesting(descriptor, { albums: { list } })],
    })
    const albums = TestBed.runInInjectionContext(() => {
      const reads = injectJsonApiReads()
      return injectQuery(() => reads.albums.list())
    })

    // With zone.js, an effect entering the zone from outside it starts a second, nested tick, which
    // Angular refuses. This suite has no zone.js, so check where the tick runs.
    let depth = 0
    const zone = TestBed.inject(NgZone)
    const run = zone.run.bind(zone)
    vi.spyOn(zone, 'run').mockImplementation((fn) => {
      depth++
      try {
        return run(fn)
      } finally {
        depth--
      }
    })
    const ticked: number[] = []
    const tick = TestBed.tick.bind(TestBed)
    const spy = vi.spyOn(TestBed, 'tick').mockImplementation(() => {
      ticked.push(depth)
      tick()
    })

    await settle()
    spy.mockRestore()

    expect(albums.data()?.map((album) => album.title)).toEqual(['OK Computer'])
    expect(ticked).toEqual([1, 1, 1, 1])
  })
})

describe('injectRunMutation', () => {
  const setup = (update: ReturnType<typeof vi.fn>) => {
    TestBed.configureTestingModule({
      providers: [provideJsonApiTesting(descriptor, { albums: { id: () => ({ update }) } })],
    })
    return TestBed.inject(AlbumService)
  }

  it('is pending while any of its writes is in flight', async () => {
    const settles: ((value: unknown) => void)[] = []
    const service = setup(vi.fn(() => new Promise((resolve) => settles.push(resolve))))
    expect(service.run.isPending()).toBe(false)

    const both = [service.rename('1', 'a'), service.rename('2', 'b')]
    await vi.waitFor(() => expect(settles).toHaveLength(2))
    settles[0]!(mockResource(descriptor, row('1', 'a')))
    await both[0]
    expect(service.run.isPending()).toBe(true)
    settles[1]!(mockResource(descriptor, row('2', 'b')))
    await both[1]
    expect(service.run.isPending()).toBe(false)
  })

  it('holds the latest write’s failure until the next one starts', async () => {
    const failure = new Error('refused')
    const update = vi.fn().mockRejectedValueOnce(failure)
    update.mockResolvedValue(mockResource(descriptor, row('1', 'a')))
    const service = setup(update)

    await expect(service.rename('1', 'a')).rejects.toBe(failure)
    expect(service.run.error()).toBe(failure)

    const next = service.rename('1', 'a')
    expect(service.run.error()).toBeNull()
    await next
    expect(service.run.error()).toBeNull()
  })

  it('takes an injector outside an injection context', () => {
    TestBed.configureTestingModule({})
    const injector = TestBed.runInInjectionContext(() => inject(Injector))
    expect(injectRunMutation({ injector }).isPending()).toBe(false)
    expect(() => injectRunMutation()).toThrow('injectRunMutation')
  })
})
