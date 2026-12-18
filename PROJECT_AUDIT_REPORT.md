# PROJECT_AUDIT_REPORT — Pomotask

**Modo:** estrictamente solo lectura. No se modificaron fuentes, configuraciones, linters ni hooks. Único archivo creado: este reporte.
**Metodología:** Codebase-as-Memory & Deterministic Verification (Niveles 1–4).
**Fecha:** 2026-12-18. **Repo:** `godie/pomotask`, rama `main` alineada con `origin/main`.

> Nota histórica: este reporte es el baseline de los issues #70–#79. Parte de la documentación que menciona fue archivada en `docs/archive/` o eliminada por esos mismos issues; las rutas se actualizaron para conservar las referencias.

---

## 1. Stack, estructura y fronteras arquitectónicas

### Stack verificado (`package.json`, `vite.config.ts`)

| Capa                       | Tecnología                                           | Evidencia                                                           |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| Lenguaje                   | TypeScript 5.9 (ES2020, ESM)                         | `tsconfig.json`: `target: ES2020`, `module: ESNext`, `strict: true` |
| UI                         | React 18.3 + Vite 8 + Tailwind 4                     | `package.json` deps/devDeps                                         |
| Router / servidor de datos | TanStack Router, TanStack Query 5, Convex 1.34       | `src/routes/`, `src/hooks/useTasks.ts`, `convex/`                   |
| Estado local               | Zustand 5 (`persist`)                                | `src/stores/timerStore.ts`                                          |
| Persistencia offline       | Dexie 4 (IndexedDB)                                  | `src/db/schema.ts`                                                  |
| Auth                       | `@convex-dev/auth` 0.0.91 + Google/Password          | `convex/auth.ts`, `convex/auth.config.ts`                           |
| Testing                    | Vitest 4 + Testing Library, Playwright 1.58          | `vitest.config.ts`, `playwright.config.ts`                          |
| Build/CI                   | pnpm 10.33, Husky 9, lint-staged 15, GitHub Actions  | `package.json`, `.husky/`, `.github/workflows/ci.yml`               |
| Calidad adicional          | ESLint 10 (`strictTypeChecked`), react-doctor 0.0.30 | `eslint.config.js`, script `doctor:react`                           |

### Estructura real

```
src/           134 archivos TS/TSX (16.115 líneas excluyendo convex/_generated)
  components/  27   components/{auth,home,projects,tasks,timer,ui}
  db/           4   schema + projects/tasks/sessions (Dexie)
  hooks/        8   useTasks, useProjects, useDataSource, useMigration, ...
  lib/         13   pomodoro, convex, migration, mappers, version, authError, ...
  routes/      10   __root, auth, index(+lazy), projects(+lazy), ...
  stores/       1   timerStore.ts
  tests/       52   50 *.test/*.spec + setup/helpers (6 tests Convex, 5 E2E)
  types/        1   modelos compartidos
convex/        19   schema, tasks, projects, users, agents, comments, watchdog,
                    crons, http, auth, lib/{auth,batch}, _generated (gitignored)
scripts/        2   generate-convex-types.mjs, stitch-loop-feed.mjs
```

### Fronteras: **no hay aislamiento físico real entre capas**

- No existe `domain/`, `infrastructure/`, `adapters/`, `application/` ni contratos que impidan que un módulo importe de cualquier otro. La separación es **convención de carpetas**, no una regla verificable.
- La única regla determinista de imports es `no-restricted-imports` sobre `useQuery` de `convex/react` en `src/**` (`eslint.config.js`, líneas ~70–92), con excepción para `src/hooks/useConvexQueryWhenActive.ts` y tests.
- Acoplamiento concreto permitido:
  - `src/components/tasks/TaskCard.tsx:4,13-15` importa directamente `useTimerStore` y llama a `setActiveTask` / `start` desde la UI.
  - `src/components/timer/TimerControls.tsx:2,7` y `TimerCountdown.tsx:2` también acoplan UI al store global.
  - `src/hooks/useTasks.ts` importa `@/db/*` (Dexie) **y** `convex/_generated/api` en el mismo archivo; la selección de backend vive en hooks con `useDataSourceGetter`.
  - `src/lib/pomodoroRecorder.ts` importa `db/tasks`, `db/sessions`, `lib/convex` y `convex/_generated/api`: una sola capa “lib” contiene infraestructura local y remota.
  - Los tests Cross-layer importan handlers reales de `convex/` por ruta relativa (`src/tests/convex/tasks.test.ts:218-221`, `watchdog.test.ts:20`).
