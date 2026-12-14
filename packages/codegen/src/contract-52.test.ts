import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import type { OpenApiDocument } from './openapi'
import { graftedWitness } from '../test/documents'

const witness = graftedWitness('52-atomic-types') as unknown as OpenApiDocument

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const descriptor = buildDescriptor(witness)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()

const scratch = mkdtempSync(join(tmpdir(), 'json-api-atomic-types-'))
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

/**
 * Core's witness leaves `bookings` and `tags` out of atomic batches. Neither has an `AtomicAdd` or
 * `AtomicUpdate` component, bookings loses the atomic kinds of its own its typed meta gave it, and
 * the shared remove and relationship kinds rule both out with a `not` on `ref.type`.
 */
describe('types left out of atomic batches (generator contract 52)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 52 })
    expect(checkContract(witness)).toBeUndefined()
    expect(warned).toEqual([])
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 53 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 52')
  })

  it('records every operation a batch can no longer carry for bookings and tags', () => {
    const all = [
      'create',
      'update',
      'delete',
      'addRelationship',
      'updateRelationship',
      'removeRelationship',
    ]
    expect(descriptor['bookings']?.atomicExcluded).toEqual(all)
    expect(descriptor['tags']?.atomicExcluded).toEqual(all)
  })

  it('lets a batch write every other type', () => {
    expect(
      Object.entries(descriptor)
        .filter(([, entry]) => entry.atomicExcluded !== undefined)
        .map(([type]) => type),
    ).toEqual(['bookings', 'tags'])
  })

  it('refuses them in the generated client', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      '  await api.atomic((tx) => {',
      "    tx.delete({ type: 'tags', id: '1' })",
      "    tx.rel({ type: 'bookings', id: '1' }, 'rooms')",
      "    tx.delete({ type: 'videos', id: '1' })",
      '  })',
      '}',
    ]
    expect(typecheck(`${emit(witness, descriptor)}\n${probes.join('\n')}\n`)).toEqual([
      `Type '"tags"' is not assignable to type '"atomic batches can't delete tags"'.`,
      `Type '"bookings"' is not assignable to type '"atomic batches can't change relationships of bookings"'.`,
    ])
  })
})
