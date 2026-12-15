import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import { fixture, modelOf, source } from './test-fixtures'

const doc = source('contract-witness').document

/**
 * Core's witness leaves `bookings` and `tags` out of atomic batches. The Atomic Operations endpoint
 * is never a tool, so no tool changes and each type keeps its own writes.
 */
describe('types left out of atomic batches (generator contract 52)', () => {
  it('reads core’s document', () => {
    expect(createJsonApiMcp(fixture('contract-witness')).contract).toBe(53)
  })

  it('builds the same tools, with no atomic tool', () => {
    const names = modelOf(doc).model.tools.map((entry) => entry.tool.name)
    expect(names.filter((name) => name.includes('operations') || name.includes('atomic'))).toEqual(
      [],
    )
    for (const type of ['bookings', 'tags']) {
      for (const verb of ['create', 'update', 'delete']) {
        expect(names).toContain(`${type}_${verb}`)
      }
    }
  })
})
