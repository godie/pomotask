# Pomotask Audit Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the audit findings that break the product core — skip counting full pomodoros, cloud mode never recording pomodoros, hardcoded durations, unreachable tasks in the picker, dead `in_progress`, unguarded Convex pomotask functions, and the placeholder MCP server.

**Architecture:** Keep the current shape (Zustand timer store + Dexie offline / Convex cloud, agent backend untouched). Introduce one small module, `src/lib/pomodoroRecorder.ts`, as the single place that branches Dexie vs Convex for recording completed pomodoros and marking tasks in-progress; the root layout tells it which data source is active. Everything else is surgical edits to existing files. MCP (separate repo) stops stubbing and calls the same Convex functions the CLI already uses.

**Tech Stack:** React 18, Zustand + persist, Dexie, Convex, Vitest + Testing Library, MCP TypeScript SDK (in `../pomotask-mcp`).

## Global Constraints

- Backend agent-oriented is BY DESIGN (agents, claim/progress/complete, comments, watchdog, crons in `convex/`): do not delete, split, or "clean up" any of it. The only Convex changes are adding owner checks to pomotask functions (Task 3) and one mutation + one sessions table (Task 4).
- Ponytail full + simplicity-principles apply to every task: YAGNI, KISS, POLA. No new dependencies in the web app. Deliberate simplifications get a `// shortcut: <ceiling>, <upgrade path>` comment.
- Offline mode must keep working with no `VITE_CONVEX_URL` (Dexie path in the recorder is the fallback; placeholder Convex client must never be called when source is `"dexie"`).
- Existing defaults stay the defaults: focus 25 min, short break 5 min, long break 15 min, long break every 4 pomodoros (`src/lib/pomodoro.ts:3-6`).
- Naming/copy in English, matching the existing UI. Status values unchanged: `pending | in_progress | completed | divided`.
- Commands (web repo): `pnpm test:run`, `pnpm typecheck`, `pnpm lint`, `pnpm build`. Husky pre-commit runs lint-staged + `vitest run --coverage` — expect commits to be slow, not failed.
- After any Convex schema/function change run `pnpm codegen` (regenerates `convex/_generated/` from `convex/` modules) and include regenerated files if they are tracked in the working copy.
- Grilling decisions (2026-12-11) are settled and override any conflicting snippet below: skip = end block without counting; settings local-only for now; settings UI behind a Dialog button (clean home); no Dexie fallback when Convex recording fails; free (taskless) focus sessions ARE recorded in both modes; ownerless tasks use claim-on-first-access; `in_progress` is set on Play (central in `start()`), never on select; a completed task.started again reopens to `in_progress`; picker search only (no picker UX redesign in this plan).
- Execution: Batch 1 = Tasks 1–7 in git worktree branch `feat/audit-fixes`, one commit per task, then push branch and open ONE GitHub PR to `main` — no local merge. Task 8 (MCP) is a separate later batch in its own repo. `main` is pushed clean before the branch starts so the PR diff contains only the feature tasks.

---

## File structure

**Create:**

- `src/lib/pomodoroRecorder.ts` — data-source branch for recording pomodoros + marking in-progress (Task 4, extended in Task 5).
- `src/components/timer/TimerSettings.tsx` — 4 number inputs bound to the store durations (Task 2).
- `src/tests/lib/pomodoroRecorder.test.ts` — recorder branch tests (Task 4/5).

**Modify:**

- `src/stores/timerStore.ts` — skip-vs-complete split (1), persisted durations (2), recorder call (4), `setActiveTask` status (5), remove `totalPomodorosToday` (7).
- `src/routes/index.lazy.tsx` — ring totals from store (2), render settings (2).
- `convex/tasks.ts` — owner checks (3), `completePomotaskPomodoro` + `listFocusSessions` (4).
- `convex/schema.ts` — `sessions` table (4).
- `src/routes/__root.tsx` — wire data source into recorder (4).
- `src/hooks/useFocusStats.ts` — Convex sessions branch (4).
- `src/components/timer/TaskSelector.tsx` — search input, include `in_progress`, drop `slice(0, 10)`, pass status on select (5, 6).
- `src/components/tasks/TaskCard.tsx` — Play on completed tasks, pass status on start (5, 6).
- `src/components/home/DashboardInlineTasks.tsx` — pass status on select (5; find its `setActiveTask` call with grep in Step 3).
- `src/tests/timerStore.test.ts` — mock recorder instead of db modules; new assertions per task.
- `src/tests/components/timer/TaskSelector.test.tsx`, `src/tests/components/tasks/TaskCard.test.tsx` — search / completed-play tests (6).
- `../pomotask-mcp/src/lib/pomotask.ts`, `../pomotask-mcp/src/server/mcp.ts`, `../pomotask-mcp/src/index.ts` — real implementations (8). Separate repo, separate commit.

---

### Task 1: Skip does not count as a completed pomodoro

**Files:**

- Modify: `src/stores/timerStore.ts:27,135-184`
- Test: `src/tests/timerStore.test.ts` (existing mocks at lines 16-22 stay; assertions updated)

**Interfaces:**

- Produces: `skip(completed?: boolean): Promise<void>` on the store. `skip(true)` = natural finish (counts), `skip()` = user pressed Skip (does not count). Task 4 relies on the counted path calling the recorder; break transitions are unchanged.

- [ ] **Step 1: Write the failing test**

Add after the existing "calls incrementRealPomodoros and createSession when focus completes" test in `src/tests/timerStore.test.ts`:

```ts
it("user skip during focus does not count a pomodoro", async () => {
  const { result } = renderHook(() => useTimerStore());
  act(() => {
    useTimerStore.setState({ activeTaskId: "task-1", status: "running" });
    result.current.start();
  });
  await act(async () => {
    await result.current.skip();
  });
  expect(incrementRealPomodoros).not.toHaveBeenCalled();
  expect(createSession).not.toHaveBeenCalled();
  expect(result.current.mode).toBe("short_break");
  expect(result.current.pomodorosCompleted).toBe(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/tests/timerStore.test.ts -t "user skip"`
Expected: FAIL — `incrementRealPomodoros` was called (current `skip()` always counts in focus mode).

- [ ] **Step 3: Update existing tests that used `skip()` as "complete"**

Run: `grep -n "skip()" src/tests/timerStore.test.ts`
In tests asserting a pomodoro was counted (e.g. line 246 "calls incrementRealPomodoros and createSession when focus completes", and the refresh-recovery test at line 226), change `result.current.skip()` to `result.current.skip(true)`. Tests that only assert mode/status transitions keep `skip()`.

- [ ] **Step 4: Implement minimal change in `timerStore.ts`**

