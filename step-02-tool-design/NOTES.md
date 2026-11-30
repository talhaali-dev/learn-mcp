Live MCP URL: https://learn-mcp-step-02.growwithtalhaofficial.workers.dev/mcp

## What I built

The Step 01 Worker now exposes `list_notes`, `get_note`, `create_note`, and `delete_note`. Notes live in the `NOTES` Cloudflare KV namespace, so a different Worker instance can read them on later requests. KV is eventually consistent, so a recent change may take up to a minute to appear in another region. This is demonstration data only; authentication arrives in Step 04.

Each tool has a narrow schema, descriptions, annotations, structured output, and a short text result. `list_notes` returns brief previews; `get_note` returns the full body. Missing notes and storage failures return recoverable tool errors. `delete_note` requires an explicit `confirm: true` argument. The deliberately bad design is in `src/bad-tool.example.ts` and is not exposed by the server; see `tool-design-comparison.md`.

## Checks

On 2026-11-30, `npm run typecheck` passed and `npm test` passed both Workers runtime tests. The deployed endpoint returned all four tools through `tools/list`, and a live `create_note` call wrote a demo note to KV and returned its ID and structured content.

## ChatGPT test evidence

Shared chat: https://chatgpt.com/share/e/6b0d14bc-6d3c-83ee-9f0d-aa87d19f0462

- `chatgpt-create.png` shows a Karachi Foods call note being saved.
- `chatgpt.png` shows ChatGPT listing the saved Stockroom account notes.
- `chatgpt-delete-confirmation.png` shows ChatGPT identifying the note and asking for confirmation before deletion. No deletion is shown in that screenshot.

## Prompts for Claude and ChatGPT

1. “I spoke with Karachi Foods today. Save a call note that they want a price list on Friday.” (`create_note`)
2. “Show me the account notes we have so far.” (`list_notes`)
3. “Read the full note with this ID: [paste an ID from the list].” (`get_note`)
4. “I want to remove the note with this ID: [paste an ID]. Tell me which note it is before deleting it.” (`get_note`, then `delete_note` after confirmation)
5. “Find a note using this made-up ID: 00000000-0000-4000-8000-000000000001.” (`get_note`, recoverable not-found error)

The ChatGPT screenshots above document part of this prompt set. Test in Claude and save a `claude.png` screenshot before marking the step complete.
