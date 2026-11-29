import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiEndpointInput, TestRequest } from "@/lib/types";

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

const sampleBackendApi = {
  id: "api_42",
  name: "Payments API",
  url: "https://payments.example.com/v1/charge",
  method: "POST",
  queryParams: [{ key: "currency", value: "USD" }],
  headers: [{ key: "Accept", value: "application/json" }],
  authType: "bearer",
  hasSecret: true,
  body: '{"amount": 100}',
  expectedStatus: 201,
  validationRule: "$.id exists",
  timeoutMs: 4500,
  intervalSec: 120,
  maxLatencyMs: 650,
  errorRateThreshold: 2.5,
  expectedAvailability: 99.5,
  riskThreshold: 70,
  monitoring: true,
  health: "healthy",
  lastStatusCode: 201,
  lastLatencyMs: 142,
  lastCheckedAt: "2026-11-29T10:00:00Z",
  risk: "low",
  riskScore: 18,
  createdAt: "2026-11-20T08:00:00Z",
};

describe("Phase 1 contracts — API mapping, riskThreshold, and testing requests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_token_abc";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Task A: preserves all configuration fields in apis.list and apis.get", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/apis")) return jsonResponse([sampleBackendApi]);
      if (url.endsWith("/api/v1/apis/api_42")) return jsonResponse(sampleBackendApi);
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");

    const listed = await services.apis.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: "api_42",
      name: "Payments API",
      queryParams: [{ key: "currency", value: "USD" }],
      headers: [{ key: "Accept", value: "application/json" }],
      authType: "bearer",
      hasSecret: true,
      body: '{"amount": 100}',
      expectedStatus: 201,
      validationRule: "$.id exists",
      timeoutMs: 4500,
      intervalSec: 120,
      maxLatencyMs: 650,
      errorRateThreshold: 2.5,
      expectedAvailability: 99.5,
      riskThreshold: 0.7,
      monitoring: true,
    });

    const fetched = await services.apis.get("api_42");
    expect(fetched).toEqual(listed[0]);
  });

  it("Task A: handles optional and nullable fields safely without crashing", async () => {
    const minimalBackendApi = {
      id: "api_min",
      name: "Minimal API",
      url: "https://min.example.com",
      method: "GET",
      authType: "none",
      hasSecret: false,
      body: null,
      validationRule: null,
      lastStatusCode: null,
      lastLatencyMs: null,
      lastCheckedAt: null,
      riskScore: null,
    };
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => jsonResponse(minimalBackendApi)));

    const { services } = await loadServices("false");
    const api = await services.apis.get("api_min");

    expect(api.queryParams).toEqual([]);
    expect(api.headers).toEqual([]);
    expect(api.body).toBeUndefined();
    expect(api.validationRule).toBeUndefined();
    expect(api.maxLatencyMs).toBe(1000);
    expect(api.timeoutMs).toBe(10000);
    expect(api.intervalSec).toBe(60);
    expect(api.riskThreshold).toBe(0.7);
  });

  it("Task B: converts riskThreshold accurately in both directions and handles boundaries", async () => {
    const { toFrontendRiskThreshold, toBackendRiskThreshold } = await loadServices("false");

    expect(toFrontendRiskThreshold(70)).toBe(0.7);
    expect(toFrontendRiskThreshold(50)).toBe(0.5);
    expect(toFrontendRiskThreshold(0)).toBe(0);
    expect(toFrontendRiskThreshold(1)).toBe(0.01);
    expect(toFrontendRiskThreshold(100)).toBe(1);
    expect(toFrontendRiskThreshold(150)).toBe(1);
    expect(toFrontendRiskThreshold(-10)).toBe(0);
    expect(toFrontendRiskThreshold(null)).toBe(0.7);
    expect(toFrontendRiskThreshold(undefined)).toBe(0.7);

    expect(toBackendRiskThreshold(0)).toBe(0);
    expect(toBackendRiskThreshold(0.01)).toBe(1);
    expect(toBackendRiskThreshold(0.5)).toBe(50);
    expect(toBackendRiskThreshold(0.7)).toBe(70);
    expect(toBackendRiskThreshold(1)).toBe(100);
    expect(toBackendRiskThreshold(1.5)).toBe(100);
    expect(toBackendRiskThreshold(-0.2)).toBe(0);
    expect(toBackendRiskThreshold(null)).toBe(70);

    // Round-trip without double conversion across all boundary values
    for (const backendVal of [0, 1, 50, 70, 85, 100]) {
      expect(toBackendRiskThreshold(toFrontendRiskThreshold(backendVal))).toBe(backendVal);
    }
    for (const frontendVal of [0, 0.01, 0.5, 0.65, 0.7, 1]) {
      expect(toFrontendRiskThreshold(toBackendRiskThreshold(frontendVal))).toBe(frontendVal);
    }
  });

  it("Task A & B: converts riskThreshold in apis.create and apis.update requests and responses", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ ...sampleBackendApi, riskThreshold: 85 }));
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    const input: ApiEndpointInput = {
      name: "Payments API",
      url: "https://payments.example.com/v1/charge",
      method: "POST",
      queryParams: [{ key: "currency", value: "USD" }],
      headers: [{ key: "Accept", value: "application/json" }],
      authType: "bearer",
      secret: "top_secret_token",
      body: '{"amount": 100}',
      expectedStatus: 201,
      validationRule: "$.id exists",
      timeoutMs: 4500,
      intervalSec: 120,
      maxLatencyMs: 650,
      errorRateThreshold: 2.5,
      expectedAvailability: 99.5,
      riskThreshold: 0.85,
      monitoring: true,
    };

    const created = await services.apis.create(input);
    const [, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const sentCreate = JSON.parse(String(createInit.body));
    expect(sentCreate.riskThreshold).toBe(85);
    expect(sentCreate.secret).toBe("top_secret_token");
    expect(created.riskThreshold).toBe(0.85);

    const updated = await services.apis.update("api_42", { ...input, authType: "none", secret: "ignored" });
    const [updateUrl, updateInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(updateUrl).toContain("/api/v1/apis/api_42");
    expect(updateInit.method).toBe("PATCH");
    const sentUpdate = JSON.parse(String(updateInit.body));
    expect(sentUpdate.riskThreshold).toBe(85);
    expect(sentUpdate.secret).toBeUndefined();
    expect(updated.riskThreshold).toBe(0.85);
  });

  it("Task C: sends secret in ad-hoc test payload when authType is not none", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse({
        id: "test_1",
        passed: true,
        outcome: "success",
        statusCode: 200,
        expectedStatus: 200,
        latencyMs: 55,
        headers: [],
        body: "{}",
        validations: [],
        testedAt: "2026-11-29T10:00:00Z",
        simulated: false,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    const req: TestRequest = {
      url: "https://api.example.com/health",
      method: "GET",
      queryParams: [{ key: "v", value: "1" }],
      headers: [{ key: "Accept", value: "application/json" }],
      authType: "bearer",
      secret: "my_bearer_token",
      expectedStatus: 200,
      timeoutMs: 5000,
    };

    await services.testing.run(req);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:8000/api/v1/apis/adhoc/test");
    expect(init.method).toBe("POST");
    const payload = JSON.parse(String(init.body));
    expect(payload.secret).toBe("my_bearer_token");
    expect(payload.authType).toBe("bearer");

    // When authType is none, secret must not be sent
    await services.testing.run({ ...req, authType: "none", secret: "should_not_send" });
    const [, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    const payload2 = JSON.parse(String(init2.body));
    expect(payload2.secret).toBeUndefined();
  });

  it("Task D: saved API test sends POST with no request body and includes CSRF/credentials", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse({
        id: "test_saved_1",
        apiId: "api_42",
        passed: true,
        outcome: "success",
        statusCode: 201,
        expectedStatus: 201,
        latencyMs: 90,
        headers: [],
        body: "{}",
        validations: [],
        testedAt: "2026-11-29T10:00:00Z",
        simulated: false,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices("false");
    const req: TestRequest = {
      url: "https://payments.example.com/v1/charge",
      method: "POST",
      queryParams: [],
      headers: [],
      authType: "bearer",
      expectedStatus: 201,
      timeoutMs: 4500,
    };

    const result = await services.testing.run(req, "api_42");
    expect(result.id).toBe("test_saved_1");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:8000/api/v1/apis/api_42/test");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(init.credentials).toBe("include");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-CSRF-Token"]).toBe("csrf_token_abc");
    expect(headers["Content-Type"]).toBeUndefined();
  });
});
