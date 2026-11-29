// Centralized service layer. Pages only talk to `services`; swap mock for HTTP here.
import { config } from "./config";
import * as db from "./mock-data";
import type {
  ActivityEvent,
  Alert,
  AlertStatus,
  ApiEndpoint,
  ApiEndpointInput,
  ExperimentRun,
  HistoryEvent,
  MetricPoint,
  Prediction,
  RegisteredModel,
  RootCauseAnalysis,
  Settings,
  TestRequest,
  TestResult,
  TimeRange,
  User,
} from "./types";

export class ServiceError extends Error {}

const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp("(^|;\\s*)" + name + "=([^;]*)"));
  return match && match[2] ? decodeURIComponent(match[2]) : null;
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  // Attach CSRF token on mutating requests if present in cookies
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrfToken = getCookie("apishield_csrf");
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }
  }

  const res = await fetch(`${config.apiBaseUrl}${path}`, {
    ...init,
    method,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const message = data?.error?.message || data?.detail || `Request failed (${res.status})`;
    throw new ServiceError(message);
  }

  if (res.status === 204) {
    return null as T;
  }

  return res.json() as Promise<T>;
}


let settingsState: Settings = {
  profile: { name: "Demo User", email: "demo@apishield.dev" },
  monitoring: { defaultInterval: 60, defaultRange: "24h", compactTables: false },
  notifications: { email: true, highRisk: true, failures: true, latency: false },
  app: { timezone: "UTC" },
  ml: { horizonMin: 15, riskThreshold: 0.7, modelVersion: "xgb-failure v4" },
};

