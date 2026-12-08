import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

const witness = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument

/**
 * The witness with its declared identifier meta taken back out of the response linkage: alone on
 * the `author` to-one, the polymorphic `attachments` and the mutation-locked `locked`, and beside
 * the pivot in the closed meta object of `tags`, which keeps only its required pivot.
 */
function withoutIdentifierMeta(): OpenApiDocument {
  const doc = structuredClone(witness)
  const schemas = doc.components!.schemas!

  const author = schemas['ArticlesAuthorRelationship']!.properties!['data'] as SchemaObject
  author.anyOf = [author.anyOf![0]!.allOf![0]!, ...author.anyOf!.slice(1)]

  const tags = schemas['ArticlesTagsRelationship']!.properties!['data'] as SchemaObject
  const narrowing = tags.items!.allOf![1]!
  const pivot = schemas['ArticlesTagsIdentifierMeta']!.properties!['pivot']!
  narrowing.properties!['meta'] = { type: 'object', properties: { pivot }, required: ['pivot'] }

  const attachments = schemas['ArticlesAttachmentsRelationship']!.properties![
    'data'
  ] as SchemaObject
  attachments.items = attachments.items!.allOf![0]!

  const locked = schemas['ArticlesLockedRelationship']!.properties!['data'] as SchemaObject
  locked.items = locked.items!.allOf![0]!

  return doc
}

/**
 * Core's witness declares identifier meta on five of articles' relations: `author` (a to-one, whose
 * identifiers require it), `tags` (beside its pivot), `attachments` (polymorphic), `locked`
 * (mutation-locked) and `curator` (through a shared, named component).
 */
describe('generator contract 28 (declared identifier meta)', () => {
  const relations = buildDescriptor(witness)['articles']!.relations
  const plain = buildDescriptor(withoutIdentifierMeta())['articles']!.relations

  it('reads the witness without a warning', () => {
    expect(checkContract(witness)).toBeUndefined()
  })

  it('types a to-one linkage member meta', () => {
    expect(relations['author']).toEqual({
      ...plain['author'],
      identifierMeta: {
        fields: { primary: 'boolean', role: 'string' },
        nullable: ['primary'],
        additional: false,
      },
      metaRendered: true,
    })
  })

  it('types the members a shared, named component declares', () => {
    expect(relations['curator']!.identifierMeta).toEqual({
      fields: { since: 'string' },
      nullable: ['since'],
      additional: false,
    })
  })

  it('types the declared meta beside the pivot', () => {
    expect(relations['tags']).toEqual({
      ...plain['tags'],
      identifierMeta: {
        fields: { addedVia: 'string' },
        nullable: ['addedVia'],
        additional: false,
      },
    })
    expect(relations['tags']!.readPivot).toEqual(plain['tags']!.readPivot)
    expect(relations['tags']!.writePivot).toEqual(plain['tags']!.writePivot)
  })

  it('keeps a polymorphic relation narrowed as a whole union', () => {
    expect(relations['attachments']).toEqual({
      ...plain['attachments'],
      identifierMeta: { fields: { order: 'integer' }, nullable: ['order'], additional: false },
    })
    expect(relations['attachments']!.polymorphic).toBe(true)
  })

  it('types the linkage member meta of a relation no request can change', () => {
    expect(relations['locked']).toEqual({
      ...plain['locked'],
      identifierMeta: {
        fields: { lockedBy: 'string' },
        nullable: ['lockedBy'],
        additional: false,
      },
    })
    expect(relations['locked']!.mutations).toEqual({})
  })

  it('leaves every other relation as it was', () => {
    for (const [name, relation] of Object.entries(plain)) {
      if (!['author', 'tags', 'attachments', 'locked', 'curator'].includes(name)) {
        expect(relations[name]).toEqual(relation)
        expect(relation.identifierMeta).toBeUndefined()
      }
    }
  })
})
