import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import type { OpenApiDocument } from './openapi'
import { documentPath, graftedWitness } from '../test/documents'

const scratch = mkdtempSync(join(tmpdir(), 'json-api-contract-53-'))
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

/** The members of a generated interface, each line keyed by its name. */
function members(name: string, code: string): Record<string, string> {
  const body = new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(code)
  expect(body, name).not.toBeNull()
  const out: Record<string, string> = {}
  for (const line of body![1]!.split('\n').map((entry) => entry.trim())) {
    const member = /^(\w+)\??: (.*)$/.exec(line)
    if (member !== null) {
      out[member[1]!] = line
    }
  }
  return out
}

/** Build a document's descriptor and client, collecting any warning the codegen prints. */
function generate(doc: OpenApiDocument) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const descriptor = buildDescriptor(doc)
  const source = emit(doc, descriptor)
  const warned = warn.mock.calls.map((call) => String(call[0]))
  warn.mockRestore()
  return { descriptor, source, warned }
}

const pinned = buildDescriptor(
  JSON.parse(readFileSync(documentPath('contract-witness.json'), 'utf8')) as OpenApiDocument,
)
const witness = graftedWitness('53-wider-reads') as unknown as OpenApiDocument
const baseline = graftedWitness('baseline-53-wider-reads') as unknown as OpenApiDocument
const { descriptor, source, warned } = generate(witness)

/**
 * Core stops a constraint scoped to one write from narrowing the read schema, and reads a field
 * required on create as nullable unless it is `guaranteed()`. The witness's `title`, `name`,
 * `role` and `label`, the members of three nested article objects and two pivot fields now read
 * as nullable, and `revision` loses the `minimum` only its create takes. Both witnesses carry 53.
 */
describe('reads no write narrows (generator contract 53)', () => {
  it('reads both of core’s documents without a warning, and warns past them', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 53 })
    expect(baseline.info!['x-generator']).toEqual({ contract: 53 })
    expect(checkContract(witness)).toBeUndefined()
    expect(checkContract(baseline)).toBeUndefined()
    expect(warned).toEqual([])
    expect(generate(baseline).warned).toEqual([])
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 54 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 53')
  })

  it('marks the fields a create requires as nullable on the read', () => {
    const gained = (type: string): string[] =>
      (descriptor[type]?.nullable ?? []).filter(
        (field) => !(pinned[type]?.nullable ?? []).includes(field),
      )
    expect(gained('articles')).toEqual(['title'])
    expect(gained('people')).toEqual(['name'])
    expect(gained('credits')).toEqual(['role'])
    expect(gained('tags')).toEqual(['label'])
    expect(descriptor['articles']!.relations['tags']!.readPivot?.nullable).toContain('position')
    expect(descriptor['articles']!.relations['sponsors']!.readPivot?.nullable).toContain('rank')
  })

  it('types those reads with | null in the generated client', () => {
    expect(members('ArticlesAttributes', source)['title']).toBe('title: string | null')
    expect(members('ArticlesAttributes', source)['address']).toBe(
      'address: { street: string | null; city: string | null } | null',
    )
    expect(members('TagsAttributes', source)['label']).toBe('label: string | null')
    expect(members('PeopleAttributes', source)['name']).toBe('name: string | null')
  })

  it('still narrows a read by an in() that applies to both writes', () => {
    expect(members('ArticlesAttributes', source)['reviewStatus']).toBe(
      'reviewStatus: Extract<Status, "published" | "draft"> | null',
    )
  })

  it('reads a field only an update narrows with in() as the whole enum', () => {
    // The witness has no such field. Core's narrowed-enum document, whose read schema this
    // change leaves alone, has `reviewStage`, narrowed to `archived` on its update alone.
    const doc = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../test/fixtures/narrowed-enums.openapi.json', import.meta.url)),
        'utf8',
      ),
    ) as OpenApiDocument
    const code = emit(doc, buildDescriptor(doc))
    expect(members('ArticlesAttributes', code)['reviewStage']).toBe('reviewStage: Status')
    expect(members('ArticlesUpdateAttributes', code)['reviewStage']).toBe(
      'reviewStage?: Extract<Status, "archived">',
    )
  })

  it('reads the atomic exclusions from their shapes in a document stamped 53', () => {
    const both = graftedWitness('52-atomic-types', '53-wider-reads') as unknown as OpenApiDocument
    expect(both.info!['x-generator']).toEqual({ contract: 53 })
    const generated = generate(both)
    expect(generated.warned).toEqual([])
    expect(generated.descriptor['bookings']?.atomicExcluded).toContain('create')
    expect(generated.descriptor['tags']?.atomicExcluded).toContain('create')
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false',
      'export async function probe(): Promise<void> {',
      "  const tag = await api.tags.get('1')",
      '  const nullable: Same<typeof tag.label, string | null> = true',
      '  void nullable',
      '  await api.atomic((tx) => {',
      "    tx.delete({ type: 'tags', id: '1' })",
      '  })',
      '}',
    ]
    expect(typecheck(`${generated.source}\n${probes.join('\n')}\n`)).toEqual([
      `Type '"tags"' is not assignable to type '"atomic batches can't delete tags"'.`,
    ])
  })
})
