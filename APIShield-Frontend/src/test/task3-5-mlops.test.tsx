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

async function loadModules() {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", "false");
  const servicesMod = await import("@/lib/services");
  const queriesMod = await import("@/lib/queries");
  const predDetailMod = await import("@/routes/_app.predictions.$id");
  const experimentsMod = await import("@/routes/_app.experiments");
  const modelsMod = await import("@/routes/_app.models");
  return { ...servicesMod, ...queriesMod, predDetailMod, experimentsMod, modelsMod };
}

describe("Task 3.5 — MLOps Backend Integrations", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_mlops_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("calls explanation, experiment detail, training run (with CSRF), and fairness endpoints with exact contracts", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("/api/v1/predictions/pred-42/explanation")) {
        return jsonResponse({
          prediction_id: "pred-42",
          api_id: "api-1",
          risk_score: 78,
          provenance: "trained_model",
          requested_method: "lime",
          explanation: {
            method: "heuristic",
            is_fallback: true,
            top_contributing_features: [
              { feature: "latency_p95", observed_value: 840, attribution_score: 0.42, direction: "increases_risk" },
            ],
          },
        });
      }
      if (url.endsWith("/api/v1/ml/experiments/run-99")) {
        return jsonResponse({
          run_id: "run-99",
          experiment_name: "APIShield",
          model_type: "XGBoost",
          params: { max_depth: 5 },
          metrics: { precision: 0.91, recall: 0.89, f1: 0.9, pr_auc: 0.93 },
          is_promoted: true,
          promotion_status: "promoted",
          backend: "mlflow_native",
          status: "FINISHED",
          timestamp: "2026-11-29T10:00:00Z",
          artifact_uri: "mlruns/1/run-99/artifacts",
        });
      }
      if (url.endsWith("/api/v1/ml/training-runs") && init?.method === "POST") {
        return jsonResponse({
          success: true,
          status: "promoted",
          model_version: "5",
          model_type: "XGBoost",
          is_promoted: true,
          reason: "Candidate beat baseline PR-AUC",
        });
      }
      if (url.endsWith("/api/v1/ml/fairness-reports")) {
        return jsonResponse({
          status: "ok",
          is_synthetic_demonstration: true,
          disclaimer: "Synthetic demonstration fairness check",
          evaluated_at: "2026-11-29T10:00:00Z",
          summary: { demographic_parity_difference: 0.02 },
          aif360_metrics: { disparate_impact: 0.97 },
          groups: { tier_a: { selection_rate: 0.2 } },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadModules();

    const exp = await services.predictions.explain("pred-42", "lime");
    expect(exp.requestedMethod).toBe("lime");
    expect(exp.method).toBe("heuristic");
    expect(exp.isFallback).toBe(true);
    expect(exp.features[0]).toEqual({ feature: "latency_p95", value: "840", contribution: 0.42 });

    const run = await services.experiments.get("run-99");
    expect(run.runId).toBe("run-99");
    expect(run.isPromoted).toBe(true);
    expect(run.metrics?.f1).toBe(0.9);

    const train = await services.experiments.triggerTraining({ datasetPath: "data/v2.parquet", apiId: "api-1" });
    expect(train.success).toBe(true);
    expect(train.modelVersion).toBe("5");

    const postCall = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith("/api/v1/ml/training-runs") && i?.method === "POST");
    expect(postCall).toBeDefined();
    expect(new Headers(postCall?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf_mlops_tok");
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({ dataset_path: "data/v2.parquet", api_id: "api-1" });

    const fairness = await services.models.fairness();
    expect(fairness.status).toBe("ok");
    expect(fairness.isSyntheticDemonstration).toBe(true);
    expect(fairness.summary["demographic_parity_difference"]).toBe(0.02);
  });

  it("renders PredictionDetail method selector and switches explanation method", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/v1/predictions/pred-1/explanation?method=lime")) {
        return jsonResponse({
          prediction_id: "pred-1",
          api_id: "api-1",
          risk_score: 75,
          provenance: "trained_model",
          requested_method: "lime",
          explanation: {
            method: "heuristic",
            is_fallback: true,
            top_contributing_features: [
              { feature: "error_rate", observed_value: 0.12, attribution_score: 0.35, direction: "increases_risk" },
            ],
          },
        });
      }
      if (url.includes("/api/v1/predictions/pred-1/explanation?method=shap")) {
        return jsonResponse({
          prediction_id: "pred-1",
          api_id: "api-1",
          risk_score: 75,
          provenance: "trained_model",
          requested_method: "shap",
          explanation: {
            method: "shap",
            is_fallback: false,
            top_contributing_features: [
              { feature: "latency_p95", observed_value: 920, attribution_score: 0.5, direction: "increases_risk" },
            ],
          },
        });
      }
      if (url.endsWith("/api/v1/apis")) {
        return jsonResponse([{ id: "api-1", name: "Payments API", base_url: "https://pay.test", health: "degraded", risk_score: 75 }]);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { qk, predDetailMod } = await loadModules();
    vi.spyOn(predDetailMod.Route, "useParams").mockReturnValue({ id: "pred-1" } as never);
    const PredictionDetail = (predDetailMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData([...qk.predictions, "pred-1"], {
      id: "pred-1",
      apiId: "api-1",
      apiName: "Payments API",
      currentHealth: "degraded",
      probability: 0.75,
      risk: "high",
      horizonMin: 15,
      predictedAt: "2026-11-29T10:00:00Z",
      modelVersion: "v4",
      features: [{ feature: "latency_p95", value: "920", contribution: 0.5 }],
      simulated: false,
    });

    render(
      <QueryClientProvider client={qc}>
        <PredictionDetail />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("SHAP")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "lime" }));
    await waitFor(() => expect(screen.getByText("Fallback")).toBeTruthy());
    expect(screen.getByText("HEURISTIC")).toBeTruthy();
  });

  it("renders ExperimentsPage training trigger, invalidates caches, and opens run detail dialog", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v1/ml/training-runs") && init?.method === "POST") {
        return jsonResponse({
          success: true,
          status: "promoted",
          model_version: "6",
          is_promoted: true,
          reason: "Promoted new candidate",
        });
      }
      if (url.endsWith("/api/v1/ml/experiments/run-1")) {
        return jsonResponse({
          run_id: "run-1",
          experiment_name: "APIShield",
          model_type: "XGBoost",
          params: { lr: 0.05 },
          metrics: { precision: 0.9, recall: 0.85, f1: 0.87, pr_auc: 0.92 },
          is_promoted: true,
          promotion_status: "promoted",
          backend: "mlflow_native",
          status: "FINISHED",
          timestamp: "2026-11-29T10:00:00Z",
          artifact_uri: "mlruns/1/run-1/artifacts",
        });
      }
      if (url.endsWith("/api/v1/ml/experiments")) {
        return jsonResponse([]);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { qk, experimentsMod } = await loadModules();
    const ExperimentsPage = (experimentsMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");
    qc.setQueryData(qk.experiments, [
      {
        id: "run-1",
        runId: "run-1",
        name: "XGBoost Baseline",
        modelType: "XGBoost",
        datasetVersion: "v1",
        params: { lr: 0.05 },
        startedAt: "2026-11-29T10:00:00Z",
        status: "completed",
        isPromoted: true,
        metrics: { precision: 0.9, recall: 0.85, f1: 0.87, prAuc: 0.92 },
        artifacts: [],
      },
    ]);

    render(
      <QueryClientProvider client={qc}>
        <ExperimentsPage />
      </QueryClientProvider>,
    );

    // Open Run Detail Dialog
    fireEvent.click(screen.getByRole("button", { name: "XGBoost Baseline" }));
    await waitFor(() => expect(screen.getByText("Experiment run details")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("mlruns/1/run-1/artifacts")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByText("Experiment run details")).toBeNull());

    // Open Run Training Dialog and submit
    fireEvent.click(screen.getByRole("button", { name: /Run Training/i }));
    await waitFor(() => expect(screen.getByText("Trigger model training")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Start training/i }));

    await waitFor(() => expect(screen.getByText(/Promoted new candidate/i)).toBeTruthy());
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: qk.experiments });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: qk.models });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: qk.modelServing });
  });

  it("renders ModelsPage fairness evaluation panel with synthetic demonstration badge and metrics", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/ml/models/serving")) {
        return jsonResponse({
          model_name: "apishield",
          model_version: "4",
          model_type: "XGBoost",
          provenance: "trained_model",
          is_loaded: true,
          artifact_exists: true,
          expected_features: [],
          health_status: "healthy",
        });
      }
      if (url.endsWith("/api/v1/ml/fairness-reports")) {
        return jsonResponse({
          status: "ok",
          is_synthetic_demonstration: true,
          disclaimer: "Synthetic demonstration only",
          evaluated_at: "2026-11-29T10:00:00Z",
          summary: { demographic_parity_difference: 0.03 },
          aif360_metrics: { disparate_impact: 0.95 },
          groups: { tier_a: { selection_rate: 0.25 } },
        });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { qk, modelsMod } = await loadModules();
    const ModelsPage = (modelsMod.Route as unknown as { options: { component: React.ComponentType } }).options.component;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(qk.models, []);

    render(
      <QueryClientProvider client={qc}>
        <ModelsPage />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("Fairness evaluation")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("Synthetic demonstration")).toBeTruthy());
    expect(screen.getByText("Synthetic demonstration only")).toBeTruthy();
    expect(screen.getByText("0.03")).toBeTruthy();
    expect(screen.getByText("0.95")).toBeTruthy();
  });
});
