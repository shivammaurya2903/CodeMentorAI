# CodeMentorAI V2 — Implementation Status

This repository has been upgraded from a demo code-review app into a GitHub App + repository intelligence platform. The implementation preserves the existing dark-first React/Vite UI, Express backend and JavaScript stack while adding persistent MySQL/Prisma foundations, Redis/BullMQ workers, a provider-neutral AI boundary, security tooling adapters and verification workflows.

## Verification run (local, 2026-12-24)

| Check | Command | Result |
| --- | --- | --- |
| Backend tests | `npm test --prefix backend` | **77 passed / 77** (7 suites: api, ai.guards, groqService, v2.guards, v2.flows, v2.hardening, v2.lifecycle) |
| Frontend lint | `npm run lint --prefix frontend` | **0 errors** (14 hook-dependency warnings) |
| Frontend tests | `npm test --prefix frontend` | **29 passed / 29** (6 files; Vitest + Testing Library + jsdom) |
| Frontend build | `npm run build --prefix frontend` | **Success** (Monaco bundled locally; large vendor chunk warning only) |
| Extension tests | `npm test --prefix vscode-extension` | **6 passed / 6** (`node:test`, dependency-free client) |
| E2E tests | `npm test --prefix e2e` | **5 passed / 5** (Playwright Chromium against built SPA with mocked API routes) |
| Prisma schema | `cd backend && npx prisma validate` | **Valid** |
| Prisma client | `cd backend && npx prisma generate` | **Generated** |
| App / worker load | `node -e "require('./app')"` / `require('./worker')` | **OK** |

Not executed locally (requires external infrastructure/credentials): live GitHub App OAuth/installation/webhook delivery, real MySQL migration apply, real Redis/BullMQ delivery, real AI provider calls, external scanner binaries (`semgrep`, `gitleaks`, `osv-scanner`), Docker image build (Docker daemon not available in this environment), and real GitHub PR/comment write operations.

## Milestone summary

### Milestone 1 — Stabilization
- Restored the missing legacy `POST /api/analysis/security/batch` route (fixed 2 legacy test failures).
- Security analyzer: removed shared global-regex `lastIndex` state bugs, scans repeated matches per line deterministically, delegates secret detection to centralized redaction patterns (no generic long-string false positives), redacts evidence, adds rule IDs, CWE/OWASP mapping and confidence levels.
- Performance analyzer: acorn AST analysis for nested loops, sync `fs`, sequential awaits in loops and unbounded caches; text fallback is labelled; all findings are `measured: false` estimates.
- Patch validator: acorn ESM/JSX parsing; `.ts`/other unsupported formats report `UNSUPPORTED` and `valid: false` instead of silently passing.
- Patch generator: real unified diff via `diff` structuredPatch; unchanged proposals are marked failed and not applied.
- Legacy indexer: null-prototype tree nodes and safe key handling for `__proto__`/`constructor`/`prototype`; traversal paths rejected; search trims whitespace-only queries and clamps limits.
- Frontend `FileTree` hardened against prototype pollution; removed first-40-file cap in legacy index hydration (bounded 200 with coverage report); legacy bearer-token ingestion removed and session ID no longer exposed; legacy private endpoints retired in production (`410 LEGACY_ENDPOINT_RETIRED`); dev/test only legacy cookie session (no production MemoryStore fallback).
- AI response validator rewritten with Zod: explicit states (`completed`, `partial`, `failed`, `unavailable`, `disabled`, `not_run`), no default score (75 or 0), no missing-fields-as-success, unverified line numbers dropped, patch path mismatch/unchanged rejection, stable finding IDs.
- AI gateway: provider retries for transient errors, no silent provider fallback, input token budget trimming with metadata, optional pricing-based cost estimation (records 0 with explicit note when no pricing configured), prompt-injection guards, usage recording.
- DiffViewer: green success only for fully verified patches; syntax-only shows warning "not a fully verified fix"; failed/unchanged shows danger; no default "Syntax & AST Passed".