Interface (line 27): `skip: (completed?: boolean) => Promise<void>;`

Tick expiry (line 139-140) and recovery timeout (line 74-76) pass `true`:

```ts
void get().skip(true);
```

`skip` implementation — replace the focus branch conditionals only:

```ts
skip: async (completed = false) => {
  const { mode, pomodorosCompleted, activeTaskId, secondsLeft } = get();

  playBeep();

  if (mode === "focus") {
    sendNotification("Focus Complete!", "Time for a break.");
    if (completed && activeTaskId) {
      await incrementRealPomodoros(activeTaskId);
      await createSession({
        taskId: activeTaskId,
        startedAt: Date.now() - (FOCUS_DURATION - secondsLeft) * 1000,
        completedAt: Date.now(),
        type: "focus",
        durationSeconds: FOCUS_DURATION - secondsLeft,
      });
    }

    const nextCompleted = completed ? pomodorosCompleted + 1 : pomodorosCompleted;
    const isLongBreak =
      completed &&
      nextCompleted > 0 &&
      nextCompleted % POMODOROS_UNTIL_LONG_BREAK === 0;
    set({
      pomodorosCompleted: nextCompleted,
      totalPomodorosToday: completed ? get().totalPomodorosToday + 1 : get().totalPomodorosToday,
      mode: isLongBreak ? "long_break" : "short_break",
      secondsLeft: isLongBreak ? LONG_BREAK : SHORT_BREAK,
      status: "idle",
      lastTickAt: null,
    });
  } else {
    sendNotification("Break Over!", "Ready to focus again?");
    set({
      mode: "focus",
      secondsLeft: FOCUS_DURATION,
      status: "idle",
      lastTickAt: null,
    });
  }
},
```

- [ ] **Step 5: Run tests and verify pass**

Run: `pnpm vitest run src/tests/timerStore.test.ts`
Expected: PASS (all tests, including the new one).

- [ ] **Step 6: Commit**

```bash
git add src/stores/timerStore.ts src/tests/timerStore.test.ts
git commit -m "fix(timer): skip no longer counts as a completed pomodoro"
```

---

### Task 2: Configurable pomodoro and break durations

**Files:**

- Create: `src/components/timer/TimerSettings.tsx`
- Modify: `src/stores/timerStore.ts:15-31,33-41,145-196` (durations in state; reset/skip use them)
- Modify: `src/routes/index.lazy.tsx:10,15-16,22-27,68` (ring totals from store; render settings)
- Test: `src/tests/timerStore.test.ts`, `src/tests/components/timer/TimerSettings.test.tsx` (new)

**Interfaces:**

- Consumes: constants from `src/lib/pomodoro.ts` as defaults (unchanged).
- Produces: store fields `focusSeconds`, `shortBreakSeconds`, `longBreakSeconds`, `pomodorosUntilLongBreak` (persisted), and `setDurations(partial: Partial<Durations>): void` where `type Durations = { focusSeconds: number; shortBreakSeconds: number; longBreakSeconds: number; pomodorosUntilLongBreak: number }` exported from `timerStore.ts`.

- [ ] **Step 1: Write the failing test**

In `src/tests/timerStore.test.ts`:

```ts
it("uses configured durations after a completed focus", async () => {
  const { result } = renderHook(() => useTimerStore());
  act(() => {
    result.current.setDurations({ shortBreakSeconds: 60 });
    useTimerStore.setState({ activeTaskId: null, status: "running" });
  });
  await act(async () => {
    await result.current.skip(true);
  });
  expect(result.current.mode).toBe("short_break");
  expect(result.current.secondsLeft).toBe(60);
});
```

New file `src/tests/components/timer/TimerSettings.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TimerSettings } from "@/components/timer/TimerSettings";
import { useTimerStore } from "@/stores/timerStore";

describe("TimerSettings", () => {
  it("writes minutes to the store as seconds", () => {
    render(<TimerSettings />);
    fireEvent.click(screen.getByRole("button", { name: /settings/i })); // form lives in a Dialog
    fireEvent.change(screen.getByLabelText(/focus/i), {
      target: { value: "50" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(useTimerStore.getState().focusSeconds).toBe(50 * 60);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run src/tests/timerStore.test.ts src/tests/components/timer/TimerSettings.test.tsx`
Expected: FAIL — `setDurations is not a function` / module not found.

- [ ] **Step 3: Add durations to the store**

In `timerStore.ts` interface add the four fields + `setDurations: (d: Partial<Durations>) => void;` and export `Durations`. In `initialTimerFields` add:

```ts
focusSeconds: FOCUS_DURATION,
shortBreakSeconds: SHORT_BREAK,
longBreakSeconds: LONG_BREAK,
pomodorosUntilLongBreak: POMODOROS_UNTIL_LONG_BREAK,
```

Add the action next to `setActiveTask`:

```ts
setDurations: (d) => {
  const seconds = (v: number | undefined, min: number) =>
    v === undefined ? undefined : Math.max(min, Math.round(v));
  set((s) => ({
    focusSeconds: seconds(d.focusSeconds, 60) ?? s.focusSeconds,
    shortBreakSeconds: seconds(d.shortBreakSeconds, 60) ?? s.shortBreakSeconds,
    longBreakSeconds: seconds(d.longBreakSeconds, 60) ?? s.longBreakSeconds,
    pomodorosUntilLongBreak:
      d.pomodorosUntilLongBreak === undefined
        ? s.pomodorosUntilLongBreak
        : Math.min(12, Math.max(1, Math.round(d.pomodorosUntilLongBreak))),
  }));
  const s = get();
  if (s.status === "idle") {
    // shortcut: while running, new durations apply from the next block; never mid-pomodoro.
    set({
      secondsLeft:
        s.mode === "focus" ? s.focusSeconds
        : s.mode === "short_break" ? s.shortBreakSeconds
        : s.longBreakSeconds,
    });
  }
},
```

Replace constant usages: in `skip`, `FOCUS_DURATION` → `get().focusSeconds`, `SHORT_BREAK` → `get().shortBreakSeconds`, `LONG_BREAK` → `get().longBreakSeconds`, `POMODOROS_UNTIL_LONG_BREAK` → `get().pomodorosUntilLongBreak` (session duration math too). In `reset`, use the current mode's duration and keep the mode (this also fixes "reset during a break jumps to focus"):

```ts
reset: () => {
  const s = get();
  set({
    status: "idle",
    secondsLeft:
      s.mode === "focus" ? s.focusSeconds
      : s.mode === "short_break" ? s.shortBreakSeconds
      : s.longBreakSeconds,
    lastTickAt: null,
  });
  clearTimerInterval();
},
```

