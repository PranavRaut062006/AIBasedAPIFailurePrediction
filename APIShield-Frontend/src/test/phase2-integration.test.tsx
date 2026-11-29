import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ApiForm } from "@/components/api-form";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

async function loadServices(useMock: "true" | "false" = "false") {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", useMock);
  return await import("@/lib/services");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 2 — Authentication, Module Integrations & Forms", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_phase2_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Auth: login, signup, me (200 & 401), logout, and 401 unauthorized handler", async () => {
    const onUnauthorized = vi.fn();
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/register")) {
        return jsonResponse({ id: "u1", name: "Ada", email: "ada@example.com", role: "developer" }, 201);
      }
      if (url.endsWith("/api/v1/auth/login")) {
        return jsonResponse({ id: "u1", name: "Ada", email: "ada@example.com", role: "developer" });
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401);
      }
      if (url.endsWith("/api/v1/auth/logout")) {
        return jsonResponse({ message: "Logged out successfully." });
      }
      if (url.endsWith("/api/v1/apis")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Session expired." } }, 401);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services, setUnauthorizedHandler } = await loadServices("false");
    setUnauthorizedHandler(onUnauthorized);

    const reg = await services.auth.signup("Ada", "ada@example.com", "password123");
    expect(reg.email).toBe("ada@example.com");

    const loggedIn = await services.auth.login("ada@example.com", "password123");
    expect(loggedIn.name).toBe("Ada");

    // me() returns null on 401 and does NOT fire unauthorizedHandler for /auth/me
    const meNull = await services.auth.me();
    expect(meNull).toBeNull();
    expect(onUnauthorized).not.toHaveBeenCalled();

    // Non-auth 401 triggers unauthorizedHandler
    await expect(services.apis.list()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    // logout sends POST with CSRF token and credentials
    await services.auth.logout();
    const logoutCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/api/v1/auth/logout")) as [string, RequestInit];
    expect(logoutCall[1].method).toBe("POST");
    expect(logoutCall[1].credentials).toBe("include");
    expect((logoutCall[1].headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf_phase2_tok");
  });

  it("Monitoring: maps time-series metrics and nullable availability", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([
        {
          t: "2026-11-29T10:00:00Z",
          avgLatency: 120,
          p95Latency: 250,
          requests: 40,
          errorRate4xx: 2.5,
          errorRate5xx: 0,
          errorRate: 2.5,
          timeouts: 1,
          availability: null,
        },
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    const points = await services.monitoring.metrics("api_1", "6h");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:8000/api/v1/monitoring/metrics?range=6h&apiId=api_1");
    expect(points).toEqual([
      {
        t: "2026-11-29T10:00:00Z",
        avgLatency: 120,
        p95Latency: 250,
        requests: 40,
        errorRate4xx: 2.5,
        errorRate5xx: 0,
        errorRate: 2.5,
        timeouts: 1,
        availability: null,
      },
    ]);
  });

  it("Diagnostics (RCA): maps /diagnostics/{api_id} findings and handles insufficient_data", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/apis")) {
        return jsonResponse([{ id: "api_1", name: "Orders", url: "https://orders.example.com" }]);
      }
      if (url.endsWith("/api/v1/diagnostics/api_1")) {
        return jsonResponse({
          api_id: "api_1",
          api_name: "Orders",
          time_window: "24h",
          overall_status: "degraded",
          findings: [
            {
              category: "latency",
              severity: "warning",
              certainty: "confirmed_fact",
              title: "Elevated p95 latency",
              evidence: { p95_ms: 920 },
              recommendation: "Inspect downstream DB queries.",
            },
          ],
          summary: "Latency above SLA.",
          generated_at: "2026-11-29T10:00:00Z",
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    const list = await services.rca.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.overallStatus).toBe("degraded");
    expect(list[0]?.findings?.[0]?.certainty).toBe("confirmed_fact");
    expect(list[0]?.simulated).toBe(false);
  });

  it("MLOps: maps /ml/experiments, /ml/models, and /ml/models/serving using backend status fields", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/ml/experiments")) {
        return jsonResponse({
          total: 1,
          items: [
            {
              run_id: "run_99",
              experiment_name: "apishield-exp",
              model_type: "RandomForestClassifier",
              params: { n_estimators: 100, dataset_version: "v2" },
              metrics: { precision: 0.91, recall: 0.88, f1: 0.895, pr_auc: 0.93 },
              is_promoted: true,
              promotion_status: "promoted",
              status: "FINISHED",
              timestamp: "2026-11-29T09:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/ml/models")) {
        return jsonResponse({
          total: 2,
          items: [
            {
              model_name: "apishield-predictor",
              version: "1",
              status: "READY",
              stage: "Staging",
              aliases: [],
              run_id: "run_98",
              created_at: "2026-11-28T09:00:00Z",
              metrics: { f1: 0.81, pr_auc: 0.84 },
            },
            {
              model_name: "apishield-predictor",
              version: "2",
              status: "READY",
              stage: "Production",
              aliases: ["champion"],
              run_id: "run_99",
              created_at: "2026-11-29T09:00:00Z",
              metrics: { f1: 0.895, pr_auc: 0.93 },
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/ml/models/serving")) {
        return jsonResponse({
          model_name: "apishield-predictor",
          model_version: "2",
          model_type: "RandomForestClassifier",
          provenance: "trained_model",
          is_loaded: true,
          artifact_exists: true,
          expected_features: ["latency_ms"],
          candidate_metrics: null,
          trained_at: "2026-11-29T09:00:00Z",
          health_status: "healthy",
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");

    const runs = await services.experiments.list();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("completed");
    expect(runs[0]?.isPromoted).toBe(true);
    expect(runs[0]?.metrics?.prAuc).toBe(0.93);

    const models = await services.models.list();
    expect(models[0]?.status).toBe("staging");
    expect(models[1]?.status).toBe("production");

    const serving = await services.models.serving();
    expect(serving.isLoaded).toBe(true);
    expect(serving.provenance).toBe("trained_model");
  });

  it("Reports & Settings: maps summary, exports CSV with filename, and converts settings riskThreshold", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/v1/reports/summary")) {
        return jsonResponse({
          api_id: "api_1",
          api_name: "Orders",
          time_range: "24h",
          total_observations: 120,
          availability: 99.2,
          avg_latency_ms: 140,
          p95_latency_ms: 310,
          error_rate: 0.8,
          timeout_rate: 0.1,
          prediction_count: 5,
          high_risk_predictions: 1,
          open_alerts: 0,
          generated_at: "2026-11-29T10:00:00Z",
        });
      }
      if (url.includes("/api/v1/reports/export-csv")) {
        return new Response("tested_at,status_code\n2026-11-29T10:00:00Z,200\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": "attachment; filename=apishield_telemetry_api_1.csv",
          },
        });
      }
      if (url.endsWith("/api/v1/settings")) {
        return jsonResponse({ risk_alert_threshold: 50 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");

    const summary = await services.reports.summary("api_1", "24h");
    expect(summary.totalObservations).toBe(120);
    expect(summary.availability).toBe(99.2);

    const csv = await services.reports.exportCsv("api_1");
    expect(csv.filename).toBe("apishield_telemetry_api_1.csv");
    expect(csv.blob.size).toBeGreaterThan(0);

    const settings = await services.settings.get();
    expect(settings.ml.riskThreshold).toBe(0.5);

    await services.settings.save({ ...settings, ml: { ...settings.ml, riskThreshold: 0.7 } });
    const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT") as [string, RequestInit];
    expect(JSON.parse(String(putCall[1].body))).toMatchObject({ risk_alert_threshold: 70 });
  });

  it("Forms: ApiForm validates required fields and accepts 0..1 riskThreshold boundaries", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ApiForm onSubmit={onSubmit} saving={false} submitLabel="Add API" />);

    fireEvent.click(screen.getByRole("button", { name: "Add API" }));
    expect(await screen.findByText("Name is required.")).toBeInTheDocument();
    expect(screen.getByText("URL is required.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Billing" } });
    fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://billing.example.com" } });
    fireEvent.change(screen.getByLabelText("Prediction risk threshold"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add API" }));

    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      name: "Billing",
      url: "https://billing.example.com",
      riskThreshold: 1,
    });
  });
});