- Lado servidor: `convex/tasks.ts` y `convex/projects.ts` importan helpers de `convex/lib/auth.ts` y `convex/lib/batch.ts`; no hay imports desde `convex/` hacia `src/`. Esa es la frontera más limpia del repo.

**Lectura arquitectónica:** el repo es un monolito front+backend con una bifurcación Dexie/Convex repartida en hooks, store y recorder. Funciona, pero no impide que un agente copie un patrón de acoplamiento indebido.

---

## 2. Configuración actual de agentes y reglas

### Archivos de instrucciones existentes

| Archivo                    |                     Líneas | Contenido                                                                                                                                                        |
| -------------------------- | -------------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                |                         37 | Resumen para Cursor Cloud: stack, comandos, codegen Convex sin deploy keys, modo offline, router devtools, `onlyBuiltDependencies`, hooks Husky.                 |
| `AGENT.md`                 |                        276 | Guía extensa para agentes: TDD obligatorio, reglas clave, stack, “dónde vivir”, reglas de negocio, checklist pre-commit/CI, integración Convex, tareas/contexto. |
| `.jules/convex.md`         |                         39 | Journal de aprendizajes Convex: cuándo agregar entradas y qué patterns registrar.                                                                                |
| `.agents/skills/stitch/**` | 36 archivos, ~1.100 líneas | Skill local de Stitch Loop instalado por CLI: `SKILL.md`, `flows/`, `references/`. No versionado (`git ls-files .agents` = 0).                                   |
| `.superpowers/**`          |       9 `.md`, ~160 líneas | Borradores temporales de issues / PR bodies generados durante sesiones. No versionado.                                                                           |

**No existen** `CLAUDE.md`, `.cursorrules`, `.cursor/rules/*`, `.github/copilot-instructions.md` ni un `FUNCTION_MAP`.

### Deriva detectada entre documentación y código

- `AGENT.md:18` y `AGENT.md:133` referencian `docs/MVP_SCOPE.md` / `MVP_SCOPE.md`; el archivo real es `MVPSCOPE.md` (sin guion).
- `AGENT.md:187-219` describe el pre-commit como solo lint-staged + checks; hoy `.husky/pre-commit` también ejecuta `pnpm doctor:react`.
- `AGENTS.md:19-22` afirma que el codegen requiere deploy keys y que hay que generar tipos manualmente; CI y script `pnpm codegen` ya usan el generador offline `scripts/generate-convex-types.mjs`.
- `AGENTS.md:27-29` dice que `@tanstack/router-devtools` está commented out; el paquete ya no está en `package.json` y el import comentado sigue en `__root.tsx:3`.

### Reglas que hoy son “texto Markdown” y deberían ser deterministas

| Regla en Markdown                                    | Dónde              | Debería ser                                                                                            |
| ---------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------ |
| “TDD is mandatory”, “test first, always”             | `AGENT.md:37-87`   | No es verificable por linter; requiere change-set + test diff check.                                   |
| “NO TYPE `any` ALLOWED”                              | `AGENT.md:126-133` | **Ya es determinista**: `@typescript-eslint/no-explicit-any: error`, salvo tests y `routeTree.gen.ts`. |
| “Do not use any library not listed in SPECS.md”      | `AGENT.md:135`     | Regla de dependencias (allowlist) en CI/lint; hoy no existe.                                           |
| “All data must persist in IndexedDB — offline-first” | `AGENT.md:136`     | Podría ser test de contrato; hoy es mezcla Dexie/Convex por `useDataSource`.                           |
| “Auth is optional — app must work 100% without it”   | `AGENT.md:137`     | Parcialmente cubierto por `offline-auth.spec.ts`; no es una regla AST.                                 |
| “Never commit failing tests”                         | `AGENT.md:141`     | **Ya es determinista**: pre-commit corre suite completa y CI corre `pnpm test:run`.                    |
| Convención “usar `useConvexQueryWhenActive`”         | implícita en hooks | **Ya es determinista**: `no-restricted-imports` en ESLint.                                             |

---

## 3. Estado del análisis estático y guardrails

### Configuración vigente

