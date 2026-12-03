# Operating Stockroom Step 19

## Verification

Run `npm run typecheck` and `npm test` inside this step. The Workers tests verify OAuth and MCP calls, the published widget catalog, isolation between two people at one company and across companies, confirmation behavior, private skills, draft state, queue and task logic, and telemetry. The preceding step’s security regression tests still run.

For a separate check against the Step 19 Neon branch, run:

```bash
node --env-file=.dev.vars db/verify-tenancy.mjs
npm run smoke:import
npm run smoke:report
```

These checks cover row-level security in the shared and enterprise databases and exercise import and report SQL with disposable fixtures. For localhost MCP smoke tests, start `npm run dev` after applying the local D1 migrations, then run the widget and background checks:

```bash
node --env-file=.dev.vars db/smoke-live.mjs --widgets-only
node --env-file=.dev.vars db/smoke-live.mjs --background-only
```

## Investigate a client report

1. Open the `learn-mcp-step-19` Worker in **Workers & Pages** and select **Observability**. In Logs, filter for `event = mcp.operation`. Narrow by time or by the response’s `x-stockroom-request-id`.
2. Read the operation name, outcome, bounded error type and duration. The company and actor fields contain internal IDs. A confirmation request is its own outcome. An MCP tool can return an error inside an HTTP 200 response, so include operation outcomes when counting failures.
3. Open **Traces** and search for the request ID under `stockroom.request_id`. Inspect `mcp.operation`, `neon.transaction`, `queue.*.send`, `queue.*.consume` or the relevant `workflow.report.*` span. Queues and Workflows can start separate traces. Their envelopes preserve the request ID and link the consumer or run to a sampled producer span.
4. In the Worker’s **Metrics** view, compare request count, HTTP and runtime errors, wall time and CPU time over the same window. Check queue backlog, retries and report duration when requests finish promptly but work lingers. [Cloudflare Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)

Worker invocation logging is disabled, and query string redaction is enabled for collected telemetry. Custom logs and spans use allowlisted fields. They exclude OAuth credentials, SQL text and parameters, tool arguments, user-entered text and raw exception messages. Keep observability access limited to authorized operators. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [Cloudflare custom spans](https://developers.cloudflare.com/workers/observability/traces/custom-spans/)

## Run the selection evals

The 30 cases in [selection.json](evals/selection.json) exercise everyday sales requests with expected first tools, arguments and widget URIs. Run `npm run evals -- --check` for free fixture validation. For the paid run, use a disposable staging company and a read-only OAuth token for its Step 19 `/mcp` endpoint. Configure the following local values, then run `npm run evals`. When `ANTHROPIC_API_KEY` is unset, the command prints a skip message and exits successfully without any network call; the other values are required once the key is present.

| Value | Use |
| --- | --- |
| `ANTHROPIC_API_KEY` | API credential for the paid Messages calls |
| `ANTHROPIC_MODEL` | Claude model ID to evaluate |
| `EVAL_MCP_URL` | Public HTTPS staging `/mcp` URL |
| `EVAL_MCP_TOKEN` | Fresh OAuth token with the sales read scope |
| `EVAL_REPORT_ID`, `EVAL_IMPORT_ID` | Disposable records owned by the token’s user for the report and import cases |

The runner scores the first MCP tool, its arguments and its corresponding result. It checks the widget URI against the staging catalog. Verify widget rendering in each host. Run `npm run evals:dashboard` for the 20 dashboard cases. The selection suite writes `evals/automated-results.md` and the dashboard suite writes `evals/dashboard-results.md`. An attempted run exits unsuccessfully if any case fails or is blocked. [Claude API MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)

Use a fresh conversation for each prompt in claude.ai, Claude Desktop and ChatGPT. Fill in [the client results table](evals/client-results.md). Record a pass when the expected tool succeeds with the expected arguments and any specified widget renders. For failed selections, record the tool the host chose and the specific description change to try before rerunning.
