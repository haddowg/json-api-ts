import { describe, expect, it, vi } from 'vitest'
import { createJsonApiMcp } from './mcp'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf, source } from './test-fixtures'

const doc = source('contract-witness').document

/**
 * The witness as it reads where `author`'s identifiers don't require `meta`: its relationship
 * component doesn't list it and its writes take that component, with no request shapes of their
 * own.
 */
function withOptionalAuthorMeta(from: OpenApiDocument): OpenApiDocument {
  const copy = structuredClone(from) as unknown as {
    components: { schemas: Record<string, Record<string, any>> }
  }
  const schemas = copy.components.schemas
  for (const name of ['ArticlesAuthorRelationship', 'ArticlesAuthorRelationshipDocument']) {
    delete schemas[name]!['properties']['data'].anyOf[0].allOf[1].required
  }
  for (const name of ['ArticlesCreateRequest', 'ArticlesUpdateRequest']) {
    const relationships = schemas[name]!['properties']['data'].properties.relationships.properties
    // The description the request writes beside the relation stays with the request.
    relationships.author = {
      $ref: '#/components/schemas/ArticlesAuthorRelationship',
      description: relationships.author.description,
    }
  }
  delete schemas['ArticlesAuthorWriteRelationship']
  delete schemas['ArticlesAuthorRelationshipRequest']
  return copy as unknown as OpenApiDocument
}
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const { model } = modelOf(doc)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()
const before = modelOf(withOptionalAuthorMeta(doc)).model

const tool = (from: typeof model, name: string) =>
  from.tools.find((entry) => entry.tool.name === name)!.tool

/**
 * `articles.curator` types its identifier meta with the shared `CuratorMeta` component, and
 * `articles.author` requires its identifier meta, so its writes reference request shapes of their
 * own.
 */
describe('named and required identifier meta (generator contract 51)', () => {
  it('reads core’s document', () => {
    expect(warned).toEqual([])
    expect(createJsonApiMcp(modelOf(doc)).contract).toBe(56)
  })

  it('carries the shared component’s members on the relation', () => {
    expect(model.descriptor['articles']!.relations['curator']).toMatchObject({
      identifierMeta: { fields: { since: 'string' } },
    })
  })

  it('takes the same author on a create or an update as with its meta optional', () => {
    for (const name of ['articles_create', 'articles_update']) {
      const input = (from: typeof model) =>
        (tool(from, name).inputSchema as unknown as { properties: Record<string, JsonSchema> })
          .properties['author']
      expect(input(model), name).toEqual(input(before))
    }
  })

  it('describes the author it reads as with its meta optional', () => {
    const output = (from: typeof model) =>
      (
        tool(from, 'articles_get').outputSchema as unknown as {
          $defs: Record<string, { properties: Record<string, JsonSchema> }>
        }
      ).$defs['articles']!.properties['author']
    expect(output(model)).toEqual(output(before))
  })

  it('requires the meta a linkage read answers with where every member renders it', () => {
    // Without its related endpoint, the relation is read through a linkage tool.
    const withoutRelated = (from: typeof doc) => {
      const copy = structuredClone(from)
      delete copy.paths!['/articles/{id}/author']
      return modelOf(copy).model
    }
    const member = (from: typeof model) =>
      (
        tool(from, 'articles_author_linkage').outputSchema as unknown as {
          properties: { data: { anyOf: JsonSchema[] } }
        }
      ).properties.data.anyOf[0] as { required: string[]; properties: Record<string, JsonSchema> }
    const required = member(withoutRelated(doc))
    expect(required.required).toEqual(['type', 'id', 'meta'])
    expect(Object.keys(required.properties['meta']!['properties'] as object)).toContain('role')
    expect(member(withoutRelated(withOptionalAuthorMeta(doc))).required).toEqual(['type', 'id'])
  })
})
