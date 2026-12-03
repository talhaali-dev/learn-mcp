import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/retrieval/retrieval.spec.ts'], environment: 'node' } });
