/**
 * What an editor shows when you hover a value typed by the generated client. Each case compiles a
 * snippet against `src/generated/music-catalog.gen.ts` and reads the language service's quick info,
 * the same text VS Code puts in its tooltip.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const snippetPath = join(here, '__hover__.ts')

let service: ts.LanguageService
let snippet = ''
let version = 0

beforeAll(() => {
  const configPath = join(here, '..', 'tsconfig.json')
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: () => undefined,
    },
  )!
  service = ts.createLanguageService({
    getScriptFileNames: () => [snippetPath],
    getScriptVersion: () => String(version),
    getScriptSnapshot: (file) => {
      if (file === snippetPath) {
        return ts.ScriptSnapshot.fromString(snippet)
      }
      const text = ts.sys.readFile(file)
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
    },
    getCurrentDirectory: () => dirname(configPath),
    getCompilationSettings: () => config.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (file) => file === snippetPath || ts.sys.fileExists(file),
    readFile: (file) => (file === snippetPath ? snippet : ts.sys.readFile(file)),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  })
})

/** The quick info for each `const`/`type` the snippet declares, by name. */
function hover(source: string): Record<string, string> {
  version++
  snippet = `import { createClient } from './generated/music-catalog.gen'
const client = createClient({ baseUrl: 'https://music.example' })
${source}`
  const errors = service.getSemanticDiagnostics(snippetPath)
  expect(errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([])
  const out: Record<string, string> = {}
  for (const match of snippet.matchAll(/(?:const|type) (\w+)/g)) {
    const info = service.getQuickInfoAtPosition(snippetPath, match.index + match[0].length - 1)
    out[match[1]!] = ts.displayPartsToString(info?.displayParts)
  }
  return out
}

describe('hovering a generated client', () => {
  it('shows a read result as its fields, never the descriptor', () => {
    const shown = hover(`
export async function read() {
  const album = await client.albums.get('1', { include: ['artist'] })
  return album
}`)
    expect(shown['client']).toBe(
      'const client: Client<ResourceMap, ReadTypes, WriteAttributes, ActionTypes, ErrorCode, Record<never, never>, ErrorCodeByOperation>',
    )
    const album = shown['album']!
    expect(album).toMatch(/^const album: \{\n {4}type: "albums";\n {4}id: string;\n/)
    expect(album).toContain('    title: string;\n')
    expect(album).toContain('    status: AlbumStatus;\n')
    // An excluded to-many lists identifiers; the included `artist` is a nested object.
    expect(album).toContain('    tracks: readonly (ResourceIdentifier<"tracks"> & EdgeMethods<')
    expect(album).toContain('    artist: ({\n')
    expect(album).toMatch(/\} & ResourceMethods<\.\.\.>$/)
    expect(album).not.toContain('readonly attributes')
  }, 60_000)

  it('names a resource and its plain data by hand', () => {
    const shown = hover(`
import type { Pivot, Resource, ResourceData } from './generated/music-catalog.gen'
type AlbumPage = Resource<'albums', 'artist' | 'tracks.album'>
type TrackPivot = Pivot<'playlists', 'orderedTracks'>
export async function read() {
  const fetched: AlbumPage = await client.albums.get('1', { include: ['artist', 'tracks.album'] })
  const data: ResourceData<'albums', 'artist' | 'tracks.album'> = fetched
  return data
}
export const mock = {
  type: 'playlists',
  id: 'p1',
  title: 'Road trip',
  slug: 'road-trip',
  public: true,
  externalId: null,
  orderedTracks: [
    {
      type: 'tracks',
      id: 't1',
      title: 'Airbag',
      displayTitle: '1. Airbag',
      durationSeconds: 284,
      explicit: false,
      genres: ['alternative'],
      previewOffset: null,
      trackNumber: 1,
      $pivot: { position: 1, weight: null, addedAt: '2026-11-01T09:00:00Z' },
    },
  ],
} satisfies ResourceData<'playlists', 'orderedTracks'>`)
    expect(shown['fetched']).toMatch(/^const fetched: \{\n {4}type: "albums";/)
    expect(shown['fetched']).toContain('    tracks: readonly ({\n        type: "tracks";')
    expect(shown['TrackPivot']).toBe('type TrackPivot = PlaylistsOrderedTracksPivot')
  }, 60_000)

  it("names a member's pivot", () => {
    const shown = hover(`
export async function read() {
  const playlist = await client.playlists.get('p1', { include: ['orderedTracks'] })
  const pivot = playlist.orderedTracks[0]!.$pivot
  return pivot
}`)
    expect(shown['pivot']).toBe(
      'const pivot: PlaylistsOrderedTracksPivot | PlaylistsOrderedTracksPendingPivot',
    )
  }, 60_000)
})
