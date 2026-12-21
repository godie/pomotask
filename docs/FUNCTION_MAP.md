# FUNCTION_MAP — Pomotask

Single entrypoint map for agents. Commands are deterministic; inputs and expected evidence are listed so a run can be verified without human interpretation. This file is linked from `AGENTS.md` and `README.md`.

## Entrypoints

### Repository commands

| Purpose                  | Command                          | Notes                                                                  |
| ------------------------ | -------------------------------- | ---------------------------------------------------------------------- |
| Install dependencies     | `pnpm install --frozen-lockfile` | CI uses this exact form.                                               |
| Generate Convex types    | `pnpm codegen`                   | Offline generator; no deploy keys. Required after changing `convex/`.  |
| Start app                | `pnpm dev`                       | Vite on `http://localhost:5173`.                                       |
| Frontend typecheck       | `pnpm typecheck`                 | `tsc --noEmit` over `src/`.                                            |
| Convex typecheck         | `pnpm typecheck:convex`          | `tsc --noEmit -p tsconfig.convex.json`.                                |
| Lint                     | `pnpm lint`                      | ESLint, zero warnings, includes `convex/`.                             |
| React static audit       | `pnpm doctor:react`              | Fails only on error diagnostics.                                       |
| Unit + integration tests | `pnpm test:run`                  | Vitest with coverage; excludes `src/tests/e2e`.                        |
| Offline E2E              | `pnpm test:e2e`                  | Playwright; forces `VITE_CONVEX_URL=""`.                               |
| Auth E2E                 | `pnpm test:e2e:auth`             | Real sign-up/sign-in against the Convex dev deployment.                |
| Legacy hash upgrade E2E  | `pnpm test:e2e:auth-upgrade`     | Local Convex + real Scrypt hash; checks sign-in upgrades it to PBKDF2. |
| Production build         | `pnpm build`                     | `tsc && vite build`; emits `dist/`.                                    |
| Isolated agent run       | `pnpm verify:agent --flow=all`   | Free port + per-run `artifacts/verify-agent-*`; writes `summary.json`. |

### Runtime entrypoints

| Area                      | File                                                                                                 | Role                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Frontend bootstrap        | `src/main.tsx`                                                                                       | Mounts React + `ConvexAuthProvider`.                    |
| Root layout               | `src/routes/__root.tsx`                                                                              | Nav, auth source resolution, `useTimerTicker`.          |
| Routes                    | `src/routes/*.tsx` / `*.lazy.tsx`                                                                    | TanStack Router pages.                                  |
| Timer state               | `src/stores/timerStore.ts`                                                                           | Timer actions, data-source state, pending-write queues. |
| Timer interval            | `src/hooks/useTimerTicker.ts`                                                                        | React-scoped 1s ticker.                                 |
| Data adapters             | `src/lib/localPomodoroStore.ts`, `src/lib/cloudPomodoroStore.ts`                                     | Dexie and Convex recording.                             |
| Backend HTTP              | `convex/http.ts`                                                                                     | Convex Auth HTTP routes.                                |
| Backend cron              | `convex/crons.ts`                                                                                    | Calls `watchdog.resetStuckTasks`.                       |
| Backend mutations/queries | `convex/tasks.ts`, `convex/projects.ts`, `convex/users.ts`, `convex/agents.ts`, `convex/comments.ts` | Human + agent workflows.                                |
| Generation scripts        | `scripts/generate-convex-types.mjs`, `scripts/stitch-loop-feed.mjs`                                  | Offline codegen; Stitch context snapshots.              |

## Verification oracles

| Oracle             | Command                                   | Evidence produced                                | Pass signal                                                    |
| ------------------ | ----------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| Types              | `pnpm typecheck && pnpm typecheck:convex` | Process output                                   | Exit 0, no TS errors                                           |
| Lint               | `pnpm lint`                               | Process output                                   | `ESLint: No issues found`                                      |
| React audit        | `pnpm doctor:react`                       | Console score + diagnostics                      | No error diagnostics (warnings allowed)                        |
| Unit/integration   | `pnpm test:run`                           | `coverage/` (text + json + html)                 | All suites pass; coverage thresholds met                       |
| Offline E2E        | `pnpm test:e2e`                           | Playwright HTML report; traces/videos on failure | All specs pass with no console errors                          |
| Auth E2E           | `pnpm test:e2e:auth`                      | Same as above, plus a throwaway dev user         | Sign-up → sign-out → sign-in passes                            |
| Legacy upgrade E2E | `pnpm test:e2e:auth-upgrade`              | Isolated local Convex deployment in system temp  | Scrypt sign-in passes; stored hash is `pbkdf2-sha256$600000$…` |
| Build              | `pnpm build`                              | `dist/` (assets, `sw.js`, `dist/img/`)           | Exit 0; `dist/index.html` exists                               |
| CI                 | GitHub Actions `CI/CD — Pomotask`         | Artifacts `coverage` (7d) and `dist` (1d)        | All jobs green; required checks pass on PR                     |

## End-to-end flow from a clean clone

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium   # once per machine
pnpm codegen
pnpm lint
pnpm typecheck
pnpm typecheck:convex
pnpm doctor:react
pnpm test:run
pnpm test:e2e
pnpm build
```

For the cloud path, add `pnpm test:e2e:auth` after `pnpm test:e2e`. It needs `E2E_CONVEX_URL` (or `.env.local`) pointing to the **dev** deployment — never production.

## Environment variables (names only)

- `VITE_CONVEX_URL` — build-time Convex URL; absence means offline Dexie mode.
- `E2E_AUTH` / `E2E_CONVEX_URL` — auth E2E opt-in and dev deployment URL.
- `CONVEX_DEPLOY_KEY`, `AUTH_SECRET` — production deployment secrets, scoped to the `production` GitHub environment and used only by CI.
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` — production Pages deploy, same environment.
- `CLOUDFLARE_PREVIEW_*` — optional preview environment; when absent, preview deploy is skipped cleanly.

Never write values of these variables into the repo or into PR comments.

## Known oracles gaps

- Coverage now includes `src/lib/**`, `src/hooks/**`, `src/stores/**` and `src/db/**` with thresholds 75/75/70/75; `convex/**` is typechecked and linted but not coverage-instrumented.
- `pnpm verify:agent` wraps the E2E portion with an isolated port and artifact directory; the remaining commands above are still manual.
