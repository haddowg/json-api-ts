import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { OpenApiDocument } from './openapi'
import { modelOf } from './test-fixtures'

/**
 * The codegen's fixture: a document whose server leaves rooms and people out of atomic batches.
 * The Atomic Operations endpoint is never a tool, so the exclusion changes no tool, and each type's
 * own create, update and delete stay tools.
 */
const doc = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../codegen/test/fixtures/atomic-excluded.openapi.json', import.meta.url),
    ),
    'utf8',
  ),
) as OpenApiDocument

describe('types left out of atomic batches', () => {
  const names = modelOf(doc).model.tools.map((entry) => entry.tool.name)

  it('builds no tool for the Atomic Operations endpoint', () => {
    expect(names.filter((name) => name.includes('operations') || name.includes('atomic'))).toEqual(
      [],
    )
  })

  it("keeps each excluded type's own writes", () => {
    for (const type of ['rooms', 'people']) {
      for (const verb of ['create', 'update', 'delete']) {
        expect(names).toContain(`${type}_${verb}`)
      }
    }
  })
})