Add the four fields to `partialize` (lines 200-208 alongside the existing fields).

- [ ] **Step 4: Create the settings component (button + Dialog, home stays clean)**

`src/components/timer/TimerSettings.tsx` (plain inputs, no new UI primitives — the app has no Input component; uses the existing `Dialog` wrapper from `@/components/ui/Dialog`, same API as the create-task dialog in `index.lazy.tsx`):

```tsx
import { useState } from "react";
import { useTimerStore } from "@/stores/timerStore";
import { Dialog } from "@/components/ui/Dialog";

export function TimerSettings() {
  const [open, setOpen] = useState(false);
  const {
    focusSeconds,
    shortBreakSeconds,
    longBreakSeconds,
    pomodorosUntilLongBreak,
    setDurations,
  } = useTimerStore();
  const [focus, setFocus] = useState(focusSeconds / 60);
  const [shortBreak, setShortBreak] = useState(shortBreakSeconds / 60);
  const [longBreak, setLongBreak] = useState(longBreakSeconds / 60);
  const [cycle, setCycle] = useState(pomodorosUntilLongBreak);

  const num = (
    label: string,
    value: number,
    set: (n: number) => void,
    max: number,
  ) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input
        type="number"
        min={1}
        max={max}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
        aria-label={label}
        className="w-20 rounded-lg bg-surface_variant px-2 py-1 text-right"
      />
    </label>
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl border border-outline/20 px-4 py-2 text-sm font-bold text-on_surface_variant"
      >
        Settings
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <form
          className="w-full max-w-md space-y-3 rounded-2xl border border-outline/10 bg-surface_container p-6"
          onSubmit={(e) => {
            e.preventDefault();
            setDurations({
              focusSeconds: focus * 60,
              shortBreakSeconds: shortBreak * 60,
              longBreakSeconds: longBreak * 60,
              pomodorosUntilLongBreak: cycle,
            });
            setOpen(false);
          }}
        >
          <h3 className="text-xs font-label uppercase tracking-wider text-on_surface_variant">
            Timer settings (minutes)
          </h3>
          {num("Focus", focus, setFocus, 180)}
          {num("Short break", shortBreak, setShortBreak, 60)}
          {num("Long break", longBreak, setLongBreak, 120)}
          {num("Pomodoros until long break", cycle, setCycle, 12)}
          <button
            type="submit"
            className="w-full rounded-xl bg-primary px-4 py-2 text-sm font-bold text-on_primary"
          >
            Save
          </button>
        </form>
      </Dialog>
    </>
  );
}
```

- [ ] **Step 5: Wire into the home route**

In `src/routes/index.lazy.tsx`: delete the constants import (line 10), destructure the four duration fields from `useTimerStore()` (line 15), and replace `totalDuration` computation:

```ts
const totalDuration =
  mode === "focus"
    ? focusSeconds
    : mode === "short_break"
      ? shortBreakSeconds
      : longBreakSeconds;
```

Render `<TimerSettings />` right after `<TimerControls />` (line 68).

- [ ] **Step 6: Run tests and verify pass**

Run: `pnpm vitest run src/tests/timerStore.test.ts src/tests/components/timer/TimerSettings.test.tsx`
Expected: PASS. Then: `pnpm typecheck && pnpm lint`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src/stores/timerStore.ts src/routes/index.lazy.tsx src/components/timer/TimerSettings.tsx src/tests/timerStore.test.ts src/tests/components/timer/TimerSettings.test.tsx
git commit -m "feat(timer): configurable focus/break durations"
```

---

### Task 3: Owner checks on Convex pomotask functions

**Files:**

- Modify: `convex/tasks.ts:194-340` (pomtask section only; agent section untouched)
- Test: `src/tests/convex/tasks.test.ts` (append)

**Interfaces:**

- Produces: exported pure helper `canAccessTask(ownerUserId: string | undefined, userId: string): boolean` from `convex/tasks.ts`, used by Task 4's mutation.

- [ ] **Step 1: Write the failing test**

Append to `src/tests/convex/tasks.test.ts`:

```ts
import { canAccessTask } from "../../convex/tasks";

describe("canAccessTask", () => {
  it("allows the owner", () => {
    expect(canAccessTask("user-1", "user-1")).toBe(true);
  });
  it("denies a different user", () => {
    expect(canAccessTask("user-1", "user-2")).toBe(false);
  });
  it("allows legacy ownerless tasks for any authenticated user", () => {
    expect(canAccessTask(undefined, "user-1")).toBe(true);
  });
});
```

(If the file already imports from `convex/tasks`, merge into the existing import instead of adding a second one.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/tests/convex/tasks.test.ts`
Expected: FAIL — module has no exported member `canAccessTask` (or import error).

- [ ] **Step 3: Add helper + identity guard**

At the top of the pomotask section in `convex/tasks.ts` (before `createPomotaskTask`, line 194):

```ts
export function canAccessTask(
  ownerUserId: string | undefined,
  userId: string,
): boolean {
  // shortcut: ownerless legacy tasks stay accessible to any authenticated user
  // until a backfill sets ownerUserId; upgrade: backfill + drop the !ownerUserId branch.
  return !ownerUserId || String(ownerUserId) === String(userId);
}

async function requireUserId(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Not authenticated");
  return identity.subject;
}
```

- [ ] **Step 4: Apply guards (each is a small edit in the existing handler)**

`createPomotaskTask`: first line of handler `const userId = await requireUserId(ctx);` and replace `ownerUserId: args.ownerUserId,` with `ownerUserId: userId as any,`. Keep the `ownerUserId` arg in the schema (existing callers pass it) but ignore it: add comment `// shortcut: ownerUserId arg kept for caller compat, ignored; upgrade: remove arg once callers drop it.`

`updatePomotaskTask`, `deletePomotaskTask`, `splitPomotaskTask`: after loading the task, before patching/deleting:

```ts
const userId = await requireUserId(ctx);
if (!canAccessTask(task.ownerUserId as string | undefined, userId))
  throw new Error("Not authorized");
```

Claim-on-first-access (grilling Q5): in `updatePomotaskTask`-style handlers that patch, when the loaded task has no `ownerUserId`, add `ownerUserId: userId as any` to the patch so the first authenticated user who modifies it becomes its owner (in `splitPomotaskTask`, also set it on the parent patch and on new subtasks via `ownerUserId: (task.ownerUserId ?? userId) as any`). Owned tasks stay strict. Shortcut comment: `// shortcut: ownerless tasks are claimed by first modifier; upgrade: backfill migration + drop !ownerUserId branch in canAccessTask.`

`listAllPomotaskTasks` / `listPomotaskTasksByProject`: mirror `convex/projects.ts:7-9` — inside handler:

```ts
const identity = await ctx.auth.getUserIdentity();
if (!identity) return [];
const docs = await ctx.db
  .query("tasks")
  .filter((q) => q.eq(q.field("type"), "pomotask"))
  .order("desc")
  .take(200);
return docs.filter((d) =>
  canAccessTask(d.ownerUserId as string | undefined, identity.subject),
);
```

(For `listPomotaskTasksByProject` keep the existing project filter, then apply the same `.filter(...)` on the awaited result.)

`getPomotaskTask`: after `ctx.db.get`, add:

```ts
const identity = await ctx.auth.getUserIdentity();
if (!identity) return null;
if (
  task &&
  !canAccessTask(task.ownerUserId as string | undefined, identity.subject)
)
  return null;
```

- [ ] **Step 5: Run tests and verify pass**

Run: `pnpm vitest run src/tests/convex/tasks.test.ts && pnpm typecheck`
Expected: PASS / clean. Then `pnpm codegen` (helper is not a function export — codegen output should be unchanged; if it changes, commit it).

- [ ] **Step 6: Commit**

```bash
git add convex/tasks.ts src/tests/convex/tasks.test.ts convex/_generated
git commit -m "fix(convex): require authenticated owner on pomotask task functions"
```

---

### Task 4: Record completed pomodoros in Convex mode (sessions + stats)

**Files:**

- Create: `src/lib/pomodoroRecorder.ts`, `src/tests/lib/pomodoroRecorder.test.ts`
- Modify: `convex/schema.ts:59` (add `sessions` table), `convex/tasks.ts` (add mutation + query at end of pomotask section)
- Modify: `src/stores/timerStore.ts:9-10,152-161` (call recorder instead of Dexie directly)
- Modify: `src/routes/__root.tsx:10-13` (feed data source to recorder)
- Modify: `src/hooks/useFocusStats.ts:11-31` (Convex sessions branch)
- Modify: `src/types/index.ts:26` (`PomodoroSession.taskId: string | null` — free sessions)
- Test: `src/tests/timerStore.test.ts` (re-mock), `src/tests/lib/pomodoroRecorder.test.ts`

**Interfaces:**

- Consumes: `canAccessTask`/`requireUserId` from Task 3; `skip(true)` counted path from Task 1; durations from Task 2 (session `durationSeconds` = `focusSeconds - secondsLeft` at completion — with natural finish `secondsLeft` is 0/1, so use the elapsed formula already in the store).
- Produces:
  - `setPomodoroDataSource(source: "dexie" | "convex"): void` — called by `__root.tsx`.
  - `recordCompletedPomodoro(taskId: string | null, data: { startedAt: number; durationSeconds: number }): Promise<void>` — `null` = free focus session (core timer, no task): session recorded in both modes, no counter increment. If Convex recording fails in convex mode, warn and drop the session — never fall back to writing Dexie (grilling Q4/Q11).
  - Convex: `api.tasks.completePomotaskPomodoro({ taskId?, startedAt, durationSeconds })`, `api.tasks.listFocusSessions: { taskId?, startedAt, completedAt?, type, durationSeconds, _id }[]`.

- [ ] **Step 1: Write the failing tests**

Create `src/tests/lib/pomodoroRecorder.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/db/tasks", () => ({
  incrementRealPomodoros: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/db/sessions", () => ({
  createSession: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/convex", () => ({
  convex: { mutation: vi.fn().mockResolvedValue("session-1") },
  isConvexConfigured: true,
}));

import {
  recordCompletedPomodoro,
  setPomodoroDataSource,
} from "@/lib/pomodoroRecorder";
import { incrementRealPomodoros } from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex } from "@/lib/convex";

beforeEach(() => vi.clearAllMocks());

describe("pomodoroRecorder", () => {
  it("records to Dexie in dexie mode", async () => {
    setPomodoroDataSource("dexie");
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(incrementRealPomodoros).toHaveBeenCalledWith("task-1");
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "task-1", durationSeconds: 1500 }),
    );
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("records to Convex in convex mode", async () => {
    setPomodoroDataSource("convex");
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(convex.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: "task-1", durationSeconds: 1500 }),
    );
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
  });

  it("records a free session (no task) in dexie mode without incrementing", async () => {
    setPomodoroDataSource("dexie");
    await recordCompletedPomodoro(null, {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: null, durationSeconds: 1500 }),
    );
  });

  it("records a free session in convex mode without a taskId", async () => {
    setPomodoroDataSource("convex");
    await recordCompletedPomodoro(null, {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(convex.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: undefined, durationSeconds: 1500 }),
    );
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/tests/lib/pomodoroRecorder.test.ts`
Expected: FAIL — cannot find module `@/lib/pomodoroRecorder`.

- [ ] **Step 3: Add Convex side (schema + mutation + query)**

`convex/schema.ts` — after the `tasks` table (line 59), before `taskLogs`:

```ts
sessions: defineTable({
  taskId: v.optional(v.id("tasks")), // optional: free focus sessions have no task
  ownerUserId: v.optional(v.id("users")),
  startedAt: v.number(),
  completedAt: v.optional(v.number()),
  type: v.union(v.literal("focus"), v.literal("short_break"), v.literal("long_break")),
  durationSeconds: v.number(),
}).index("by_task", ["taskId"]),
```

`convex/tasks.ts` — append after `getPomotaskTask` (end of pomotask section, before migration mutations):

```ts
/** Record a completed focus pomodoro: bump realPomodoros and store the session atomically. */
export const completePomotaskPomodoro = mutation({
  args: {
    taskId: v.optional(v.id("tasks")), // absent = free focus session
    startedAt: v.number(),
    durationSeconds: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const now = Date.now();
    let ownerUserId = userId as any;
    if (args.taskId !== undefined) {
      const task = await ctx.db.get(args.taskId);
      if (!task) throw new Error("Task not found");
      if (!canAccessTask(task.ownerUserId as string | undefined, userId))
        throw new Error("Not authorized");
      ownerUserId = (task.ownerUserId ?? userId) as any;
      await ctx.db.patch(args.taskId, {
        realPomodoros: (task.realPomodoros ?? 0) + 1,
        ownerUserId,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("sessions", {
      taskId: args.taskId,
      ownerUserId,
      startedAt: args.startedAt,
      completedAt: now,
      type: "focus",
      durationSeconds: args.durationSeconds,
    });
  },
});

/** Focus sessions for the authenticated user (stats), newest first. */
export const listFocusSessions = query({
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const docs = await ctx.db
      .query("sessions")
      .filter((q) => q.eq(q.field("type"), "focus"))
      .order("desc")
      .take(500);
    return docs.filter(
      (d) => String(d.ownerUserId) === String(identity.subject),
    );
  },
});
```

