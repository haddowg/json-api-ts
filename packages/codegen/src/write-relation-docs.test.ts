import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { emit } from './emit'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const witness = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument

type Write = 'Create' | 'Update'

/** A type's relations as one of its write requests lists them. */
function writeRelations(doc: OpenApiDocument, request: string): Record<string, SchemaObject> {
  const data = doc.components!.schemas![request]?.properties?.['data'] as SchemaObject | undefined
  const relationships = data?.properties?.['relationships'] as SchemaObject | undefined
  return (relationships?.properties ?? {}) as Record<string, SchemaObject>
}

/**
 * The witness without the descriptions its create and update requests write beside relations:
 * every one of them, or only those of the relations named.
 */
function withoutWriteDescriptions(only?: readonly string[]): OpenApiDocument {
  const doc = structuredClone(witness)
  for (const request of Object.keys(doc.components!.schemas!)) {
    if (!/(Create|Update)Request$/.test(request)) {
      continue
    }
    for (const [relation, property] of Object.entries(writeRelations(doc, request))) {
      if (only === undefined || only.includes(relation)) {
        delete property.description
      }
    }
  }
  return doc
}

/** The witness as it was before any request described a relation. */
const bare = withoutWriteDescriptions()

/** A document with a description written beside relations in its create and update requests. */
function describing(
  texts: Readonly<Record<string, Readonly<Record<string, Partial<Record<Write, string>>>>>>,
  from: OpenApiDocument = bare,
): OpenApiDocument {
  const doc = structuredClone(from)
  for (const [base, relations] of Object.entries(texts)) {
    for (const [relation, sites] of Object.entries(relations)) {
      for (const [write, description] of Object.entries(sites)) {
        const data = doc.components!.schemas![`${base}${write}Request`]!.properties!['data']
        const relationships = (data as SchemaObject).properties!['relationships'] as SchemaObject
        const property = relationships.properties![relation] as SchemaObject
        relationships.properties![relation] = { ...property, description }
      }
    }
  }
  return doc
}

const both = (text: string) => ({ Create: text, Update: text })

// The witness describes `articles.author` beside a bare `$ref` itself. The rest is added here.
const described = describing(
  {
    Articles: {
      // A write-only relation, which no resource renders.
      reviewer: both('The person asked to review it. Never rendered.'),
      // Deprecated where the requests list it.
      formerAuthor: both('Kept for old clients.'),
      // Only the update request describes it.
      tags: { Update: 'The list replaces every tag.' },
    },
    People: {
      // Beside a narrowing `allOf`.
      company: both('The company must already exist.'),
    },
  },
  withoutWriteDescriptions(['tags']),
)

function generate(doc: OpenApiDocument): string {
  return emit(doc, buildDescriptor(doc))
}

/** The `resourceMap` literal of a generated module. */
function resourceMapOf(text: string): string {
  return text.slice(
    text.indexOf('export const resourceMap'),
    text.indexOf('export type ResourceMap'),
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the write descriptions of relations', () => {
  it('emits an interface per type whose writes describe a relation', () => {
    const source = generate(described)
    expect(source).toContain(
      [
        'export interface ArticlesWriteRelations {',
        '  /** Who wrote it. */',
        '  author: unknown',
        '  /**',
        '   * Kept for old clients.',
        '   *',
        '   * @deprecated',
        '   */',
        '  formerAuthor: unknown',
        '  /** The person asked to review it. Never rendered. */',
        '  reviewer: unknown',
        '  /** The list replaces every tag. */',
        '  tags: unknown',
        '}',
      ].join('\n'),
    )
    expect(source).toContain(
      [
        'export interface PeopleWriteRelations {',
        '  /** The company must already exist. */',
        '  company: unknown',
        '}',
      ].join('\n'),
    )
    expect(source.match(/export interface \w+WriteRelations /g)).toHaveLength(2)
  })

  it('says nothing of a deprecated read endpoint, which the descriptor comment still names', () => {
    const source = generate(witness)
    expect(source).toContain(
      [
        'export interface ArticlesWriteRelations {',
        '  /** Who wrote it. */',
        '  author: unknown',
        '  /** Changing the tags reindexes the article. */',
        '  tags: unknown',
        '}',
      ].join('\n'),
    )
    const author = resourceMapOf(source)
    expect(author.slice(0, author.indexOf('      author: {'))).toContain(
      'The `fetchRelated` endpoint is deprecated.',
    )
  })

  it('names a deprecated endpoint that writes the relation', () => {
    const doc = structuredClone(described)
    for (const item of Object.values(doc.paths!)) {
      for (const op of Object.values(item) as { operationId?: string; deprecated?: boolean }[]) {
        if (op?.operationId === 'addRelationship.articles.tags') {
          op.deprecated = true
        }
      }
    }
    expect(generate(doc)).toContain(
      [
        '  /**',
        '   * The list replaces every tag.',
        '   *',
        '   * The `addRelationship` endpoint is deprecated.',
        '   */',
        '  tags: unknown',
      ].join('\n'),
    )
  })

  it('names the interface in the write map, beside the attribute pair', () => {
    const source = generate(described)
    expect(source).toContain(
      '  articles: { create: ArticlesCreateAttributes; update: ArticlesUpdateAttributes; relations: ArticlesWriteRelations }',
    )
    expect(source).toContain(
      '  people: { create: PeopleCreateAttributes; update: PeopleUpdateAttributes; relations: PeopleWriteRelations }',
    )
    expect(source).toContain(
      '  tags: { create: TagsCreateAttributes; update: TagsUpdateAttributes }\n',
    )
  })

  it("leaves the descriptor's own comment as it was", () => {
    const plain = generate(witness)
    const source = generate(described)
    expect(resourceMapOf(source)).toBe(resourceMapOf(plain))
    expect(resourceMapOf(source)).toContain(
      '       * Who wrote it.\n       *\n       * OAuth scopes:',
    )
  })

  it('emits nothing for a document whose writes describe no relation', () => {
    const source = generate(bare)
    expect(source).not.toContain('WriteRelations')
    expect(source).not.toMatch(/^  \w+: \{ .*relations: /m)
  })

  it('ignores an empty description', () => {
    const source = generate(describing({ Articles: { author: both('  ') } }))
    expect(source).not.toContain('WriteRelations')
  })

  it("shows the create request's text and warns when the update's differs", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const source = generate(
      describing({ Articles: { editor: { Create: 'On a create.', Update: 'On an update.' } } }),
    )
    expect(source).toContain('  /** On a create. */\n  editor: unknown')
    expect(source).not.toContain('On an update.')
    expect(warn).toHaveBeenCalledWith(
      'The create and update requests of "articles" describe the "editor" relation differently; its write input shows the create request\'s description.',
    )
  })

  it('gives a type with no write attributes the open pair beside its relations', () => {
    const doc = describing({ Credits: { person: { Create: 'Who is credited.' } } })
    delete doc.components!.schemas!['CreditsCreateAttributes']
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const source = generate(doc)
    expect(source).toContain(
      '  credits: { create: Record<string, unknown>; update: Record<string, unknown>; relations: CreditsWriteRelations }',
    )
    warn.mockRestore()
  })
})