- `tsconfig.json`: `strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `isolatedModules`, alias `@/*`. `include: ["src"]`, **`exclude: ["convex/**/\*"]`\*\*.
- `tsconfig.node.json`: `composite: true`, cubre solo `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`.
- `tsconfig.test.json`: extiende root, incluye `src`, `tests/e2e`, `playwright.config.ts`.
- `eslint.config.js`: `js.configs.recommended` + `tseslint.configs.strictTypeChecked`; reglas estrictas de `unsafe-*`, `consistent-type-imports`, `prefer-const`, `no-console` (warn salvo warn/error). `no-floating-promises` y `no-misused-promises` están **off** de forma explícita.
- `eslint.config.js` ignora: `dist`, `coverage`, `src/routeTree.gen.ts`, configs, **`convex/**/\*`** y `convex/\_generated/\*\*`. Es decir: el backend Convex no pasa por ESLint; solo por typecheck local generado y por build/deploy.
- Tests: relaxación explícita de `no-explicit-any` y reglas `unsafe-*` en `src/tests/**` y `*.test.*` — justificado por mocks `vi.fn`, pero amplía la superficie donde un agente puede copiar `any`.
- `react-doctor`: script `pnpm doctor:react` = `react-doctor . --offline -y --fail-on error` en pre-commit y CI. Bloquea errores, **no warnings** (~46 actuales).
- `commitlint`: Conventional Commits con `type-enum` cerrado, `subject-case: lower-case`, `subject-max-length: 72`.
- `lint-staged.config.mjs`: ESLint `--fix` + `tsc --noEmit` en `*.{ts,tsx}`; Prettier en `*.{json,md,yml,yaml}`.
- Vitest coverage: thresholds `lines/functions/statements 60`, `branches 50`, pero `include` cubre **solo** `src/lib/pomodoro.ts` y `src/stores/timerStore.ts`.
- No hay Biome, PHPStan, Cargo, go.mod ni composer.json.

### Conclusión Nivel 2

Hay guardrails fuertes para el front (`strictTypeChecked`, zero warnings, doctor, commitlint) y uno determinista para imports (`useQuery`). Hay un **punto ciego**: `convex/` está fuera de ESLint y fuera del `tsconfig` principal, apoyado solo en el generador `_generated`. Además, `no-floating-promises`/`no-misused-promises` desactivados y coverage limitado a dos archivos reducen la sensibilidad ante regresiones asíncronas.

---

## 4. Auditoría de “Code as Memory” — patrones peligrosos y deuda copiable

Evidencia real (rutas:línea y fragmentos breves):

1. **Timer global sobre `setInterval` + `setTimeout(0)`** — `src/stores/timerStore.ts:62-69,93-95`

   ```ts
   let timerInterval: ReturnType<typeof setInterval> | null = null;
   timerInterval = setInterval(() => { get().tick(); }, 1000);
   ...
   setTimeout(() => { void useTimerStore.getState().skip(true); }, 0);
   ```

   Estado mutable a nivel de módulo. Un agente puede copiarlo como “ patrón de timer” y generar condiciones de carrera en tests o en múltiples instancias.

2. **Fuente de datos global con degradación silenciosa** — `src/lib/pomodoroRecorder.ts:13-19,30-35,54-58`

   ```ts
   let source: PomodoroDataSource = isConvexConfigured ? "unknown" : "dexie";
   ...
   // shortcut: unknown source drops this session (warn only) ...
   console.warn("Pomodoro data source unknown, session dropped", taskId, data);
   ```

   Es un `shortcut:` documentado (techo + upgrade: retry queue), pero sigue siendo pérdida de datos aceptada. Copiable por un agente como “ya está bien así”.

3. **`as any` y `@ts-expect-error` como plantilla** — `src/routeTree.gen.ts:22,27,32,37,42` (5 usos, generado) y `src/components/tasks/TaskForm.tsx:60`, `src/components/projects/ProjectForm.tsx:44`:

   ```ts
   // @ts-expect-error - TanStack Form version mismatch
   ```

   Los dos `@ts-expect-error` son deuda real por incompatibilidad de versiones y no tienen fecha ni upgrade path.

4. **Borrado local manual tras migración remota** — `src/lib/migration.ts:99-107,144-147`

   ```ts
   const taskResults = await Promise.allSettled(...);
   ...
   await db.transaction("rw", [db.projects, db.tasks], async () => {
     await db.projects.clear(); await db.tasks.clear();
   });
   ```

   Tiene guardas contra datos no migrados, pero es una secuencia delicada: un agente que la copie sin las guardas causaría pérdida irreversible.