### Milestone 2 — Persistent foundations
- Prisma/MySQL schema: identity/access (User, AuthAccount, Session, GithubInstallation, Repository, RepositoryGrant), snapshots/files/symbols/edges, scans/analyzers/findings/evidence, findings events, patches/checks/executions, chat sessions/messages, mentor sessions/messages, learning patterns/tasks, AI usage/consent/policy, webhook deliveries, data deletion records, PR reviews, audit logs, usage budgets.
- Migration `20261224000000_v2_extensions` adds snapshot coverage fields (`filesFailed`, `filesUnsupported`, `durationMs`), finding CWE/OWASP, finding events, patch approvals/executions, audit log, usage budgets, and makes `ChatSession.repositoryId` nullable for general chat.
- Signed server-side session cookies with hashed keys in DB + Redis store, CSRF token verification and rotation, logout revocation.
- GitHub App scaffolding: OAuth login/start/callback/setup, installation sync, installation-scoped tokens, webhook signature verification + idempotent delivery records, suspension/uninstall handling.
- Repository grants: manager-only listing/adding/revoking, isolation enforced in the access service using internal IDs.
- BullMQ queues: `repository-index`, `repository-scan`, `patch-verify`, `ai-tasks`, `maintenance`; workers with concurrency, retries/backoff defaults, job deduplication IDs, auth re-checks, stale data-version checks, graceful shutdown; standalone `backend/worker.js`.

### Milestone 3 — Repository intelligence
- Full commit-based snapshots with explicit coverage fields (`filesTotal`, `filesProcessed`, `filesSkipped`, `filesFailed`, `filesUnsupported`, `truncated`, `reason`, `durationMs`, parser counts, `excerptOnly`).
- AST symbol/dependency extraction (acorn + acorn-jsx) with regex fallback for Python/Prisma/other text; API route definitions (`app/router.<method>`), data models (`mongoose`/`sequelize`/Prisma), components, config files (including `.github/workflows/*`, `Dockerfile`, `prisma/schema.prisma`), safe hidden-file policy.
- Only bounded redacted excerpts are persisted (default 2,400 chars), not raw full files; symbols store redacted signatures.
- Repository search API (bounded, whitespace-safe), architecture graph (file/module nodes, import edges, circular dependency detection, coupling hotspots, external modules, API map, database endpoint, technical debt), transitive change-impact analysis with related test discovery.
- V2 `GET /api/v1/repositories/:id/architecture/graph`, `/api`, `/database`, `/debt`, `POST /:id/impact`, `/snapshots`, `/grants`, `/:id/docs` (queued draft generation).

### Milestone 4 — AI engineering
- Provider-neutral adapters: `groq`, `openrouter`, `gemini`; initial default Groq; disabled by default; no mock provider.
- Layer: deployment enablement + `AI_ALLOW_PRIVATE_CODE` + installation/repository policy + versioned user/repository consent + usage budget check + input redaction + prompt-injection guard + budget trimming.
- Endpoints: review, explain, security audit, performance audit, fix patch, PR review, test generation, documentation drafts, usage analytics, consent/policy management, budgets.
- Durable multi-turn chat (`ChatSession`/`ChatMessage`) with server-built context from authorized snapshots (client context fields rejected), citations with commit SHA provenance, history limits, configurable turn limits, secret redaction.
- PR reviewer: read-only deterministic + AI review of changed files, stored review history, explicit approval-gated posting (`approved: true` + `confirm: "POST_REVIEW_TO_GITHUB"`) with permission checks; never auto-posts.
- Test/documentation generators return drafts with explicit approval/verification-required metadata; docs run in AI queue and are never written to GitHub.

