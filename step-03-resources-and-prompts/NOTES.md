# Step 03 notes

Live `/mcp` URL: https://learn-mcp-step-03.growwithtalhaofficial.workers.dev/mcp

## What the server exposes

- `create_note` and `delete_note` are tools because they change saved data. `list_notes` and `get_note` are tools because the model can call them while answering a question.
- Each saved note also appears in `resources/list` as `note://<id>`. A client can let a person choose that URI and attach its text to a conversation. `resources/templates/list` advertises `note://{id}` for direct reads.
- `summarize_notes` is a user-selected prompt. It returns an instruction to inspect notes, summarize customer requests and follow-ups, and cite note IDs. Its optional `tag` argument focuses the summary on a topic named by the user; the current notes do not have a separate tag field.

## Why the notification is limited

Creating or deleting a note publishes `notifications/resources/list_changed` through the stateless handler's notifier. It reaches clients with an open `subscriptions/listen` stream that requested resource list changes on this handler. A client without that stream can refresh by calling `resources/list` again. Workers KV may take up to a minute to show a change in a different location.

## Prompts and skills

MCP prompts remain part of the protocol, but clients expose them inconsistently and the user must pick one. A skill served over MCP is a reusable procedure the model can discover and load when the task calls for it. Step 10 builds that approach; this step uses one prompt to show the difference.

## Example run

1. Call `create_note` with account `Acme Stores` and body `Wants 200 units by Friday. Call Maya before confirming price.`
2. Call `resources/list` and find its `note://<id>` URI.
3. Call `resources/read` with that URI; the response contains the account, kind, date and full note text.
4. Call `prompts/get` for `summarize_notes` with `tag: "Friday"`; the response is a message asking the model to read matching notes and cite their IDs.
