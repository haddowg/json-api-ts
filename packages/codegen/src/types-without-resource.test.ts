import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { indexBases, resourceType, writeOnlyBases } from './type-bases'
import { type DocumentName, documentPath, graftedWitness } from '../test/documents'
import { pruneUnreferencedSchemas } from '../test/prune'

const scratch = mkdtempSync(join(tmpdir(), 'json-api-unrendered-types-'))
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

const load = (name: DocumentName): OpenApiDocument =>
  JSON.parse(readFileSync(documentPath(name), 'utf8')) as OpenApiDocument

/** Build a document's descriptor, collecting any warning the codegen prints. */
function describeDocument(doc: OpenApiDocument) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const descriptor = buildDescriptor(doc)
  const warned = warn.mock.calls.map((call) => String(call[0]))
  warn.mockRestore()
  return { descriptor, warned }
}

const schemasOf = (doc: OpenApiDocument): Record<string, SchemaObject> => doc.components!.schemas!

/** The types a document's write components name that no resource schema does. */
const unrendered = (doc: OpenApiDocument): [string, string][] => {
  const schemas = schemasOf(doc)
  const rendered = new Set(
    Object.entries(schemas).flatMap(([name, schema]) => resourceType(name, schema) ?? []),
  )
  return [...writeOnlyBases(schemas, rendered)]
}

const catalog = load('music-catalog.openapi.json')
const prunedCatalog = pruneUnreferencedSchemas(catalog)
const witness = graftedWitness('54-unreferenced-schemas') as unknown as OpenApiDocument
const baseline = graftedWitness('baseline-54-unreferenced-schemas') as unknown as OpenApiDocument

/**
 * A server leaves out every schema component nothing references, a type's `<Type>Resource`
 * with its attributes and links included when no response renders the type. Core's witness has
 * such a type, `takedowns`. The pinned catalog still declares every resource schema, so it is
 * pruned here the same way to make `reissues` one.
 */