### Milestone 5 — Security and fix automation
- Security Center API: findings list/detail/update with lifecycle (`new`, `confirmed`, `false_positive`, `accepted_risk`, `fixed`, `reopened`), history events, grouping by severity/CWE/OWASP/file/module/snapshot/scanDate/category/status, stable finding keys for dedupe, evidence rows, provenance; summary distinguishes `not_run`, `partial_scan`, `scan_failed`, `complete`, `no_findings` and always sets `secureClaim: false`.
- Scan job types: SECURITY, PERFORMANCE, DEPENDENCIES, TESTS, ARCHITECTURE; coverage and tool statuses stored; findings persisted with CWE/OWASP.
- External scanner adapters for Semgrep, Gitleaks and OSV-Scanner: disabled by default, explicit availability probing/version, shell-free argument-array execution in a strict workspace root, timeouts, bounded output, secret redaction; unavailable/disabled never reported as clean.
- Verified Fix Engine: repo-relative path validation, snapshot binding check, acorn syntax check, isolated `node --check` in a temp directory via spawn (no shell, restricted env, timeout), explicit `NOT_RUN` lint/test checks, patch check records, isolated execution records, risk classification with reasons, verification summary (`syntax_validated`, `tests_passed`, `tests_failed`, `failed`, `rejected`, `unsupported`, `not_validated`) that never marks syntax alone as fully verified. Approve/reject requires checks and no failed checks; GitHub PR creation requires approval + syntax PASSED + installation write permissions + explicit `confirm: "CREATE_PULL_REQUEST"`, creates branch/commit/PR via GitHub API (never pushes to default branch), records audit.

### Milestone 6 — Developer intelligence
- Learning opt-in, pattern derivation from confirmed findings (Error DNA), profile with skill levels/weakness areas/recommendations derived only from consented engineering activity, deterministic exercise catalog with concept explanations and personalized recommendations, tasks, progress, user-scoped deletion endpoint.
- Technical debt analysis with heuristic provenance; analytics overview/usage/repository aggregates; usage budgets (daily/monthly requests/tokens) enforced before provider calls; audit logs for key operations.

### Milestone 7 — Product completion
- Frontend: 13-area navigation (Overview, Repository Workbench, AI Code Review, Pull Request Review, Security Center, Architecture Intelligence, Performance Intelligence, Fix & Verification Center, AI Mentor, Developer Learning, Technical Debt, Usage Analytics, Settings), preserved legacy routes (`/health`, `/improve-plan`, GitHub OAuth pages).
- Monaco Editor bundled locally (`monaco-editor`), TanStack Query provider, Zustand persisted workspace repository/snapshot store, shared `useActiveRepository`/`RepoSelector`/`V2Page` with auth and unavailable-state handling.
- Workspace: repo list filter + pagination, tree at branch/commit ref, file viewer, server search, snapshot coverage, AI review/explain with states/provenance.
- Architecture page with interactive SVG dependency graph, circular dependencies, coupling, API routes, models, impact analysis.
- Security/Fix/PR/Analytics/Learning/Mentor/Debt/Settings pages call real V2 APIs and show explicit states/errors; no fake metrics or placeholder green indicators.
- VS Code extension package (`vscode-extension/`) with SecretStorage session cookie, review/explain/mentor commands, dependency-free tested client; auth limitation documented (cookie paste instead of OAuth device flow).
- Deployment: `.dockerignore`, multi-stage non-root Dockerfile, Compose API + worker + MySQL + Redis services with healthchecks and loopback-bound dev ports, production override (`docker-compose.prod.yml`) removing datastore host ports and enabling secure cookies/HSTS/trust proxy; expanded `.env.example`; CI workflow with MySQL/Redis service containers, Prisma validate/migrate, backend/frontend/extension/E2E tests, frontend build and Docker build.

## Database migrations added

1. `backend/prisma/migrations/20261218000000_init/migration.sql` (existing V2 baseline)
2. `backend/prisma/migrations/20261218130000_mentor_learning/migration.sql` (existing)
3. `backend/prisma/migrations/20261224000000_v2_extensions/migration.sql` — adds:
   - `RepositorySnapshot.filesFailed`, `filesUnsupported`, `durationMs`
   - `Finding.cwe`, `Finding.owasp` + indexes
   - `PatchProposal.approvedAt`, `approvedByUserId`, `rejectedAt`
   - `FindingEvent`, `PatchExecution`, `AuditLog`, `UsageBudget` tables + indexes/FKs
   - `ChatSession.repositoryId` nullable alter

## Dependencies added/removed

