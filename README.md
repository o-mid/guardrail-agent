# Guardrail Agent

Guardrail Agent takes a natural-language wallet intent, asks a planner for JSON, and refuses to treat that JSON as trusted. Go policy checks schema, allowlists, spend caps, and ERC-20 spenders. A person still has to approve each step. The API then dry-runs, asks a separate vault process to sign, and broadcasts only to local Anvil or solana-test-validator. Every intent, reject, approve, and result is written to an audit log.

The planner never emits calldata or Solana instruction bytes. Executors build those from allowlisted actions after policy and approval.

**Latest release:** [v0.1.0](https://github.com/o-mid/guardrail-agent/releases/tag/v0.1.0) · [Changelog](docs/CHANGELOG.md)

## Quick start

This is the sequence that brought the stack up locally. Needs Docker, Node 22, and Foundry.

```bash
cp .env.example .env
docker compose -f deploy/docker-compose.yml --profile full up --build
```

In a second terminal, deploy the mock contracts and seed the demo user:

```bash
cd contracts
if [ ! -d lib/forge-std ]; then forge install foundry-rs/forge-std --no-git; fi
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast

cd ../services/api && npm ci && npm run seed
```

`forge install` fails if `contracts/lib/forge-std` already exists, which is why the `if` is there. Seed talks to Mongo on `127.0.0.1:27017` (Compose publishes that port). It does not read `.env`.

Then:

```bash
curl -sS http://127.0.0.1:8080/api/health
```

That returned `ok`, `mongo`, `policy`, and `vault` all true, with `planner` set to `mock`. Web is http://localhost:3000. Demo login: `demo@guardrail.local` / `demopass123`.

On that run, `Send 5 MOCK_USDC to Alice` created a pending step and Approve completed it with a tx hash. A second Approve on the completed plan returned HTTP 200 with `noop: true` and the same tx hash. Unlimited approve, a 1000 MOCK_USDC transfer, and a transfer to `0xEvil` were rejected with no steps.

Solana in Compose needs a high `nofile` ulimit. The compose file sets 1000000; without it the test validator exits on `UnableToSetOpenFileDescriptorLimit`.

## Architecture

```
Browser (Next.js)
    |  JWT REST + SSE
    v
Express API  ---- Mongo (plans, steps, audit)
    |  POST /v1/validate
    v
Go policy (schema + allowlists)
    |
    |  after per-step approve
    v
Executor dry-run --> vault sign --> Anvil / solana-test-validator
```

The web app does not talk to chains. The API holds no chain private keys. Policy is a separate process. Details: [docs/architecture.md](docs/architecture.md), [docs/process.md](docs/process.md).

## Threat model

Planner output is untrusted. Schema rejects extra fields, including raw calldata. Policy rejects infinite approve, unknown recipients, unknown spenders, and amounts over the cap. Each step stores a SHA-256 of the payload at create. Approve and the pre-sign path refuse `payload_changed` if that hash no longer matches. A succeeded step, or a step that already has a `txHash`, is a no-op on replay. Missing executor fails closed.

Longer table: [docs/threat-model.md](docs/threat-model.md).

## Known limits

Local chains only. The vault is a Bearer-token demo signer, not MPC. If Express is compromised it can still ask the vault to sign. Hosted demo stays on MockPlanner. Fixture evals and the red-team suite are canned or mock-planner cases, not a live-model score. `to: self` is allowed by policy. Demo JWT secrets and the Anvil account key are public on purpose. Full list: [docs/production-gaps.md](docs/production-gaps.md).

## Docs

- [Architecture](docs/architecture.md) - components, trust boundaries, data model
- [Process](docs/process.md) - happy path, rejects, state machines, audit events
- [Demo](docs/demo.md) - local setup, interviewer script, screenshots
- [Threat model](docs/threat-model.md) - assets, controls, residual risk
- [Production gaps](docs/production-gaps.md) - local chains, demo vault, hosted mock planner, fixture evals
- [Changelog](docs/CHANGELOG.md)

## Stack

| Path | Role |
|------|------|
| `apps/web` | Next.js + Tailwind UI |
| `services/api` | Express + Mongo orchestration and executors (no chain keys) |
| `services/policy` | Go JSON Schema + policy rules |
| `services/vault` | Demo key vault (signs after HITL; not threshold MPC) |
| `packages/plan-schema` | Shared plan schema |
| `packages/evals` | Canned-plan fixtures, offline red-team table, optional live traces |
| `contracts` | Foundry mocks for Anvil |

## Hosted demo

| Layer | URL |
|-------|-----|
| UI (Vercel) | https://guardrail-agent-six.vercel.app |
| API (Railway) | https://api-production-c5d48.up.railway.app |

Railway runs Mongo, Go policy, the demo vault, Anvil (contracts on boot), and Express. Vercel `NEXT_PUBLIC_API_URL` points at that API. Same demo login as local.

Develop against Compose. The hosted pair is the always-on interview URL. It still runs `PLANNER=mock`.

## Planner

`PLANNER=mock` is the default for CI and the hosted demo: a keyword router, no keys. `PLANNER=openai` plus `OPENAI_API_KEY` calls an OpenAI-compatible chat API. Missing key throws (fail-closed, no silent fallback to mock). Policy and human approve do not change.

## Evals

CI posts canned `plan` JSON at Go policy. No planner, no `OPENAI_API_KEY`. A mismatch prints expected vs actual. Four denies stay frozen (`infinite_approve`, `recipient_not_allowed`, `spender_not_allowed`, schema injection): delete the file or let the case pass and the job fails. Adding a fixture: [packages/evals/README.md](packages/evals/README.md).

```bash
cd packages/evals && npm install
POLICY_SERVICE_URL=http://127.0.0.1:8090 npm test
```

`npm run test:redteam` is offline and keyless. It covers prompt injection, over-limit amounts, unknown recipients, unknown spenders, payload mutation, and replayed approve, and prints a pass table. CI runs it after the fixture job.

```bash
cd packages/plan-schema && npm install && npm run build
cd ../../services/api && npm ci
cd ../../packages/evals
POLICY_SERVICE_URL=http://127.0.0.1:8090 npm run test:redteam
```

Live traces stay off unless `EVAL_PLANNER=openai`. That path calls `createPlanner()`, then `/v1/validate`, and writes `{model, promptHash, plan, policyCodes, latencyMs}` under `packages/evals/traces/` (gitignored). It needs `services/api` deps and a built `plan-schema`.

```bash
cd packages/evals
EVAL_PLANNER=openai OPENAI_API_KEY=$OPENAI_API_KEY \
  POLICY_SERVICE_URL=http://127.0.0.1:8090 npm run test:live
```

GitHub Actions does not run the live suite.

## CI

GitHub Actions runs Go policy tests, API typecheck and tests, vault typecheck, Forge tests, Next typecheck, lint, and build, the fixture evals, and the red-team suite. The API prints one JSON line per plan `AuditEvent` (`intentId`, `planId`, `policyCodes`, `latencyMs`, `tokens`).
