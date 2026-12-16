import { describe, expect, it } from 'vitest'
import { createJsonApiMcp } from './mcp'
import { fakeTransport, modelOf, source } from './test-fixtures'

const catalog = source('music-catalog').document
const witness = source('contract-witness').document

/**
 * A server leaves out every schema component nothing references, a type's `<Type>Resource`
 * included when no response renders the type. Core's witness has such a type, `takedowns`, and
 * the music catalog has `reissues`. The tools read operations, and the descriptor the handler
 * calls through keeps a type only an action takes.
 */
describe('types with no resource schema', () => {
  it('keeps the catalog type only an action takes in the descriptor', () => {
    const { model } = modelOf(catalog)
    expect(Object.keys(catalog.components!.schemas!)).not.toContain('ReissuesResource')
    expect(model.skipped.map((entry) => entry.operationId)).not.toContain('action.albums.reissue')
    expect(model.descriptor['reissues']).toEqual({
      attributes: {},
      relations: {},
      paths: {},
      paginator: 'none',
      clientId: 'forbidden',
    })
  })

  it('still takes the input of an action whose document type nothing renders', async () => {
    const { model } = modelOf(catalog)
    const entry = model.tools.find(
      (candidate) => candidate.operation.operationId === 'action.albums.reissue',
    )!
    const properties = entry.tool.inputSchema['properties'] as Record<string, unknown>
    expect(properties).toHaveProperty('releasedAt')
    const { transport, requests } = fakeTransport(() => ({
      json: { data: { type: 'albums', id: '1', attributes: { title: 'Abbey Road' } } },
    }))
    const session = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const args = Object.fromEntries(Object.keys(properties).map((key) => [key, null]))
    const result = await session.callTool(entry.tool.name, {
      ...args,
      id: '1',
      releasedAt: '2001-10-01T00:00:00+00:00',
    })
    expect(result.isError).not.toBe(true)
    expect(JSON.parse(requests[0]!.body as string)).toEqual({
      data: { type: 'reissues', attributes: { releasedAt: '2001-10-01T00:00:00+00:00' } },
    })
  })

  it('builds the witness’s takedown tool, whose input type nothing renders', async () => {
    const { model } = modelOf(witness)
    expect(Object.keys(witness.components!.schemas!)).not.toContain('TakedownsResource')
    expect(model.descriptor['takedowns']).toMatchObject({ attributes: {}, paths: {} })
    expect(model.skipped.map((entry) => entry.operationId)).not.toContain('action.videos.takedown')
    const entry = model.tools.find(
      (candidate) => candidate.operation.operationId === 'action.videos.takedown',
    )!
    const properties = entry.tool.inputSchema['properties'] as Record<string, unknown>
    const attributes = Object.keys(
      (witness.components!.schemas!['TakedownsCreateAttributes'] as { properties: object })
        .properties,
    )
    expect(Object.keys(properties)).toEqual(expect.arrayContaining(['id', ...attributes]))
  })
})
