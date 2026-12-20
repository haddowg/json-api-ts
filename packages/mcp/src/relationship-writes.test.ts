import { describe, expect, it } from 'vitest'
import { MCP_EXTENSION } from './extension'
import { createJsonApiMcp } from './mcp'
import { parseRelationshipWriteId, ToolNameError, toolName } from './names'
import { HTTP_METHODS, type JsonSchema, type OpenApiDocument } from './openapi'
import { fakeTransport, modelOf, source } from './test-fixtures'
import type { McpCallToolResult, McpTool } from './types'

type Json = Record<string, any>

/** A copy of a fixture document, changed. */
function documentOf(
  name: 'music-catalog' | 'contract-witness',
  change: (doc: Json) => void = () => {},
): OpenApiDocument {
  const doc = structuredClone(source(name).document) as Json
  change(doc)
  return doc as OpenApiDocument
}

/** The operation with an `operationId`. */
function operation(doc: Json, operationId: string): Json {
  for (const item of Object.values(doc['paths'] as Record<string, Json>)) {
    for (const method of HTTP_METHODS) {
      if (item[method]?.operationId === operationId) {
        return item[method] as Json
      }
    }
  }
  throw new Error(`no operation ${operationId}`)
}

/** Set `x-mcp` on operations, by `operationId`. */
const xMcp =
  (values: Record<string, unknown>) =>
  (doc: Json): void => {
    for (const [operationId, value] of Object.entries(values)) {
      operation(doc, operationId)[MCP_EXTENSION] = value
    }
  }

/** The relationships a type's write request takes. */
const writeRelationships = (doc: Json, request: string): Json =>
  doc['components'].schemas[request].properties.data.properties.relationships.properties

const mcpOf = (doc: OpenApiDocument) => createJsonApiMcp(modelOf(doc))

function tool(mcp: { tools: readonly McpTool[] }, name: string): McpTool {
  const found = mcp.tools.find((t) => t.name === name)
  if (found === undefined) throw new Error(`no tool ${name}`)
  return found
}

const argument = (mcp: { tools: readonly McpTool[] }, name: string, arg: string): JsonSchema =>
  (tool(mcp, name).inputSchema['properties'] as Record<string, JsonSchema>)[arg]!

const json = (result: McpCallToolResult): unknown =>
  JSON.parse((result.content[0] as { text: string }).text)

const ORDERED_ADD = 'addRelationship.playlists.orderedTracks'
const ORDERED_REMOVE = 'removeRelationship.playlists.orderedTracks'

const STORED = 'The values stored on this membership, sent as its `meta.pivot`.'
const NO_PIVOT = `${STORED} Leave null to send none.`
const PIVOT_ON_CREATE = `${STORED} Every member needs it, since the API refuses a new member without its required values.`
const PIVOT_ON_OTHERS = `${STORED} A member not already in the relationship needs it, since the API refuses a new member without its required values. Leave null to keep the stored values of a member already there.`

/** The `pivot` member `playlists.orderedTracks` takes, whose `position` is required. */
const pivot = (description: string) => ({
  type: ['object', 'null'],
  properties: {
    position: { type: 'integer', description: 'At least 1.' },
    weight: {
      type: ['integer', 'null'],
      description: 'Value is compared against the `position` field (>=).',
    },
  },
  required: ['position', 'weight'],
  additionalProperties: false,
  description,
})

