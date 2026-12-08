import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const witness = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument

/**
 * The witness as it reads where `author`'s identifiers don't require `meta`: its relationship
 * component doesn't list it and its writes take that component, with no request shapes of their
 * own.
 */
function withOptionalAuthorMeta(doc: OpenApiDocument): OpenApiDocument {
  const copy = structuredClone(doc)
  const schemas = copy.components!.schemas!
  for (const name of ['ArticlesAuthorRelationship', 'ArticlesAuthorRelationshipDocument']) {
    const data = schemas[name]!.properties!['data'] as SchemaObject
    delete (data.anyOf![0]!.allOf![1] as SchemaObject).required
  }
  for (const name of ['ArticlesCreateRequest', 'ArticlesUpdateRequest']) {
    const data = schemas[name]!.properties!['data'] as SchemaObject
    const relationships = data.properties!['relationships'] as SchemaObject
    relationships.properties!['author'] = {
      $ref: '#/components/schemas/ArticlesAuthorRelationship',
    }
  }
  delete schemas['ArticlesAuthorWriteRelationship']
  delete schemas['ArticlesAuthorRelationshipRequest']
  return copy
}

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
const descriptor = buildDescriptor(witness)
const warned = warn.mock.calls.map((call) => String(call[0]))
warn.mockRestore()

/**
 * Core lets identifier meta name a component that several relations share (`curator`'s
 * `CuratorMeta`), and requires a linkage identifier's `meta` when a member it declares is required
 * or guaranteed (`author`). Such a relation's writes then reference request shapes of their own,
 * `<Type><Rel>WriteRelationship` and `<Type><Rel>RelationshipRequest`, as a pivot relation's do.
 */
describe('named and required identifier meta (generator contract 51)', () => {
  it('reads core’s document without a warning', () => {
    expect(witness.info!['x-generator']).toEqual({ contract: 51 })
    expect(checkContract(witness)).toBeUndefined()
    expect(warned).toEqual([])
  })

  it('types the meta a shared component declares', () => {
    expect(descriptor['articles']!.relations['curator']).toMatchObject({
      cardinality: 'one',
      types: ['people'],
      identifierMeta: { fields: { since: 'string' }, nullable: ['since'], additional: false },
    })
    expect(emit(witness, descriptor)).toMatch(/curator: \{/)
  })

  it('marks a relation whose linkage identifiers require meta', () => {
    const relations = descriptor['articles']!.relations
    expect(relations['author']).toMatchObject({ metaRendered: true })
    expect(relations['author']!.identifierMeta).toBeDefined()
    expect(relations['curator']!.metaRendered).toBeUndefined()
    expect(relations['locked']!.metaRendered).toBeUndefined()
  })

  it('describes the author as it would with its meta optional, its write shapes split', () => {
    const { metaRendered, ...author } = descriptor['articles']!.relations['author']!
    expect(metaRendered).toBe(true)
    expect(author).toEqual(
      buildDescriptor(withOptionalAuthorMeta(witness))['articles']!.relations['author'],
    )
    const create = witness.components!.schemas!['ArticlesCreateRequest']!
    expect(JSON.stringify(create)).toContain('ArticlesAuthorWriteRelationship')
  })
})
