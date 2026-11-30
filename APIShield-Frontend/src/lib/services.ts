// Centralized service layer. Pages only talk to `services`; swap mock for HTTP here.
import { config } from "./config";
import * as db from "./mock-data";
import type {
  ActivityEvent,
  Alert,
  AlertStatus,
  ApiEndpoint,
  ApiEndpointInput,
  DeploymentStatus,
  ExperimentRun,
  ExplanationMethod,
  FairnessReport,
  FeatureContribution,
  HistoryEvent,
  MetricPoint,
  MonitoringReportSummary,
  Prediction,
  PredictionExplanationResult,
  RegisteredModel,
  RootCauseAnalysis,
  RunStatus,
  ServingModelStatus,
  Settings,
  TestRequest,
  TestResult,
  TimeRange,
  TrainingRunRequest,
  TrainingRunResult,
  User,
} from "./types";

export class ServiceError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "ServiceError";
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
  }
}

const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp("(^|;\\s*)" + name + "=([^;]*)"));
  return match && match[2] ? decodeURIComponent(match[2]) : null;
}

function extractErrorMessage(data: any, fallback: string): string {
  if (typeof data?.error?.message === "string" && data.error.message.trim()) {
    return data.error.message;
  }
  if (typeof data?.detail === "string" && data.detail.trim()) {
    return data.detail;
  }
  if (Array.isArray(data?.detail) && data.detail.length > 0) {
    const formatted = data.detail
      .map((item: any) => {
        if (typeof item === "string") return item;
        const msg = typeof item?.msg === "string" ? item.msg : JSON.stringify(item);
        const loc = Array.isArray(item?.loc) ? item.loc.filter((p: unknown) => p !== "body").join(".") : "";
        return loc ? `${loc}: ${msg}` : msg;
      })
      .filter(Boolean)
      .join("; ");
    if (formatted) return formatted;
  }
  return fallback;
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  // Attach CSRF token on mutating requests if present in cookies
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrfToken = getCookie("apishield_csrf");
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }
  }

  let res: Response;
  try {
    res = await fetch(`${config.apiBaseUrl}${path}`, {
      ...init,
      method,
      headers,
      credentials: "include",
    });
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? `Network error: ${err.message}`
        : "Unable to connect to the backend server.";
    throw new ServiceError(message, undefined, "NETWORK_ERROR");
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const message = extractErrorMessage(data, `Request failed (${res.status})`);
    const code = typeof data?.error?.code === "string" ? data.error.code : undefined;
    if (res.status === 401 && !path.startsWith("/api/v1/auth/")) {
      unauthorizedHandler?.();
    }
    throw new ServiceError(message, res.status, code);
  }

  if (res.status === 204) {
    return null as T;
  }

  return res.json() as Promise<T>;
}


