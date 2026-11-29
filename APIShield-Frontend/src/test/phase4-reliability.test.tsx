import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadServices() {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", "false");
  return import("@/lib/services");
}

describe("Phase 4 — Integration, Contracts, Risk Thresholds & Reliability", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_phase4_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("handles 400, 401, 403, 404, 422 (array detail & AppException), and 500 with ServiceError", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: "BAD_REQUEST", message: "Invalid query" } }, 400))
      .mockResolvedValueOnce(jsonResponse({ detail: "Session expired" }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: "CSRF token missing" }, 403))
      .mockResolvedValueOnce(jsonResponse({ error: { code: "NOT_FOUND", message: "API not found" } }, 404))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            detail: [
              { loc: ["body", "url"], msg: "URL must start with http:// or https://", type: "value_error" },
            ],
          },
          422,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ detail: "Internal server error" }, 500));

    vi.stubGlobal("fetch", fetchMock);
    const { services, ServiceError, setUnauthorizedHandler } = await loadServices();
    const unauthSpy = vi.fn();
    setUnauthorizedHandler(unauthSpy);

    await expect(services.apis.list()).rejects.toMatchObject({ status: 400, message: "Invalid query", code: "BAD_REQUEST" });
    await expect(services.apis.list()).rejects.toMatchObject({ status: 401, message: "Session expired" });
    expect(unauthSpy).toHaveBeenCalledTimes(1);

    await expect(services.apis.list()).rejects.toMatchObject({ status: 403, message: "CSRF token missing" });
    await expect(services.apis.get("missing")).rejects.toMatchObject({ status: 404, message: "API not found" });
    await expect(
      services.testing.run({
        url: "ftp://bad",
        method: "GET",
        queryParams: [],
        headers: [],
        authType: "none",
        expectedStatus: 200,
        timeoutMs: 5000,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: "url: URL must start with http:// or https://",
    });

    try {
      await services.models.list();
      expect.unreachable("Expected 500 error");
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as InstanceType<typeof ServiceError>).status).toBe(500);
      expect((err as InstanceType<typeof ServiceError>).message).toBe("Internal server error");
    }
  });

  it("sends secret in ad-hoc test payload and omits body on saved-API test", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse({
        id: "t1",
        passed: true,
        outcome: "success",
        statusCode: 200,
        expectedStatus: 200,
        latencyMs: 55,
        headers: [],
        body: "ok",
        validations: [],
        testedAt: "2026-11-29T12:00:00Z",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { services } = await loadServices();

    await services.testing.run({
      url: "https://api.example.com/secure",
      method: "GET",
      queryParams: [],
      headers: [],
      authType: "bearer",
      secret: "tok_123",
      expectedStatus: 200,
      timeoutMs: 5000,
    });

    const adhocCall = fetchMock.mock.calls[0];
    expect(String(adhocCall?.[0])).toContain("/api/v1/apis/adhoc/test");
    const adhocBody = JSON.parse(String(adhocCall?.[1]?.body));
    expect(adhocBody.secret).toBe("tok_123");
    expect(adhocBody.authType).toBe("bearer");

    await services.testing.run(
      {
        url: "https://api.example.com/secure",
        method: "GET",
        queryParams: [],
        headers: [],
        authType: "bearer",
        expectedStatus: 200,
        timeoutMs: 5000,
      },
      "api-99",
    );
    const savedCall = fetchMock.mock.calls[1];
    expect(String(savedCall?.[0])).toContain("/api/v1/apis/api-99/test");
    expect(savedCall?.[1]?.body).toBeUndefined();
  });

  it("converts riskThreshold boundaries 0, 1, 50, 70, 100 without double conversion", async () => {
    const { toFrontendRiskThreshold, toBackendRiskThreshold } = await loadServices();

    const cases: Array<[number, number]> = [
      [0, 0],
      [1, 0.01],
      [50, 0.5],
      [70, 0.7],
      [100, 1],
    ];

    for (const [backendVal, frontendVal] of cases) {
      expect(toFrontendRiskThreshold(backendVal)).toBe(frontendVal);
      expect(toBackendRiskThreshold(frontendVal)).toBe(backendVal);
    }
  });

  it("returns empty arrays in remote mode without mock substitution", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/v1/monitoring/metrics")) {
        return jsonResponse({ points: [] });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { services } = await loadServices();

    expect(await services.apis.list()).toEqual([]);
    expect(await services.predictions.list()).toEqual([]);
    expect(await services.experiments.list()).toEqual([]);
    expect(await services.models.list()).toEqual([]);
    expect(await services.monitoring.metrics("all", "24h")).toEqual([]);
  });

  it("handles auth.me 401 as null without triggering unauthorizedHandler", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ detail: "Not authenticated" }, 401));
    vi.stubGlobal("fetch", fetchMock);
    const { services, setUnauthorizedHandler } = await loadServices();
    const unauthSpy = vi.fn();
    setUnauthorizedHandler(unauthSpy);

    const user = await services.auth.me();
    expect(user).toBeNull();
    expect(unauthSpy).not.toHaveBeenCalled();
  });
});
