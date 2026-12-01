import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { JsonSchema, OpenApiDocument } from './openapi'
import { modelOf } from './test-fixtures'

/**
 * The codegen's fixture: a document with a queried `MorphToMany`, `targets.options`, whose
 * linkage only its relationship endpoint serves. A target never renders its `data`, nothing can
 * include it, and it has no related endpoint. Its sibling `reachableOptions` keeps its related
 * endpoint, and `users.companies` is an ordinary identified `MorphToMany` over the same types.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/queried-relation.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

const { model } = modelOf(doc)

const toolOf = (name: string) => model.tools.find((entry) => entry.tool.name === name)

const inputOf = (name: string): Record<string, JsonSchema> =>
  (toolOf(name)!.tool.inputSchema as JsonSchema)['properties'] as Record<string, JsonSchema>

describe('a queried MorphToMany in the tool catalogue', () => {
  it('builds every tool, skipping none', () => {
    expect(model.skipped).toEqual([])
  })

  it('gives a target its CRUD tools and the reachableOptions related read, and nothing for options', () => {
    const names = model.tools
      .map((entry) => entry.tool.name)
      .filter((name) => name.startsWith('targets_'))
    expect(new Set(names)).toEqual(
      new Set([
        'targets_create',
        'targets_delete',
        'targets_get',
        'targets_list',
        'targets_reachableOptions_list',
        'targets_update',
      ]),
    )
    expect(model.tools.map((entry) => entry.operation.path)).not.toContain('/targets/{id}/options')
  })

  it('offers no include on a target read', () => {
    for (const name of ['targets_get', 'targets_list']) {
      expect(inputOf(name)['include'], name).toBeUndefined()
      expect(toolOf(name)!.plan.query?.include, name).toBe(false)
    }
  })

  it("takes the related read's filter, sort and page on reachableOptions", () => {
    const input = inputOf('targets_reachableOptions_list')
    expect(Object.keys(input['filter']!['properties'] as object)).toEqual(['advertiser'])
    expect(input['sort']).toMatchObject({ items: { enum: ['label', '-label'] } })
    expect(input['pageSize']).toBeDefined()
  })

  it('keeps the ordinary MorphToMany on users as a related read and an include', () => {
    expect(toolOf('users_companies_list')).toBeDefined()
    expect(inputOf('users_get')['include']).toMatchObject({ items: { enum: ['companies'] } })
  })
})