describe('types with no resource schema', () => {
  it('finds no such type in a document that declares every resource schema', () => {
    for (const name of [
      'music-catalog.openapi.json',
      'music-catalog-admin.openapi.json',
      'contract-witness.json',
      'contract-witness-baseline.json',
    ] as const) {
      expect(unrendered(load(name)), name).toEqual([])
    }
  })

  it('reads the documents without a warning', () => {
    expect(describeDocument(prunedCatalog).warned).toEqual([])
    expect(describeDocument(witness).warned).toEqual([])
    expect(describeDocument(baseline).warned).toEqual([])
  })

  it('has nothing left to prune in core’s witnesses', () => {
    for (const doc of [witness, baseline]) {
      expect(Object.keys(schemasOf(pruneUnreferencedSchemas(doc)))).toEqual(
        Object.keys(schemasOf(doc)),
      )
    }
  })

  describe('the witness’s action input type', () => {
    // `takedowns` is the body of `videos`' `takedown` action and nothing else.
    for (const [label, doc] of [
      ['witness', witness],
      ['baseline witness', baseline],
    ] as const) {
      it(`reads takedowns from its create request in the ${label}`, () => {
        const names = Object.keys(schemasOf(doc)).filter((name) => name.startsWith('Takedowns'))
        expect(names).toEqual(['TakedownsCreateAttributes', 'TakedownsCreateRequest'])
        expect(unrendered(doc)).toEqual([['takedowns', 'Takedowns']])
        const { descriptor } = describeDocument(doc)
        expect(descriptor['takedowns']).toEqual({
          attributes: {},
          relations: {},
          paths: {},
          paginator: 'none',
          clientId: 'forbidden',
        })
        expect(descriptor['videos']!.actions!['takedown']).toMatchObject({
          path: '/videos/{id}/-actions/takedown',
          input: 'document',
          inputType: 'takedowns',
        })
      })
    }

    it('types the action’s input from the type’s create attributes', () => {
      const { descriptor } = describeDocument(witness)
      const source = emit(witness, descriptor)
      expect(source).toContain('export interface TakedownsCreateAttributes {')
      expect(source).toContain('takedowns: { create: TakedownsCreateAttributes }')
      expect(source).toContain('export interface TakedownsAttributes {}')
      const probes = [
        "const api = createClient({ baseUrl: 'https://api.example' })",
        "declare const input: CreateInput<ResourceMap, WriteAttributes, 'takedowns'>",
        'export async function probe(): Promise<void> {',
        "  await api.videos.id('1').actions.takedown(input)",
        '  // @ts-expect-error -- the input is a takedown, with no member it does not declare.',
        "  await api.videos.id('1').actions.takedown({ ...input, undeclared: true })",
        '}',
      ]
      const header = "import type { CreateInput } from '@haddowg/json-api-client'\n"
      expect(typecheck(`${header}${source}\n${probes.join('\n')}\n`)).toEqual([])
      expect(emitZod(witness, descriptor, () => {})).toContain(
        'takedowns: { create: takedownsCreateSchema },',
      )
    })

    it('keeps healthcheck, which a read now renders', () => {
      expect(schemasOf(witness)).toHaveProperty('HealthcheckResource')
      expect(describeDocument(witness).descriptor['healthcheck']!.paths).toEqual({
        fetchOne: '/healthcheck/{id}',
      })
    })
  })

  describe('a type that is only an action’s document input', () => {
    // The catalog's `reissues` is the body of `albums`' `reissue` action and nothing else.
    const { descriptor } = describeDocument(prunedCatalog)
    const source = emit(prunedCatalog, descriptor)

    it('loses its resource, attributes and links, and keeps its create request', () => {
      const names = (doc: OpenApiDocument) =>
        Object.keys(schemasOf(doc)).filter((name) => name.startsWith('Reissues'))
      expect(names(catalog)).toEqual(
        expect.arrayContaining(['ReissuesResource', 'ReissuesAttributes', 'ReissuesResourceLinks']),
      )
      expect(names(prunedCatalog)).toEqual(['ReissuesCreateAttributes', 'ReissuesCreateRequest'])
      expect(unrendered(prunedCatalog)).toEqual([['reissues', 'Reissues']])
      expect(indexBases(schemasOf(prunedCatalog)).get('reissues')).toBe('Reissues')
    })

    it('keeps a descriptor entry with no read attributes', () => {
      expect(descriptor['reissues']).toEqual({
        attributes: {},
        relations: {},
        paths: {},
        paginator: 'none',
        clientId: 'forbidden',
      })
      expect(descriptor['albums']!.actions!['reissue']).toMatchObject({
        input: 'document',
        inputType: 'reissues',
      })
    })

    it('changes nothing else in the descriptor', () => {
      const full = describeDocument(catalog).descriptor
      expect(descriptor).toEqual({
        ...full,
        reissues: { ...descriptor['reissues'] },
      })
      expect(full['reissues']).toMatchObject({
        attributes: { releasedAt: 'date-time' },
        nullable: ['releasedAt'],
      })
    })

    it('still types the action’s input from the type’s create attributes', () => {
      expect(source).toContain('export interface ReissuesCreateAttributes {')
      expect(source).toContain('reissues: { create: ReissuesCreateAttributes }')
      expect(source).toContain('export interface ReissuesAttributes {}')
      const probes = [
        "const api = createClient({ baseUrl: 'https://api.example' })",
        'export async function probe(): Promise<void> {',
        "  const album = await api.albums.id('1').actions.reissue({ releasedAt: '2001-10-01T00:00:00+00:00' })",
        '  const title: string | null = album.title',
        '  void title',
        '  // @ts-expect-error -- the input takes the create attributes and nothing else.',
        "  await api.albums.id('1').actions.reissue({ releasedAt: '2001-10-01T00:00:00+00:00', label: 'x' })",
        '  // @ts-expect-error -- releasedAt is required.',
        "  await api.albums.id('1').actions.reissue({})",
        '}',
      ]
      expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
    })

    it('still emits its Zod create schema', () => {
      const zod = emitZod(prunedCatalog, descriptor, () => {})
      expect(zod).toContain('export const reissuesCreateSchema = z.object({')
      expect(zod).toContain('reissues: { create: reissuesCreateSchema },')
      // Only the header's hash of the document differs.
      const body = (code: string): string => code.replace(/Spec hash: .*\n/, '')
      expect(body(zod)).toBe(body(emitZod(catalog, describeDocument(catalog).descriptor, () => {})))
    })
  })

  describe('a type that is only linkage', () => {
    // The witness's people link to `companies`, which has a resource identifier and no resource.
    // A registered type nothing renders looks the same once its resource schema is left out, so
    // it reads as a type this API does not serve does.
    it('stays out of the descriptor, and its relation still names it', () => {
      for (const doc of [witness, baseline]) {
        const names = Object.keys(schemasOf(doc)).filter((name) => name.startsWith('Companies'))
        expect(names).toContain('CompaniesResourceIdentifier')
        expect(names).not.toContain('CompaniesResource')
        const { descriptor, warned } = describeDocument(doc)
        expect(warned).toEqual([])
        expect(descriptor).not.toHaveProperty('companies')
        expect(descriptor['people']!.relations['company']).toMatchObject({
          cardinality: 'one',
          types: ['companies'],
        })
      }
    })
  })

  describe('a type only its writes name', () => {
    /** A document whose `notes` are written and never rendered. */
    const document = (schemas: Record<string, SchemaObject>, paths: object = {}): OpenApiDocument =>
      ({
        openapi: '3.1.0',
        info: { title: 'Notes', version: '1', 'x-generator': { contract: 54 } },
        paths,
        components: {
          schemas: {
            PeopleResource: {
              type: 'object',
              properties: {
                type: { const: 'people' },
                id: { type: 'string' },
                attributes: { $ref: '#/components/schemas/PeopleAttributes' },
              },
            },
            PeopleAttributes: { type: 'object', properties: { name: { type: 'string' } } },
            PeopleResourceIdentifier: {
              type: 'object',
              properties: { type: { const: 'people' }, id: { type: 'string' } },
            },
            NotesAuthorRelationship: {
              type: 'object',
              properties: {
                data: {
                  anyOf: [
                    { $ref: '#/components/schemas/PeopleResourceIdentifier' },
                    { type: 'null' },
                  ],
                },
              },
            },
            ...schemas,
          },
        },
      }) as unknown as OpenApiDocument

    const body = (ref: string) => ({
      requestBody: { content: { 'application/vnd.api+json': { schema: { $ref: ref } } } },
      responses: { '204': { description: 'No content.' } },
    })
    const request = (attributes: string): SchemaObject =>
      ({
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              type: { const: 'notes' },
              attributes: { $ref: `#/components/schemas/${attributes}` },
              relationships: {
                type: 'object',
                properties: { author: { $ref: '#/components/schemas/NotesAuthorRelationship' } },
              },
            },
          },
        },
      }) as unknown as SchemaObject
    const attributes: SchemaObject = { type: 'object', properties: { text: { type: 'string' } } }

    it('reads a created type from its create request, with its path and relations', () => {
      const doc = document(
        { NotesCreateRequest: request('NotesCreateAttributes'), NotesCreateAttributes: attributes },
        {
          '/notes': {
            post: {
              operationId: 'create.notes',
              ...body('#/components/schemas/NotesCreateRequest'),
            },
          },
        },
      )
      const { descriptor, warned } = describeDocument(doc)
      expect(warned).toEqual([])
      expect(descriptor['notes']).toMatchObject({
        attributes: {},
        paths: { create: '/notes' },
        clientId: 'optional',
        relations: { author: { cardinality: 'one', types: ['people'], writeOnly: true } },
      })
      const source = emit(doc, descriptor)
      expect(source).toContain('notes: { create: NotesCreateAttributes }')
      const probes = [
        "const api = createClient({ baseUrl: 'https://api.example' })",
        'export async function probe(): Promise<void> {',
        "  await api.notes.create({ text: 'Hi', author: { type: 'people', id: '1' } })",
        '  // @ts-expect-error -- an author is a person.',
        "  await api.notes.create({ text: 'Hi', author: { type: 'notes', id: '1' } })",
        '}',
      ]
      expect(typecheck(`${source}\n${probes.join('\n')}\n`)).toEqual([])
    })

    it('reads an updated type from its update request', () => {
      const doc = document(
        { NotesUpdateRequest: request('NotesUpdateAttributes'), NotesUpdateAttributes: attributes },
        {
          '/notes/{id}': {
            patch: {
              operationId: 'update.notes',
              ...body('#/components/schemas/NotesUpdateRequest'),
            },
          },
        },
      )
      expect(describeDocument(doc).descriptor['notes']).toMatchObject({
        attributes: {},
        paths: { update: '/notes/{id}' },
        clientId: 'forbidden',
      })
    })

    it('reads a type only a batch writes from its atomic resource object', () => {
      const doc = document({
        NotesAtomicAdd: {
          type: 'object',
          properties: { type: { const: 'notes' }, attributes: attributes },
        } as unknown as SchemaObject,
      })
      expect(indexBases(schemasOf(doc)).get('notes')).toBe('Notes')
      expect(describeDocument(doc).descriptor).toHaveProperty('notes')
    })

    it('prefers the resource schema when the document has one', () => {
      const doc = document({
        NotesCreateRequest: request('NotesCreateAttributes'),
        NotesCreateAttributes: attributes,
        MemoResource: {
          type: 'object',
          properties: {
            type: { const: 'notes' },
            id: { type: 'string' },
            attributes: { $ref: '#/components/schemas/MemoAttributes' },
          },
        } as unknown as SchemaObject,
        MemoAttributes: attributes,
      })
      expect(indexBases(schemasOf(doc)).get('notes')).toBe('Memo')
      expect(describeDocument(doc).descriptor['notes']!.attributes).toEqual({ text: 'string' })
    })
  })
})
