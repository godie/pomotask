# AGENTS.md — Pomotask

This is the single source of truth for agents working in this repo. Read it before touching code. Other files are references, not competing instruction sets.

## Product

Pomotask is an offline-first Pomodoro task manager. Projects contain tasks; tasks carry estimated and real Pomodoro counts. The timer is the core: it works with or without a selected task, and focus/short-break/long-break durations are configurable. Cloud sync via Convex is optional.

## Canonical references

- `README.md` — overview, setup, production URL.
- `MVPSCOPE.md` — what to build and what not to build.
- `SPECS.md` — stack decisions, types, architecture.
- `ROADMAP.md` — phase-by-phase task list.
- `docs/convex-local-setup.md` — local Convex development.
- `docs/FUNCTION_MAP.md` — entrypoints, commands and verification oracles.

Historical context and completed plans live in `docs/archive/`. They are not instructions. If they disagree with this file, this file wins.

## Stack

React 18, Vite 8, TypeScript strict, TanStack Router/Query/Form, Zustand 5 with `persist`, Dexie 4 (IndexedDB), Convex 1.34 with `@convex-dev/auth`, Tailwind CSS v4, pnpm 10.33, Vitest 4, Playwright 1.58, Husky 9.

## Layout

| Area             | Location                                             |
| ---------------- | ---------------------------------------------------- |
| Types            | `src/types/index.ts`                                 |
| Dexie layer      | `src/db/`                                            |
| Timer store      | `src/stores/timerStore.ts`                           |
| Business helpers | `src/lib/`                                           |
| Query hooks      | `src/hooks/`                                         |
| UI               | `src/components/`                                    |
| Routes           | `src/routes/`                                        |
| Tests            | `src/tests/` (mirrors source paths)                  |
| Convex backend   | `convex/` (generated client in `convex/_generated/`) |
| Scripts          | `scripts/`                                           |

## Import boundaries

ESLint enforces these directions. An import that is not listed as allowed is a lint error.

| From              | May import                                                                          | Must not import                                                                    |
| ----------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `src/components/` | `@/lib/*` (except `@/lib/convex`), `@/hooks/*`, `@/stores/*`, `@/types`             | `@/db/*`, `convex/_generated/*`                                                    |
| `src/hooks/`      | `@/db/*`, `@/lib/*`, `convex/_generated/api`, `@/types`                             | `@/components/*`, `@/routes/*`                                                     |
| `src/lib/`        | `@/lib/*`, `@/types`, `convex/_generated/*` only in dedicated `*CloudStore` modules | `@/components/*`, `@/routes/*`                                                     |
| `src/db/`         | `@/db/*`, `@/lib/pomodoro`, `@/lib/query*`, `@/types`                               | `@/components/*`, `@/hooks/*`, `@/stores/*`, `@/lib/convex`, `convex/_generated/*` |
| `src/stores/`     | `@/lib/*`, `@/types`                                                                | `@/db/*`, `@/components/*`, `convex/_generated/*`                                  |
| `src/types/`      | nothing from `src/`                                                                 | everything from `src/` and `convex/`                                               |

`src/lib/pomodoroRecorder.ts` is the dispatch layer: it imports only the local and cloud adapters. New dual-path code must follow the same split (`*LocalStore` / `*CloudStore`) instead of importing Dexie, Convex and generated types in one module.

## Rules

1. **TDD is mandatory.** Write a failing test first, then the minimum implementation, then refactor with tests green. Never commit a red test.
2. **No `any` or `@ts-expect-error` in production code.** ESLint blocks `any`; a test guards against suppressions. Generated `src/routeTree.gen.ts` and test files are the only exceptions. Zod schemas work directly as TanStack Form validators; no adapter is needed.
3. **Offline-first is a contract.** Without `VITE_CONVEX_URL` the app must work fully from Dexie. With Convex and an authenticated user, both recording paths must stay consistent.
4. **Auth is optional.** Unauthenticated queries return `null`/`[]`; unauthenticated mutations throw. Guest mode never requires login.
5. **Mobile-first.** Views must remain usable on small screens.
6. **Convex is the backend for both humans and agents.** The agent tables/mutations in `convex/` are intentional; do not remove them. CLI and MCP clients live in separate repos.
7. **Do not hand-edit `convex/_generated/`.** Run `pnpm codegen`; it generates types offline without deploy keys. If a new `convex/` module is added, update `scripts/generate-convex-types.mjs`.
8. **Do not define custom Convex `ctx` interfaces.** Use the generated `Doc`, `Id`, and handler inference from `_generated`.
9. **Do not add dependencies outside `SPECS.md` without noting why.**
10. **Do not add features outside `MVPSCOPE.md` without an explicit user request.**
11. **Conventional commits only.** `commitlint` enforces allowed types and lower-case subjects.

