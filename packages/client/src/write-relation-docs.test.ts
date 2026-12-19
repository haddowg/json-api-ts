/**
 * What an editor shows when you hover a relation in a write input. Each case compiles a probe
 * against the client's source and reads the language service's quick info, the text an editor puts
 * in its tooltip.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { ApiDescriptor } from './descriptor'
import type { CreateInput, UpdateInput } from './result-types'

const here = dirname(fileURLToPath(import.meta.url))
const probePath = join(here, '__write-relation-docs__.ts')

// A descriptor shaped like codegen output: `members` and `owner` are documented for reads, and
// a create must send the `owner`.
const DESCRIPTOR = `{
  teams: {
    attributes: { name: 'string' },
    relations: {
      /** The members a read renders. */
      members: { cardinality: 'many', types: ['users'], mutations: { add: true, remove: true } },
      /** The owner a read renders. */
      owner: { cardinality: 'one', types: ['users'], requiredOnCreate: true, mutations: { set: true } },
      /** The lead a read renders. */
      lead: { cardinality: 'one', types: ['users'], mutations: { set: true } },
    },
    paths: { create: '/teams', update: '/teams/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
  users: {
    attributes: { name: 'string' },
    relations: {},
    paths: { fetchOne: '/users/{id}' },
    paginator: 'page',
    clientId: 'forbidden',
  },
} as const satisfies ApiDescriptor`

const WRITES = `{ create: { name: string }; update: { name?: string } }`

/** The documentation the language service shows for each `/*name*\/` marker's next identifier. */
function hover(writeMap: string): Record<string, string> {
  const text = `import { createClient } from './client'
import type { ApiDescriptor } from './descriptor'
const map = ${DESCRIPTOR}
interface TeamsWriteRelations {
  /** The members a write replaces. */
  members: unknown
  /**
   * The owner a write sets.
   *
   * @deprecated
   */
  owner: unknown
  /** Not a relation of the type. */
  stranger: unknown
}
interface Attributes { teams: { name: string }; users: { name: string } }
interface WriteAttributes { teams: ${writeMap} }
const client = createClient<typeof map, Attributes, WriteAttributes>(map, { baseUrl: 'https://example.test' })
const owner = { type: 'users', id: '1' } as const
export const created = client.teams.create({ name: 'a', /*createOwner*/owner, /*createMembers*/members: [owner], /*createLead*/lead: null })
export const updated = client.teams.id('1').update({ /*updateOwner*/owner, /*updateMembers*/members: [], /*updateLead*/lead: owner })
export const batch = client.atomic((tx) => [
  tx.create({ type: 'teams', name: 'b', /*atomicOwner*/owner, /*atomicMembers*/members: [] }),
  tx.update({ type: 'teams', id: '1', /*atomicUpdateMembers*/members: [owner], /*atomicUpdateLead*/lead: null }),
])
`
  const configPath = join(here, '..', 'tsconfig.json')
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
  )!
  const service = ts.createLanguageService({
    getScriptFileNames: () => [probePath],
    getScriptVersion: () => '1',
    getScriptSnapshot: (file) => {
      const content = file === probePath ? text : ts.sys.readFile(file)
      return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content)
    },
    getCurrentDirectory: () => dirname(configPath),
    getCompilationSettings: () => config.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (file) => file === probePath || ts.sys.fileExists(file),
    readFile: (file) => (file === probePath ? text : ts.sys.readFile(file)),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  })
  const errors = service.getSemanticDiagnostics(probePath)
  expect(errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([])
  const out: Record<string, string> = {}
  for (const match of text.matchAll(/\/\*(\w+)\*\//g)) {
    const info = service.getQuickInfoAtPosition(probePath, match.index + match[0].length)
    const tags = (info?.tags ?? []).map((tag) => `@${tag.name}`)
    out[match[1]!] = [ts.displayPartsToString(info?.documentation), ...tags].join(' ')
  }
  return out
}

describe('hovering a relation in a write input', () => {
  it("shows the write map's comment for a relation it documents, on every write", () => {
    const shown = hover(`${WRITES} & { relations: TeamsWriteRelations }`)
    for (const members of [
      'createMembers',
      'updateMembers',
      'atomicMembers',
      'atomicUpdateMembers',
    ]) {
      expect(shown[members]).toBe('The members a write replaces.')
    }
    for (const owner of ['createOwner', 'updateOwner', 'atomicOwner']) {
      expect(shown[owner]).toBe('The owner a write sets. @deprecated')
    }
  }, 60_000)

  it("shows the descriptor's comment for a relation the write map leaves out", () => {
    const shown = hover(`${WRITES} & { relations: TeamsWriteRelations }`)
    for (const lead of ['createLead', 'updateLead', 'atomicUpdateLead']) {
      expect(shown[lead]).toBe('The lead a read renders.')
    }
  }, 60_000)

  it("shows the descriptor's comment everywhere for a write map with no relations member", () => {
    const shown = hover(WRITES)
    expect(shown['createMembers']).toBe('The members a read renders.')
    expect(shown['updateMembers']).toBe('The members a read renders.')
    expect(shown['createOwner']).toBe('The owner a read renders.')
    expect(shown['atomicUpdateLead']).toBe('The lead a read renders.')
  }, 60_000)
})

describe('a write map documenting its relations', () => {
  const map = {
    teams: {
      attributes: { name: 'string' },
      relations: {
        members: { cardinality: 'many', types: ['users'], mutations: { add: true, remove: true } },
        owner: {
          cardinality: 'one',
          types: ['users'],
          requiredOnCreate: true,
          nonNullOn: ['create', 'update'],
          mutations: { set: true },
        },
        lead: { cardinality: 'one', types: ['users'], refusedOn: ['update'], mutations: {} },
      },
      paths: { create: '/teams', update: '/teams/{id}' },
      paginator: 'page',
      clientId: 'forbidden',
    },
    users: {
      attributes: { name: 'string' },
      relations: {},
      paths: { fetchOne: '/users/{id}' },
      paginator: 'page',
      clientId: 'forbidden',
    },
  } as const satisfies ApiDescriptor
  type Map = typeof map
  interface Plain {
    teams: { create: { name: string }; update: { name?: string } }
  }
  interface Documented {
    teams: {
      create: { name: string }
      update: { name?: string }
      relations: { members: unknown; owner: unknown; stranger: unknown }
    }
  }

  /** An intersection as one object type, so two inputs compare member by member. */
  type Flat<T> = { [K in keyof T]: T[K] }

  it('keeps every key, its value and whether a write must send it', () => {
    expectTypeOf<Flat<CreateInput<Map, Documented, 'teams'>>>().toEqualTypeOf<
      Flat<CreateInput<Map, Plain, 'teams'>>
    >()
    expectTypeOf<Flat<UpdateInput<Map, Documented, 'teams'>>>().toEqualTypeOf<
      Flat<UpdateInput<Map, Plain, 'teams'>>
    >()
    expectTypeOf<CreateInput<Map, Documented, 'teams'>>().toHaveProperty('owner')
    expectTypeOf<CreateInput<Map, Documented, 'teams'>>().not.toHaveProperty('stranger')
    // A create must send the owner, and an update refuses the lead.
    expectTypeOf<{ name: string }>().not.toMatchTypeOf<CreateInput<Map, Documented, 'teams'>>()
    expectTypeOf<UpdateInput<Map, Documented, 'teams'>['lead']>().toEqualTypeOf<undefined>()
  })
})