5. **Escrituras concurrentes en lote sin idempotencia transversal** — `convex/tasks.ts:569,596`, `convex/projects.ts` (batching), `convex/watchdog.ts:69`:
   ```ts
   await Promise.all(patches.map(...ctx.db.patch(taskId, { ownerUserId })));
   ```
   Está acotado por `MUTATION_BATCH_SIZE = 100` (`convex/lib/batch.ts`), es un buen patrón, pero depende de que futuras tareas respeten el helper; no hay linter que obligue a usarlo.

**Datos de patrones:** `useEffect(` 7 ocurrencias, `setTimeout`/`setInterval` 9, `Promise.all` 11, `db.transaction` 4, `any` 5 en `src` no-test (todas en `routeTree.gen.ts`), `catch` vacío 0, `shortcut:` 6. No hay `TODO`/`FIXME` reales (los matches son `ListTodo` y un comentario en español de watchdog).

---

## 5. Inventario de comentarios y ruido Markdown

### Comentarios

Aproximación por marcadores en `src`, `convex`, `scripts`, `vite.config.ts`, `playwright.config.ts` e `index.html`:

- `//`: **344** coincidencias (incluye URLs dentro de strings y comments de tests).
- `/*`: **69** coincidencias (JSDoc, bloques de configuración y globals).
- `<!-- -->`: 0.

Cinco ejemplos representativos:

1. `src/stores/timerStore.ts:259` — `// shortcut: while running, new durations apply from the next block; never mid-pomodoro.` (decisión con techo, útil).
2. `src/lib/pomodoroRecorder.ts:13-17` — comentario de 5 líneas explicando el estado global y el upgrade path (útil pero copiable).
3. `src/components/tasks/TaskForm.tsx:60` — `// @ts-expect-error - TanStack Form version mismatch` (deuda sin fecha).
4. `src/tests/timerStore.test.ts:24` — `// Reset Zustand store between tests` (obvio; el código siguiente ya lo dice).
5. `src/hooks/useTasks.ts:20` — `// ─── Query hooks ───` (separador decorativo).

### Markdown huérfano / de sesión

Tracked (líneas): `docs/archive/AUDITED.md` 656, `docs/archive/audit-fixes-plan.md` 1450, `docs/archive/convex-contexto.md` 209, `docs/CICD_SETUP.md` 280, `docs/convex-local-setup.md` 168, `docs/archive/convex-auth-contexto.md` 138, `docs/archive/convex-auth-tareas.md` 129, `docs/archive/convex-data-model.md` 84, `docs/archive/convex-tareas.md` 130, `AGENT.md` 276, `AGENTS.md` 37, `ROADMAP.md` 310, `SPECS.md` 337, `MVPSCOPE.md` 130, `README.md` 144, `.jules/convex.md` 39.

Referencias verificadas:

- `docs/superpowers/plans/...md` (1450 líneas): **sin referencias** en el repo → plan viejo huérfano.
- `docs/archive/AUDITED.md`, `docs/archive/convex-contexto.md`, `docs/archive/convex-auth-contexto.md`, `docs/archive/convex-data-model.md`: referenciados solo desde `codedb.snapshot` (índice generado), no desde README/AGENT/docs activos.
- `docs/archive/convex-tareas.md`: referenciado por `AGENT.md` y snapshot; `docs/archive/convex-auth-tareas.md` por `ROADMAP.md` y snapshot.
- `docs/convex-local-setup.md` y `docs/CICD_SETUP.md`: sí referenciados desde `README.md`.

No versionado pero presente en el filesystem y visible para un agente que haga `find`: `.agents/skills/stitch/**` (36 archivos) y `.superpowers/**` (9 `.md` de issues/PR bodies).

**Conclusión Nivel 4:** hay demasiada memoria escrita en Markdown y poca memoria ejecutable. El plan de 1450 líneas y el `.superpowers/` scratch son ruido de sesión; dos archivos de instrucciones (`AGENTS.md` + `AGENT.md`) compiten y ya presentan deriva respecto del código.

---

## 6. Testing y verificación en runtime

### Suites existentes

