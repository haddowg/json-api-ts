import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { buildDescriptor } from './build-descriptor'
import { checkContract } from './contract'
import { emit } from './emit'
import { emitZod } from './emit-zod'
import type { OpenApiDocument, SchemaObject } from './openapi'
import { documentPath } from '../test/documents'

/** Core's witness gives `featured` a default, which only its create schema carries. */
const doc = JSON.parse(
  readFileSync(documentPath('contract-witness.json'), 'utf8'),
) as OpenApiDocument

/** The witness without it. */
const plain = structuredClone(doc)
delete (
  plain.components!.schemas!['ArticlesCreateAttributes']!.properties!['featured'] as SchemaObject
)['default']

/** A generated module without the document hash its header names. */
const body = (module: string): string => module.replace(/Spec hash: .*/, '')

describe('an attribute with a default on create (generator contract 56)', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const descriptor = buildDescriptor(doc)
  const source = emit(doc, descriptor)
  const before = emit(plain, buildDescriptor(plain))
  const zod = [emitZod(doc, descriptor), emitZod(plain, buildDescriptor(plain))] as const
  const warned = warn.mock.calls.map((call) => String(call[0]))
  warn.mockRestore()

  it('reads the document without a warning, and warns past it', () => {
    expect(doc.info!['x-generator']).toEqual({ contract: 56 })
    expect(checkContract(doc)).toBeUndefined()
    expect(warned.filter((message) => message.includes('contract'))).toEqual([])
    const newer = { ...doc, info: { ...doc.info!, 'x-generator': { contract: 57 } } }
    expect(checkContract(newer as OpenApiDocument)).toContain('reads up to 56')
  })

  it('documents the default on the create input alone, which stays optional', () => {
    expect(source.match(/@defaultValue `false`/g)).toHaveLength(
      (before.match(/@defaultValue `false`/g) ?? []).length + 1,
    )
    const attributes = source.slice(source.indexOf('interface ArticlesCreateAttributes'))
    expect(attributes).toMatch(/@defaultValue `false`[^}]*?\n\s+featured\?: boolean/)
  })

  it('leaves the server to fill the value in', () => {
    expect(descriptor).toEqual(buildDescriptor(plain))
    expect(body(JSON.stringify(zod[0]))).toBe(body(JSON.stringify(zod[1])))
  })
})
