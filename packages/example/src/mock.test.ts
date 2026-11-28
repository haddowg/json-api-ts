/**
 * Mocking resources for tests and stories: plain data in, a materialised resource out, typed by the
 * include it stands for.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  mockCollection,
  mockResource,
  type PlaylistsOrderedTracksPendingPivot,
  type PlaylistsOrderedTracksPivot,
  type Resource,
  type ResourceData,
} from './generated/music-catalog.gen'

const airbag = {
  type: 'tracks',
  id: 't1',
  title: 'Airbag',
  displayTitle: '1. Airbag',
  durationSeconds: 284,
  explicit: false,
  genres: ['alternative'],
  previewOffset: null,
  trackNumber: 1,
} satisfies ResourceData<'tracks'>

describe('mockResource', () => {
  const playlist = mockResource(
    {
      type: 'playlists',
      id: 'p1',
      title: 'Road trip',
      slug: 'road-trip',
      public: true,
      externalId: null,
      orderedTracks: [
        { ...airbag, $pivot: { position: 1, weight: null, addedAt: '2026-11-01T09:00:00Z' } },
      ],
    },
    { include: ['orderedTracks'] },
  )

  it('is typed as the read with that include', () => {
    expectTypeOf(playlist).toEqualTypeOf<Resource<'playlists', 'orderedTracks'>>()
  })

  it("hydrates the nested data and reads each member's pivot back", () => {
    const track = playlist.orderedTracks[0]!
    expect(track.title).toBe('Airbag')
    expect(track.$pivot.position).toBe(1)
    expectTypeOf(track.$pivot).toEqualTypeOf<
      PlaylistsOrderedTracksPivot | PlaylistsOrderedTracksPendingPivot
    >()
  })

  it('requires the relations the include names', () => {
    mockResource(
      // @ts-expect-error — `include: ['orderedTracks']` reads always carry `orderedTracks`.
      { type: 'playlists', id: 'p1', title: 'x', slug: 'x', public: true, externalId: null },
      { include: ['orderedTracks'] },
    )
  })
})

describe('mockCollection', () => {
  it('is a typed list of resources', () => {
    const tracks = mockCollection('tracks', [airbag])
    expectTypeOf(tracks[0]!.title).toEqualTypeOf<string>()
    expect(tracks.map((t) => t.title)).toEqual(['Airbag'])
  })
})
