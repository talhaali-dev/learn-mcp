# Step 08 implementation notes

- Live MCP URL: https://learn-mcp-step-08.growwithtalhaofficial.workers.dev/mcp
- `npm run typecheck`: passed.
- `npm test`: 6 inherited auth and tenant tests passed.
- `npm run eval:retrieval`: 10/10 expected passages found in the top three and 2/2 correct abstentions with the deterministic CI embedder.
- Public Worker with real `@cf/baai/bge-m3`: 10/10 expected passages found in the top three and 2/2 correct abstentions. The threshold is 0.62.
- OAuth discovery returned 200; unauthenticated MCP returned 401.
- Product search threshold: 0.58. Cold-storage meaning search passed in both companies. Three exact product-code checks passed after adding a code fallback.
- Cross-tenant RLS checks on documents and passages passed in the shared and dedicated Neon databases.
- `EXPLAIN`: bitmap scan on the tenant key and sort; the HNSW index is not used for this small exact search.
- Claude and ChatGPT screenshots and the milestone defence are still needed for submission.
