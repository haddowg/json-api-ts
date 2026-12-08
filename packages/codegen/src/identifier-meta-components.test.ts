import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import type { OpenApiDocument } from './openapi'
import type { RelationDescriptor } from '@haddowg/json-api-client'
import { documentPath, graftedWitness } from '../test/documents'

const pinned = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument
const witness = graftedWitness('identifier-meta') as unknown as OpenApiDocument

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

  it('describes every other relation as before, its write shapes split or not', () => {
    const before = buildDescriptor(pinned)
    for (const [type, resource] of Object.entries(before)) {
      const { curator, ...relations }: Record<string, RelationDescriptor> =
        descriptor[type]!.relations
      if (type === 'articles') {
        const { metaRendered, ...author } = relations['author']!
        expect(metaRendered).toBe(true)
        relations['author'] = author
      }
      expect(relations, type).toEqual(resource.relations)
      expect(curator === undefined, type).toBe(type !== 'articles')
    }
    // `author` requires its identifier meta now, and its writes reference shapes of their own.
    const create = witness.components!.schemas!['ArticlesCreateRequest']!
    expect(JSON.stringify(create)).toContain('ArticlesAuthorWriteRelationship')
  })
})
