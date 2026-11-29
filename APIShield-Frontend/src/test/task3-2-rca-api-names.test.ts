import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveApiName } from "@/lib/format";
import { resolvePredictionRcaId } from "@/routes/_app.predictions.$id";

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

describe("Task 3.2 — Prediction-to-RCA Navigation & API Name Enrichment", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Task A: resolves RCA route param to apiId in remote mode and handles missing apiId", () => {
    expect(resolvePredictionRcaId("api_42", "pred_1", false)).toBe("api_42");
    expect(resolvePredictionRcaId("", "pred_1", false)).toBeUndefined();
    expect(resolvePredictionRcaId("   ", "pred_1", false)).toBeUndefined();
    expect(resolvePredictionRcaId(null, "pred_1", false)).toBeUndefined();
    expect(resolvePredictionRcaId(undefined, "pred_1", false)).toBeUndefined();
  });

  it("Task A: preserves demo-mode RCA lookup by predictionId", () => {
    const demoRcas = [
      { id: "rca_api_1", predictionId: "pred_1" },
      { id: "rca_api_2", predictionId: "pred_2" },
    ];
    expect(resolvePredictionRcaId("api_1", "pred_1", true, demoRcas)).toBe("rca_api_1");
    expect(resolvePredictionRcaId("api_1", "pred_missing", true, demoRcas)).toBeUndefined();
  });

  it("Task B & C: resolveApiName enriches from API query cache and handles missing/loading APIs", () => {
    const apiNameById = new Map<string, string>([
      ["api_1", "Payments Service"],
      ["api_2", "Orders API"],
    ]);

    // Resolves from cache when backend omits api_name
    expect(resolveApiName(apiNameById, "api_1", "")).toBe("Payments Service");
    expect(resolveApiName(apiNameById, "api_2", undefined)).toBe("Orders API");

    // Preserves explicit apiName if provided
    expect(resolveApiName(apiNameById, "api_1", "Custom Name")).toBe("Custom Name");

    // Handles loading and deleted/missing APIs gracefully without fabricating names
    expect(resolveApiName(new Map(), "api_deleted", "", true)).toBe("Loading API…");
    expect(resolveApiName(apiNameById, "api_deleted", "", false)).toBe("Unknown API");
    expect(resolveApiName(apiNameById, "", "", false)).toBe("Unknown API");
  });

  it("Task B & C: remote predictions and alerts mappers do not fabricate apiName or parse alert titles", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/predictions")) {
        return jsonResponse({
          total: 1,
          items: [
            {
              id: "pred_99",
              api_id: "api_1",
              risk_score: 78,
              risk_level: "high",
              created_at: "2026-11-29T10:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/alerts")) {
        return jsonResponse({
          total: 1,
          items: [
            {
              id: "al_99",
              api_id: "api_2",
              title: "High Latency: Should Not Be Parsed",
              severity: "warning",
              status: "open",
              source: "monitoring",
              fingerprint: "fp_1",
              created_at: "2026-11-29T10:00:00Z",
            },
          ],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");

    const preds = await services.predictions.list();
    expect(preds).toHaveLength(1);
    expect(preds[0]?.apiId).toBe("api_1");
    expect(preds[0]?.apiName).toBe("");

    const alerts = await services.alerts.list();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.apiId).toBe("api_2");
    expect(alerts[0]?.apiName).toBe("");

    // UI resolves both via apis cache
    const cache = new Map([
      ["api_1", "Payments Service"],
      ["api_2", "Orders API"],
    ]);
    expect(resolveApiName(cache, preds[0]?.apiId, preds[0]?.apiName)).toBe("Payments Service");
    expect(resolveApiName(cache, alerts[0]?.apiId, alerts[0]?.apiName)).toBe("Orders API");
  });
});