let settingsState: Settings = {
  profile: { name: "Demo User", email: "demo@apishield.dev" },
  monitoring: {
    defaultInterval: 60,
    defaultRange: "24h",
    compactTables: false,
    latencyWarningThresholdMs: 1000,
    errorRateThresholdPercent: 5,
    availabilityTargetPercent: 99,
  },
  notifications: {
    email: true,
    highRisk: true,
    failures: true,
    latency: false,
    alertCooldownMinutes: 15,
    webhookUrl: null,
  },
  app: { timezone: "UTC" },
  ml: {
    horizonMin: 15,
    riskThreshold: 0.7,
    modelVersion: "xgb-failure v4",
    enableAutoDiagnostics: true,
  },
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

let demoSessionUser: User | null = {
  id: "u_demo",
  name: "Demo User",
  email: "demo@apishield.dev",
  role: "admin",
};

const mock = {
  auth: {
    async login(email: string, _password: string): Promise<User> {
      await delay(400);
      demoSessionUser = { id: "u_demo", name: email.split("@")[0] ?? "user", email, role: "admin" };
      return demoSessionUser;
    },
    async signup(name: string, email: string, _password: string): Promise<User> {
      await delay(400);
      return { id: "u_demo", name, email, role: "admin" };
    },
    async me(): Promise<User | null> {
      await delay(100);
      return demoSessionUser;
    },
    async logout(): Promise<void> {
      await delay(150);
      demoSessionUser = null;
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
    async explain(id: string, method: ExplanationMethod = "shap"): Promise<PredictionExplanationResult> {
      await delay();
      const p = db.predictions.find((x) => x.id === id);
      if (!p) throw new ServiceError("Prediction not found");
      const baseFeatures = p.features.length > 0 ? p.features : db.featurePool(p.probability);
      const scale = method === "lime" ? 0.92 : method === "heuristic" ? 0.85 : 1;
      return {
        predictionId: p.id,
        apiId: p.apiId,
        riskScore: Math.round(p.probability * 100),
        provenance: "demo",
        requestedMethod: method,
        method,
        isFallback: method !== "shap",
        features: baseFeatures.map((f) => ({
          ...f,
          contribution: +(f.contribution * scale).toFixed(3),
        })),
      };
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
  experiments: {
    async list(): Promise<ExperimentRun[]> { await delay(); return [...db.experiments]; },
    async get(runId: string): Promise<ExperimentRun> {
      await delay();
      const found = db.experiments.find((e) => e.runId === runId || e.id === runId);
      if (!found) throw new ServiceError("Experiment run not found");
      return found;
    },
    async triggerTraining(req?: TrainingRunRequest): Promise<TrainingRunResult> {
      await delay(400);
      return {
        success: true,
        status: "promoted",
        modelVersion: "v5-demo",
        modelType: "XGBoost",
        isPromoted: true,
        candidateMetrics: { f1: 0.91, pr_auc: 0.94, precision: 0.9, recall: 0.92 },
        baselineMetrics: { f1: 0.88, pr_auc: 0.91 },
        reason: req?.apiId ? `Trained on API ${req.apiId} (demo)` : "Candidate outperformed baseline (demo)",
      };
    },
  },
  models: {
    async list(): Promise<RegisteredModel[]> { await delay(); return [...db.models]; },
    async serving(): Promise<ServingModelStatus> {
      await delay();
      return {
        modelName: "apishield-failure-predictor",
        modelVersion: "v4",
        modelType: "XGBoost",
        provenance: "demo",
        isLoaded: true,
        artifactExists: true,
        expectedFeatures: [],
        candidateMetrics: null,
        trainedAt: null,
        healthStatus: "healthy",
      };
    },
    async fairness(): Promise<FairnessReport> {
      await delay();
      return {
        status: "ok",
        isSyntheticDemonstration: true,
        libraries: { fairlearn: "demo", aif360: "demo" },
        disclaimer: "Synthetic demonstration fairness evaluation across simulated endpoint tiers.",
        evaluatedAt: new Date().toISOString(),
        summary: { demographic_parity_difference: 0.03, equalized_odds_difference: 0.04 },
        aif360Metrics: { disparate_impact: 0.96, statistical_parity_difference: -0.02 },
        groups: {
          "tier_a": { selection_rate: 0.24, accuracy: 0.93 },
          "tier_b": { selection_rate: 0.21, accuracy: 0.91 },
        },
      };
    },
  },
  reports: {
    async history(): Promise<HistoryEvent[]> { await delay(); return db.buildHistory(); },
    async summary(apiId: string, range: TimeRange): Promise<MonitoringReportSummary> {
      await delay();
      const api = db.apis.find((a) => a.id === apiId);
      return {
        apiId,
        apiName: api?.name ?? "API Endpoint",
        timeRange: range,
        totalObservations: 100,
        availability: 99.5,
        avgLatencyMs: api?.lastLatencyMs ?? 150,
        p95LatencyMs: 320,
        errorRate: 0.5,
        timeoutRate: 0,
        predictionCount: 1,
        highRiskPredictions: 0,
        openAlerts: 0,
        generatedAt: new Date().toISOString(),
      };
    },
    async exportCsv(apiId: string): Promise<{ blob: Blob; filename: string }> {
      await delay(200);
      return {
        blob: new Blob(["tested_at,status_code,latency_ms\n"], { type: "text/csv" }),
        filename: `apishield_telemetry_${apiId}.csv`,
      };
    },
  },
  settings: {
    async get(): Promise<Settings> { await delay(); return structuredClone(settingsState); },
    async save(s: Settings): Promise<Settings> { await delay(400); settingsState = structuredClone(s); return s; },
  },
};

export function toFrontendRiskThreshold(backendValue: number | null | undefined): number {
  if (typeof backendValue !== "number" || !Number.isFinite(backendValue)) {
    return 0.7;
  }
  const clamped = Math.min(100, Math.max(0, backendValue));
  return Math.round((clamped / 100) * 10000) / 10000;
}

export function toBackendRiskThreshold(frontendValue: number | null | undefined): number {
  if (typeof frontendValue !== "number" || !Number.isFinite(frontendValue)) {
    return 70;
  }
  const clamped = Math.min(1, Math.max(0, frontendValue));
  return Math.round(clamped * 10000) / 100;
}

function mapKeyValueList(raw: unknown): ApiEndpoint["queryParams"] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is { key?: unknown; value?: unknown } => typeof item === "object" && item !== null)
    .map((item) => ({
      key: typeof item.key === "string" ? item.key : String(item.key ?? ""),
      value: typeof item.value === "string" ? item.value : String(item.value ?? ""),
    }));
}

function toFrontendRiskScore(backendValue: unknown): number | null {
  if (typeof backendValue !== "number" || !Number.isFinite(backendValue)) {
    return null;
  }
  const clamped = Math.min(100, Math.max(0, backendValue));
  return Math.round((clamped / 100) * 10000) / 10000;
}

export function mapApiResponse(a: any): ApiEndpoint {
  const rawThreshold = a.riskThreshold ?? a.risk_threshold;
  return {
    id: String(a.id),
    name: String(a.name ?? ""),
    url: String(a.url ?? ""),
    method: a.method || "GET",
    queryParams: mapKeyValueList(a.queryParams ?? a.query_params),
    headers: mapKeyValueList(a.headers),
    authType: a.authType || a.auth_type || "none",
    hasSecret: Boolean(a.hasSecret ?? a.has_secret ?? false),
    body: a.body ?? undefined,
    expectedStatus: a.expectedStatus ?? a.expected_status ?? 200,
    validationRule: a.validationRule ?? a.validation_rule ?? undefined,
    timeoutMs: a.timeoutMs ?? a.timeout_ms ?? 10000,
    intervalSec: a.intervalSec ?? a.interval_sec ?? 60,
    maxLatencyMs: a.maxLatencyMs ?? a.max_latency_ms ?? 1000,
    errorRateThreshold: a.errorRateThreshold ?? a.error_rate_threshold ?? 5,
    expectedAvailability: a.expectedAvailability ?? a.expected_availability ?? 99,
    riskThreshold: toFrontendRiskThreshold(rawThreshold),
    monitoring: Boolean(a.monitoring ?? false),
    health: a.health || "unknown",
    lastStatusCode: a.lastStatusCode ?? a.last_status_code ?? null,
    lastLatencyMs: a.lastLatencyMs ?? a.last_latency_ms ?? null,
    lastCheckedAt: a.lastCheckedAt ?? a.last_checked_at ?? null,
    risk: a.risk || "unknown",
    riskScore: toFrontendRiskScore(a.riskScore ?? a.risk_score),
    createdAt: a.createdAt || a.created_at || new Date().toISOString(),
  };
}

export function mapApiRequest(input: ApiEndpointInput): Record<string, unknown> {
  return {
    name: input.name,
    url: input.url,
    method: input.method,
    queryParams: input.queryParams,
    headers: input.headers,
    authType: input.authType,
    ...(input.authType !== "none" && input.secret?.trim() ? { secret: input.secret.trim() } : {}),
    ...(input.body !== undefined ? { body: input.body } : {}),
    expectedStatus: input.expectedStatus,
    ...(input.validationRule !== undefined ? { validationRule: input.validationRule } : {}),
    timeoutMs: input.timeoutMs,
    intervalSec: input.intervalSec,
    maxLatencyMs: input.maxLatencyMs,
    errorRateThreshold: input.errorRateThreshold,
    expectedAvailability: input.expectedAvailability,
    riskThreshold: toBackendRiskThreshold(input.riskThreshold),
    monitoring: input.monitoring,
  };
}

export function buildAdhocTestPayload(req: TestRequest): Record<string, unknown> {
  return {
    url: req.url,
    method: req.method,
    queryParams: req.queryParams,
    headers: req.headers,
    authType: req.authType,
    ...(req.authType !== "none" && req.secret?.trim() ? { secret: req.secret.trim() } : {}),
    ...(req.body !== undefined ? { body: req.body } : {}),
    expectedStatus: req.expectedStatus,
    ...(req.validationRule !== undefined ? { validationRule: req.validationRule } : {}),
    timeoutMs: req.timeoutMs,
  };
}

function notIntegrated(feature: string): never {
  throw new ServiceError(
    `${feature} is not yet integrated with the backend API.`,
    501,
    "NOT_INTEGRATED",
  );
}

function mapDiagnosticReport(r: any, apiUrl?: string): RootCauseAnalysis {
  const findings = Array.isArray(r.findings)
    ? r.findings.map((f: any) => ({
        category: String(f.category ?? "general"),
        severity: String(f.severity ?? "info"),
        certainty: String(f.certainty ?? "rule_inference"),
        title: String(f.title ?? "Diagnostic finding"),
        evidence: typeof f.evidence === "object" && f.evidence !== null ? f.evidence : {},
        recommendation: String(f.recommendation ?? ""),
      }))
    : [];

  const overall = String(r.overall_status ?? r.overallStatus ?? "unknown");
  const currentHealth: RootCauseAnalysis["currentHealth"] =
    overall === "healthy" || overall === "degraded" || overall === "failing" ? overall : "unknown";

  return {
    id: String(r.api_id ?? r.apiId ?? ""),
    apiId: String(r.api_id ?? r.apiId ?? ""),
    apiName: String(r.api_name ?? r.apiName ?? "API Endpoint"),
    endpoint: apiUrl ?? "",
    currentHealth,
    overallStatus: overall,
    timeWindow: String(r.time_window ?? r.timeWindow ?? "24h"),
    summary: String(r.summary ?? ""),
    findings,
    investigatedAt: String(r.generated_at ?? r.generatedAt ?? new Date().toISOString()),
    httpErrors: [],
    latencyChangePct: 0,
    errorRateChangePct: 0,
    evidence: findings.map((f: any) => `${f.title} (${f.certainty})`),
    shap: [],
    causes: findings.map((f: any) => ({
      title: f.title,
      evidence: Object.entries(f.evidence)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join(", "),
      likelihood: f.severity === "critical" || f.certainty === "confirmed_fact" ? "likely" : "possible",
    })),
    recommendations: findings
      .filter((f: any) => Boolean(f.recommendation))
      .map((f: any) => ({
        title: f.title,
        description: f.recommendation,
        steps: [],
      })),
    simulated: false,
  };
}

function mapRunStatus(raw: unknown): RunStatus {
  const s = String(raw ?? "").toUpperCase();
  if (s === "RUNNING") return "running";
  if (s === "FAILED" || s === "KILLED") return "failed";
  return "completed";
}

function mapDeploymentStatus(v: any): DeploymentStatus {
  const stage = String(v.stage ?? "").toLowerCase();
  const aliases = Array.isArray(v.aliases) ? v.aliases.map((a: unknown) => String(a).toLowerCase()) : [];
  const status = String(v.status ?? "").toUpperCase();
  if (stage === "production" || aliases.includes("production") || aliases.includes("champion")) {
    return "production";
  }
  if (stage === "staging" || aliases.includes("staging") || aliases.includes("challenger")) {
    return "staging";
  }
  if (status === "FAILED_REGISTRATION" || status === "FAILED") {
    return "failed";
  }
  if (status === "READY") {
    return "registered";
  }
  return "not_deployed";
}

function numOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function mapSettingsResponse(backend: any): Settings {
  const alertCooldown = backend?.alert_cooldown_minutes ?? backend?.alertCooldownMinutes;
  const latencyWarn = backend?.latency_warning_threshold_ms ?? backend?.latencyWarningThresholdMs;
  const errorRate = backend?.error_rate_threshold_percent ?? backend?.errorRateThresholdPercent;
  const availability = backend?.availability_target_percent ?? backend?.availabilityTargetPercent;
  const riskThreshold = backend?.risk_alert_threshold ?? backend?.riskAlertThreshold;
  const autoDiag = backend?.enable_auto_diagnostics ?? backend?.enableAutoDiagnostics;
  const webhook = backend?.webhook_url ?? backend?.webhookUrl;

  return {
    profile: { name: "", email: "" },
    monitoring: {
      defaultInterval: 60,
      defaultRange: "24h",
      compactTables: false,
      latencyWarningThresholdMs:
        typeof latencyWarn === "number" && Number.isFinite(latencyWarn) ? latencyWarn : 1000,
      errorRateThresholdPercent:
        typeof errorRate === "number" && Number.isFinite(errorRate) ? errorRate : 5,
      availabilityTargetPercent:
        typeof availability === "number" && Number.isFinite(availability) ? availability : 99,
    },
    notifications: {
      email: false,
      highRisk: false,
      failures: false,
      latency: false,
      alertCooldownMinutes:
        typeof alertCooldown === "number" && Number.isFinite(alertCooldown) ? alertCooldown : 15,
      webhookUrl: typeof webhook === "string" && webhook.trim() ? webhook.trim() : null,
    },
    app: { timezone: "UTC" },
    ml: {
      horizonMin: 15,
      riskThreshold: toFrontendRiskThreshold(riskThreshold),
      modelVersion: "",
      enableAutoDiagnostics: typeof autoDiag === "boolean" ? autoDiag : true,
    },
  };
}

export function mapSettingsRequest(s: Settings): Record<string, unknown> {
  const rawWebhook = s.notifications?.webhookUrl?.trim();
  return {
    alert_cooldown_minutes: Math.round(s.notifications?.alertCooldownMinutes ?? 15),
    latency_warning_threshold_ms: s.monitoring?.latencyWarningThresholdMs ?? 1000,
    error_rate_threshold_percent: s.monitoring?.errorRateThresholdPercent ?? 5,
    availability_target_percent: s.monitoring?.availabilityTargetPercent ?? 99,
    risk_alert_threshold: toBackendRiskThreshold(s.ml?.riskThreshold),
    enable_auto_diagnostics: s.ml?.enableAutoDiagnostics ?? true,
    webhook_url: rawWebhook ? rawWebhook : null,
  };
}

// HTTP implementation for the FastAPI backend. Never falls back to mock data.
function mapExplanationFeatures(topFeatures: any[]): FeatureContribution[] {
  return topFeatures.map((f: any) => ({
    feature: String(f.feature ?? ""),
    value: `${f.observed_value ?? ""}`,
    contribution: f.direction === "increases_risk" ? Number(f.attribution_score ?? 0) : -Number(f.attribution_score ?? 0),
  }));
}

function mapExperimentRun(r: any): ExperimentRun {
  const m = r.metrics && typeof r.metrics === "object" ? r.metrics : null;
  const hasMetrics = m && Object.keys(m).length > 0;
  return {
    id: String(r.run_id ?? r.runId ?? ""),
    runId: String(r.run_id ?? r.runId ?? ""),
    name: String(r.experiment_name ?? r.experimentName ?? "APIShield"),
    modelType: String(r.model_type ?? r.modelType ?? r.model_version ?? "Unknown"),
    datasetVersion: String(r.params?.dataset_version ?? r.params?.dataset_path ?? "—"),
    params: r.params && typeof r.params === "object" ? r.params : {},
    startedAt: String(r.timestamp ?? new Date().toISOString()),
    status: mapRunStatus(r.status),
    isPromoted: Boolean(r.is_promoted ?? r.isPromoted ?? false),
    promotionStatus: r.promotion_status ?? r.promotionStatus ?? null,
    backend: String(r.backend ?? "mlflow_native"),
    metrics: hasMetrics
      ? {
          precision: numOrNull(m.precision),
          recall: numOrNull(m.recall),
          f1: numOrNull(m.f1 ?? m.f1_score),
          prAuc: numOrNull(m.pr_auc ?? m.prAuc),
        }
      : null,
    artifacts: r.artifact_uri ? [String(r.artifact_uri)] : [],
  };
}

const remote: typeof mock = {
  auth: {
    login: (email, password) =>
      http<User>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    signup: (name, email, password) =>
      http<User>("/api/v1/auth/register", { method: "POST", body: JSON.stringify({ name, email, password }) }),
    me: async () => {
      try {
        return await http<User>("/api/v1/auth/me");
      } catch (err) {
        if (err instanceof ServiceError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    logout: async () => {
      try {
        await http("/api/v1/auth/logout", { method: "POST" });
      } catch (err) {
        if (err instanceof ServiceError && err.status === 401) {
          return;
        }
        throw err;
      }
    },
    requestReset: async () => {
      throw new ServiceError("Password recovery is not supported by the backend.", 501, "NOT_IMPLEMENTED");
    },
    resetPassword: async () => {
      throw new ServiceError("Password recovery is not supported by the backend.", 501, "NOT_IMPLEMENTED");
    },
  },
  apis: {
    list: async () => {
      const res = await http<any>("/api/v1/apis");
      const items: any[] = Array.isArray(res) ? res : (res?.items ?? res?.apis ?? []);
      return items.map(mapApiResponse);
    },
    get: async (id) => {
      const a = await http<any>(`/api/v1/apis/${encodeURIComponent(id)}`);
      return mapApiResponse(a);
    },
    create: async (input) => {
      const created = await http<any>("/api/v1/apis", {
        method: "POST",
        body: JSON.stringify(mapApiRequest(input)),
      });
      return mapApiResponse(created);
    },
    update: async (id, input) => {
      const updated = await http<any>(`/api/v1/apis/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(mapApiRequest(input)),
      });
      return mapApiResponse(updated);
    },
    remove: async (id) => { await http(`/api/v1/apis/${encodeURIComponent(id)}`, { method: "DELETE" }); },
    history: (id) => http<TestResult[]>(`/api/v1/apis/${encodeURIComponent(id)}/history`),
  },
  testing: {
    run: (req, apiId) =>
      apiId
        ? http<TestResult>(`/api/v1/apis/${encodeURIComponent(apiId)}/test`, {
            method: "POST",
          })
        : http<TestResult>("/api/v1/apis/adhoc/test", {
            method: "POST",
            body: JSON.stringify(buildAdhocTestPayload(req)),
          }),
  },
  predictions: {
    list: async () => {
      const res = await http<any>("/api/v1/predictions");
      const items = Array.isArray(res) ? res : (res?.items ?? []);
      return items.map((p: any) => ({
        id: p.id,
        apiId: p.api_id || p.apiId || "",
        apiName: p.apiName || p.api_name || "",
        currentHealth: p.currentHealth || "healthy",
        probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0),
        risk: p.risk || p.risk_level || "low",
        horizonMin: p.horizonMin || 15,
        predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
        modelVersion: p.modelVersion || p.model_version || "xgb-failure v4",
        features: Array.isArray(p.features) ? p.features : [],
        simulated: p.provenance === "demo" || p.simulated || false,
      }));
    },
    get: async (id: string) => {
      const p = await http<any>(`/api/v1/predictions/${encodeURIComponent(id)}`);
      const explanation = p.explanation;
      const topFeatures = explanation?.top_contributing_features || [];
      const features = topFeatures.length > 0
        ? mapExplanationFeatures(topFeatures)
        : (Array.isArray(p.features) ? p.features : []);
      return {
        id: p.id,
        apiId: p.api_id || p.apiId || "",
        apiName: p.apiName || p.api_name || "",
        currentHealth: p.currentHealth || "healthy",
        probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0),
        risk: p.risk || p.risk_level || "low",
        horizonMin: p.horizonMin || 15,
        predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
        modelVersion: p.modelVersion || p.model_version || "xgb-failure v4",
        features,
        simulated: p.provenance === "demo" || p.simulated || false,
      };
    },
    explain: async (id: string, method: ExplanationMethod = "shap"): Promise<PredictionExplanationResult> => {
      const res = await http<any>(
        `/api/v1/predictions/${encodeURIComponent(id)}/explanation?method=${encodeURIComponent(method)}`,
      );
      const explanation = res.explanation ?? {};
      const topFeatures = Array.isArray(explanation.top_contributing_features)
        ? explanation.top_contributing_features
        : [];
      return {
        predictionId: String(res.prediction_id ?? id),
        apiId: String(res.api_id ?? ""),
        riskScore: Number(res.risk_score ?? 0),
        provenance: String(res.provenance ?? "unknown"),
        requestedMethod: (res.requested_method ?? method) as ExplanationMethod,
        method: String(explanation.method ?? method),
        isFallback: Boolean(explanation.is_fallback ?? false),
        features: mapExplanationFeatures(topFeatures),
      };
    },
    predict: async (apiId: string, explainMethod = "shap"): Promise<Prediction> => {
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
        : [];
      return {
        id: p.id,
        apiId: p.api_id || p.apiId || apiId,
        apiName: p.apiName || p.api_name || "",
        currentHealth: p.currentHealth || "healthy",
        probability: typeof p.probability === "number" ? p.probability : (p.risk_score != null ? p.risk_score / 100 : 0.5),
        risk: p.risk || p.risk_level || "medium",
        horizonMin: p.horizonMin || 15,
        predictedAt: p.predictedAt || p.created_at || new Date().toISOString(),
        modelVersion: p.modelVersion || p.model_version || "RandomForest-v1 (MLOps)",
        features,
        simulated: p.provenance === "demo" || p.simulated || false,
      };
    },
  },
  rca: {
    list: async () => {
      const apis = await remote.apis.list();
      if (apis.length === 0) return [];
      const reports = await Promise.all(
        apis.map(async (api) => {
          const r = await http<any>(`/api/v1/diagnostics/${encodeURIComponent(api.id)}`);
          return mapDiagnosticReport(r, api.url);
        }),
      );
      return reports;
    },
    get: async (id: string) => {
      const r = await http<any>(`/api/v1/diagnostics/${encodeURIComponent(id)}`);
      return mapDiagnosticReport(r);
    },
  },
  monitoring: {
    metrics: async (apiId: string | "all", range: TimeRange): Promise<MetricPoint[]> => {
      const params = new URLSearchParams({ range });
      if (apiId && apiId !== "all") {
        params.set("apiId", apiId);
      }
      const res = await http<any[]>(`/api/v1/monitoring/metrics?${params.toString()}`);
      const items = Array.isArray(res) ? res : [];
      return items.map((m) => ({
        t: String(m.t),
        avgLatency: Number(m.avgLatency ?? m.avg_latency ?? 0),
        p95Latency: Number(m.p95Latency ?? m.p95_latency ?? 0),
        requests: Number(m.requests ?? 0),
        errorRate4xx: Number(m.errorRate4xx ?? m.error_rate4xx ?? 0),
        errorRate5xx: Number(m.errorRate5xx ?? m.error_rate5xx ?? 0),
        errorRate: Number(m.errorRate ?? m.error_rate ?? 0),
        timeouts: Number(m.timeouts ?? 0),
        availability: m.availability == null ? null : Number(m.availability),
      }));
    },
  },
  alerts: {
    list: async () => {
      const res = await http<any>("/api/v1/alerts");
      const items = Array.isArray(res) ? res : (res?.items ?? []);
      return items.map((a: any) => ({
        id: a.id,
        title: a.title,
        severity: a.severity || "warning",
        apiId: a.api_id || a.apiId || "",
        apiName: a.apiName || a.api_name || "",
        type: a.type || a.source || "monitoring",
        description: a.description || "",
        trigger: a.trigger || a.fingerprint || "Threshold exceeded",
        createdAt: a.created_at || a.createdAt || new Date().toISOString(),
        status: a.status || "open",
        predictionId: a.prediction_id || a.predictionId,
      }));
    },
    setStatus: (id, status) =>
      http<Alert>(`/api/v1/alerts/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  },
  activity: {
    list: async () => notIntegrated("Recent activity"),
  },
  experiments: {
    list: async (): Promise<ExperimentRun[]> => {
      const res = await http<any>("/api/v1/ml/experiments");
      const items: any[] = Array.isArray(res) ? res : (res?.items ?? []);
      return items.map(mapExperimentRun);
    },
    get: async (runId: string): Promise<ExperimentRun> => {
      const r = await http<any>(`/api/v1/ml/experiments/${encodeURIComponent(runId)}`);
      return mapExperimentRun(r);
    },
    triggerTraining: async (req?: TrainingRunRequest): Promise<TrainingRunResult> => {
      const payload: Record<string, string | null> = {};
      if (req?.datasetPath !== undefined) payload["dataset_path"] = req.datasetPath;
      if (req?.apiId !== undefined) payload["api_id"] = req.apiId;
      const res = await http<any>("/api/v1/ml/training-runs", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return {
        success: Boolean(res.success),
        status: String(res.status ?? "unknown"),
        modelVersion: res.model_version ?? res.modelVersion ?? null,
        modelType: res.model_type ?? res.modelType ?? null,
        isPromoted: res.is_promoted ?? res.isPromoted,
        candidateMetrics: res.candidate_metrics ?? res.candidateMetrics ?? null,
        baselineMetrics: res.baseline_metrics ?? res.baselineMetrics ?? null,
        reason: res.reason ?? null,
      };
    },
  },
  models: {
    list: async (): Promise<RegisteredModel[]> => {
      const res = await http<any>("/api/v1/ml/models");
      const items: any[] = Array.isArray(res) ? res : (res?.items ?? []);
      return items.map((v) => {
        const m = v.metrics && typeof v.metrics === "object" ? v.metrics : {};
        return {
          id: `${v.model_name ?? v.modelName ?? "model"}-v${v.version ?? "1"}`,
          name: String(v.model_name ?? v.modelName ?? "apishield-model"),
          version: String(v.version ?? "1"),
          modelType: String(m.model_type ?? v.model_type ?? "Registered Model"),
          datasetVersion: String(m.dataset_version ?? "—"),
          f1: numOrNull(m.f1 ?? m.f1_score),
          prAuc: numOrNull(m.pr_auc ?? m.prAuc),
          registeredAt: String(v.created_at ?? v.createdAt ?? new Date().toISOString()),
          status: mapDeploymentStatus(v),
          rawStatus: String(v.status ?? "READY"),
          stage: v.stage ?? null,
          aliases: Array.isArray(v.aliases) ? v.aliases.map(String) : [],
          runId: String(v.run_id ?? v.runId ?? "—"),
        };
      });
    },
    serving: async (): Promise<ServingModelStatus> => {
      const s = await http<any>("/api/v1/ml/models/serving");
      return {
        modelName: String(s.model_name ?? s.modelName ?? ""),
        modelVersion: s.model_version ?? s.modelVersion ?? null,
        modelType: String(s.model_type ?? s.modelType ?? "Unknown"),
        provenance: String(s.provenance ?? "rules_baseline"),
        isLoaded: Boolean(s.is_loaded ?? s.isLoaded ?? false),
        artifactExists: Boolean(s.artifact_exists ?? s.artifactExists ?? false),
        expectedFeatures: Array.isArray(s.expected_features ?? s.expectedFeatures)
          ? (s.expected_features ?? s.expectedFeatures).map(String)
          : [],
        candidateMetrics: s.candidate_metrics ?? s.candidateMetrics ?? null,
        trainedAt: s.trained_at ?? s.trainedAt ?? null,
        healthStatus: String(s.health_status ?? s.healthStatus ?? "unknown"),
      };
    },
    fairness: async (): Promise<FairnessReport> => {
      const f = await http<any>("/api/v1/ml/fairness-reports");
      return {
        status: String(f.status ?? "unknown"),
        isSyntheticDemonstration: Boolean(f.is_synthetic_demonstration ?? f.isSyntheticDemonstration ?? false),
        libraries: f.libraries && typeof f.libraries === "object" ? f.libraries : undefined,
        disclaimer: String(f.disclaimer ?? ""),
        evaluatedAt: String(f.evaluated_at ?? f.evaluatedAt ?? ""),
        summary: f.summary && typeof f.summary === "object" ? f.summary : {},
        aif360Metrics: f.aif360_metrics ?? f.aif360Metrics ?? undefined,
        groups: f.groups && typeof f.groups === "object" ? f.groups : {},
      };
    },
  },
  reports: {
    history: async () => notIntegrated("Reports history"),
    summary: async (apiId: string, range: TimeRange): Promise<MonitoringReportSummary> => {
      const params = new URLSearchParams({ apiId, range });
      const s = await http<any>(`/api/v1/reports/summary?${params.toString()}`);
      return {
        apiId: String(s.api_id ?? s.apiId ?? apiId),
        apiName: String(s.api_name ?? s.apiName ?? "API Endpoint"),
        timeRange: (s.time_range ?? s.timeRange ?? range) as TimeRange,
        totalObservations: Number(s.total_observations ?? s.totalObservations ?? 0),
        availability: numOrNull(s.availability),
        avgLatencyMs: numOrNull(s.avg_latency_ms ?? s.avgLatencyMs),
        p95LatencyMs: numOrNull(s.p95_latency_ms ?? s.p95LatencyMs),
        errorRate: Number(s.error_rate ?? s.errorRate ?? 0),
        timeoutRate: Number(s.timeout_rate ?? s.timeoutRate ?? 0),
        predictionCount: Number(s.prediction_count ?? s.predictionCount ?? 0),
        highRiskPredictions: Number(s.high_risk_predictions ?? s.highRiskPredictions ?? 0),
        openAlerts: Number(s.open_alerts ?? s.openAlerts ?? 0),
        generatedAt: String(s.generated_at ?? s.generatedAt ?? new Date().toISOString()),
      };
    },
    exportCsv: async (apiId: string, limit = 1000): Promise<{ blob: Blob; filename: string }> => {
      const params = new URLSearchParams({ apiId, limit: String(limit) });
      let res: Response;
      try {
        res = await fetch(`${config.apiBaseUrl}/api/v1/reports/export-csv?${params.toString()}`, {
          method: "GET",
          credentials: "include",
        });
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? `Network error: ${err.message}`
            : "Unable to connect to the backend server.";
        throw new ServiceError(message, undefined, "NETWORK_ERROR");
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const message = extractErrorMessage(data, `Export failed (${res.status})`);
        const code = typeof data?.error?.code === "string" ? data.error.code : undefined;
        if (res.status === 401) unauthorizedHandler?.();
        throw new ServiceError(message, res.status, code);
      }

      const disposition = res.headers.get("Content-Disposition") ?? "";
      const match = disposition.match(/filename=([^;]+)/i);
      const filename = match?.[1]?.replace(/["']/g, "").trim() || `apishield_telemetry_${apiId}.csv`;
      const blob = await res.blob();
      return { blob, filename };
    },
  },
  settings: {
    get: async () => {
      const backend = await http<any>("/api/v1/settings");
      return mapSettingsResponse(backend);
    },
    save: async (s: Settings) => {
      const updated = await http<any>("/api/v1/settings", {
        method: "PUT",
        body: JSON.stringify(mapSettingsRequest(s)),
      });
      return mapSettingsResponse(updated);
    },
  },
};


export const services = config.useMock ? mock : remote;
export const isDemo = config.useMock;