Run: `pnpm codegen` — Expected: succeeds; `_generated/api.d.ts` now includes the new functions. If codegen requires deploy env vars and fails, stop and note it — do not hand-edit `_generated`.

- [ ] **Step 4: Create the recorder**

`src/lib/pomodoroRecorder.ts`:

```ts
import { incrementRealPomodoros } from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex, isConvexConfigured } from "@/lib/convex";
import { api } from "../../convex/_generated/api";

export type PomodoroDataSource = "dexie" | "convex";

// shortcut: module-level source set once by __root from useDataSource(); the
// timer store runs outside React. Upgrade: pass source explicitly if a second
// store/consumer appears.
let source: PomodoroDataSource = "dexie";
export function setPomodoroDataSource(next: PomodoroDataSource): void {
  source = next;
}

export async function recordCompletedPomodoro(
  taskId: string | null,
  data: { startedAt: number; durationSeconds: number },
): Promise<void> {
  if (source === "convex" && isConvexConfigured) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await convex.mutation(api.tasks.completePomotaskPomodoro, {
        taskId: (taskId ?? undefined) as any,
        ...data,
      });
    } catch (e) {
      // shortcut: a failed Convex record drops this session (warn only) instead
      // of writing Dexie, where a cloud task does not exist; upgrade: retry queue.
      console.warn("Convex pomodoro recording failed, session dropped", e);
    }
    return;
  }
  if (taskId) await incrementRealPomodoros(taskId);
  await createSession({
    taskId,
    startedAt: data.startedAt,
    completedAt: Date.now(),
    type: "focus",
    durationSeconds: data.durationSeconds,
  });
}
```

- [ ] **Step 5: Wire store + root**

`timerStore.ts`: delete imports of `incrementRealPomodoros`/`createSession` (lines 9-10); import `recordCompletedPomodoro` from `@/lib/pomodoroRecorder`. In the counted focus branch (Task 1 code), drop the `activeTaskId` guard so free sessions record too — replace `if (completed && activeTaskId) { ...two awaits... }` with:

```ts
if (completed) {
  await recordCompletedPomodoro(activeTaskId, {
    startedAt: Date.now() - (get().focusSeconds - secondsLeft) * 1000,
    durationSeconds: get().focusSeconds - secondsLeft,
  });
}
```

(`activeTaskId` is already `string | null` in the store.) Also change `PomodoroSession.taskId` in `src/types/index.ts` to `string | null`.

`__root.tsx` `RootLayout`: add imports `useEffect`, `useDataSource` from `@/hooks/useDataSource`, `setPomodoroDataSource` from `@/lib/pomodoroRecorder`; inside the component:

```tsx
const dataSource = useDataSource();
useEffect(() => {
  setPomodoroDataSource(dataSource);
}, [dataSource]);
```

Update `src/tests/timerStore.test.ts` mocks: replace `vi.mock("@/db/tasks", ...)` and `vi.mock("@/db/sessions", ...)` with:

```ts
vi.mock("@/lib/pomodoroRecorder", () => ({
  recordCompletedPomodoro: vi.fn().mockResolvedValue(undefined),
  setPomodoroDataSource: vi.fn(),
  markTaskInProgress: vi.fn().mockResolvedValue(undefined),
}));
```

and change the completion assertions from `incrementRealPomodoros` to `recordCompletedPomodoro` (import it from `@/lib/pomodoroRecorder`). The Task 1 test "user skip does not count" likewise asserts `recordCompletedPomodoro` was not called.

- [ ] **Step 6: Branch focus stats to Convex sessions**

Replace `useFocusStats` body:

```ts
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQuery as useConvexQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { getAllFocusSessions } from "@/db/sessions";
import { useDataSource } from "@/hooks/useDataSource";
import { queryKeys } from "@/lib/queryKeys";
import {
  computeFocusStreakDays,
  formatTotalFocusedDuration,
  sumFocusDurationSeconds,
} from "@/lib/focusStats";
import type { PomodoroSession } from "@/types";

export function useFocusStats() {
  const source = useDataSource();
  const dexieQuery = useQuery({
    queryKey: queryKeys.sessions.all,
    queryFn: getAllFocusSessions,
    enabled: source !== "convex",
  });
  const convexSessions = useConvexQuery(
    source === "convex" ? api.tasks.listFocusSessions : "skip",
  );

  const sessions: PomodoroSession[] = useMemo(() => {
    if (source === "convex") {
      return (convexSessions ?? []).map((s) => ({
        id: s._id,
        taskId: s.taskId ?? null,
        startedAt: s.startedAt,
        completedAt: s.completedAt ?? 0,
        type: s.type,
        durationSeconds: s.durationSeconds,
      }));
    }
    return dexieQuery.data ?? [];
  }, [source, convexSessions, dexieQuery.data]);

  const { streakDays, totalFocusedLabel } = useMemo(() => {
    const totalSeconds = sumFocusDurationSeconds(sessions);
    return {
      streakDays: computeFocusStreakDays(sessions),
      totalFocusedLabel: formatTotalFocusedDuration(totalSeconds),
    };
  }, [sessions]);

  return {
    streakDays,
    totalFocusedLabel,
    isLoading:
      source === "convex" ? convexSessions === undefined : dexieQuery.isLoading,
  };
}
```

- [ ] **Step 7: Run tests and verify pass**

Run: `pnpm vitest run src/tests/lib/pomodoroRecorder.test.ts src/tests/timerStore.test.ts && pnpm typecheck && pnpm lint`
Expected: PASS / clean.

- [ ] **Step 8: Commit**

```bash
git add convex/schema.ts convex/tasks.ts convex/_generated src/lib/pomodoroRecorder.ts src/stores/timerStore.ts src/routes/__root.tsx src/hooks/useFocusStats.ts src/tests/timerStore.test.ts src/tests/lib/pomodoroRecorder.test.ts
git commit -m "fix(timer): record completed pomodoros in Convex when authenticated"
```

---

### Task 5: Tasks become `in_progress` when started

**Files:**

- Modify: `src/lib/pomodoroRecorder.ts` (add `markTaskInProgress`)
- Modify: `src/stores/timerStore.ts` (`start()` calls `markTaskInProgress` fire-and-forget when a task is active; `setActiveTask` signature UNCHANGED — grilling Q6/Q13: marking happens on Play, never on select, and no call site changes)
- Test: `src/tests/lib/pomodoroRecorder.test.ts` (append), `src/tests/timerStore.test.ts` (mock already includes it from Task 4)

**Interfaces:**

