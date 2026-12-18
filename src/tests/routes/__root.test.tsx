import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { Route as RootRoute } from "@/routes/__root";
import { useTimerStore } from "@/stores/timerStore";

vi.mock("@/stores/timerStore", () => ({
  useTimerStore: vi.fn(),
}));

// Mock router devtools to avoid issues in tests
vi.mock("@/components/ui/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("@tanstack/router-devtools", () => ({
  TanStackRouterDevtools: () => null,
}));

describe("RootLayout", () => {
  const renderRouter = (router: ReturnType<typeof createMockRouter>) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  };

  const createMockRouter = () => {
    const rootRoute = RootRoute;
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <div>Home</div>,
    });
    const routeTree = rootRoute.addChildren([indexRoute]);
    return createRouter({ routeTree });
  };

  const mockTimerStore = (state: {
    status: string;
    secondsLeft: number;
    mode: string;
  }) => {
    (useTimerStore as any).mockImplementation((selector?: (s: any) => any) => {
      const store = { ...state, setDataSource: vi.fn() };
      return selector ? selector(store) : store;
    });
  };

  it("renders nav with Timer, Projects, Tasks links", async () => {
    mockTimerStore({
      status: "idle",
      secondsLeft: 1500,
      mode: "focus",
    });

    const router = createMockRouter();
    renderRouter(router);

    await waitFor(() => {
      expect(screen.getAllByText(/Timer/i)[0]).toBeInTheDocument();
    });

    expect(screen.getAllByText(/Projects/i)[0]).toBeInTheDocument();
    expect(screen.getAllByText(/Tasks/i)[0]).toBeInTheDocument();

    // Check mobile links (footer)
    expect(screen.getAllByText(/Timer/i)).toHaveLength(2);
    expect(screen.getAllByText(/Projects/i)).toHaveLength(2);
    expect(screen.getAllByText(/Tasks/i)).toHaveLength(2);
  });

  it("renders mini-timer bar when timer is running", async () => {
    mockTimerStore({
      status: "running",
      secondsLeft: 1200,
      mode: "focus",
    });

    const router = createMockRouter();
    renderRouter(router);

    await waitFor(() => {
      expect(screen.getByText(/FOCUS: 20:00/i)).toBeInTheDocument();
    });
  });

  it("does not render mini-timer bar when timer is idle", async () => {
    mockTimerStore({
      status: "idle",
      secondsLeft: 1500,
      mode: "focus",
    });

    const router = createMockRouter();
    renderRouter(router);

    // Wait to ensure mini-timer bar doesn't appear
    await waitFor(() => {
      expect(screen.queryByText(/FOCUS: 25:00/i)).not.toBeInTheDocument();
    });
  });
});
