import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    Link: ({ children, to, ...props }: { children: React.ReactNode; to?: string }) => (
      <a href={to ?? "#"} {...props}>{children}</a>
    ),
    useRouter: () => ({ navigate: vi.fn(), invalidate: vi.fn() }),
  };
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadModules() {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", "false");
  const servicesMod = await import("@/lib/services");
  const queriesMod = await import("@/lib/queries");
  const testRunnerMod = await import("@/components/test-runner");
  const reportsMod = await import("@/routes/_app.reports");
  return { ...servicesMod, ...queriesMod, testRunnerMod, reportsMod };
}

const sampleApi = {
  id: "api-1",
  name: "Orders",
  url: "https://api.example.com/health",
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

describe("Task 3.6 — Additional Frontend Workflows", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_wf_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("executes auth login/logout and CSV export with proper credentials and CSRF headers", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v1/auth/login") && init?.method === "POST") {
        return jsonResponse({ id: "u1", email: "dev@apishield.io", name: "Dev User" });
      }
      if (url.endsWith("/api/v1/auth/logout") && init?.method === "POST") {
        return jsonResponse({ ok: true });
      }
      if (url.includes("/api/v1/reports/export.csv")) {
        return new Response("timestamp,status\n2026-11-29T10:00:00Z,200\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": 'attachment; filename="orders-report.csv"',
          },
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadModules();

    const user = await services.auth.login("dev@apishield.io", "password123");
    expect(user.email).toBe("dev@apishield.io");

    await services.auth.logout();
    const logoutCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/api/v1/auth/logout"));
    expect(logoutCall?.[1]?.credentials).toBe("include");
    expect(new Headers(logoutCall?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf_wf_tok");

    const exported = await services.reports.exportCsv("api-1");
    expect(exported.filename).toBe("apishield_telemetry_api-1.csv");
    expect(exported.blob.size).toBeGreaterThan(0);
  });

  it("submits TestRunner form and renders response status and latency", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/apis/api-1/test")) {
        return jsonResponse({
          id: "test-1",
          apiId: "api-1",
          method: "GET",
          url: "https://api.example.com/health",
          statusCode: 200,
          expectedStatus: 200,
          latencyMs: 142,
          outcome: "success",
          validations: [{ rule: "Status code", passed: true, detail: "200 matches 200" }],
          headers: [],
          body: '{"status":"ok"}',
          testedAt: "2026-11-29T10:00:00Z",
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { testRunnerMod } = await loadModules();
    const { TestRunner } = testRunnerMod;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <TestRunner api={sampleApi} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Run test/i }));
    await waitFor(() => expect(screen.getByText(/142 ms/i)).toBeTruthy());
    expect(screen.getByText("success")).toBeTruthy();
  });

  it("renders ReportsPage summary metrics in remote mode", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/v1/reports/summary")) {
        return jsonResponse({
          api_id: "api-1",
          api_name: "Orders",
          time_range: "24h",
          total_observations: 120,
          availability: 99.5,
          avg_latency_ms: 135,
          p95_latency_ms: 280,
          error_rate: 0.01,
          timeout_rate: 0,
          prediction_count: 5,
          high_risk_predictions: 1,
          open_alerts: 0,
          generated_at: "2026-11-29T10:00:00Z",
        });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { qk, reportsMod } = await loadModules();
    const ReportsPage = (reportsMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(qk.apis, [sampleApi]);

    render(
      <QueryClientProvider client={qc}>
        <ReportsPage />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("120")).toBeTruthy());
    expect(screen.getByRole("button", { name: /Export CSV/i })).toBeTruthy();
  });
});