- Consumes: recorder data source from Task 4.
- Produces: `markTaskInProgress(taskId: string): Promise<void>` — reads the task's current status and transitions `pending | completed → in_progress` (completed reopens when starting another session, grilling Q12); `in_progress`/`divided` untouched. No status parameter — callers never pass one.

- [ ] **Step 1: Write the failing tests**

Append to `src/tests/lib/pomodoroRecorder.test.ts` (the `vi.mock("@/db/tasks")` at top needs `getTaskById` and `updateTask` too — extend that mock factory to include both as `vi.fn()`):

```ts
import { markTaskInProgress } from "@/lib/pomodoroRecorder";
import { getTaskById, updateTask } from "@/db/tasks";

describe("markTaskInProgress", () => {
  it("marks a pending Dexie task in_progress", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "pending",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).toHaveBeenCalledWith("task-1", {
      status: "in_progress",
    });
  });

  it("reopens a completed task to in_progress", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "completed",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).toHaveBeenCalledWith("task-1", {
      status: "in_progress",
    });
  });

  it("leaves a divided task untouched", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "divided",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/tests/lib/pomodoroRecorder.test.ts`
Expected: FAIL — `markTaskInProgress is not a function` (import error).

- [ ] **Step 3: Implement in the recorder**

Add to `src/lib/pomodoroRecorder.ts` (imports: `getTaskById, updateTask` from `@/db/tasks`):

```ts
export async function markTaskInProgress(taskId: string): Promise<void> {
  try {
    if (source === "convex" && isConvexConfigured) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const task = await convex.query(api.tasks.getPomotaskTask, {
        taskId: taskId as any,
      });
      if (task?.status !== "pending" && task?.status !== "completed") return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await convex.mutation(api.tasks.updatePomotaskTask, {
        taskId: taskId as any,
        status: "in_progress",
      });
      return;
    }
    const task = await getTaskById(taskId);
    if (task?.status === "pending" || task?.status === "completed") {
      await updateTask(taskId, { status: "in_progress" });
    }
  } catch (e) {
    console.warn("markTaskInProgress failed", e);
  }
}
```

- [ ] **Step 4: Wire `start()` (no call-site changes)**

`timerStore.ts`: import `markTaskInProgress` from the recorder. In `start()` (currently `if (get().status !== "idle") return; set({ status: "running", lastTickAt: Date.now() }); ensureInterval(get);`), add the mark call between `set` and `ensureInterval`:

```ts
start: () => {
  if (get().status !== "idle") return;
  set({ status: "running", lastTickAt: Date.now() });
  const { activeTaskId } = get();
  if (activeTaskId) void markTaskInProgress(activeTaskId);
  ensureInterval(get);
},
```

`setActiveTask` is NOT touched — selecting a task never changes its status; only pressing Play (which every entry point funnels through `start()`) does. `resume()` does not mark (task is already in progress).

- [ ] **Step 5: Run tests and verify pass**

Run: `pnpm vitest run src/tests/lib/pomodoroRecorder.test.ts src/tests/timerStore.test.ts && pnpm typecheck && pnpm lint`
Expected: PASS / clean.

- [ ] **Step 6: Commit**

```bash
git add src/lib/pomodoroRecorder.ts src/stores/timerStore.ts src/tests/lib/pomodoroRecorder.test.ts src/tests/timerStore.test.ts
git commit -m "feat(tasks): mark task in_progress when its pomodoro starts"
```

---

### Task 6: Task picker search + completed tasks can start sessions

**Files:**

- Modify: `src/components/timer/TaskSelector.tsx:48-51,103-124,146-161`
- Modify: `src/components/tasks/TaskCard.tsx:70-82`
- Test: `src/tests/components/timer/TaskSelector.test.tsx`, `src/tests/components/tasks/TaskCard.test.tsx` (append)

**Interfaces:**

- Consumes: `in_progress` tasks exist and are startable from Task 5 (`start()` marks them). No store changes.

- [ ] **Step 1: Write the failing tests**

Append to `src/tests/components/timer/TaskSelector.test.tsx` (the file already imports `render, screen, fireEvent` and defines `mockTasks: Task[]`; the picker opens by clicking the "Select a task to stay focused..." button):

```tsx
it("shows in_progress tasks and filters by search text", () => {
  const tasks: Task[] = [
    { ...mockTasks[0], id: "9", name: "Write report", status: "in_progress" },
    { ...mockTasks[1], id: "10", name: "Fix bug", status: "pending" },
  ];
  render(
    <TaskSelector
      tasks={tasks}
      activeTaskId={null}
      setActiveTask={vi.fn()}
      onToggleComplete={vi.fn()}
      onCreateTask={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText(/select a task/i)); // opens picker dialog
  expect(screen.getByText("Write report")).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText(/search tasks/i), {
    target: { value: "fix" },
  });
  expect(screen.queryByText("Write report")).not.toBeInTheDocument();
  expect(screen.getByText("Fix bug")).toBeInTheDocument();
});
```

In `src/tests/components/tasks/TaskCard.test.tsx`, **invert the existing test at line 75** (`does not render Start button when task is completed` — it asserts the old behavior this task removes). Replace its title and final assertion:

```tsx
it("renders Start button when task is completed", () => {
  const completedTask = { ...mockTask, status: "completed" as const };
  render(
    <TaskCard
      task={completedTask}
      onDelete={mockOnDelete}
      onToggleComplete={mockOnToggleComplete}
    />,
  );
  expect(
    screen.getByRole("button", { name: /start timer/i }),
  ).toBeInTheDocument();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run src/tests/components/timer/TaskSelector.test.tsx src/tests/components/tasks/TaskCard.test.tsx`
Expected: FAIL — `in_progress` task not rendered / no search input / no Start button on completed.

- [ ] **Step 3: Picker — search, include in_progress, drop the slice**

In `TaskSelector.tsx` replace lines 48-51:

```tsx
const [search, setSearch] = useState("");
const activeTask = tasks?.find((t) => t.id === activeTaskId);
const candidates =
  tasks?.filter(
    (t) =>
      (t.status === "pending" || t.status === "in_progress") &&
      t.id !== activeTaskId,
  ) || [];
const displayTasks = search.trim()
  ? candidates.filter((t) =>
      t.name.toLowerCase().includes(search.trim().toLowerCase()),
    )
  : candidates;
```

Insert the search input inside `DialogContent`, right after `DialogHeader` (before the scrollable list at line 124):

```tsx
<input
  value={search}
  onChange={(e) => setSearch(e.target.value)}
  placeholder="Search tasks..."
  aria-label="Search tasks"
  className="mb-3 w-full rounded-xl bg-surface_variant px-3 py-2 text-sm outline-none"
/>
```

