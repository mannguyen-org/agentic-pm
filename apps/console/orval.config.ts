import { defineConfig } from 'orval';

/**
 * Sinh client có type từ openapi.json (UI-01).
 * openapi.json do API xuất: pnpm --filter @agentic-pm/api openapi:export
 * Sinh lại: pnpm --filter @agentic-pm/console api:generate
 */
export default defineConfig({
  orchestrator: {
    input: { target: './openapi.json' },
    output: {
      mode: 'tags-split',
      target: './src/api/generated/endpoints.ts',
      schemas: './src/api/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      prettier: true,
      override: {
        mutator: { path: './src/api/fetcher.ts', name: 'apiFetch' },
        query: { signal: true },
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
