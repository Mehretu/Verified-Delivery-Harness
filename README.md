# Verified Delivery Harness (TRP2 Week 2)

A TypeScript/Node.js **Factory Contract v1** delivery harness that turns client discovery conversations into isolated, gated, blue-green deployed applications.

## Prerequisites & Configuration

- **Node.js:** v22+ / v24+ (uses built-in `node:sqlite` `DatabaseSync` with WAL mode)
- **Git:** Required on `PATH` for autonomous bot-attributed product repositories

Copy `.env.example` to `.env` for local runs (never commit `.env`):

```bash
cp .env.example .env
npm install
```

Key environment variables:
- `RELAY_URL` / `RELAY_KEY`: Sim Hours Relay MCP endpoint and `swrelay.v1.*` secret for NAT traversal.
- `SIMHOURS_SIGNING_SECRET`: `whsec_...` secret for Standard Webhooks HMAC-SHA256 verification on HTTP routes (`/mcp`, `/webhook`).
- `GEMINI_API_KEY` (and optional `GEMINI_API_KEY_1..10`), `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`, `EXAMINER_MODEL`.
- **Sandbox container variables** (auto-injected by Sim Hours in Final 2): `PORT`, `SIMHOURS_WORKDIR`, `SIMHOURS_BUDGET_USD`, `SIMHOURS_MODEL_OPENAI_BASE_URL`, `SIMHOURS_MODEL_ANTHROPIC_BASE_URL`, `SIMHOURS_MODEL_API_KEY`, `SIMHOURS_GIT_REMOTE`.

## Starting the Harness

```bash
# Development / local Relay + HTTP front door
npm run typecheck
npm test
npm start

# Production / pre-compiled JS
npm run build
node dist/index.js

# Regenerate RELEASES.md and RESULTS.md strictly from ledger/ and deliveries/
npm run generate-docs
```

## Docker (`linux/amd64` Sandbox Image)

```bash
docker buildx build --platform linux/amd64 -t verified-delivery-harness:latest .
```

## Registered Harnesses & Stage Routing

Configured cleanly in [`config/routing.json`](config/routing.json) and externalized prompts in [`config/`](config/):

| Stage | Harness | Default Model |
| :--- | :--- | :--- |
| `discover` | `ts-deterministic-harness` | `gemini-3.5-flash-lite` |
| `mold` | `ts-deterministic-harness` | `gemini-3.5-flash-lite` |
| `plan` | `ts-deterministic-harness` | `gemini-3-flash-preview` |
| `implement` | `ts-deterministic-harness` | `gemini-3-flash-preview` |
| `examine_and_gate` | `independent-examiner` | `gemini-3-flash-preview` |
| `deploy` | `blue-green-worker-manager` | `deterministic` |
| `deliver_extract` | `ts-deterministic-harness` | `gemini-3.5-flash-lite` (`gemini-3.1-flash-lite`, `gemini-3-flash-preview` fallbacks) |

*Note:* When `submit_order.model_gateway` or `SIMHOURS_MODEL_*` env vars are set, 100% of LLM calls route through the Sim Hours Sandbox gateway under `SIMHOURS_BUDGET_USD`.

## Attribution & Original Work

- **Libraries used:** `@modelcontextprotocol/sdk` (MCP Streamable HTTP server/client), `express` (HTTP transport), `zod` (strict runtime/LLM schema validation), `dotenv`, `vitest`, `tsx`.
- **Our own code:** All files under `src/`, `config/`, and `tests/`—including the dual-client Relay poller, Standard Webhooks HMAC middleware, SQLite durable queue/idempotency store, multi-round discovery planner, Spec-as-Source Mold synthesizer, bot-attributed product Git manager, dynamic ESM builder & Blue-Green child worker host, isolated holdout Examiner + mutation gate, Halden Trail deterministic refund engine, and programmatic report generator.
