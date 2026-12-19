import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath, graftedWitness } from '../test/documents'

const scratch = mkdtempSync(join(tmpdir(), 'json-api-contract-55-'))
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

const witness = graftedWitness('55-no-self-link') as unknown as OpenApiDocument
const baseline = JSON.parse(
  readFileSync(documentPath('contract-witness-baseline.json'), 'utf8'),
) as OpenApiDocument

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const descriptor = buildDescriptor(witness)
const source = emit(witness, descriptor)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()

const schemas = witness.components!.schemas!

/** A generated module without the document hash its header names. */
const body = (module: string): string => module.replace(/Spec hash: .*/, '')

/**
 * Core's witness gives `reactions` a create endpoint and opts it out of its resource objects'
 * `self` link. Its resource schema refers to an open `ReactionsResourceLinks` that names no
 * `self`, the component a type with no endpoint of its own already has, where a type that renders
 * the link refers to the shared `ResourceLinks`.
 */
describe('a type with paths and no self link (generator contract 55)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 55 })
    // No type of the baseline witness opts out of its self link, so it keeps the baseline stamp.
    expect(baseline.info!['x-generator']).toEqual({ contract: 54 })
    expect(checkContract(witness)).toBeUndefined()
    expect(checkContract(baseline)).toBeUndefined()
    expect(warned).toEqual([])
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 56 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 55')
  })

  it('reads the shape the witness gives reactions', () => {
    expect(Object.keys(witness.paths!['/reactions']!)).toEqual(['post'])
    expect((schemas['ReactionsResource']!.properties!['links'] as SchemaObject).$ref).toBe(
      '#/components/schemas/ReactionsResourceLinks',
    )
    const links = schemas['ReactionsResourceLinks']!
    expect(links.properties).toBeUndefined()
    expect(links.allOf).toBeUndefined()
    expect(links.additionalProperties).toEqual({ $ref: '#/components/schemas/LinkObject' })
    // A type that renders the link still refers to the shared component, which names it.
    expect((schemas['TagsResource']!.properties!['links'] as SchemaObject).$ref).toBe(
      '#/components/schemas/ResourceLinks',
    )
    expect(schemas['ResourceLinks']!.properties).toHaveProperty('self')
  })

  it('describes the type by its paths, with no declared link', () => {
    expect(descriptor['reactions']).toEqual({
      attributes: { emoji: 'string' },
      relations: {},
      paths: { create: '/reactions' },
      paginator: 'none',
      clientId: 'forbidden',
      nullable: ['emoji'],
    })
    expect(source).not.toContain('ReactionsLinks')
    expect(source).not.toContain('ReactionsResourceLinks')
    expect(source).toContain('reactions: { create: ReactionsCreateAttributes }')
  })

  it('generates the same module as with the link rendered', () => {
    const rendered = structuredClone(witness)
    ;(rendered.components!.schemas!['ReactionsResource']!.properties!['links'] as SchemaObject) = {
      $ref: '#/components/schemas/ResourceLinks',
    }
    delete rendered.components!.schemas!['ReactionsResourceLinks']
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(body(emit(rendered, buildDescriptor(rendered)))).toBe(body(source))
    quiet.mockRestore()
  })

  it('compiles to a client whose created reaction may have no self link', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      'export async function probe(): Promise<void> {',
      "  const made = await api.reactions.create({ emoji: '+1' })",
      '  const self: string | undefined = made.$self',
      '  // @ts-expect-error -- no resource is typed as always carrying a self link.',
      '  const always: string = made.$self',
      '  const link = made.$links?.self',
      '  const emoji: string | null = made.emoji',
      '  void [self, always, link, emoji]',
      '}',
    ]
    expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('emits its Zod schemas', () => {
    const zod = emitZod(witness, descriptor, () => {})
    expect(zod).toContain('reactions')
  })
})
