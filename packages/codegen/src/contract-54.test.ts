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
import { documentPath } from '../test/documents'

const scratch = mkdtempSync(join(tmpdir(), 'json-api-contract-54-'))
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

const load = (name: 'contract-witness.json' | 'contract-witness-baseline.json'): OpenApiDocument =>
  JSON.parse(readFileSync(documentPath(name), 'utf8')) as OpenApiDocument
const witness = load('contract-witness.json')
const baseline = load('contract-witness-baseline.json')

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const descriptor = buildDescriptor(witness)
const source = emit(witness, descriptor)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()

const schemas = witness.components!.schemas!
const relationships = (schema: SchemaObject): Record<string, SchemaObject> =>
  (schema.properties!['relationships'] as SchemaObject).properties as Record<string, SchemaObject>
const requestRelationships = (request: string): Record<string, SchemaObject> =>
  relationships(schemas[request]!.properties!['data'] as SchemaObject)

/**
 * Core's witness gives `people` three to-ones. An update may clear `mentor` and `sponsor` but
 * never point them at another person, so its request, the atomic `update` and their relationship
 * `PATCH` narrow their linkage to `null`. An update may re-point `manager` but never clear it. A
 * create takes a person or `null` for all three.
 */
describe('to-ones an update may only clear (generator contract 54)', () => {
  it('reads core’s document without a warning, and warns past it', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 54 })
    // Every document a server projects carries 54, with a clear-only to-one or without.
    expect(baseline.info!['x-generator']).toEqual({ contract: 54 })
    expect(buildDescriptor(baseline)['people']!.relations).not.toHaveProperty('mentor')
    expect(checkContract(witness)).toBeUndefined()
    expect(checkContract(baseline)).toBeUndefined()
    expect(warned).toEqual([])
    const newer = { ...witness, info: { ...witness.info!, 'x-generator': { contract: 55 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 54')
  })

  it('reads the shapes the witness gives the three relations', () => {
    const update = requestRelationships('PeopleUpdateRequest')
    const create = requestRelationships('PeopleCreateRequest')
    const atomic = relationships(schemas['PeopleAtomicUpdate']!)
    for (const [name, component] of [
      ['mentor', 'PeopleMentorRelationship'],
      ['sponsor', 'PeopleSponsorRelationship'],
    ] as const) {
      expect(update[name]).toEqual({
        allOf: [
          { $ref: `#/components/schemas/${component}` },
          { properties: { data: { type: 'null' } } },
        ],
      })
      expect(atomic[name]).toEqual({
        type: 'object',
        properties: { data: { type: 'null' }, meta: { $ref: '#/components/schemas/Meta' } },
        required: ['data'],
      })
      expect(create[name]).toEqual({ $ref: `#/components/schemas/${component}` })
      const patch = witness.paths![`/people/{id}/relationships/${name}`]!.patch!
      expect(patch.operationId).toBe(`updateRelationship.people.${name}`)
      expect(patch.requestBody!.content!['application/vnd.api+json']!.schema).toEqual({
        allOf: [
          { $ref: `#/components/schemas/${component}Document` },
          { properties: { data: { type: 'null' } } },
        ],
      })
    }
    expect(update['manager']).toEqual({
      allOf: [
        { $ref: '#/components/schemas/PeopleManagerRelationship' },
        { properties: { data: { type: 'object' } } },
      ],
    })
    expect(atomic['manager']!.properties!['data']).toEqual({
      $ref: '#/components/schemas/PeopleAtomicIdentifier',
    })
    expect(create['manager']).toEqual({ $ref: '#/components/schemas/PeopleManagerRelationship' })
    expect(witness.paths!['/people/{id}/relationships/manager']).toHaveProperty('patch')
  })

  it('marks the update as taking only null for mentor and sponsor', () => {
    const relations = descriptor['people']!.relations
    for (const name of ['mentor', 'sponsor']) {
      expect(relations[name]).toMatchObject({
        cardinality: 'one',
        types: ['people'],
        nullOnlyOn: ['update'],
        mutations: { set: true },
      })
      for (const flag of ['nonNullOn', 'refusedOn', 'requiredOnCreate']) {
        expect(relations[name]).not.toHaveProperty(flag)
      }
    }
  })

  it('marks the update as refusing null for manager', () => {
    const manager = descriptor['people']!.relations['manager']!
    expect(manager).toMatchObject({
      cardinality: 'one',
      types: ['people'],
      nonNullOn: ['update'],
      mutations: { set: true },
    })
    for (const flag of ['nullOnlyOn', 'refusedOn', 'requiredOnCreate']) {
      expect(manager).not.toHaveProperty(flag)
    }
  })

  it('marks a relation a write request leaves out as refused there', () => {
    // An article's `locked` is in the create request and not in the update request.
    expect(requestRelationships('ArticlesCreateRequest')).toHaveProperty('locked')
    expect(requestRelationships('ArticlesUpdateRequest')).not.toHaveProperty('locked')
    expect(descriptor['articles']!.relations['locked']!.refusedOn).toEqual(['update'])
    const refused = Object.entries(descriptor).flatMap(([type, entry]) =>
      Object.entries(entry.relations)
        .filter(([, relation]) => relation.refusedOn !== undefined)
        .map(([name]) => `${type}.${name}`),
    )
    expect(refused).toEqual(['articles.locked'])
  })

  it('leaves a type with no write request unmarked', () => {
    const readOnly = structuredClone(witness)
    delete readOnly.components!.schemas!['ArticlesUpdateRequest']
    expect(buildDescriptor(readOnly)['articles']!.relations['locked']).not.toHaveProperty(
      'refusedOn',
    )
  })

  it('writes the flags into the generated descriptor', () => {
    const people = source.slice(source.indexOf('\n  people: {'))
    const relation = (name: string): string => {
      const from = people.slice(people.indexOf(`\n      ${name}: {`))
      return from.slice(0, from.indexOf('\n      },'))
    }
    expect(relation('mentor')).toMatch(/nullOnlyOn: \[\s*"update"\s*\]/)
    expect(relation('sponsor')).toMatch(/nullOnlyOn: \[\s*"update"\s*\]/)
    expect(relation('manager')).toMatch(/nonNullOn: \[\s*"update"\s*\]/)
    expect(relation('manager')).not.toContain('nullOnlyOn')
  })

  it('compiles to a client whose update takes only null for them', () => {
    const probes = [
      "const api = createClient({ baseUrl: 'https://api.example' })",
      "const other = { type: 'people', id: 'per-2' } as const",
      "declare const person: CreateInput<ResourceMap, WriteAttributes, 'people'>",
      'export async function probe(): Promise<void> {',
      "  await api.people.id('per-1').update({ mentor: null, sponsor: null })",
      '  // @ts-expect-error -- an update can clear a mentor but never re-point it.',
      "  await api.people.id('per-1').update({ mentor: other })",
      '  // @ts-expect-error -- nor a sponsor.',
      "  await api.people.id('per-1').update({ sponsor: other })",
      "  await api.people.id('per-1').update({ manager: other })",
      '  // @ts-expect-error -- an update can re-point a manager but never clear it.',
      "  await api.people.id('per-1').update({ manager: null })",
      '  // A create takes a person or null for all three.',
      '  await api.people.create({ ...person, mentor: other, sponsor: other, manager: other })',
      '  await api.people.create({ ...person, mentor: null, sponsor: null, manager: null })',
      '  await api.atomic((tx) => {',
      "    tx.update({ type: 'people', id: 'per-1', mentor: null, sponsor: null, manager: other })",
      '    // @ts-expect-error -- a batch update can only clear a mentor too.',
      "    tx.update({ type: 'people', id: 'per-1', mentor: other })",
      '    // @ts-expect-error -- and can never clear a manager.',
      "    tx.update({ type: 'people', id: 'per-1', manager: null })",
      "    tx.create({ ...person, type: 'people', mentor: other, sponsor: null, manager: other })",
      '  })',
      "  await api.people.id('per-1').rel('mentor').set(null)",
      '  // @ts-expect-error -- a set can only clear a mentor.',
      "  await api.people.id('per-1').rel('mentor').set(other)",
      "  await api.people.id('per-1').rel('manager').set(other)",
      '  // @ts-expect-error -- a set can never clear a manager.',
      "  await api.people.id('per-1').rel('manager').set(null)",
      '  // @ts-expect-error -- nor a company, which every update requires.',
      "  await api.people.id('per-1').rel('company').set(null)",
      '  await api.atomic((tx) => {',
      "    const target = { type: 'people', id: 'per-1' } as const",
      "    tx.rel(target, 'mentor').set(null)",
      '    // @ts-expect-error -- a batch set can only clear a mentor too.',
      "    tx.rel(target, 'mentor').set(other)",
      "    tx.rel(target, 'manager').set(other)",
      '    // @ts-expect-error -- and can never clear a manager.',
      "    tx.rel(target, 'manager').set(null)",
      '  })',
      '  // @ts-expect-error -- only a create sets the articles an article locks.',
      "  await api.articles.id('art-1').update({ locked: [] })",
      '}',
    ]
    const header = "import type { CreateInput } from '@haddowg/json-api-client'\n"
    expect(typecheck(`${header}${source}\n${probes.join('\n')}\n`)).toEqual([])
  })

  it('warns when a relationship PATCH and the update request disagree', () => {
    const differing = structuredClone(witness)
    const media =
      differing.paths!['/people/{id}/relationships/mentor']!.patch!.requestBody!.content![
        'application/vnd.api+json'
      ]!
    media.schema = { $ref: '#/components/schemas/PeopleMentorRelationshipDocument' }
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const relation = buildDescriptor(differing)['people']!.relations['mentor']!
    const messages = spy.mock.calls.map((call) => String(call[0]))
    spy.mockRestore()
    expect(messages).toEqual([
      'json-api codegen: relationship "mentor" takes a reference or null in its relationship PATCH and only null in the update request; typing its set from the update request.',
    ])
    expect(relation).toMatchObject({ nullOnlyOn: ['update'], mutations: { set: true } })
  })

  it('emits Zod update schemas taking only null for them', () => {
    const zod = emitZod(witness, descriptor, () => {})
    const schema = (name: string): string => {
      const from = zod.slice(zod.indexOf(`export const ${name} = z.object({`))
      return from.slice(0, from.indexOf('\n})'))
    }
    const update = schema('peopleUpdateSchema')
    expect(update).toContain('mentor: z.exactOptional(z.null()),')
    expect(update).toContain('sponsor: z.exactOptional(z.null()),')
    expect(update).toContain('manager: z.exactOptional(peopleRefs["manager"]),')
    const create = schema('peopleCreateSchema')
    for (const name of ['mentor', 'sponsor', 'manager']) {
      expect(create).toContain(`${name}: z.exactOptional(peopleRefs["${name}"].nullable()),`)
    }
    expect(schema('articlesUpdateSchema')).toContain('locked: z.exactOptional(z.never()),')
  })
})
