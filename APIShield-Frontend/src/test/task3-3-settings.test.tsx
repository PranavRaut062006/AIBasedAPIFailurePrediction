import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

async function loadModules(useMock: "true" | "false" = "false") {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", useMock);
  const servicesMod = await import("@/lib/services");
  const queriesMod = await import("@/lib/queries");
  const settingsRouteMod = await import("@/routes/_app.settings");
  return { ...servicesMod, ...queriesMod, ...settingsRouteMod };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fullBackendSettings = {
  alert_cooldown_minutes: 30,
  latency_warning_threshold_ms: 1500,
  error_rate_threshold_percent: 3.5,
  availability_target_percent: 99.5,
  risk_alert_threshold: 80,
  enable_auto_diagnostics: false,
  webhook_url: "https://hooks.example.com/alerts",
};

describe("Task 3.3 — Complete Frontend Settings Integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_settings_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("maps all 7 backend fields on GET and sends all 7 snake_case fields on PUT without UI-only fields", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return jsonResponse({
          ...fullBackendSettings,
          alert_cooldown_minutes: 45,
          risk_alert_threshold: 65,
          webhook_url: null,
        });
      }
      return jsonResponse(fullBackendSettings);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadModules("false");

    const loaded = await services.settings.get();
    expect(loaded.notifications.alertCooldownMinutes).toBe(30);
    expect(loaded.monitoring.latencyWarningThresholdMs).toBe(1500);
    expect(loaded.monitoring.errorRateThresholdPercent).toBe(3.5);
    expect(loaded.monitoring.availabilityTargetPercent).toBe(99.5);
    expect(loaded.ml.riskThreshold).toBe(0.8);
    expect(loaded.ml.enableAutoDiagnostics).toBe(false);
    expect(loaded.notifications.webhookUrl).toBe("https://hooks.example.com/alerts");

    const saved = await services.settings.save({
      ...loaded,
      notifications: { ...loaded.notifications, alertCooldownMinutes: 45, webhookUrl: "   " },
      ml: { ...loaded.ml, riskThreshold: 0.65 },
    });

    const [, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const putBody = JSON.parse(String(putInit.body));
    expect(putBody).toEqual({
      alert_cooldown_minutes: 45,
      latency_warning_threshold_ms: 1500,
      error_rate_threshold_percent: 3.5,
      availability_target_percent: 99.5,
      risk_alert_threshold: 65,
      enable_auto_diagnostics: false,
      webhook_url: null,
    });
    expect(putBody.profile).toBeUndefined();
    expect(putBody.app).toBeUndefined();

    expect(saved.notifications.alertCooldownMinutes).toBe(45);
    expect(saved.ml.riskThreshold).toBe(0.65);
    expect(saved.notifications.webhookUrl).toBeNull();
  });

  it("propagates backend errors in remote mode without falling back to mock settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Settings DB unavailable" } }, 500),
      ),
    );

    const { services } = await loadModules("false");
    await expect(services.settings.get()).rejects.toMatchObject({
      status: 500,
      message: "Settings DB unavailable",
    });
  });

  it("SettingsPage loads saved values, edits, resets on Discard, and saves to backend", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ id: "u1", name: "Ada Lovelace", email: "ada@example.com", role: "admin" });
      }
      if (url.endsWith("/api/v1/settings") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        return jsonResponse(body);
      }
      if (url.endsWith("/api/v1/settings")) {
        return jsonResponse(fullBackendSettings);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { SettingsPage, qk, services } = await loadModules("false");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const initial = await services.settings.get();
    qc.setQueryData(qk.settings, initial);

    render(
      <QueryClientProvider client={qc}>
        <SettingsPage />
      </QueryClientProvider>,
    );

    expect(screen.queryByText("Stored in memory")).not.toBeInTheDocument();
    const cooldownInput = screen.getByLabelText("Alert cooldown (minutes)") as HTMLInputElement;
    const latencyInput = screen.getByLabelText("Latency warning threshold (ms)") as HTMLInputElement;
    const webhookInput = screen.getByLabelText("Webhook URL") as HTMLInputElement;
    const autoDiagSwitch = screen.getByLabelText("Enable auto-diagnostics");

    expect(cooldownInput.value).toBe("30");
    expect(latencyInput.value).toBe("1500");
    expect(webhookInput.value).toBe("https://hooks.example.com/alerts");
    expect(autoDiagSwitch).toHaveAttribute("aria-checked", "false");

    // Edit & Discard restores saved values
    fireEvent.change(cooldownInput, { target: { value: "60" } });
    expect(cooldownInput.value).toBe("60");
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(cooldownInput.value).toBe("30");

    // Edit & Save persists via PUT /api/v1/settings
    fireEvent.change(cooldownInput, { target: { value: "45" } });
    fireEvent.click(autoDiagSwitch);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(putCall).toBeDefined();
      const sent = JSON.parse(String(putCall?.[1]?.body));
      expect(sent.alert_cooldown_minutes).toBe(45);
      expect(sent.enable_auto_diagnostics).toBe(true);
    });
  });

  it("validateSettings enforces backend field constraints", async () => {
    const { validateSettings, mapSettingsResponse } = await loadModules("false");
    const base = mapSettingsResponse(fullBackendSettings);

    const invalid = validateSettings({
      ...base,
      monitoring: {
        ...base.monitoring,
        latencyWarningThresholdMs: 5,
        errorRateThresholdPercent: 120,
        availabilityTargetPercent: -1,
      },
      notifications: {
        ...base.notifications,
        alertCooldownMinutes: 2000,
        webhookUrl: "ftp://invalid.local",
      },
    });

    expect(invalid.latencyWarningThresholdMs).toBeDefined();
    expect(invalid.errorRateThresholdPercent).toBeDefined();
    expect(invalid.availabilityTargetPercent).toBeDefined();
    expect(invalid.alertCooldownMinutes).toBeDefined();
    expect(invalid.webhookUrl).toBeDefined();
  });

  it("Demo mode continues working with in-memory settings", async () => {
    const { services, isDemo } = await loadModules("true");
    expect(isDemo).toBe(true);

    const demoSettings = await services.settings.get();
    expect(demoSettings.profile.name).toBe("Demo User");

    const updated = await services.settings.save({
      ...demoSettings,
      notifications: { ...demoSettings.notifications, alertCooldownMinutes: 25 },
    });
    expect(updated.notifications.alertCooldownMinutes).toBe(25);
  });
});