In the empty-state branch, show `"No tasks match your search"` when `search.trim()` is non-empty, else `"No tasks yet"` (one-line conditional on the existing text node).

- [ ] **Step 4: Completed tasks get a Play button**

`TaskCard.tsx:70`: change `{!isCompleted && !isActive && (` to `{!isActive && (`. (`isCompleted` is still used for styling at lines 15/27/51 — leave those.)

- [ ] **Step 5: Run tests and verify pass**

Run: `pnpm vitest run src/tests/components/timer/TaskSelector.test.tsx src/tests/components/tasks/TaskCard.test.tsx && pnpm typecheck && pnpm lint`
Expected: PASS / clean.

- [ ] **Step 6: Commit**

```bash
git add src/components/timer/TaskSelector.tsx src/components/tasks/TaskCard.tsx src/tests/components/timer/TaskSelector.test.tsx src/tests/components/tasks/TaskCard.test.tsx
git commit -m "feat(tasks): search in task picker and allow pomodoros on completed tasks"
```

---

### Task 7: Remove dead `totalPomodorosToday`

**Files:**

- Modify: `src/stores/timerStore.ts` (interface line 20, initial line 38, increment in `skip`, `partialize` line 205)
- Modify: `src/tests/timerStore.test.ts:35` (setup `setState`)

**Interfaces:** none — field deleted (YAGNI: nothing renders it; `grep` in Step 1 proves it). If grep finds a UI usage that was missed in audit, STOP and instead implement the date-reset: store `totalPomodorosDate: string` (local `YYYY-MM-DD`) and reset both in `skip` when the day changes.

- [ ] **Step 1: Confirm the field is unused outside the store**

Run: `grep -rn "totalPomodorosToday" src --include='*.ts' --include='*.tsx'`
Expected: only `timerStore.ts` and `timerStore.test.ts` (setup). If UI hits appear, follow the Interfaces fallback above.

- [ ] **Step 2: Delete the field everywhere**

Remove: interface member, `initialTimerFields` entry, the `totalPomodorosToday: completed ? ... : ...` line added in Task 1 `skip`, the `partialize` entry, and `totalPomodorosToday: 0` in the test `beforeEach` setup.

- [ ] **Step 3: Run tests and verify pass**

Run: `grep -rn "totalPomodorosToday" src; pnpm vitest run src/tests/timerStore.test.ts && pnpm typecheck && pnpm lint`
Expected: grep prints nothing; tests PASS; clean.

- [ ] **Step 4: Commit**

```bash
git add src/stores/timerStore.ts src/tests/timerStore.test.ts
git commit -m "chore(timer): remove unused totalPomodorosToday counter"
```

---

### Task 8: Implement pomotask-mcp for real (separate repo)

Work in `../pomotask-mcp`. The MCP server's promised job is the agent workflow over Convex (same functions the CLI calls — backend-for-agents is by design). Today every function in `src/lib/pomotask.ts` returns `{ ok: true }` without calling Convex, `src/server/mcp.ts` and every `src/tools/**` file are `export {}`, and `src/index.ts` exits with an error. This task replaces stubs with thin wrappers over the existing client in `src/lib/convex.ts` (which already constructs `ConvexClient(CONVEX_URL)` and exports `POMOTASK_AGENT_ID`, `CONVEX_TIMEOUT_MS`).

**Files:**

- Modify: `../pomotask-mcp/src/lib/pomotask.ts` (whole file)
- Modify: `../pomotask-mcp/src/server/mcp.ts` (whole file)
- Modify: `../pomotask-mcp/src/index.ts` (whole file)
- Test: `../pomotask-mcp/tests/errors.test.ts` (existing, must stay green)

**Interfaces:**

- Consumes: Convex functions exactly as the CLI calls them (`../pomotask-cli/src/commands/**` is the reference): `tasks:listByStatus`, `tasks:createTask`, `tasks:claimTask`, `tasks:reportProgress`, `tasks:completeTask`, `tasks:failTask`, `comments:addComment`, `agents:registerAgent`, `agents:heartbeatAgent`, `agents:getAgentStatus`.
- Produces: stdio MCP server registering tools `list_tasks`, `create_task`, `claim_task`, `report_progress`, `complete_task`, `fail_task`, `comment_task`, `register_agent`, `heartbeat`, `agent_status`. Each returns `{ content: [{ type: "text", text: JSON.stringify(result) }] }`, errors return `isError: true` instead of throwing.

- [ ] **Step 1: Replace `src/lib/pomotask.ts` stubs with real calls**

```ts
import { convex, POMOTASK_AGENT_ID, CONVEX_TIMEOUT_MS } from "./convex.js";

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(
        () => reject(new Error("Convex request timed out")),
        CONVEX_TIMEOUT_MS,
      ),
    ),
  ]);
}

// The convex client in ./convex.js throws at import time if CONVEX_URL or
// POMOTASK_AGENT_ID is missing — keep that fail-fast behavior for the server.

export async function listTasks(filters?: {
  status?: string;
  type?: string;
}): Promise<unknown> {
  return withTimeout(
    convex.query(
      "tasks:listByStatus" as never,
      { status: filters?.status ?? "" } as never,
    ),
  );
}

export async function createTask(input: {
  title: string;
  type: string;
  projectId: string;
}): Promise<unknown> {
  if (!input.title || !input.type || !input.projectId) {
    throw new Error("title, type and projectId are required");
  }
  return withTimeout(
    convex.mutation(
      "tasks:createTask" as never,
      {
        projectId: input.projectId,
        title: input.title,
        type: input.type,
      } as never,
    ),
  );
}

export async function claimTask(type: string): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "tasks:claimTask" as never,
      { agentId: POMOTASK_AGENT_ID, type } as never,
    ),
  );
}

export async function reportProgress(
  taskId: string,
  message: string,
  level: "info" | "warn" | "error" = "info",
): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "tasks:reportProgress" as never,
      { taskId, agentId: POMOTASK_AGENT_ID, message, level } as never,
    ),
  );
}

export async function completeTask(
  taskId: string,
  prUrl?: string,
  commitSha?: string,
): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "tasks:completeTask" as never,
      { taskId, agentId: POMOTASK_AGENT_ID, prUrl, commitSha } as never,
    ),
  );
}

export async function failTask(
  taskId: string,
  reason?: string,
): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "tasks:failTask" as never,
      { taskId, agentId: POMOTASK_AGENT_ID, reason } as never,
    ),
  );
}

export async function commentTask(
  taskId: string,
  type: string,
  message: string,
): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "comments:addComment" as never,
      {
        taskId,
        authorId: POMOTASK_AGENT_ID,
        authorType: "agent",
        type,
        message,
      } as never,
    ),
  );
}

export async function registerAgent(input: {
  name: string;
  type: string;
  capabilities: string[];
}): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "agents:registerAgent" as never,
      {
        name: input.name,
        type: input.type,
        capabilities: input.capabilities,
      } as never,
    ),
  );
}

export async function heartbeat(): Promise<unknown> {
  return withTimeout(
    convex.mutation(
      "agents:heartbeatAgent" as never,
      { agentId: POMOTASK_AGENT_ID } as never,
    ),
  );
}

export async function agentStatus(): Promise<unknown> {
  return withTimeout(
    convex.query(
      "agents:getAgentStatus" as never,
      { agentId: POMOTASK_AGENT_ID } as never,
    ),
  );
}
```

