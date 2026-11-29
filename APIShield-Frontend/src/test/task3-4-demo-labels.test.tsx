import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    Link: ({ children, to, ...props }: { children: React.ReactNode; to?: string }) => (
      <a href={to ?? "#"} {...props}>{children}</a>
    ),
  };
});

async function loadComponents(useMock: "true" | "false") {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", useMock);
  const authShellMod = await import("@/components/auth-shell");
  const testRunnerMod = await import("@/components/test-runner");
  const apiFormMod = await import("@/components/api-form");
  return {
    AuthShell: authShellMod.AuthShell,
    TestRunner: testRunnerMod.TestRunner,
    ApiForm: apiFormMod.ApiForm,
  };
}

const sampleApi = {
  id: "api-1",
  name: "Orders",
  url: "https://api.example.com/orders",
  method: "GET" as const,
  queryParams: [],
  headers: [],
  authType: "none" as const,
  hasSecret: false,
  expectedStatus: 200,
  timeoutMs: 2000,
  intervalSec: 60,
  maxLatencyMs: 500,
  errorRateThreshold: 0.05,
  expectedAvailability: 99.9,
  riskThreshold: 0.7,
  monitoring: true,
  health: "healthy" as const,
  lastStatusCode: 200,
  lastLatencyMs: 90,
  lastCheckedAt: new Date().toISOString(),
  risk: "low" as const,
  riskScore: 0.1,
  createdAt: new Date().toISOString(),
};

describe("Task 3.4 — Demo/Simulated label gating", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("suppresses demo and simulated labels in remote mode (VITE_USE_MOCK_DATA=false)", async () => {
    const { AuthShell, TestRunner, ApiForm } = await loadComponents("false");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <AuthShell title="Sign in" description="Monitor APIs">
          <div>Form body</div>
        </AuthShell>
        <TestRunner api={sampleApi} />
        <ApiForm submitLabel="Save API" saving={false} onSubmit={async () => {}} />
      </QueryClientProvider>,
    );

    expect(screen.queryByText("Demo")).toBeNull();
    expect(screen.queryByText(/Demonstration mode — accounts and emails/i)).toBeNull();
    expect(screen.queryByText("Simulated test")).toBeNull();
    expect(screen.queryByText(/No real HTTP request leaves your browser/i)).toBeNull();
    expect(screen.queryByText(/Simulated in this demo build/i)).toBeNull();
  });

  it("displays demo and simulated labels in demo mode (VITE_USE_MOCK_DATA=true)", async () => {
    const { AuthShell, TestRunner, ApiForm } = await loadComponents("true");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <AuthShell title="Sign in" description="Monitor APIs">
          <div>Form body</div>
        </AuthShell>
        <TestRunner api={sampleApi} />
        <ApiForm submitLabel="Save API" saving={false} onSubmit={async () => {}} />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Demo")).toBeTruthy();
    expect(screen.getByText(/Demonstration mode — accounts and emails/i)).toBeTruthy();
    expect(screen.getByText("Simulated test")).toBeTruthy();
    expect(screen.getByText(/Simulated in this demo build/i)).toBeTruthy();
  });
});