## Business rules

- Focus defaults to 25 min, short break 5 min, long break 15 min, long break every 4 Pomodoros; all four values are user-configurable and persisted.
- A running block captures its duration at `start()`; changing settings mid-run affects the next block, never the current session.
- `realPomodoros` increases only when a focus block completes naturally. A user skip does not count.
- A session can exist without a task. A task can receive more Pomodoros after being completed; starting it reopens it to `in_progress`.
- Estimates are integers from 1 to 10. Estimates above 5 offer a split into two tasks.
- A task may belong to a project or be standalone.
- The timer interval is React-scoped via `useTimerTicker`, not a module singleton. The recorder takes the data source explicitly; dropped writes are queued in the store and replayed when the source resolves.

## Workflow

1. Work on a branch; open a PR against `main`. Squash-merge only after CI is green. Do not commit directly to `main`.
2. Read the relevant source and test files before editing.
3. Write one failing test, run it, implement the minimum code, run it again, refactor, run it again.
4. Run the full local gate before pushing: `pnpm lint`, `pnpm typecheck`, `pnpm typecheck:convex`, `pnpm doctor:react`, `pnpm test:run`, and `pnpm build` when the build path changed.
5. Keep commits small and conventional. The pre-commit hook runs lint-staged, React Doctor, and the full coverage suite; commit-msg runs commitlint.

## Parallel agents and worktrees

Use one worktree and one branch per task or agent. Do not have two agents edit the same checkout: `package.json`, `.github/workflows/ci.yml`, `AGENTS.md` and `src/routes/__root.tsx` are common collision points.

```bash
git worktree add ../Pomotask-<task> -b <branch> origin/main
# work in ../Pomotask-<task>
git push -u origin <branch>
gh pr create --base main --head <branch>
# after CI is green: squash-merge the PR, then clean up
git worktree remove ../Pomotask-<task>
git branch -D <branch>
```

`main` is protected: a PR must pass `Lint & Type Check`, `Unit Tests`, `Auth E2E (dev Convex)` and `Build` before it can merge. Never push directly to `main`.

## Commands

```bash
pnpm dev                 # Vite dev server on :5173
pnpm codegen             # offline Convex type generation (no deploy keys)
pnpm typecheck           # tsc --noEmit (src)
pnpm typecheck:convex    # tsc --noEmit -p tsconfig.convex.json
pnpm lint                # ESLint, zero warnings (incl. convex/)
pnpm doctor:react        # react-doctor, fails on error diagnostics only
pnpm test:run            # Vitest + coverage
pnpm test:e2e            # Playwright, offline-first flows
pnpm test:e2e:auth       # real auth flow against the Convex dev deployment
pnpm build               # tsc && vite build
```

E2E needs a browser install once: `pnpm exec playwright install chromium`. Auth E2E reads the dev URL from `.env.local` or `E2E_CONVEX_URL`; never point it at production.

## Convex notes

- `schema.ts`: schema and indexes. `tasks.ts`, `projects.ts`, `users.ts`, `agents.ts`, `comments.ts`: queries/mutations.
- `watchdog.ts` + `crons.ts`: internal cleanup; batch writes and self-schedule continuations with `MUTATION_BATCH_SIZE`.
- `auth.ts` + `auth.config.ts`: Convex Auth providers and self-issued provider config.
- Use `getAuthUserId` through the helpers in `convex/lib/auth.ts`; owner ids are canonical `Id<"users">`, never the composite token subject.
- Production deploy happens in CI on push to `main` with environment-scoped secrets. Do not run local deploys against production keys.

## Design

UI follows the Stitch design system. For substantial UI work, use the local Stitch Loop skill (`stitch agent-skills add` if missing) or connect to Stitch MCP for tokens before implementing components.