describe('which relationship writes become tools', () => {
  const names = (doc: OpenApiDocument) => mcpOf(doc).tools.map((t) => t.name)

  it('makes an add and a remove tool for a relation the update request leaves out', () => {
    const listed = names(documentOf('music-catalog'))
    expect(listed).toContain('tracks_playlists_add')
    expect(listed).toContain('tracks_playlists_remove')
  })

  it('makes none for a relation the update tool writes', () => {
    const listed = names(documentOf('music-catalog'))
    expect(listed.filter((name) => /_(add|remove)$/.test(name))).toEqual([
      'tracks_playlists_add',
      'tracks_playlists_remove',
    ])
    expect(
      names(documentOf('contract-witness')).filter((name) => /_(add|remove)$/.test(name)),
    ).toEqual([])
  })

  it('makes the tool an x-mcp asks for, whether true or an object', () => {
    const mcp = mcpOf(
      documentOf(
        'music-catalog',
        xMcp({
          [ORDERED_ADD]: true,
          [ORDERED_REMOVE]: { name: 'drop_tracks', title: 'Drop', description: 'Drops tracks.' },
          'addRelationship.albums.tracks': {},
        }),
      ),
    )
    const listed = mcp.tools.map((t) => t.name)
    expect(listed).toContain('playlists_orderedTracks_add')
    expect(listed).toContain('albums_tracks_add')
    expect(listed).not.toContain('albums_tracks_remove')
    expect(listed).not.toContain('playlists_orderedTracks_remove')
    expect(tool(mcp, 'drop_tracks')).toMatchObject({
      title: 'Drop',
      description: 'Drops tracks.',
      _meta: { operationId: ORDERED_REMOVE },
    })
  })

  it('leaves out a tool its x-mcp sets to false, whichever rule would make it', () => {
    const { model } = modelOf(
      documentOf(
        'music-catalog',
        xMcp({ 'addRelationship.tracks.playlists': false, [ORDERED_ADD]: false }),
      ),
    )
    const listed = model.tools.map((t) => t.tool.name)
    expect(listed).not.toContain('tracks_playlists_add')
    expect(listed).toContain('tracks_playlists_remove')
    expect(listed).not.toContain('playlists_orderedTracks_add')
    expect(model.skipped).toEqual(
      expect.arrayContaining([
        { operationId: 'addRelationship.tracks.playlists', reason: 'excluded by x-mcp' },
        { operationId: ORDERED_ADD, reason: 'excluded by x-mcp' },
      ]),
    )
  })

  it('never makes a tool of a relationship replacement', () => {
    const { model } = modelOf(
      documentOf(
        'music-catalog',
        xMcp({
          'updateRelationship.playlists.orderedTracks': true,
          'updateRelationship.albums.artist': { name: 'set_artist' },
        }),
      ),
    )
    expect(model.tools.map((t) => t.operation.operationId)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^updateRelationship\./)]),
    )
    expect(model.tools.map((t) => t.tool.name)).not.toContain('set_artist')
    expect(parseRelationshipWriteId('updateRelationship.albums.tracks')).toBeUndefined()
  })

  it('fails the build on an x-mcp it cannot read', () => {
    expect(() => modelOf(documentOf('music-catalog', xMcp({ [ORDERED_ADD]: 'yes' })))).toThrow(
      /addRelationship\.playlists\.orderedTracks declares x-mcp as "yes"/,
    )
  })

  it('skips a write the descriptor does not offer, and says why', () => {
    const { document, descriptor } = source('music-catalog')
    const tracks = descriptor['tracks']!
    const playlists = tracks.relations['playlists']!
    const { model } = modelOf(document, {
      ...descriptor,
      tracks: {
        ...tracks,
        relations: {
          ...tracks.relations,
          playlists: { ...playlists, mutations: { remove: true } },
        },
      },
    })
    expect(model.tools.map((t) => t.tool.name)).not.toContain('tracks_playlists_add')
    expect(model.tools.map((t) => t.tool.name)).toContain('tracks_playlists_remove')
    expect(model.skipped).toContainEqual({
      operationId: 'addRelationship.tracks.playlists',
      reason: 'the descriptor\'s relation "playlists" on "tracks" takes no add',
    })
  })
})

describe('relationship write tool names', () => {
  it('parses the add and remove operation ids', () => {
    expect(parseRelationshipWriteId('addRelationship.tracks.playlists')).toEqual({
      kind: 'add',
      type: 'tracks',
      relation: 'playlists',
    })
    expect(parseRelationshipWriteId('removeRelationship.tracks.playlists')).toEqual({
      kind: 'remove',
      type: 'tracks',
      relation: 'playlists',
    })
    expect(parseRelationshipWriteId('addRelationship.tracks')).toBeUndefined()
    expect(parseRelationshipWriteId('addRelationship.tracks.playlists.extra')).toBeUndefined()
  })

  it('names them noun first, snake_casing kebab-case', () => {
    expect(toolName({ kind: 'add', type: 'public-profiles', relation: 'liked-tracks' }, {})).toBe(
      'public_profiles_liked_tracks_add',
    )
    expect(toolName({ kind: 'remove', type: 'public-profiles', relation: 'tracks' }, {})).toBe(
      'public_profiles_tracks_remove',
    )
  })

  it('checks them like any other tool name', () => {
    expect(() =>
      modelOf(documentOf('music-catalog', xMcp({ [ORDERED_ADD]: { name: 'playlists_update' } }))),
    ).toThrow(ToolNameError)
    expect(() =>
      modelOf(documentOf('music-catalog', xMcp({ [ORDERED_ADD]: { name: 'add tracks' } }))),
    ).toThrow(/outside \[a-zA-Z0-9_-\]/)
  })
})