- **Unit/integración:** Vitest 4 + jsdom + Testing Library. `pnpm test:run` = `vitest run --coverage`. 45 archivos `*.test.*` fuera de E2E; `vitest.config.ts` excluye `**/e2e/**`, usa `setupFiles: ./src/tests/setup.ts` con mocks globales de Convex Auth, hooks Convex, IndexedDB, Web Audio y Notification.
- **Convex handlers:** 6 archivos bajo `src/tests/convex/` (`tasks`, `projects`, `watchdog`, `auth`, `authIsolation`, `authUserId`) importan handlers reales y simulan `ctx` / `identity.subject`. Aportan la mayor parte de la verificación de autorización.
- **E2E:** Playwright 1.58, 5 specs en `src/tests/e2e/` (`timer`, `migration`, `offline-auth`, `auth`, más helper `helpers/timer.ts`). `pnpm test:e2e` levanta Vite en `:5173` vía `webServer`, fuerza `VITE_CONVEX_URL=""` por defecto; `pnpm test:e2e:auth` usa `E2E_AUTH=1` y la URL del deployment dev desde `.env.local` o `E2E_CONVEX_URL`.
- **Evidencia determinista ya disponible:** reporter HTML de Playwright, `trace: on-first-retry`, `screenshot`/`video` on failure, artifact `coverage` y `dist` en CI.
- **Health checks locales:** `pnpm typecheck`, `pnpm lint`, `pnpm doctor:react` (100/100 en la última verificación), `pnpm test:run`, `pnpm build`.

### FUNCTION_MAP / harness para agentes

**No existe.** Verificado: búsqueda de `FUNCTION_MAP`, `function_map`, `playbook`, `harness` en TS/MD/MJS sin hits; no hay `Makefile` ni scripts de orquestación. `scripts/` contiene solo:

- `generate-convex-types.mjs`: generador offline de `convex/_generated/`.
- `stitch-loop-feed.mjs`: recoge snapshots (tasks/testing/CI) y los envía como contexts a Stitch Loop; **no** levanta la app ni ejecuta flujos E2E.

Por lo tanto, un agente debe combinar manualmente 4–6 comandos (`codegen`, `typecheck`, `lint`, `doctor`, tests, E2E) para producir evidencia; no hay un único entrypoint que arranque entorno, corra un flujo punta a punta y devuelva artefactos verificables.

---

## 7. Flujo de trabajo / CI actual

### Disparadores

`.github/workflows/ci.yml`: `push` y `pull_request` sobre `main` y `develop`. La rama `main` **no está protegida** (consulta a GitHub API devuelve 404 de branch protection), por lo que no hay required checks que bloqueen un merge directo.

### Jobs (grafo real)

```
quality ──┐
test ─────┼──> build ──> deploy-convex   (solo push a main, environment: production)
          │              └──> deploy-production (solo push a main, needs build + deploy-convex)
          └──> auth-e2e   (solo después de test; ubuntu-24.04; deployment dev)
build ──> deploy-preview  (solo PRs same-repo; environment: preview; se salta si faltan secrets)
```

- `quality`: checkout → pnpm → Node 24 → install frozen → `pnpm codegen` → `typecheck` → `lint` → `doctor:react`.
- `test`: mismos pasos + `pnpm test:run` + upload artifact `coverage` (7 días).
- `auth-e2e`: `pnpm codegen`, `playwright install --with-deps chromium`, `E2E_AUTH=1 playwright test src/tests/e2e/auth.spec.ts`, con `E2E_CONVEX_URL` como variable de repo. Runner fijado a `ubuntu-24.04` porque Playwright no publica Chromium para `ubuntu-latest` (26.04).
- `build`: `pnpm codegen && pnpm build`, upload artifact `dist` (1 día). Corre en PR y en push.
- `deploy-convex`: `npx convex deploy --cmd 'npx convex codegen && pnpm build'`; secretos `CONVEX_DEPLOY_KEY` / `AUTH_SECRET` scoped al environment `production`.
- `deploy-preview`: sin checkout ni pnpm (no expone archivos del PR junto a credenciales Cloudflare); usa `--branch=pr-<n>` para evitar inyección por `head_ref`; se salta limpiamente si no hay secrets `CLOUDFLARE_PREVIEW_*`.
- `deploy-production`: descarga `dist` y despliega con `cloudflare/wrangler-action@v4` en environment `production`.

### Hooks locales

- `.husky/pre-commit`: `pnpm exec lint-staged` → `pnpm doctor:react` → `pnpm exec vitest run --coverage`.
- `.husky/commit-msg`: `pnpm exec commitlint --edit "$1"`.
- `lint-staged`: ESLint `--fix --max-warnings 0` + `tsc --noEmit` en TS/TSX; Prettier en JSON/MD/YAML.