const PROBE = `
import { createClient } from '../test/generated/write-relation-docs.client.gen'
const client = createClient({ baseUrl: 'https://api.example.com' })
const person = { type: 'people', id: '1' } as const
export const created = {
  /*createAuthor*/author: person,
  /*createEditor*/editor: person,
  /*createFormerAuthor*/formerAuthor: person,
} satisfies Partial<Parameters<typeof client.articles.create>[0]>
export const updated = client.articles.id('1').update({
  /*updateAuthor*/author: person,
  /*updateTags*/tags: [],
  /*updateReviewer*/reviewer: person,
})
export const batch = client.atomic((tx) => [
  tx.update({ type: 'articles', id: '1', /*atomicAuthor*/author: person, /*atomicEditor*/editor: person }),
])
`

/** What the language service documents for the identifier after each marker in the probe. */
function hover(generated: string): Record<string, string> {
  const configPath = fileURLToPath(new URL('../tsconfig.typecheck.json', import.meta.url))
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )!
  const probe = fileURLToPath(new URL('./write-relation-docs-probe.ts', import.meta.url))
  const client = fileURLToPath(
    new URL('../test/generated/write-relation-docs.client.gen.ts', import.meta.url),
  )
  const virtual = new Map([
    [probe, PROBE],
    [client, generated],
  ])
  const clientSource = fileURLToPath(new URL('../../client/src/index.ts', import.meta.url))
  const service = ts.createLanguageService({
    getScriptFileNames: () => [probe],
    getScriptVersion: () => '1',
    getScriptSnapshot: (file) => {
      const content = virtual.get(file) ?? ts.sys.readFile(file)
      return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content)
    },
    getCurrentDirectory: () => process.cwd(),
    // Against the client's source, as the tests run, so no build is needed first.
    getCompilationSettings: () => ({
      ...config.options,
      paths: { '@haddowg/json-api-client': [clientSource] },
    }),
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: (file) => virtual.has(file) || ts.sys.fileExists(file),
    readFile: (file) => virtual.get(file) ?? ts.sys.readFile(file),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  })
  expect(
    service
      .getSemanticDiagnostics(probe)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
  ).toEqual([])
  const out: Record<string, string> = {}
  for (const match of PROBE.matchAll(/\/\*(\w+)\*\//g)) {
    const info = service.getQuickInfoAtPosition(probe, match.index + match[0].length)
    const tags = (info?.tags ?? []).map((tag) => `@${tag.name}`)
    out[match[1]!] = [ts.displayPartsToString(info?.documentation), ...tags].join(' ')
  }
  return out
}

describe('hovering a relation in a generated write input', () => {
  it('shows the write description where a request gives one', () => {
    const shown = hover(generate(described))
    // Its related read is deprecated, which the write input leaves to the descriptor's comment.
    const author = 'Who wrote it.'
    expect(shown['createAuthor']).toBe(author)
    expect(shown['updateAuthor']).toBe(author)
    expect(shown['atomicAuthor']).toBe(author)
    expect(shown['updateTags']).toBe('The list replaces every tag.')
    expect(shown['updateReviewer']).toBe('The person asked to review it. Never rendered.')
    expect(shown['createFormerAuthor']).toBe('Kept for old clients. @deprecated')
  }, 120_000)

  it("shows the descriptor's comment for a relation no request describes", () => {
    const plain = hover(generate(bare))
    const shown = hover(generate(described))
    expect(plain['createEditor']).not.toBe('')
    expect(shown['createEditor']).toBe(plain['createEditor'])
    expect(shown['atomicEditor']).toBe(plain['createEditor'])
    expect(plain['createAuthor']).toMatch(/^Who wrote it\.\n\nOAuth scopes:/)
  }, 120_000)
})
