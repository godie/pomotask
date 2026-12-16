import { Profiler, type ProfilerOnRenderCallback } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { Task } from "@/types";
import type * as ConvexReactModule from "convex/react";
import type * as HeaderMiniTimerModule from "@/components/timer/HeaderMiniTimer";
import type * as TimerCountdownModule from "@/components/timer/TimerCountdown";
import type * as TimerControlsModule from "@/components/timer/TimerControls";
import type * as TimerSettingsModule from "@/components/timer/TimerSettings";
import type * as TaskSelectorModule from "@/components/timer/TaskSelector";
import type * as DialogModule from "@/components/ui/Dialog";

const updateCounts = new Map<string, number>();

const recordRender: ProfilerOnRenderCallback = (id, phase) => {
  if (phase === "update") {
    updateCounts.set(id, (updateCounts.get(id) ?? 0) + 1);
  }
};

vi.mock("@/hooks/useTasks", () => ({
  useAllTasks: vi.fn(() => ({ data: [], isLoading: false })),
  useCreateTask: vi.fn(() => ({ mutateAsync: vi.fn() })),
  useUpdateTask: vi.fn(() => ({ mutateAsync: vi.fn() })),
}));

vi.mock("@/hooks/usePWAInstall", () => ({
  usePWAInstall: vi.fn(() => ({ isInstallable: false, install: vi.fn() })),
}));

vi.mock("convex/react", async (importOriginal) => {
  const actual = await importOriginal<typeof ConvexReactModule>();
  return {
    ...actual,
    useConvexAuth: vi.fn(() => ({ isAuthenticated: false, isLoading: false })),
  };
});

vi.mock("@/components/auth/AuthNav", () => ({
  AuthNav: () => null,
}));

// Direct unmemoized child of RootLayout used to profile RootLayout's own renders
// independently from HeaderMiniTimer's isolated subtree updates.
vi.mock("@/components/ui/PixcompBadge", () => ({
  PixcompBadge: () => (
    <Profiler id="RootLayout" onRender={recordRender}>
      <div data-testid="root-layout-probe" />
    </Profiler>
  ),
}));

vi.mock("@/components/ui/VersionIndicator", () => ({
  VersionIndicator: () => null,
}));

vi.mock("@/components/timer/HeaderMiniTimer", async (importOriginal) => {
  const actual = await importOriginal<typeof HeaderMiniTimerModule>();
  return {
    HeaderMiniTimer: () => (
      <Profiler id="HeaderMiniTimer" onRender={recordRender}>
        <actual.HeaderMiniTimer />
      </Profiler>
    ),
  };
});

vi.mock("@/components/timer/TimerCountdown", async (importOriginal) => {
  const actual = await importOriginal<typeof TimerCountdownModule>();
  return {
    TimerCountdown: () => (
      <Profiler id="TimerCountdown" onRender={recordRender}>
        <actual.TimerCountdown />
      </Profiler>
    ),
  };
});

vi.mock("@/components/timer/TimerControls", async (importOriginal) => {
  const actual = await importOriginal<typeof TimerControlsModule>();
  return {
    TimerControls: () => (
      <Profiler id="TimerControls" onRender={recordRender}>
        <actual.TimerControls />
      </Profiler>
    ),
  };
});

vi.mock("@/components/timer/TimerSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof TimerSettingsModule>();
  return {
    TimerSettings: () => (
      <Profiler id="TimerSettings" onRender={recordRender}>
        <actual.TimerSettings />
      </Profiler>
    ),
  };
});

vi.mock("@/components/timer/TaskSelector", async (importOriginal) => {
  const actual = await importOriginal<typeof TaskSelectorModule>();
  return {
    TaskSelector: (props: React.ComponentProps<typeof actual.TaskSelector>) => (
      <Profiler id="TaskSelector" onRender={recordRender}>
        <actual.TaskSelector {...props} />
      </Profiler>
    ),
  };
});

// Direct unmemoized child of IndexPage used to profile IndexPage's own renders
// independently from TimerCountdown's isolated subtree updates.
vi.mock("@/components/ui/Dialog", async (importOriginal) => {
  const actual = await importOriginal<typeof DialogModule>();
  return {
    ...actual,
    Dialog: (props: React.ComponentProps<typeof actual.Dialog>) => (
      <Profiler id="IndexPage" onRender={recordRender}>
        <actual.Dialog {...props} />
      </Profiler>
    ),
  };
});