- Backend: added `acorn-jsx@^5.3.2` (JSX parsing via acorn); existing `acorn`, `acorn-walk`, `diff`, `zod`, BullMQ/ioredis/Prisma/Octokit used.
- Frontend: registered `monaco-editor@^0.58.0` explicitly (was a transitive install); devDependencies added `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` for component tests.
- E2E: new `e2e/` package with `@playwright/test` devDependency.
- VS Code extension: no runtime dependencies (`node:test` only).

## Local development

1. `npm run setup`
2. Copy `backend/.env.example` → `backend/.env` and `frontend/.env.example` → `frontend/.env`; set secrets and GitHub/AI credentials as needed.
3. `npm run db:up` (MySQL + Redis; ports bound to 127.0.0.1).
4. `cd backend && npx prisma generate && npx prisma migrate deploy`
5. `npm run dev` (API + Vite) or `npm run dev:backend` + separate `npm run start:worker --prefix backend` when `DISABLE_BULLMQ_WORKERS=true`.

Production requires `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `SESSION_PEPPER`, `CSRF_SECRET` (config fails fast when missing). Legacy alias env names remain accepted for compatibility.

### Docker deployment

```bash
npm run db:up                     # dev MySQL/Redis only
docker compose up -d --build      # API + worker + MySQL + Redis
docker compose run --rm app node backend/node_modules/prisma/build/index.js migrate deploy
# or from host: cd backend && npx prisma migrate deploy
```

Production override (`docker-compose.prod.yml`) removes host exposure of MySQL/Redis and sets `COOKIE_SECURE=true`, `ENABLE_HSTS=true`, `TRUST_PROXY=true`; place a TLS-terminating reverse proxy in front of port 5000.

### Backup & restore

- Logical MySQL backup: `docker compose exec -T mysql sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines codementor' > codementor-$(date +%F).sql`
- Restore: `docker compose exec -T mysql sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" codementor' < codementor-YYYY-MM-DD.sql`
- Redis holds ephemeral sessions/queues/rate-limit state; it can be rebuilt after restore. Back up Redis only if you need queued job continuity (`redis-cli --rdb`).
- Test restores periodically in a staging database before relying on a backup.

## External credentials / infrastructure still required

- GitHub App ID, slug, client ID/secret, private key and webhook secret for live OAuth, installation sync and webhooks.
- MySQL and Redis instances (migrations not applied locally because no database server is provisioned here).
- AI provider key (`GROQ_API_KEY` etc.) plus `AI_ENABLED=true`, `AI_ALLOW_PRIVATE_CODE=true`, consent and non-organization policy allow.
- External scanner binaries installed and `SECURITY_SCANNERS_ENABLED=true` + a local `SECURITY_SCANNER_WORKSPACE` copy per repository id to run Semgrep/Gitleaks/OSV-Scanner.

## Known limitations / remaining debt

- Primary scanning uses bounded redacted excerpts (2,400 chars default), not full file streaming; coverage is explicitly reported as `excerptOnly: true`, and large files may lose findings beyond the excerpt window.
- Tree-sitter is not integrated; JavaScript/JSX uses acorn and other languages use regex/heuristic extraction with `parser` metadata. TypeScript parsing falls back to regex and patch syntax validation reports TypeScript as unsupported.
- Isolated lint and unit-test execution is not implemented (no full checkout/dependency install sandbox); those checks report `NOT_RUN` and are never presented as passed.
- E2E suite uses mocked API routes; live OAuth/webhook/provider/database E2E requires credentials and services unavailable locally.
- External scanner run endpoint returns parsed findings but does not yet persist them as Finding rows (scan job integration requires configured local workspace and runs only when enabled).
- VS Code extension authentication uses a pasted browser session cookie; a device/OAuth flow is not implemented.
- Organization-level AI policy mutation remains deferred (default-deny for organizations).
- Frontend bundle includes a large Monaco vendor chunk (~4.7 MB raw / ~1.2 MB gzip); route-level code splitting of the editor is a future optimization.
- Backend has no standalone ESLint/Prettier script; Node/Prisma checks and Jest cover correctness.
