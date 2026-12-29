import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'src/index.ts', 'testing/index': 'src/testing/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  external: ['@tanstack/query-core', '@haddowg/json-api-client', '@haddowg/json-api-query'],
})