describe('relationship write tool inputs', () => {
  const music = mcpOf(
    documentOf('music-catalog', xMcp({ [ORDERED_ADD]: true, [ORDERED_REMOVE]: true })),
  )
  const witness = mcpOf(
    documentOf(
      'contract-witness',
      xMcp({
        'addRelationship.articles.sponsors': true,
        'removeRelationship.articles.sponsors': true,
        'addRelationship.articles.attachments': true,
        'addRelationship.bookings.rooms': true,
        'removeRelationship.bookings.rooms': true,
      }),
    ),
  )

  it('takes the parent id and plain ids for a relation with no pivot', () => {
    expect(tool(music, 'tracks_playlists_add').inputSchema).toEqual({
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The id of the `tracks` resource whose playlists to add to.',
        },
        members: {
          type: 'array',
          items: { type: 'string' },
          description:
            'The `playlists` resources to add to the playlists relationship, as their ids.',
        },
      },
      required: ['id', 'members'],
      additionalProperties: false,
    })
    expect(tool(music, 'tracks_playlists_remove').inputSchema['properties']).toEqual({
      id: {
        type: 'string',
        description: 'The id of the `tracks` resource whose playlists to remove from.',
      },
      members: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The `playlists` resources to remove from the playlists relationship, as their ids.',
      },
    })
  })

  it('takes an id and a pivot on each member of a relation that writes one', () => {
    expect(argument(music, 'playlists_orderedTracks_add', 'members')).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, pivot: pivot(PIVOT_ON_OTHERS) },
        required: ['id', 'pivot'],
        additionalProperties: false,
      },
      description:
        'The `tracks` resources to add to the orderedTracks relationship, each as its id with the values to store on its membership. A member already in the relationship has those values updated.',
    })
  })

  it('takes a type and id on each member of a polymorphic relation, with any pivot', () => {
    expect(argument(witness, 'articles_sponsors_add', 'members')).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['people', 'images'] },
          id: { type: 'string' },
          pivot: {
            type: ['object', 'null'],
            properties: { rank: { type: 'integer' } },
            required: ['rank'],
            additionalProperties: false,
            description: PIVOT_ON_OTHERS,
          },
        },
        required: ['type', 'id', 'pivot'],
        additionalProperties: false,
      },
      description:
        'The resources to add to the sponsors relationship, each as its type (people or images) and id with the values to store on its membership. A member already in the relationship has those values updated.',
    })
    const attachments = argument(witness, 'articles_attachments_add', 'members')
    expect((attachments['items'] as JsonSchema)['required']).toEqual(['type', 'id'])
    expect(attachments['description']).not.toContain('already in the relationship')
  })

  it('takes no pivot on a remove', () => {
    expect(argument(music, 'playlists_orderedTracks_remove', 'members')).toEqual({
      type: 'array',
      items: { type: 'string' },
      description:
        'The `tracks` resources to remove from the orderedTracks relationship, as their ids.',
    })
    expect(argument(witness, 'articles_sponsors_remove', 'members')).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['people', 'images'] },
          id: { type: 'string' },
        },
        required: ['type', 'id'],
        additionalProperties: false,
      },
      description:
        'The resources to remove from the sponsors relationship, each as its type (people or images) and id.',
    })
  })

  it('takes the request meta the operation declares', () => {
    const properties = tool(witness, 'bookings_rooms_add').inputSchema['properties'] as Record<
      string,
      JsonSchema
    >
    expect(Object.keys(properties)).toEqual(['id', 'members', 'meta'])
    expect(String(properties['meta']!['description'])).toContain(
      "The request's top-level `meta`, carrying the members this operation declares for it.",
    )
    expect(Object.keys(tool(music, 'tracks_playlists_add').inputSchema['properties']!)).toEqual([
      'id',
      'members',
    ])
  })

  it('takes no id on a singleton', () => {
    const { document, descriptor } = source('music-catalog')
    const { model } = modelOf(document, {
      ...descriptor,
      tracks: { ...descriptor['tracks']!, singleton: true },
    })
    const add = model.tools.find((t) => t.tool.name === 'tracks_playlists_add')!.tool
    expect(add.inputSchema['required']).toEqual(['members'])
    expect(Object.keys(add.inputSchema['properties']!)).toEqual(['members'])
  })
})

