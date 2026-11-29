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
  };
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadModules(useMock: "true" | "false" = "false") {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", useMock);
  const servicesMod = await import("@/lib/services");
  const queriesMod = await import("@/lib/queries");
  const forgotMod = await import("@/routes/forgot-password");
  const dashboardMod = await import("@/routes/_app.index");
  return { ...servicesMod, ...queriesMod, forgotMod, dashboardMod };
}

describe("Phase 5 — Final Integration & Reliability", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects requestReset and resetPassword in remote mode instead of returning fake success", async () => {
    const { services, ServiceError } = await loadModules("false");

    await expect(services.auth.requestReset("user@example.com")).rejects.toBeInstanceOf(ServiceError);
    await expect(services.auth.requestReset("user@example.com")).rejects.toMatchObject({
      status: 501,
      code: "NOT_IMPLEMENTED",
    });
    await expect(services.auth.resetPassword("newpass123")).rejects.toMatchObject({
      status: 501,
      code: "NOT_IMPLEMENTED",
    });
  });

  it("renders unavailable notice on ForgotPasswordPage in remote mode and preserves demo mode", async () => {
    const remoteMods = await loadModules("false");
    const RemoteForgot = (remoteMods.forgotMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;
    const { unmount } = render(<RemoteForgot />);

    expect(screen.getByText("Password recovery unavailable")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send reset link/i })).toBeNull();
    unmount();

    const demoMods = await loadModules("true");
    const DemoForgot = (demoMods.forgotMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;
    render(<DemoForgot />);

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@apishield.dev" } });
    fireEvent.click(screen.getByRole("button", { name: /Send reset link/i }));
    await waitFor(() => expect(screen.getByText(/Reset link sent to ada@apishield\.dev/i)).toBeTruthy());
  });

  it("renders empty telemetry and activity unavailable states on Dashboard in remote mode", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/v1/monitoring/metrics")) {
        return jsonResponse({ points: [] });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { qk, dashboardMod } = await loadModules("false");
    const Dashboard = (dashboardMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(qk.apis, []);
    qc.setQueryData(qk.alerts, []);

    render(
      <QueryClientProvider client={qc}>
        <Dashboard />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getAllByText("No telemetry recorded yet")).toHaveLength(2));
    expect(screen.getByText("Activity feed unavailable")).toBeTruthy();
    expect(screen.getByText("No APIs registered yet")).toBeTruthy();
  });
});