import { useTimerStore } from "@/stores/timerStore";
import { Route as RootRoute } from "@/routes/__root";
import { IndexPage } from "@/routes/index.lazy";
import { TaskCard } from "@/components/tasks/TaskCard";

function makeTasks(count: number): Task[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `task-${String(i)}`,
    name: `Task ${String(i)}`,
    projectId: null,
    estimatedPomodoros: 2,
    realPomodoros: 0,
    status: "pending",
    createdAt: 1000 + i,
    updatedAt: 1000 + i,
  }));
}

describe("Timer store granular selector render isolation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    updateCounts.clear();
    useTimerStore.getState().reset();
    useTimerStore.setState({
      status: "running",
      mode: "focus",
      secondsLeft: 1500,
      focusSeconds: 1500,
      shortBreakSeconds: 300,
      longBreakSeconds: 900,
      pomodorosUntilLongBreak: 4,
      activeTaskId: null,
      lastTickAt: Date.now(),
    });
  });

  afterEach(() => {
    cleanup();
    useTimerStore.getState().reset();
    vi.useRealTimers();
  });

  it("records 0 update renders for non-countdown components and 5 for countdown leaves across 5 ticks", async () => {
    const queryClient = new QueryClient();
    const tasks = makeTasks(50);
    const noop = vi.fn();

    const indexRoute = createRoute({
      getParentRoute: () => RootRoute,
      path: "/",
      component: () => (
        <>
          <IndexPage />
          <div>
            {tasks.map((task) => (
              <Profiler
                key={task.id}
                id={`TaskCard-${task.id}`}
                onRender={recordRender}
              >
                <TaskCard
                  task={task}
                  onDelete={noop}
                  onToggleComplete={noop}
                />
              </Profiler>
            ))}
          </div>
        </>
      ),
    });

    const router = createRouter({
      routeTree: RootRoute.addChildren([indexRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await act(async () => {
      await router.load();
    });

    expect(screen.getByText("25:00")).toBeInTheDocument();
    expect(screen.getByText(/FOCUS: 25:00/i)).toBeInTheDocument();

    // Reset counts after initial mount/hydration effects settle.
    updateCounts.clear();

    for (let i = 0; i < 5; i++) {
      act(() => {
        vi.advanceTimersByTime(1000);
        useTimerStore.getState().tick();
      });
    }

    expect(screen.getByText("24:55")).toBeInTheDocument();
    expect(screen.getByText(/FOCUS: 24:55/i)).toBeInTheDocument();

    expect(updateCounts.get("RootLayout") ?? 0).toBe(0);
    expect(updateCounts.get("IndexPage") ?? 0).toBe(0);
    expect(updateCounts.get("TimerControls") ?? 0).toBe(0);
    expect(updateCounts.get("TimerSettings") ?? 0).toBe(0);
    expect(updateCounts.get("TaskSelector") ?? 0).toBe(0);

    let totalTaskCardUpdates = 0;
    for (const task of tasks) {
      totalTaskCardUpdates += updateCounts.get(`TaskCard-${task.id}`) ?? 0;
    }
    expect(totalTaskCardUpdates).toBe(0);

    expect(updateCounts.get("HeaderMiniTimer")).toBe(5);
    expect(updateCounts.get("TimerCountdown")).toBe(5);
  });

  it("re-renders only the newly active and previously active TaskCard when activeTaskId changes", () => {
    const tasks = makeTasks(50);
    const noop = vi.fn();

    render(
      <div>
        {tasks.map((task) => (
          <Profiler
            key={task.id}
            id={`TaskCard-${task.id}`}
            onRender={recordRender}
          >
            <TaskCard task={task} onDelete={noop} onToggleComplete={noop} />
          </Profiler>
        ))}
      </div>,
    );

    updateCounts.clear();

    act(() => {
      useTimerStore.getState().setActiveTask("task-0");
    });

    expect(updateCounts.get("TaskCard-task-0")).toBe(1);
    for (let i = 1; i < tasks.length; i++) {
      expect(updateCounts.get(`TaskCard-task-${String(i)}`) ?? 0).toBe(0);
    }

    updateCounts.clear();

    act(() => {
      useTimerStore.getState().setActiveTask("task-1");
    });

    expect(updateCounts.get("TaskCard-task-0")).toBe(1);
    expect(updateCounts.get("TaskCard-task-1")).toBe(1);
    for (let i = 2; i < tasks.length; i++) {
      expect(updateCounts.get(`TaskCard-task-${String(i)}`) ?? 0).toBe(0);
    }
  });
});
