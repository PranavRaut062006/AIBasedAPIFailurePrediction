import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadServices(useMock: "true" | "false") {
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

describe("services remote vs demo mode (no silent mock fallbacks)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Scenario 1: returns empty arrays when backend returns []", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    const { services, isDemo } = await loadServices("false");
    expect(isDemo).toBe(false);

    await expect(services.apis.list()).resolves.toEqual([]);
    await expect(services.predictions.list()).resolves.toEqual([]);
    await expect(services.alerts.list()).resolves.toEqual([]);
  });

  it("Scenario 2: propagates HTTP 500 errors without falling back to mock data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Database down" } }, 500),
      ),
    );

    const { services, ServiceError } = await loadServices("false");

    await expect(services.apis.list()).rejects.toMatchObject({
      name: ServiceError.name,
      status: 500,
      message: "Database down",
    });
    await expect(services.predictions.list()).rejects.toMatchObject({ status: 500 });
    await expect(services.alerts.list()).rejects.toMatchObject({ status: 500 });
    await expect(services.settings.get()).rejects.toMatchObject({ status: 500 });
  });

  it("Scenario 3: propagates HTTP 401 errors distinctly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401),
      ),
    );

    const { services } = await loadServices("false");

    await expect(services.apis.get("api_1")).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      message: "Authentication required.",
    });
  });

  it("Scenario 4: propagates network failures instead of returning mock data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const { services } = await loadServices("false");

    await expect(services.apis.list()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    await expect(services.settings.save({} as never)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });

  it("Scenario 5: maps valid backend records without fabricating features", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith("/api/v1/apis")) {
          return jsonResponse([
            { id: "real_1", name: "Orders API", url: "https://orders.example.com", method: "GET" },
          ]);
        }
        if (url.endsWith("/api/v1/predictions/pred_1")) {
          return jsonResponse({
            id: "pred_1",
            api_id: "real_1",
            risk_score: 42,
            risk_level: "medium",
            explanation: {},
          });
        }
        return jsonResponse({});
      }),
    );

    const { services } = await loadServices("false");

    const apis = await services.apis.list();
    expect(apis).toHaveLength(1);
    expect(apis[0]?.id).toBe("real_1");

    const pred = await services.predictions.get("pred_1");
    expect(pred.features).toEqual([]);
  });

  it("Scenario 6: preserves explicit demo mode when VITE_USE_MOCK_DATA=true", async () => {
    const { services, isDemo } = await loadServices("true");
    expect(isDemo).toBe(true);

    const apis = await services.apis.list();
    expect(apis.length).toBeGreaterThan(0);
  });

  it("Scenario 7: unintegrated modules fail explicitly in remote mode instead of inheriting mock", async () => {
    const { services } = await loadServices("false");

    await expect(services.monitoring.metrics("all", "24h")).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
    await expect(services.rca.list()).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
    await expect(services.activity.list()).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
    await expect(services.experiments.list()).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
    await expect(services.models.list()).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
    await expect(services.reports.history()).rejects.toMatchObject({ code: "NOT_INTEGRATED" });
  });

  it("Scenario 8: preserves credentials include and X-CSRF-Token on mutating requests", async () => {
    document.cookie = "apishield_csrf=csrf_test_123";
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ id: "a1", status: "acknowledged" }));
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    await services.alerts.setStatus("a1", "acknowledged");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf_test_123");
  });
});
