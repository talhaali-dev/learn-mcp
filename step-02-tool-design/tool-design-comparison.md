# Why the notes tools are separate

The intentionally poor example in `src/bad-tool.example.ts` accepts an arbitrary action and payload. Its name and missing description give the model no reliable cue about when to call it. A loose schema also lets invalid requests reach its handler.

The deployed tools each express one operation: list, get, create, or delete. Their descriptions state when to use them, schemas validate the needed fields, and annotations distinguish reads from changes. Each successful call includes structured data plus a brief text result; errors say how to recover. The bad example is never registered with the MCP server.