Note: string-literal `as never` casts mirror the CLI's `as any` calls — necessary because this repo has no generated `api` types of its own. (Known ceiling, acceptable for an agent-internal tool; upgrade path: generate/import the web repo's `api` types when the MCP repo grows a codegen step — YAGNI until then.)

- [ ] **Step 2: Register tools in `src/server/mcp.ts`**

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as pomo from "../lib/pomotask.js";

type Args = Record<string, unknown>;

function tool<T>(
  server: McpServer,
  name: string,
  description: string,
  run: (args: Args) => Promise<T>,
): void {
  server.tool(name, description, async (args: Args) => {
    try {
      const result = await run(args ?? {});
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
      };
    } catch (e) {
      return {
        content: [
          {
            type: "text" as const,
            text: e instanceof Error ? e.message : String(e),
          },
        ],
        isError: true,
      };
    }
  });
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "pomotask-mcp", version: "0.1.0" });
  tool(
    server,
    "list_tasks",
    "List tasks, optionally filtered by status/type",
    (a) =>
      pomo.listTasks({
        status: a.status as string | undefined,
        type: a.type as string | undefined,
      }),
  );
  tool(
    server,
    "create_task",
    "Create a task (title, type, projectId required)",
    (a) =>
      pomo.createTask({
        title: a.title as string,
        type: a.type as string,
        projectId: a.projectId as string,
      }),
  );
  tool(
    server,
    "claim_task",
    "Claim the next available task of a type for this agent",
    (a) => pomo.claimTask(a.type as string),
  );
  tool(server, "report_progress", "Report progress on a claimed task", (a) =>
    pomo.reportProgress(
      a.taskId as string,
      a.message as string,
      (a.level as "info" | "warn" | "error") ?? "info",
    ),
  );
  tool(
    server,
    "complete_task",
    "Mark a task completed, optionally with prUrl/commitSha",
    (a) =>
      pomo.completeTask(
        a.taskId as string,
        a.prUrl as string | undefined,
        a.commitSha as string | undefined,
      ),
  );
  tool(server, "fail_task", "Mark a task failed with an optional reason", (a) =>
    pomo.failTask(a.taskId as string, a.reason as string | undefined),
  );
  tool(server, "comment_task", "Add a comment to a task", (a) =>
    pomo.commentTask(a.taskId as string, a.type as string, a.message as string),
  );
  tool(
    server,
    "register_agent",
    "Register an agent (name, type, capabilities)",
    (a) =>
      pomo.registerAgent({
        name: a.name as string,
        type: a.type as string,
        capabilities: (a.capabilities as string[]) ?? [],
      }),
  );
  tool(server, "heartbeat", "Send agent heartbeat", () => pomo.heartbeat());
  tool(server, "agent_status", "Get this agent's status", () =>
    pomo.agentStatus(),
  );
  return server;
}
```

- [ ] **Step 3: Replace the `src/index.ts` stub with a stdio entry point**

```ts
#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server/mcp.js";

const server = createServer();
await server.connect(new StdioServerTransport());
```

- [ ] **Step 4: Build and test**

Run (in `../pomotask-mcp`): `pnpm build && pnpm test`
Expected: `tsc` clean, existing `tests/errors.test.ts` PASS.

- [ ] **Step 5: Smoke test the server actually starts**

Run (in `../pomotask-mcp`):

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' | CONVEX_URL=https://placeholder.invalid POMOTASK_AGENT_ID=placeholder pnpm start
```

Expected: one JSON-RPC response line containing `"result"` with serverInfo `pomotask-mcp` — NOT the old `server not yet implemented` exit. (Tool calls themselves need a real deployment; verify one `list_tasks` call manually against a dev deployment if available, otherwise note it as untested in the commit body.)

- [ ] **Step 6: Commit (in the pomotask-mcp repo)**

```bash
git add src/lib/pomotask.ts src/server/mcp.ts src/index.ts
git commit -m "feat(mcp): implement tools over Convex instead of stubs"
```

---

## Self-review notes (coverage)

- Finding #2 (skip counts) → Task 1. #3 (configurable) → Task 2. #7 (Convex owner checks) → Task 3. #1 + sessions/stats → Task 4. #6 (`in_progress`) → Task 5. #4 (search/picker) + #5 (completed play) → Task 6. #10 (`totalPomodorosToday`) → Task 7. #11 (reset during break) → folded into Task 2's `reset`. #8 (MCP) → Task 8.
- Finding #9 was withdrawn by the user (backend-for-agents is intentional) — no task deletes agent code; Task 8 builds on it instead.
- Type consistency: `skip(completed?)` (Task 1) → used by Task 4 recorder path. `setDurations`/`Durations` (Task 2) → used by Task 4 session math (`focusSeconds`). `canAccessTask` (Task 3) → used by Task 4 mutation. `setPomodoroDataSource`/`recordCompletedPomodoro(taskId: string | null, ...)` (Task 4) → `markTaskInProgress(taskId)` reads status in Task 5, invoked from `start()` only; `setActiveTask` signature never changes.

## Out of scope

- No change to CLI behavior (agent workflow stays as-is; MCP now mirrors it).
- No auth changes for agent endpoints (CLI/MCP access pattern unchanged).
- No UI redesign, no new routes — settings live behind a Settings button/Dialog on the home screen (grilling Q9/Q15).
- `supabase/migrations/` dead SQL removal: not in audit must-fix list; leave for a separate cleanup if desired.
- Status-change history (tracking `pending → in_progress → completed` transitions with timestamps): future idea, explicitly NOT in this plan (grilling Q12/Q17).
- Syncing timer settings per user in Convex: future, when the product is more mature; this plan is local-only (grilling Q3).
- Picker UX redesign beyond adding search/filter (friendlier pick-task flow): future; only search lands here (grilling Q6/Q8).
- MCP pomodoro-management tools (create estimated tasks, add pomodoros): future; Task 8 mirrors the CLI agent tools only (grilling Q14).