### Camino desde código hasta merge

1. El desarrollador/agente escribe código en working tree.
2. `git commit` dispara commitlint + lint-staged + doctor + suite completa con coverage.
3. Push abre/actualiza PR → CI corre quality, test, auth-e2e, build y preview.
4. Revisión humana o bots (Stitch/Code Review) comentan; los hallazgos se corrigen en commits subsiguientes.
5. Squash-merge a `main` → nuevo run de push: quality/test/auth-e2e/build + deploy Convex + deploy Cloudflare Pages.
6. No hay branch protection: el merge no está forzado por checks (los checks fallan, pero GitHub no los exige).

---

## 8. Top 5 cuellos de botella para escalar con agentes en paralelo

1. **Memoria de agente duplicada y con deriva.** `AGENTS.md` (37) + `AGENT.md` (276) + `.jules/convex.md` + 36 archivos de skill local conviven; `AGENT.md` apunta a `MVP_SCOPE.md` inexistente y describe un pre-commit desactualizado. Dos agentes pueden seguir reglas distintas y producir diffs incompatibles. **Fix mínimo:** un único `AGENTS.md` canónico y reglas extraídas a configs/tests.

2. **Fronteras físicas débiles y un único lint de imports.** No hay capas `domain/infra/adapters`, UI→store directo permitido, y `convex/**` está fuera de ESLint y del `tsconfig` principal. Un agente puede introducir acoplamiento nuevo sin que ninguna verificación lo rechace. **Fix mínimo:** `no-restricted-imports` por capa + incluir `convex/` en un tsconfig propio con `strict`.

3. **Verificación no determinista para múltiples agentes.** No hay `FUNCTION_MAP` ni harness: no existe un comando que levante app + corra flujo E2E + capture evidencia aislada. El coverage solo mide 2 archivos con umbrales 60/50; react-doctor ignora warnings; auth-e2e escribe usuarios desechables en un deployment compartido. Dos agentes que corran E2E en paralelo comparten puerto `:5173` y estado remoto. **Fix mínimo:** un `pnpm verify:agent` con worktree/puerto efímero y artefactos por run.

4. **Estado global y shortcuts copiables.** `let timerInterval`, `let source`, `setTimeout(0)` de hidratación y los cinco `shortcut:` con warn-and-drop son decisiones razonables para un usuario, pero frágiles bajo concurrencia y fáciles de copiar como plantilla. Los dos `@ts-expect-error` y los cinco `as any` generados refuerzan el patrón. **Fix mínimo:** convertir el source del recorder en parámetro o contexto, y dar fecha/upgrade a los `@ts-expect-error`.

5. **Ruido Markdown y ausencia de aislamiento de worktree.** Plan huérfano de 1450 líneas, `docs/archive/AUDITED.md` de 656 líneas, docs de contexto referenciadas solo por `codedb.snapshot`, y directorios no versionados `.agents/` y `.superpowers/` que un agente va a indexar. `AGENTS.md` no da instrucciones de worktrees y `main` no está protegida; varios agentes editando el checkout principal chocarán en `package.json`, `ci.yml` y `__root.tsx`. **Fix mínimo:** mover planes antiguos a `docs/archive/`, documentar worktree por tarea y exigir checks en `main`.

---

## Resumen por niveles

| Nivel                         | Estado                   | Comentario                                                                         |
| ----------------------------- | ------------------------ | ---------------------------------------------------------------------------------- |
| 1 — Arquitectura              | **Parcial**              | Fronteras por convención; buena separación Convex↔src, débil dentro de `src`.      |
| 2 — Análisis estático         | **Parcial**              | Front muy estricto; `convex/` fuera de ESLint/tsconfig; coverage angosto.          |
| 3 — Verificación en ejecución | **Bueno pero artesanal** | Unit + E2E reales con artefactos; falta entrypoint determinista para agentes.      |
| 4 — Reglas y ruido            | **Débil**                | Doble `AGENTS`, documentación con deriva, plan de 1450 líneas y scratch de sesión. |

**Veredicto:** el proyecto tiene guards reales y flujos verificables, pero su memoria para agentes está dispersa en Markdown y sus fronteras no están enforceadas mecánicamente. Para correr varios agentes en paralelo con baja tasa de rechazo, primero convertir reglas en lint/tests, dar un harness de verificación único y eliminar documentación huérfana.
