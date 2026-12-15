import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { type DocumentName, documentPath } from '../test/documents'

/**
 * Core's contract witness cut down to bookings, rooms, people and videos, then edited the way
 * core projects a type the server leaves out of atomic batches: rooms and people have no
 * `AtomicAdd` or `AtomicUpdate` component, are missing from the add and update `data` unions and
 * from `AtomicResult`, and a `not` on `ref.type` rules them out of the shared remove and
 * relationship kinds. `AtomicIdentifier` still lists them. Bookings is ruled out of the shared
 * kinds too, but has atomic kinds of its own for every operation, so a batch may still write it.
 */
const fixture = (): OpenApiDocument =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../test/fixtures/atomic-excluded.openapi.json', import.meta.url)),
      'utf8',
    ),
  ) as OpenApiDocument

/**
 * The bundle example's document as the server exports it with `catalog-exports` left out of atomic
 * batches, since its persister can't join a transaction. Cut down to catalog-exports and genres,
 * with the add and update unions and `AtomicResult` pruned to them. The `not` on each shared kind's
 * `ref` is as exported: one branch, inside an `allOf` beside the kind's own `ref`.
 */
const exported = (): OpenApiDocument =>
  JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL('../test/fixtures/atomic-excluded-export.openapi.json', import.meta.url),
      ),
      'utf8',
    ),
  ) as OpenApiDocument

const schemasOf = (doc: OpenApiDocument): Record<string, SchemaObject> => doc.components!.schemas!

const scratch = mkdtempSync(join(tmpdir(), 'json-api-atomic-excluded-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Type-check a generated module against the client's source, returning the error messages. */
function typecheck(code: string): string[] {
  const file = join(scratch, 'client.gen.ts')
  writeFileSync(file, code)
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    paths: {
      '@haddowg/json-api-client': [
        fileURLToPath(new URL('../../client/src/index.ts', import.meta.url)),
      ],
    },
  })
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
}

describe('the operations an atomic batch may carry per type', () => {
  it('records the operations the server leaves a type out of', () => {
    const descriptor = buildDescriptor(fixture())
    // Rooms has no relation, so no relationship operation applies to it.
    expect(descriptor['rooms']?.atomicExcluded).toEqual(['create', 'update', 'delete'])
    expect(descriptor['people']?.atomicExcluded).toEqual([
      'create',
      'update',
      'delete',
      'addRelationship',
      'updateRelationship',
      'removeRelationship',
    ])
    expect(descriptor['videos']).not.toHaveProperty('atomicExcluded')
    expect(descriptor['bookings']).not.toHaveProperty('atomicExcluded')
  })

  it('reads the document the server exports', () => {
    const descriptor = buildDescriptor(exported())
    // Catalog exports are created and deleted, never updated, and have no relation.
    expect(descriptor['catalog-exports']?.atomicExcluded).toEqual(['create', 'delete'])
    expect(
      Object.entries(descriptor)
        .filter(([type, entry]) => type !== 'catalog-exports' && entry.atomicExcluded)
        .map(([type]) => type),
    ).toEqual([])
  })

  it('reads a kind no type can take, which the server leaves out', () => {
    const doc = exported()
    const union = schemasOf(doc)['AtomicOperation']!
    schemasOf(doc)['AtomicOperation'] = {
      ...union,
      oneOf: union.oneOf!.filter((kind) => kind.$ref !== '#/components/schemas/AtomicAddOperation'),
    }
    expect(buildDescriptor(doc)['genres']?.atomicExcluded).toEqual(['create'])
  })

  it('excludes every operation when the batch takes no type', () => {
    const doc = exported()
    schemasOf(doc)['AtomicOperation'] = { description: 'One operation in the batch.', not: {} }
    const descriptor = buildDescriptor(doc)
    expect(descriptor['genres']?.atomicExcluded).toEqual(['create', 'update', 'delete'])
    expect(descriptor['catalog-exports']?.atomicExcluded).toEqual(['create', 'delete'])
  })

  it.each<[DocumentName, string[]]>([
    ['music-catalog.openapi.json', ['catalog-exports']],
    ['music-catalog-admin.openapi.json', []],
    ['contract-witness.json', ['bookings', 'tags']],
    ['contract-witness-baseline.json', []],
  ])('records exclusions only for the types %s leaves out', (name, types) => {
    const doc = JSON.parse(readFileSync(documentPath(name), 'utf8')) as OpenApiDocument
    const excluded = Object.entries(buildDescriptor(doc))
      .filter(([, descriptor]) => descriptor.atomicExcluded !== undefined)
      .map(([type]) => type)
    expect(excluded).toEqual(types)
  })

  it('reads each operation on its own', () => {
    const doc = fixture()
    const union = schemasOf(doc)['AtomicOperation']!
    // Without its own remove kind, bookings is left only the shared one, which rules it out.
    schemasOf(doc)['AtomicOperation'] = {
      ...union,
      oneOf: union.oneOf!.filter(
        (kind) => kind.$ref !== '#/components/schemas/BookingsAtomicRemoveOperation',
      ),
    }
    expect(buildDescriptor(doc)['bookings']?.atomicExcluded).toEqual(['delete'])
  })

  it('records nothing for a document with no atomic endpoint', () => {
    const doc = fixture()
    delete doc.paths!['/operations']
    const descriptor = buildDescriptor(doc)
    expect(Object.values(descriptor).filter((type) => type.atomicExcluded !== undefined)).toEqual(
      [],
    )
  })

  it('narrows the generated client to the types a batch may write', () => {
    const doc = fixture()
    const source = emit(doc, buildDescriptor(doc))
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      '  await api.atomic((tx) => {',
      "    tx.create({ type: 'videos' } as never)",
      "    tx.delete({ type: 'videos', id: '1' })",
      "    tx.update({ type: 'bookings', id: '1' } as never)",
      "    tx.delete({ type: 'rooms', id: '1' })",
      "    tx.rel({ type: 'people', id: '1' }, 'company')",
      '  })',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([
      `Type '"rooms"' is not assignable to type '"atomic batches can't delete rooms"'.`,
      `Type '"people"' is not assignable to type '"atomic batches can't change relationships of people"'.`,
    ])
  })
})
