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

/**
 * Core's contract witness from the pull request that adds `required: ["data"]` to a to-many that
 * always renders its linkage, built by applying the recorded changes to the pinned witness. Each
 * change sets the value at a path. Read the pinned witness instead once a core release carries it.
 */
export function renderedLinkageWitness(): Record<string, unknown> {
  const doc = JSON.parse(readFileSync(documentPath('contract-witness.json'), 'utf8')) as Record<
    string,
    unknown
  >
  const changes = JSON.parse(
    readFileSync(new URL('fixtures/contract-witness-50.graft.json', import.meta.url), 'utf8'),
  ) as { path: string[]; value: unknown }[]
  for (const { path, value } of changes) {
    let node = doc
    for (const key of path.slice(0, -1)) {
      node = node[key] as Record<string, unknown>
    }
    node[path.at(-1)!] = value
  }
  return doc
}
