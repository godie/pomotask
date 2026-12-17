import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { VersionIndicator } from "@/components/ui/VersionIndicator";
import { shortSha } from "@/lib/version";

function renderIndicator(currentSha: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <VersionIndicator currentSha={currentSha} />
    </QueryClientProvider>,
  );
}

const CURRENT = "0123456789abcdef0123456789abcdef01234567";
const LATEST = "fedcba9876543210fedcba9876543210fedcba98";

function stubFetchOk(sha: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ sha }) })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VersionIndicator", () => {
  it("shortSha truncates to 7 chars", () => {
    expect(shortSha(CURRENT)).toBe("0123456");
  });

  it("shows latest when main head matches the deployed sha", async () => {
    stubFetchOk(CURRENT);
    renderIndicator(CURRENT);
    const link = await screen.findByRole("link", { name: /latest/i });
    expect(link).toHaveAttribute(
      "href",
      `https://github.com/godie/pomotask/commit/${CURRENT}`,
    );
  });

  it("flags an update when main moved past the deployed sha", async () => {
    stubFetchOk(LATEST);
    renderIndicator(CURRENT);
    const link = await screen.findByText(/update available/i);
    expect(link.closest("a")).toHaveAttribute(
      "href",
      `https://github.com/godie/pomotask/commit/${LATEST}`,
    );
  });

  it("falls back to the deployed sha when GitHub is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    renderIndicator(CURRENT);
    const link = await screen.findByText("0123456");
    expect(link.closest("a")).toHaveAttribute(
      "href",
      `https://github.com/godie/pomotask/commit/${CURRENT}`,
    );
  });
});