describe('the member shape on create and update', () => {
  const mcp = mcpOf(documentOf('music-catalog'))
  const members = (description: string) => ({
    type: 'object',
    properties: { id: { type: 'string' }, pivot: pivot(description) },
    required: ['id', 'pivot'],
    additionalProperties: false,
  })

  it('takes an id and a pivot on each member of a relation that writes one', () => {
    expect(argument(mcp, 'playlists_create', 'orderedTracks')).toEqual({
      type: ['array', 'null'],
      items: members(PIVOT_ON_CREATE),
      description:
        'The orderedTracks relationship: every related `tracks` resource, as its id with any values stored on its membership.',
    })
    expect(argument(mcp, 'playlists_update', 'orderedTracks')['items']).toEqual(
      members(PIVOT_ON_OTHERS),
    )
  })

  it('says a null pivot sends none where the pivot requires no field', () => {
    const optional = mcpOf(
      documentOf('music-catalog', (doc) => {
        delete doc['components'].schemas['PlaylistsOrderedTracksWritePivot'].required
        xMcp({ [ORDERED_ADD]: true })(doc)
      }),
    )
    for (const [name, arg] of [
      ['playlists_create', 'orderedTracks'],
      ['playlists_update', 'orderedTracks'],
      ['playlists_orderedTracks_add', 'members'],
    ] as const) {
      const member = argument(optional, name, arg)['items'] as JsonSchema
      const described = (member['properties'] as Record<string, JsonSchema>)['pivot']!
      expect(described['description']).toBe(NO_PIVOT)
      expect(described['type']).toEqual(['object', 'null'])
    }
  })

  it('still takes plain ids for a relation with no pivot', () => {
    expect(argument(mcp, 'playlists_create', 'tracks')).toEqual({
      type: ['array', 'null'],
      items: { type: 'string' },
      description: 'The tracks relationship: the ids of the related `tracks` resources.',
    })
  })

  it('sends each pivot as the member’s meta.pivot, and none for a null', async () => {
    const { transport, requests } = fakeTransport(() => ({
      json: { data: { type: 'playlists', id: 'p-1', attributes: { title: 'Mix' } } },
    }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('playlists_update', {
      id: 'p-1',
      orderedTracks: [
        { id: '4', pivot: { position: 1, weight: null } },
        { id: '7', pivot: null },
      ],
    })
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(requests[0]!.body!) as { data: { relationships: unknown } }
    expect(body.data.relationships).toEqual({
      orderedTracks: {
        data: [
          { type: 'tracks', id: '4', meta: { pivot: { position: 1 } } },
          { type: 'tracks', id: '7' },
        ],
      },
    })
  })

  it('refuses a bare id where the member takes an id and a pivot', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: {} }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('playlists_update', { id: 'p-1', orderedTracks: ['4'] })
    expect(result.isError).toBe(true)
    expect(json(result)).toEqual({
      error: "orderedTracks takes the related resource's id and pivot",
    })
    expect(requests).toEqual([])
  })

  it('reads plain ids from a format 4 model, which has no such members', async () => {
    const { model } = modelOf(documentOf('music-catalog'))
    const older = structuredClone(model)
    const update = older.tools.find((t) => t.tool.name === 'playlists_update')!
    delete update.plan.write!.fields['orderedTracks']!.relation!.pivot
    const { transport, requests } = fakeTransport(() => ({
      json: { data: { type: 'playlists', id: 'p-1' } },
    }))
    const tools = await createJsonApiMcp({
      model: { ...older, format: 4 },
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('playlists_update', { id: 'p-1', orderedTracks: ['4'] })
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(requests[0]!.body!) as { data: { relationships: unknown } }
    expect(body.data.relationships).toEqual({
      orderedTracks: { data: [{ type: 'tracks', id: '4' }] },
    })
  })
})

describe('relation argument descriptions', () => {
  const REPLACES =
    ' The list replaces every member, so a member left out is removed. Leave null to keep the members as they are.'
  const PAGED = ' A read may show only the first page of the members.'
  const TRACKS = 'The tracks relationship: the ids of the related `tracks` resources.'
  const ORDERED =
    'The orderedTracks relationship: every related `tracks` resource, as its id with any values stored on its membership.'

  it('says on an update that the list replaces the members and that a read may page', () => {
    const mcp = mcpOf(documentOf('music-catalog'))
    expect(argument(mcp, 'playlists_update', 'tracks')['description']).toBe(
      `${TRACKS}${REPLACES}${PAGED}`,
    )
    expect(argument(mcp, 'playlists_update', 'orderedTracks')['description']).toBe(
      `${ORDERED}${REPLACES}${PAGED}`,
    )
    expect(argument(mcp, 'playlists_create', 'tracks')['description']).toBe(TRACKS)
  })

  it('leaves the first page out for a relation no read of which pages', () => {
    const mcp = mcpOf(documentOf('contract-witness'))
    const description = String(argument(mcp, 'articles_update', 'gallery')['description'])
    expect(description).toContain(REPLACES.trim())
    expect(description).not.toContain('first page')
  })

  it('names the add and remove tools the catalogue has, as it names them', () => {
    const described = (values: Record<string, unknown>) =>
      argument(
        mcpOf(documentOf('music-catalog', xMcp(values))),
        'playlists_update',
        'orderedTracks',
      )['description']
    expect(described({ [ORDERED_ADD]: true, [ORDERED_REMOVE]: { name: 'drop_tracks' } })).toBe(
      `${ORDERED}${REPLACES}${PAGED} To change some of the members, use the \`playlists_orderedTracks_add\` and \`drop_tracks\` tools.`,
    )
    expect(described({ [ORDERED_ADD]: true })).toBe(
      `${ORDERED}${REPLACES}${PAGED} To add members and keep the others, use the \`playlists_orderedTracks_add\` tool.`,
    )
    expect(described({ [ORDERED_REMOVE]: true })).toBe(
      `${ORDERED}${REPLACES}${PAGED} To remove some of the members, use the \`playlists_orderedTracks_remove\` tool.`,
    )
    expect(described({ [ORDERED_ADD]: true, [ORDERED_REMOVE]: false })).toBe(
      `${ORDERED}${REPLACES}${PAGED} To add members and keep the others, use the \`playlists_orderedTracks_add\` tool.`,
    )
  })

  it('ends with the description the document writes beside the relation at that write', () => {
    // The catalogue describes `tracks.playlists` beside its `$ref` in the create request.
    const mcp = mcpOf(documentOf('music-catalog'))
    expect(argument(mcp, 'tracks_create', 'playlists')['description']).toBe(
      'The playlists relationship: the ids of the related `playlists` resources. A track is on a playlist at most once.',
    )
    expect(argument(mcp, 'playlists_create', 'tracks')['description']).toBe(TRACKS)
    // The witness describes a to-one, `articles.author`, in both requests.
    expect(
      argument(mcpOf(documentOf('contract-witness')), 'articles_update', 'author')['description'],
    ).toBe('The author relationship: the id of the related `people` resource. Who wrote it.')
  })

  it('reads the description beside an allOf that narrows the relation', () => {
    const mcp = mcpOf(
      documentOf('music-catalog', (doc) => {
        const update = writeRelationships(doc, 'PlaylistsUpdateRequest')
        update['tracks'] = {
          allOf: [update['tracks'], { properties: { data: { minItems: 1 } } }],
          description: 'A playlist keeps at least one track.',
        }
      }),
    )
    expect(argument(mcp, 'playlists_update', 'tracks')['description']).toBe(
      `${TRACKS}${REPLACES}${PAGED} A playlist keeps at least one track.`,
    )
    expect(argument(mcp, 'playlists_update', 'orderedTracks')['description']).toBe(
      `${ORDERED}${REPLACES}${PAGED}`,
    )
  })

  it('never falls back to the description of the component the relation refers to', () => {
    const doc = documentOf('music-catalog') as Json
    const component = doc['components'].schemas['PlaylistsTracksRelationship'].description as string
    expect(component).toContain('first page')
    const mcp = mcpOf(doc as OpenApiDocument)
    expect(argument(mcp, 'playlists_create', 'tracks')['description']).toBe(TRACKS)
    expect(JSON.stringify(tool(mcp, 'playlists_update').inputSchema)).not.toContain(component)
  })

  it('describes an add or remove tool with its operation’s description', () => {
    const mcp = mcpOf(documentOf('music-catalog'))
    expect(tool(mcp, 'tracks_playlists_add')).toMatchObject({
      title: 'Add to the playlists relationship of a track',
      description:
        'Adds the supplied members to the `playlists` relationship of a track. A track is on a playlist at most once.',
    })
    expect(tool(mcp, 'tracks_playlists_remove').description).toBe(
      'Removes the supplied members from the `playlists` relationship of a track. A track is on a playlist at most once.',
    )
  })
})

describe('relationship write tool results', () => {
  const linkage = {
    data: [
      { type: 'tracks', id: '4', meta: { pivot: { position: 1, weight: 2 } } },
      { type: 'tracks', id: '7', meta: { pivot: { position: 2, weight: null }, pinned: true } },
    ],
    links: {
      self: 'https://music.test/playlists/p-1/relationships/orderedTracks',
      next: 'https://music.test/playlists/p-1/relationships/orderedTracks?page[number]=2',
    },
    meta: { total: 12 },
  }

  it('describes a linkage answer as the members, and its first page where the relation pages', () => {
    const mcp = mcpOf(documentOf('music-catalog', xMcp({ [ORDERED_ADD]: true })))
    const output = tool(mcp, 'playlists_orderedTracks_add').outputSchema!
    const properties = output['properties'] as Record<string, JsonSchema>
    expect(Object.keys(properties)).toEqual(['data', 'meta'])
    expect(output['required']).toEqual(['data'])
    expect(properties['data']!['description']).toBe(
      "The first page of the relationship's tracks members after the write, as type and id. Read the rest with the `playlists_orderedTracks_list` tool.",
    )
    const member = properties['data']!['items'] as JsonSchema
    expect(member['required']).toEqual(['type', 'id', 'pivot'])
    expect(Object.keys(member['properties'] as object)).toEqual(['type', 'id', 'pivot', 'meta'])
  })

  it('names the read tool as the catalogue does, and none when it is hidden', () => {
    const described = (values: Record<string, unknown>) =>
      (
        tool(mcpOf(documentOf('music-catalog', xMcp(values))), 'tracks_playlists_add')
          .outputSchema!['properties'] as Record<string, JsonSchema>
      )['data']!['description']
    expect(described({ 'fetchRelated.tracks.playlists': { name: 'playlists_of_track' } })).toBe(
      "The first page of the relationship's playlists members after the write, as type and id. Read the rest with the `playlists_of_track` tool.",
    )
    expect(described({ 'fetchRelated.tracks.playlists': false })).toBe(
      "The first page of the relationship's playlists members after the write, as type and id.",
    )
  })

  it('names the linkage tool for a relation with no related endpoint', () => {
    const doc = documentOf('music-catalog', (document) => {
      delete document['paths']['/tracks/{id}/playlists']
    })
    const mcp = mcpOf(doc)
    expect(mcp.tools.map((t) => t.name)).toContain('tracks_playlists_linkage')
    expect(
      (tool(mcp, 'tracks_playlists_add').outputSchema!['properties'] as Record<string, JsonSchema>)[
        'data'
      ]!['description'],
    ).toBe(
      "The first page of the relationship's playlists members after the write, as type and id. Read the rest with the `tracks_playlists_linkage` tool.",
    )
  })

  it('describes every member where no read of the relation pages', () => {
    const mcp = mcpOf(
      documentOf('contract-witness', xMcp({ 'addRelationship.articles.gallery': true })),
    )
    const properties = tool(mcp, 'articles_gallery_add').outputSchema!['properties'] as Record<
      string,
      JsonSchema
    >
    expect(properties['data']!['description']).toBe(
      "The relationship's images members after the write, as type and id.",
    )
  })

  it('returns the linkage a 200 carries, without the page links', async () => {
    const { transport } = fakeTransport(() => ({ json: linkage }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog', xMcp({ [ORDERED_ADD]: true }))),
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('playlists_orderedTracks_add', {
      id: 'p-1',
      members: [{ id: '7', pivot: { position: 2, weight: null } }],
    })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({
      data: [
        { type: 'tracks', id: '4', pivot: { position: 1, weight: 2 } },
        { type: 'tracks', id: '7', pivot: { position: 2, weight: null }, meta: { pinned: true } },
      ],
      meta: { total: 12 },
    })
    expect(json(result)).toEqual(result.structuredContent)
  })

  it('returns no document for a 204, and declares no output', async () => {
    const doc = documentOf('contract-witness', xMcp({ 'addRelationship.articles.watchers': true }))
    const { model } = modelOf(doc)
    const entry = model.tools.find((t) => t.tool.name === 'articles_watchers_add')!
    expect(entry.result).toBe('none')
    expect(entry.tool.outputSchema).toBeUndefined()
    const { transport, requests } = fakeTransport(() => ({ status: 204 }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const result = await tools.callTool('articles_watchers_add', {
      id: 'art-1',
      members: ['per-1'],
    })
    expect(result).toEqual({ content: [{ type: 'text', text: 'Done.' }] })
    expect(JSON.parse(requests[0]!.body!)).toEqual({ data: [{ type: 'people', id: 'per-1' }] })
  })

  it('returns the meta of a meta-only 200, typed from the document', async () => {
    const doc = documentOf('contract-witness', xMcp({ 'addRelationship.bookings.rooms': true }))
    const { model } = modelOf(doc)
    const entry = model.tools.find((t) => t.tool.name === 'bookings_rooms_add')!
    expect(entry.result).toBe('meta')
    expect(entry.tool.outputSchema).toMatchObject({
      type: 'object',
      properties: { meta: { type: 'object', properties: { moved: { type: 'integer' } } } },
      required: ['meta'],
    })
    expect(entry.tool.description).toContain("The result's `meta` carries `moved`.")
    const { transport, requests } = fakeTransport(() => ({ json: { meta: { moved: 1 } } }))
    const tools = await createJsonApiMcp({ model, transport }).forRequest({ context: undefined })
    const result = await tools.callTool('bookings_rooms_add', {
      id: 'b-1',
      members: [
        { id: 'r-1', pivot: null },
        { id: 'r-2', pivot: '{"nights":2,"floor":"3"}' },
      ],
      meta: { changedBy: 'desk' },
    })
    expect(json(result)).toEqual({ meta: { moved: 1 } })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ meta: { moved: 1 } })
    expect(JSON.parse(requests[0]!.body!)).toEqual({
      data: [
        { type: 'rooms', id: 'r-1' },
        { type: 'rooms', id: 'r-2', meta: { pivot: { nights: 2, floor: '3' } } },
      ],
      meta: { changedBy: 'desk' },
    })
  })
})

describe('relationship write tool annotations and scopes', () => {
  const model = modelOf(
    documentOf('music-catalog', xMcp({ [ORDERED_ADD]: true, [ORDERED_REMOVE]: true })),
  )

  it('marks an add idempotent and a remove destructive', () => {
    const mcp = createJsonApiMcp(model)
    for (const name of ['tracks_playlists_add', 'playlists_orderedTracks_add']) {
      expect(tool(mcp, name).annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      })
    }
    for (const name of ['tracks_playlists_remove', 'playlists_orderedTracks_remove']) {
      expect(tool(mcp, name).annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      })
    }
  })

  it('carries the operation’s security and scopes, and its relation', () => {
    const mcp = createJsonApiMcp(model)
    const add = mcp.operations.find((op) => op.operationId === ORDERED_ADD)!
    expect(add).toMatchObject({
      kind: 'add',
      type: 'playlists',
      relation: 'orderedTracks',
      method: 'POST',
      path: '/playlists/{id}/relationships/orderedTracks',
      security: [{ oauth2: ['library:write'] }],
      scopes: ['library:write'],
    })
    expect(add.relationDescriptor).toBe(add.resource.relations['orderedTracks'])
    expect(add.operation['x-mcp']).toBe(true)
  })

  it('lists the tools only for a caller granted their scopes', async () => {
    const mcp = createJsonApiMcp(model)
    const listed = async (grantedScopes: string[]) =>
      (await mcp.forRequest({ grantedScopes, context: undefined })).tools.map((t) => t.name)
    const without = await listed([])
    expect(without).not.toContain('playlists_orderedTracks_add')
    expect(without).not.toContain('playlists_orderedTracks_remove')
    const granted = await listed(['library:write'])
    expect(granted).toContain('playlists_orderedTracks_add')
    expect(granted).toContain('playlists_orderedTracks_remove')
  })

  it('shows a hook the extensions the operation declares', async () => {
    const doc = documentOf('music-catalog', (document) => {
      operation(document, 'addRelationship.tracks.playlists')['x-feature'] = 'playlists'
    })
    const mcp = createJsonApiMcp<{ features: string[] }>({
      ...modelOf(doc),
      hooks: {
        includeOperation: (op, ctx) => {
          const feature = op.operation['x-feature']
          return typeof feature !== 'string' || ctx.features.includes(feature)
        },
      },
    })
    const listed = async (features: string[]) =>
      (await mcp.forRequest({ context: { features } })).tools.map((t) => t.name)
    expect(await listed([])).not.toContain('tracks_playlists_add')
    expect(await listed(['playlists'])).toContain('tracks_playlists_add')
  })
})

describe('calling a relationship write tool', () => {
  const answer = { data: [{ type: 'playlists', id: 'pl-1' }] }

  it('posts an add as a relationship document of identifiers', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: answer }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      baseUrl: 'https://music.test',
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('tracks_playlists_add', {
      id: 't-1',
      members: ['pl-1', 'pl-2'],
    })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ data: [{ type: 'playlists', id: 'pl-1' }] })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url).toBe('https://music.test/tracks/t-1/relationships/playlists')
    expect(JSON.parse(requests[0]!.body!)).toEqual({
      data: [
        { type: 'playlists', id: 'pl-1' },
        { type: 'playlists', id: 'pl-2' },
      ],
    })
  })

  it('sends a remove as a DELETE with the same document', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: { data: [] } }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      baseUrl: 'https://music.test',
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('tracks_playlists_remove', {
      id: 't-1',
      members: ['pl-1'],
    })
    expect(result.structuredContent).toEqual({ data: [] })
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url).toBe('https://music.test/tracks/t-1/relationships/playlists')
    expect(JSON.parse(requests[0]!.body!)).toEqual({ data: [{ type: 'playlists', id: 'pl-1' }] })
  })

  it('sends each member’s pivot as its meta.pivot', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: { data: [] } }))
    const tools = await createJsonApiMcp({
      ...modelOf(
        documentOf(
          'contract-witness',
          xMcp({
            'addRelationship.articles.sponsors': true,
            'addRelationship.articles.tags': true,
          }),
        ),
      ),
      transport,
    }).forRequest({ context: undefined })
    await tools.callTool('articles_sponsors_add', {
      id: 'art-1',
      members: [
        { type: 'people', id: 'per-1', pivot: { rank: 1 } },
        { type: 'images', id: 'img-1', pivot: null },
      ],
    })
    expect(JSON.parse(requests[0]!.body!)).toEqual({
      data: [
        { type: 'people', id: 'per-1', meta: { pivot: { rank: 1 } } },
        { type: 'images', id: 'img-1' },
      ],
    })
    const tags = await tools.callTool('articles_tags_add', {
      id: 'art-1',
      members: [{ id: 'tag-1', pivot: null }],
    })
    expect(tags.isError).toBeUndefined()
    expect(JSON.parse(requests[1]!.body!)).toEqual({ data: [{ type: 'tags', id: 'tag-1' }] })
  })

  it('refuses arguments it cannot read before it calls the API', async () => {
    const { transport, requests } = fakeTransport(() => ({ json: answer }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      transport,
    }).forRequest({ context: undefined })
    expect(json(await tools.callTool('tracks_playlists_add', { id: 't-1' }))).toEqual({
      error: 'members takes a list',
    })
    expect(
      json(await tools.callTool('tracks_playlists_add', { id: 't-1', members: [{ id: 'pl-1' }] })),
    ).toEqual({ error: "members takes the related resource's id" })
    expect(json(await tools.callTool('tracks_playlists_add', { members: ['pl-1'] }))).toEqual({
      error: 'id is required',
    })
    expect(requests).toEqual([])
  })

  it('reports the API’s refusal as a tool error', async () => {
    const { transport } = fakeTransport(() => ({
      status: 403,
      json: { errors: [{ status: '403', code: 'ADDITION_PROHIBITED', detail: 'No.' }] },
    }))
    const tools = await createJsonApiMcp({
      ...modelOf(documentOf('music-catalog')),
      transport,
    }).forRequest({ context: undefined })
    const result = await tools.callTool('tracks_playlists_add', { id: 't-1', members: ['pl-1'] })
    expect(result.isError).toBe(true)
    expect(json(result)).toMatchObject({ status: 403, errors: [{ code: 'ADDITION_PROHIBITED' }] })
  })
})

