import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/**
 * The server documents the tests read, each from the exact version of its package pinned in
 * the workspace root: the bundle's music-catalog example (`@haddowg/json-api-symfony-specs`)
 * and core's contract witness (`@haddowg/json-api-witness`).
 */
const DOCUMENTS = {
  'music-catalog.openapi.json': '@haddowg/json-api-symfony-specs/music-catalog.openapi.json',
  'music-catalog.schemas.json': '@haddowg/json-api-symfony-specs/music-catalog.schemas.json',
  'music-catalog-admin.openapi.json':
    '@haddowg/json-api-symfony-specs/music-catalog-admin.openapi.json',
  'music-catalog-admin.schemas.json':
    '@haddowg/json-api-symfony-specs/music-catalog-admin.schemas.json',
  'contract-witness.json': '@haddowg/json-api-witness/contract-witness.json',
  'contract-witness-baseline.json': '@haddowg/json-api-witness/contract-witness-baseline.json',
} as const

export type DocumentName = keyof typeof DOCUMENTS

/** The installed path of a pinned server document. */
export function documentPath(name: DocumentName): string {
  return require.resolve(DOCUMENTS[name])
}

/** The grafts recorded from core pull requests whose witness no pinned release carries yet. */
export type WitnessGraft = '52-atomic-types' | '53-wider-reads' | 'baseline-53-wider-reads'

/**
 * Core's contract witness from unreleased pull requests, built by applying the changes recorded in
 * `fixtures/contract-witness-<graft>.graft.json` to the pinned witness, in order. A `baseline-`
 * graft applies to the pinned baseline witness instead. Each change sets the value at a path, or
 * removes it. Read the pinned witness instead, and delete the graft, once a core release carries it.
 */
export function graftedWitness(...grafts: WitnessGraft[]): Record<string, unknown> {
  const baseline = grafts.every((graft) => graft.startsWith('baseline-'))
  const doc = JSON.parse(
    readFileSync(
      documentPath(baseline ? 'contract-witness-baseline.json' : 'contract-witness.json'),
      'utf8',
    ),
  ) as Record<string, unknown>
  for (const graft of grafts) {
    const changes = JSON.parse(
      readFileSync(
        new URL(`fixtures/contract-witness-${graft}.graft.json`, import.meta.url),
        'utf8',
      ),
    ) as ({ path: string[]; value: unknown } | { path: string[]; remove: true })[]
    for (const change of changes) {
      let node = doc
      for (const key of change.path.slice(0, -1)) {
        node = node[key] as Record<string, unknown>
      }
      const last = change.path.at(-1)!
      if ('remove' in change) {
        delete node[last]
      } else {
        node[last] = change.value
      }
    }
  }
  return doc
}