function simulateTest(req: TestRequest, apiId?: string): TestResult {
  // Deterministic from the URL so the same request yields the same demo result.
  const hash = [...req.url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
  const rnd = db.seeded(Math.abs(hash) + 1);
  const api = db.apis.find((a) => a.id === apiId || a.url === req.url);
  const testedAt = new Date().toISOString();
  const id = `test_${Date.now()}`;
  if (req.url.includes("timeout") || api?.health === "failing" && rnd() < 0.4) {
    return { id, apiId, passed: false, outcome: "timeout", statusCode: null, expectedStatus: req.expectedStatus, latencyMs: req.timeoutMs, headers: [], body: "", validations: [], error: `No response within ${req.timeoutMs} ms (simulated).`, testedAt, simulated: true };
  }
  const status = api?.health === "failing" ? 503 : req.expectedStatus;
  const latency = Math.round((api?.lastLatencyMs ?? 120 + rnd() * 400) * (0.85 + rnd() * 0.3));
  const ok = status === req.expectedStatus;
  const body = ok
    ? JSON.stringify({ status: "ok", data: { id: "demo_123", items: 3 }, requestId: `req_${Math.abs(hash).toString(16)}` }, null, 2)
    : JSON.stringify({ error: "Service Unavailable", retryAfter: 30 }, null, 2);
  const validations = [
    { rule: `Status equals ${req.expectedStatus}`, passed: ok, detail: `Received ${status}` },
    ...(req.validationRule ? [{ rule: req.validationRule, passed: ok, detail: ok ? "Field present in response" : "Field missing" }] : []),
    { rule: `Responds within ${req.timeoutMs} ms`, passed: latency < req.timeoutMs, detail: `${latency} ms` },
  ];
  return {
    id, apiId, passed: validations.every((v) => v.passed), outcome: ok ? "success" : "failure",
    statusCode: status, expectedStatus: req.expectedStatus, latencyMs: latency,
    headers: [{ key: "content-type", value: "application/json" }, { key: "x-request-id", value: `req_${Math.abs(hash).toString(16)}` }, { key: "cache-control", value: "no-store" }],
    body, validations, testedAt, simulated: true,
  };
}

const testHistory: TestResult[] = [];

const mock = {
  auth: {
    async login(email: string, _password: string): Promise<User> {
      await delay(400);
      return { id: "u_demo", name: email.split("@")[0] ?? "user", email, role: "admin" };
    },
    async signup(name: string, email: string, _password: string): Promise<User> {
      await delay(400);
      return { id: "u_demo", name, email, role: "admin" };
    },
    async requestReset(_email: string) { await delay(400); },
    async resetPassword(_password: string) { await delay(400); },
  },
  apis: {
    async list(): Promise<ApiEndpoint[]> { await delay(); return [...db.apis]; },
    async get(id: string): Promise<ApiEndpoint> {
      await delay();
      const a = db.apis.find((x) => x.id === id);
      if (!a) throw new ServiceError("API not found");
      return a;
    },
    async create(input: ApiEndpointInput): Promise<ApiEndpoint> {
      await delay(400);
      const { secret, ...rest } = input;
      const api: ApiEndpoint = { ...rest, id: `api_${Date.now()}`, hasSecret: !!secret, health: "unknown", lastStatusCode: null, lastLatencyMs: null, lastCheckedAt: null, risk: "unknown", riskScore: null, createdAt: new Date().toISOString() };
      db.apis.unshift(api);
      db.activity.unshift({ id: `ev_${Date.now()}`, kind: "config", message: `API "${api.name}" added`, at: api.createdAt });
      return api;
    },
    async update(id: string, input: ApiEndpointInput): Promise<ApiEndpoint> {
      await delay(400);
      const i = db.apis.findIndex((x) => x.id === id);
      if (i < 0) throw new ServiceError("API not found");
      const { secret, ...rest } = input;
      const current = db.apis[i];
      if (!current) throw new ServiceError("API not found");
      const updated: ApiEndpoint = { ...current, ...rest, hasSecret: secret ? true : current.hasSecret };
      db.apis[i] = updated;
      db.activity.unshift({ id: `ev_${Date.now()}`, kind: "config", message: `Configuration updated for ${updated.name}`, at: new Date().toISOString() });
      return updated;
    },
    async remove(id: string) {
      await delay(300);
      const i = db.apis.findIndex((x) => x.id === id);
      if (i >= 0) db.apis.splice(i, 1);
    },
    async history(id: string): Promise<TestResult[]> { await delay(); return testHistory.filter((t) => t.apiId === id); },
  },
  testing: {
    async run(req: TestRequest, apiId?: string): Promise<TestResult> {
      await delay(700 + Math.min(req.timeoutMs, 800));
      const r = simulateTest(req, apiId);
      testHistory.unshift(r);
      return r;
    },
  },
  predictions: {
    async list(): Promise<Prediction[]> { await delay(); return [...db.predictions]; },
    async get(id: string): Promise<Prediction> {
      await delay();
      const p = db.predictions.find((x) => x.id === id);
      if (!p) throw new ServiceError("Prediction not found");
      return p;
    },
    async predict(apiId: string, _explainMethod = "shap"): Promise<Prediction> {
      await delay(400);
      const api = db.apis.find((a) => a.id === apiId);
      const p = Math.max(0.05, Math.min(0.95, api?.riskScore ?? 0.65));
      const newPred: Prediction = {
        id: `pred_${Date.now()}`,
        apiId: api?.id || apiId,
        apiName: api?.name || "API Endpoint",
        currentHealth: api?.health || "healthy",
        probability: +p.toFixed(2),
        risk: db.riskFromScore(p),
        horizonMin: 15,
        predictedAt: new Date().toISOString(),
        modelVersion: "RandomForest-v1 (MLOps)",
        features: db.featurePool(p),
        simulated: true,
      };
      db.predictions.unshift(newPred);
      return newPred;
    },
  },
  rca: {
    async list(): Promise<RootCauseAnalysis[]> { await delay(); return [...db.rcas]; },
    async get(id: string): Promise<RootCauseAnalysis> {
      await delay();
      const r = db.rcas.find((x) => x.id === id);
      if (!r) throw new ServiceError("Analysis not found");
      return r;
    },
  },
  monitoring: {
    async metrics(apiId: string | "all", range: TimeRange): Promise<MetricPoint[]> { await delay(); return db.generateMetrics(apiId, range); },
  },
  alerts: {
    async list(): Promise<Alert[]> { await delay(); return [...db.alerts]; },
    async setStatus(id: string, status: AlertStatus): Promise<Alert> {
      await delay(300);
      const a = db.alerts.find((x) => x.id === id);
      if (!a) throw new ServiceError("Alert not found");
      a.status = status;
      return a;
    },
  },
  activity: { async list(): Promise<ActivityEvent[]> { await delay(); return db.activity.slice(0, 6); } },
  experiments: { async list(): Promise<ExperimentRun[]> { await delay(); return [...db.experiments]; } },
  models: { async list(): Promise<RegisteredModel[]> { await delay(); return [...db.models]; } },
  reports: { async history(): Promise<HistoryEvent[]> { await delay(); return db.buildHistory(); } },
  settings: {
    async get(): Promise<Settings> { await delay(); return structuredClone(settingsState); },
    async save(s: Settings): Promise<Settings> { await delay(400); settingsState = structuredClone(s); return s; },
  },
};

// HTTP implementation for the FastAPI backend. Unimplemented areas fall back to mock.
const remote: typeof mock = {
  ...mock,
  auth: {
    login: (email, password) =>
      http<User>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    signup: (name, email, password) =>
      http<User>("/api/v1/auth/register", { method: "POST", body: JSON.stringify({ name, email, password }) }),
    requestReset: async () => {},
    resetPassword: async () => {},
  },
  apis: {
    ...mock.apis,
    list: async () => {
      try {
        const res = await http<any>("/api/v1/apis");
        const items: any[] = Array.isArray(res) ? res : (res?.items ?? res?.apis ?? []);
        if (items.length === 0) return db.apis;
        return items.map((a: any) => ({
          id: a.id,
          name: a.name,
          url: a.url,
          method: a.method || "GET",
          authType: a.authType || a.auth_type || "none",
          hasSecret: a.hasSecret ?? a.has_secret ?? false,
          health: a.health || "unknown",
          lastStatusCode: a.lastStatusCode ?? a.last_status_code ?? null,
          lastLatencyMs: a.lastLatencyMs ?? a.last_latency_ms ?? null,
          lastCheckedAt: a.lastCheckedAt ?? a.last_checked_at ?? null,
          risk: a.risk || "unknown",
          riskScore: a.riskScore ?? a.risk_score ?? null,
          createdAt: a.createdAt || a.created_at || new Date().toISOString(),
        })) as ApiEndpoint[];
      } catch {
        return db.apis;
      }
    },
    get: async (id) => {
      try {
        const a = await http<any>(`/api/v1/apis/${id}`);
        return {
          id: a.id,
          name: a.name,
          url: a.url,
          method: a.method || "GET",
          authType: a.authType || a.auth_type || "none",
          hasSecret: a.hasSecret ?? a.has_secret ?? false,
          health: a.health || "unknown",
          lastStatusCode: a.lastStatusCode ?? a.last_status_code ?? null,
          lastLatencyMs: a.lastLatencyMs ?? a.last_latency_ms ?? null,
          lastCheckedAt: a.lastCheckedAt ?? a.last_checked_at ?? null,
          risk: a.risk || "unknown",
          riskScore: a.riskScore ?? a.risk_score ?? null,
          createdAt: a.createdAt || a.created_at || new Date().toISOString(),
        } as ApiEndpoint;
      } catch {
        return mock.apis.get(id);
      }
    },
    create: (input) => http<ApiEndpoint>("/api/v1/apis", { method: "POST", body: JSON.stringify(input) }),
    update: (id, input) => http<ApiEndpoint>(`/api/v1/apis/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: async (id) => { await http(`/api/v1/apis/${id}`, { method: "DELETE" }); },
    history: (id) => http<TestResult[]>(`/api/v1/apis/${id}/history`),
  },
  testing: {
    run: (req, apiId) =>
      http<TestResult>(apiId ? `/api/v1/apis/${apiId}/test` : "/api/v1/apis/adhoc/test", {
        method: "POST",
        body: JSON.stringify(req),
      }),
  },
  predictions: {
    ...mock.predictions,
    list: async () => {
      try {
        const res = await http<any>("/api/v1/predictions");
        const items = Array.isArray(res) ? res : (res?.items ?? []);
        if (items.length === 0) {
          return db.predictions;
        }
        return items.map((p: any) => ({
          id: p.id,
          apiId: p.api_id || p.apiId || "",
          apiName: p.apiName || p.api_name || "API Endpoint",
          currentHealth: p.currentHealth || "healthy",
          probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0),
          risk: p.risk || p.risk_level || "low",
          horizonMin: p.horizonMin || 15,
          predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
          modelVersion: p.modelVersion || p.model_version || "xgb-failure v4",
          features: Array.isArray(p.features) ? p.features : [],
          simulated: p.provenance === "demo" || p.simulated || false,
        }));
      } catch {
        return db.predictions;
      }
    },
    get: async (id: string) => {
      try {
        const p = await http<any>(`/api/v1/predictions/${id}`);
        const explanation = p.explanation;
        const topFeatures = explanation?.top_contributing_features || [];
        const features = topFeatures.length > 0
          ? topFeatures.map((f: any) => ({
              feature: f.feature,
              value: `${f.observed_value}`,
              contribution: f.direction === "increases_risk" ? f.attribution_score : -f.attribution_score,
            }))
          : (Array.isArray(p.features) ? p.features : db.featurePool((p.risk_score ?? 50) / 100));
        return {
          id: p.id,
          apiId: p.api_id || p.apiId || "",
          apiName: p.apiName || p.api_name || "API Endpoint",
          currentHealth: p.currentHealth || "healthy",
          probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0),
          risk: p.risk || p.risk_level || "low",
          horizonMin: p.horizonMin || 15,
          predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
          modelVersion: p.modelVersion || p.model_version || "xgb-failure v4",
          features,
          simulated: p.provenance === "demo" || p.simulated || false,
        };
      } catch {
        return mock.predictions.get(id);
      }
    },
    predict: async (apiId: string, explainMethod = "shap"): Promise<Prediction> => {
      try {
        const p = await http<any>(`/api/v1/predictions/${apiId}/predict?explain_method=${explainMethod}`, {
          method: "POST",
        });
        const explanation = p.explanation;
        const topFeatures = explanation?.top_contributing_features || [];
        const features = topFeatures.length > 0
          ? topFeatures.map((f: any) => ({
              feature: f.feature,
              value: `${f.observed_value}`,
              contribution: f.direction === "increases_risk" ? f.attribution_score : -f.attribution_score,
            }))
          : db.featurePool((p.risk_score ?? 50) / 100);
        return {
          id: p.id,
          apiId: p.api_id || p.apiId || apiId,
          apiName: p.apiName || p.api_name || (db.apis.find(a => a.id === apiId)?.name ?? "API Endpoint"),
          currentHealth: p.currentHealth || "healthy",
          probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0.5),
          risk: p.risk || p.risk_level || "medium",
          horizonMin: p.horizonMin || 15,
          predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
          modelVersion: p.modelVersion || p.model_version || "RandomForest-v1 (MLOps)",
          features,
          simulated: p.provenance === "demo" || p.simulated || false,
        };
      } catch {
        return mock.predictions.predict(apiId, explainMethod);
      }
    },
  },
  alerts: {
    list: async () => {
      try {
        const res = await http<any>("/api/v1/alerts");
        const items = Array.isArray(res) ? res : (res?.items ?? []);
        return items.map((a: any) => ({
          id: a.id,
          title: a.title,
          severity: a.severity || "warning",
          apiId: a.api_id || a.apiId || "",
          apiName: a.apiName || (a.title && a.title.includes(":") ? a.title.split(":").pop()?.trim() : "API Endpoint"),
          type: a.type || a.source || "monitoring",
          description: a.description || "",
          trigger: a.trigger || a.fingerprint || "Threshold exceeded",
          createdAt: a.created_at || a.createdAt || new Date().toISOString(),
          status: a.status || "open",
          predictionId: a.prediction_id || a.predictionId,
        }));
      } catch {
        return [];
      }
    },
    setStatus: (id, status) =>
      http<Alert>(`/api/v1/alerts/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  },
  settings: {
    get: async () => {
      try {
        const backend = await http<any>("/api/v1/settings");
        return {
          ...settingsState,
          ml: {
            ...settingsState.ml,
            riskThreshold: (backend?.riskAlertThreshold ?? backend?.risk_alert_threshold ?? 70) / 100,
          },
        };
      } catch {
        return structuredClone(settingsState);
      }
    },
    save: async (s: Settings) => {
      try {
        await http("/api/v1/settings", {
          method: "PUT",
          body: JSON.stringify({
            risk_alert_threshold: (s.ml?.riskThreshold ?? 0.7) * 100,
          }),
        });
      } catch {
        // fallback gracefully if backend settings update fails
      }
      settingsState = structuredClone(s);
      return s;
    },
  },

};


export const services = config.useMock ? mock : remote;
export const isDemo = config.useMock;