/**
 * Core's witness describes `articles.tags` for reads and for writes. The write description sits
 * beside the relation in the create and update requests, and each relationship write's operation
 * description is core's generated sentence followed by it.
 */
describe('the write description core’s witness gives articles.tags', () => {
  const AUTHORED = 'Changing the tags reindexes the article.'
  const TAGS =
    'The tags relationship: every related `tags` resource, as its id with any values stored on its membership.'
  const REPLACES =
    ' The list replaces every member, so a member left out is removed. Leave null to keep the members as they are. A read may show only the first page of the members.'
  const core = (): Json => structuredClone(source('contract-witness').document) as Json

  it('ends the create and update arguments with it, and never with the read description', () => {
    const doc = core()
    const read = doc['components'].schemas['ArticlesTagsRelationship'].description as string
    expect(read).toMatch(/^The tags it carries\./)
    expect(writeRelationships(doc, 'ArticlesUpdateRequest')['tags'].description).toBe(AUTHORED)
    const mcp = mcpOf(doc as OpenApiDocument)
    expect(argument(mcp, 'articles_update', 'tags')['description']).toBe(
      `${TAGS}${REPLACES} ${AUTHORED}`,
    )
    expect(argument(mcp, 'articles_create', 'tags')['description']).toBe(`${TAGS} ${AUTHORED}`)
    expect(JSON.stringify(tool(mcp, 'articles_update').inputSchema)).not.toContain(
      'The tags it carries.',
    )
    expect(mcp.tools.map((t) => t.name).filter((name) => /_(add|remove)$/.test(name))).toEqual([])
  })

  it('describes the add and remove tools as core describes their operations', () => {
    const doc = core()
    xMcp({
      'addRelationship.articles.tags': true,
      'removeRelationship.articles.tags': true,
    })(doc)
    const mcp = mcpOf(doc as OpenApiDocument)
    expect(tool(mcp, 'articles_tags_add').description).toBe(
      `Adds the supplied members to the \`tags\` relationship of an article. A member already in the relationship has its writable pivot values updated. ${AUTHORED}`,
    )
    expect(tool(mcp, 'articles_tags_remove').description).toBe(
      `Removes the supplied members from the \`tags\` relationship of an article. ${AUTHORED}`,
    )
    expect(argument(mcp, 'articles_tags_add', 'members')['description']).toBe(
      'The `tags` resources to add to the tags relationship, each as its id with the values to store on its membership. A member already in the relationship has those values updated.',
    )
    expect(argument(mcp, 'articles_update', 'tags')['description']).toBe(
      `${TAGS}${REPLACES} To change some of the members, use the \`articles_tags_add\` and \`articles_tags_remove\` tools. ${AUTHORED}`,
    )
  })
})
