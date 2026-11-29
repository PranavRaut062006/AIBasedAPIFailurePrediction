# APIShield — Complete Project Audit, Development Status & Frontend Implementation Roadmap

**Audit Date:** 2026-11-29  
**Scope:** Strictly read-only repository inspection (`APIShield-Frontend/` and `APIShield-Backend/`). No source files, dependencies, or git state were modified.

---

## 1. Project Overview

**APIShield — AI-Based API Failure Prediction and Root-Cause Monitoring** is an AI-powered API monitoring and MLOps platform that combines:

1. **API Inventory & Configuration:** Users register external HTTP APIs (method, URL, query parameters, headers, request body, encrypted auth secrets, expected status, validation rules, and SLA/risk thresholds).
2. **Active & Automated API Testing:** Users run ad-hoc tests (`/api/v1/apis/adhoc/test`) or saved-endpoint tests (`/api/v1/apis/{api_id}/test`) with SSRF protection, response validation, and persistent test history. A background scheduler (`monitoring_service` in `APIShield-Backend/app/main.py`) executes periodic checks when `MONITORING_ENABLED=True`.
3. **Real-Time Telemetry & Monitoring:** Time-series metrics (`avgLatency`, `p95Latency`, `requests`, `errorRate4xx`, `errorRate5xx`, `errorRate`, `timeouts`, `availability`) are aggregated from persisted test results (`/api/v1/monitoring/metrics`).
4. **ML-Based Failure Prediction & Explainability:** Trained models (with rules-baseline fallback) predict failure risk (`risk_score` 0–100, `risk_level`, `prediction`) and generate feature attributions via SHAP or LIME (`/api/v1/predictions/{api_id}/predict`, `/api/v1/predictions/{id}/explanation`).
5. **Root-Cause Diagnostics:** Telemetry-driven diagnostics produce structured findings (`confirmed_fact`, `rule_inference`, `ml_association`) with evidence and recommendations (`/api/v1/diagnostics/{api_id}`).
6. **Alerting & Reporting:** Persistent alerts (`/api/v1/alerts`) with lifecycle transitions (`open` → `acknowledged` → `resolved`), monitoring summary reports (`/api/v1/reports/summary`), and CSV telemetry export (`/api/v1/reports/export-csv`).
7. **MLOps Infrastructure:** MLflow experiment tracking and model registry (`/api/v1/ml/experiments`, `/api/v1/ml/models`, `/api/v1/ml/models/serving`, `/api/v1/ml/training-runs`), DVC pipelines (`dvc.yaml`), and Airflow DAGs (`dag_telemetry_prep.py`, `dag_model_training.py`).

---

## 2. Existing Architecture

### Frontend (`APIShield-Frontend/`)
- **Framework:** React 19 (`^19.2.0`), TypeScript (`^5.8.3`), Vite (`8.1.5`), Nitro (`3.0.260603-beta`), Tailwind CSS v4 (`@tailwindcss/vite`).
- **Routing & SSR:** TanStack Start (`1.168.60`) + TanStack Router (`1.170.41`) with file-based routing in `src/routes/` and route loaders calling `queryClient.ensureQueryData(...)`.
- **Data Fetching & Caching:** TanStack Query (`^5.101.1`) configured in `src/router.tsx` and centralized query options/keys in `src/lib/queries.ts`.
- **UI & Forms:** Radix UI primitives + shadcn-style components in `src/components/ui/`, `lucide-react` icons, `recharts` (`^2.15.4`) for charts (`src/components/charts.tsx`), `sonner` toasts, `react-hook-form` + `zod` on auth pages, and custom controlled state in `src/components/api-form.tsx` and `src/routes/_app.testing.tsx`.
- **API Service Layer:** `src/lib/services.ts` defines `mock` and `remote` implementations, switching via `config.useMock` in `src/lib/config.ts`. Currently `APIShield-Frontend/.env` has:
  - `VITE_API_BASE_URL=http://localhost:8000`
  - `VITE_USE_MOCK_DATA=false`
  So `services` resolves to `remote` (`isDemo === false`).

### Backend (`APIShield-Backend/`)
- **Framework:** FastAPI (`app/main.py`) with versioned router at `/api/v1` (`app/api/v1/router.py`).
- **Auth & Security:** Cookie-based HTTP-only session tokens (`apishield_session`) + double-submit CSRF cookie/header (`apishield_csrf` / `X-CSRF-Token`) enforced via `verify_csrf` (`app/api/deps.py`, `app/core/middleware.py`). Credentials are encrypted at rest with Fernet (`CREDENTIALS_ENCRYPTION_KEY`). SSRF protection (`app/core/ssrf.py`) guards test execution.
- **Error Envelope:** Standardized JSON error format `{ error: { code, message, fieldErrors, requestId } }` via exception handlers in `app/main.py`.
- **Database & Migrations:** SQLAlchemy ORM (`app/models/`: `user.py`, `session.py`, `api.py`, `test_result.py`, `ml.py`) with PostgreSQL default (`DATABASE_URL`) and Alembic migrations (`migrations/`).
- **ML & MLOps:** `app/ml/` (`dataset.py`, `features.py`, `model.py`, `pipeline.py`, `explainability.py`, `diagnostics.py`, `fairness.py`, `mlflow_tracker.py`, `candidate_evaluator.py`, `provenance.py`, `sagemaker_adapter.py`), DVC (`dvc.yaml`), Airflow (`airflow/dags/dag_telemetry_prep.py`, `dag_model_training.py`), Prometheus metrics (`/metrics`), and Grafana config (`monitoring/`).

---

## 3. Frontend Implementation Status

All 19 routes exist in `APIShield-Frontend/src/routes/`. Note that `APIShield-Frontend/.env` sets `VITE_USE_MOCK_DATA=false`, so the app runs in `remote` mode, yet **several `remote` methods spread `...mock` or silently fall back to `mock-data.ts` on error or empty response**.

| # | Page | Route File | Data Source (`remote` mode) | Backend Endpoint(s) | Integration Status | Loading / Empty / Error States | Forms & Actions | Remaining Work |
|---|---|---|---|---|---|---|---|---|
| 1 | **Dashboard** | `_app.index.tsx` | **Combination** (`apis`, `alerts` partial remote with mock fallback; `metrics`, `activity` 100% mock) | `/api/v1/apis`, `/api/v1/alerts` | **Partially integrated** | Loader pending/error; table empty state | Search filter works; links work | Connect `metrics` to `/api/v1/monitoring/metrics`; remove `apis`/`alerts` mock fallbacks; replace/remove `activity` mock; remove `<DemoTag />`. |
| 2 | **API Inventory** | `_app.apis.index.tsx` | **Real + Mock fallback** (`apisQo()` falls back to `db.apis` when empty or on error) | `GET /api/v1/apis` | **Partially integrated** | Loader pending/error; `EmptyState` exists | Add API link, Quick Test dialog, Details/Edit links | Remove empty-array & catch mock fallbacks in `remote.apis.list`; fix `Quick test` (`TestRunner`) body bug; remove `<DemoTag />`. |
| 3 | **Add API** | `_app.apis.new.tsx` | **Real** (`services.apis.create`) | `POST /api/v1/apis` | **Partially integrated (contract bug)** | `saving` button state; toast on error | `ApiForm` validates & submits | Fix `riskThreshold` 0–1 vs 0–100 conversion; ensure `create` response/mapping is complete. |
| 4 | **API Details** | `_app.apis.$id.index.tsx` | **Combination / Broken mapping** | `GET /api/v1/apis/{id}`, `DELETE /api/v1/apis/{id}`, `GET /api/v1/apis/{id}/history`, `POST /api/v1/apis/{id}/test` | **Broken in remote mode** | Loader pending/error; `EmptyState` in tabs | Delete works; Edit link works; `TestRunner` sends wrong body; `PerformanceTab` uses mock metrics | **Bug:** `remote.apis.get` drops `maxLatencyMs`, `riskThreshold`, `queryParams`, `headers`, `intervalSec`, `timeoutMs`, etc. (`api.maxLatencyMs.toLocaleString()` crashes!). Fix `TestRunner` body; connect `PerformanceTab` metrics. |
| 5 | **Edit API** | `_app.apis.$id.edit.tsx` | **Real + Broken mapping** | `GET /api/v1/apis/{id}`, `PATCH /api/v1/apis/{id}` | **Broken in remote mode** | Loader pending/error; `saving` state | `ApiForm` submits `PATCH` | Fix `remote.apis.get` missing fields (currently resets `intervalSec`, `timeoutMs`, `riskThreshold`, etc. to defaults); fix `riskThreshold` 0–1 vs 0–100 conversion. |
| 6 | **API Testing** | `_app.testing.tsx` | **Real** (`services.testing.run`) | `POST /api/v1/apis/adhoc/test` | **Partially integrated (bug)** | Pending spinner; `ErrorState` on error | Form validates URL & runs test | **Bug:** `secret` state is never included in `run.mutate({...})` payload! Also remove `<DemoTag>Simulated responses</DemoTag>` & demo copy. |
| 7 | **Fleet Monitoring** | `_app.monitoring.tsx` | **Mock** (`remote.monitoring` inherited from `...mock`) | None called (backend has `GET /api/v1/monitoring/metrics`) | **Not integrated** | `apisQo` loader; no chart loading/error state | API selector & range picker update mock charts | Implement `remote.monitoring.metrics(apiId, range)` calling `/api/v1/monitoring/metrics`; handle `availability: null`; remove `<DemoTag />`. |
| 8 | **Predictions** | `_app.predictions.index.tsx` | **Real + Mock fallback** | `GET /api/v1/predictions`, `POST /api/v1/predictions/{api_id}/predict` | **Partially integrated** | Loader pending/error; `EmptyState` exists | Filters work; `RunPredictionDialog` triggers ML prediction | Remove `items.length === 0` & `catch` mock fallbacks in `remote.predictions.list` and `remote.predictions.predict`; map `risk_level: "critical"` safely. |
| 9 | **Prediction Details** | `_app.predictions.$id.tsx` | **Combination** (`prediction` real w/ mock fallback; `rcas` 100% mock) | `GET /api/v1/predictions/{id}` | **Partially integrated** | Loader pending/error | Displays probability, risk, SHAP/LIME chart | Remove mock fallback in `remote.predictions.get`; remove `db.featurePool` fallback; wire explanation method toggle (`/explanation?method=...`); fix RCA link. |
| 10 | **Root-Cause Analysis** | `_app.analysis.index.tsx` | **Mock** (`remote.rca` inherited from `...mock`) | None called (backend has `GET /api/v1/diagnostics/{api_id}`) | **Not integrated** | Loader pending/error; `EmptyState` exists | Links to `/analysis/$id` | Align with backend's per-API `/api/v1/diagnostics/{api_id}` contract (backend has no list endpoint). |
| 11 | **RCA Details** | `_app.analysis.$id.tsx` | **Mock** (`remote.rca` inherited from `...mock`) | None called (backend has `GET /api/v1/diagnostics/{api_id}`) | **Not integrated** | Loader pending/error; `EmptyState` for causes | Static display of mock SHAP/LIME/causes | Rework to call `GET /api/v1/diagnostics/{api_id}` and map `DiagnosticReport` (`findings`, `summary`, `overall_status`). |
| 12 | **Alerts** | `_app.alerts.tsx` | **Real** (with silent `[]` on error) | `GET /api/v1/alerts`, `PATCH /api/v1/alerts/{id}/status` | **Partially integrated** | Loader pending/error; `EmptyState` exists | Filters work; Acknowledge & Resolve buttons mutate backend | Stop swallowing errors in `remote.alerts.list` (`catch { return []; }`); fix `apiName` mapping if backend omits it; remove `<DemoTag />`. |
| 13 | **Experiments** | `_app.experiments.tsx` | **Mock** (`remote.experiments` inherited from `...mock`) | None called (backend has `GET /api/v1/ml/experiments`) | **Not integrated** | Loader pending/error; `EmptyState` exists | Read-only table | Implement `remote.experiments.list` calling `GET /api/v1/ml/experiments` and map `ExperimentRunSchema`; optionally wire `POST /api/v1/ml/training-runs`. |
| 14 | **Model Registry** | `_app.models.tsx` | **Mock** (`remote.models` inherited from `...mock`) | None called (backend has `GET /api/v1/ml/models`, `GET /api/v1/ml/models/serving`) | **Not integrated** | Loader pending/error; `EmptyState` exists | Read-only table | Implement `remote.models.list` calling `GET /api/v1/ml/models` (+ `/serving`) and map `ModelVersionSchema`; remove `<DemoTag />`. |
| 15 | **Reports** | `_app.reports.tsx` | **Mock** (`remote.reports` inherited from `...mock`) | None called (backend has `GET /api/v1/reports/summary`, `GET /api/v1/reports/export-csv`) | **Not integrated** | Loader pending/error; `EmptyState` exists | Category filter & client-side CSV export of mock data | Align with backend per-API `/reports/summary` & `/reports/export-csv` (or add backend fleet history endpoint if desired). |
| 16 | **Settings** | `_app.settings.tsx` | **Combination** (only `risk_alert_threshold` persisted; rest in-memory) | `GET /api/v1/settings`, `PUT /api/v1/settings` | **Partially integrated** | Loader pending/error; Discard & Save buttons | Slider/inputs work; Save swallows backend errors | Backend supports 7 fields (`UserSettingsSchema`), frontend only sends `risk_alert_threshold` and swallows errors; profile/UI-only fields aren't in backend. |
| 17 | **Login** | `login.tsx` | **Real** (`services.auth.login`) | `POST /api/v1/auth/login` | **Partially integrated** | Form validation, `isSubmitting`, root error | Submits email/password, navigates to `/` | Invalidate/set current-user query on login; redirect if already authenticated; remove "demo account" copy. |
| 18 | **Signup** | `signup.tsx` | **Real** (`services.auth.signup`) | `POST /api/v1/auth/register` | **Partially integrated** | Form validation, `isSubmitting`, error toast | Registers user & navigates to `/login` | Works for registration → `/login` redirect; remove "demo account" / "simulated workspace" copy. |
| 19 | **Forgot Password** | `forgot-password.tsx` | **No-op** (`remote.auth.requestReset` is `async () => {}`) | **None** (no backend endpoint exists) | **Not implemented / Blocked by backend** | `isSubmitting` | Shows fake "Reset link sent" message | Blocked: backend has no password-reset endpoint. Either keep clearly disabled/unavailable or add backend support. |

---

## 4. Frontend-Backend Integration Status

| Module | Frontend Service (`src/lib/services.ts`) | Actual Backend Endpoint(s) | Status | Remaining Work |
|---|---|---|---|---|
| **Authentication** | `remote.auth.login`, `signup`, `requestReset` (no-op); missing `me`, `logout`, `csrf` | `POST /api/v1/auth/login`, `POST /api/v1/auth/register`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/csrf` | **Partially integrated** | Add `me()` and `logout()`, route guards in `_app.tsx`, real user in `layout.tsx`, 401 handling, remove no-op reset or mark unavailable. |
| **API Management** | `remote.apis.{list, get, create, update, remove, history}` | `GET/POST /api/v1/apis`, `GET/PATCH/DELETE /api/v1/apis/{api_id}`, `GET /api/v1/apis/{api_id}/history` | **Partially integrated (buggy)** | Remove mock fallbacks in `list`/`get`; pass through all fields in `list`/`get`; convert `riskThreshold` (`0–1` ↔ `0–100`). |
| **API Testing** | `remote.testing.run(req, apiId)` | `POST /api/v1/apis/adhoc/test`, `POST /api/v1/apis/{api_id}/test` | **Partially integrated (buggy)** | Include `secret` in ad-hoc test payload (`_app.testing.tsx`); omit request body when calling `POST /api/v1/apis/{api_id}/test`. |
| **Monitoring** | `mock.monitoring.metrics` (inherited via `...mock`) | `GET /api/v1/monitoring/metrics?apiId=...&range=...` | **Not integrated** | Implement `remote.monitoring.metrics` and handle nullable `availability`. |
| **Predictions & XAI** | `remote.predictions.{list, get, predict}` | `GET /api/v1/predictions`, `GET /api/v1/predictions/{id}`, `POST /api/v1/predictions/{api_id}/predict`, `GET /api/v1/predictions/{id}/explanation` | **Partially integrated** | Remove mock/empty fallbacks and `db.featurePool` fallback; handle `risk_score` vs `probability`, `risk_level: "critical"`, and `/explanation` endpoint. |
| **Diagnostics (RCA)** | `mock.rca.{list, get}` (inherited via `...mock`) | `GET /api/v1/diagnostics/{api_id}` | **Not integrated (contract mismatch)** | Frontend expects list + detail by RCA ID; backend provides per-API `DiagnosticReport` at `/diagnostics/{api_id}`. |
| **Alerts** | `remote.alerts.{list, setStatus}` | `GET /api/v1/alerts`, `PATCH /api/v1/alerts/{id}/status` | **Partially integrated** | Remove `catch { return []; }` in `list`; resolve `apiName` from APIs or backend; surface mutation errors cleanly. |
| **Experiments** | `mock.experiments.list` (inherited via `...mock`) | `GET /api/v1/ml/experiments`, `GET /api/v1/ml/experiments/{run_id}`, `POST /api/v1/ml/training-runs` | **Not integrated** | Implement `remote.ml` / `remote.experiments.list` and map `ExperimentRunSchema` to UI. |
| **Model Registry** | `mock.models.list` (inherited via `...mock`) | `GET /api/v1/ml/models`, `GET /api/v1/ml/models/{name}/versions`, `GET /api/v1/ml/models/serving` | **Not integrated** | Implement `remote.models.list` and map `ModelVersionSchema` + serving status. |
| **Reports & Export** | `mock.reports.history` (inherited via `...mock`) | `GET /api/v1/reports/summary?apiId=...&range=...`, `GET /api/v1/reports/export-csv?apiId=...` | **Not integrated (contract mismatch)** | Frontend expects fleet-wide `HistoryEvent[]`; backend provides per-API `MonitoringReportSummary` and CSV export. |
| **Settings** | `remote.settings.{get, save}` | `GET /api/v1/settings`, `PUT /api/v1/settings` | **Partially integrated (contract mismatch)** | Map all 7 `UserSettingsSchema` fields; stop swallowing `PUT` errors; align/remove unpersisted UI fields (`profile`, `timezone`, `notifications`). |
| **Activity Feed** | `mock.activity.list` (inherited via `...mock`) | **None** | **Not integrated (no backend endpoint)** | Either derive from recent alerts/tests/predictions on Dashboard or request a backend endpoint. |

---

## 5. Authentication Status

### What Works
- **Backend (`app/api/v1/endpoints/auth.py`):** Full session + CSRF authentication is implemented:
  - `POST /api/v1/auth/register` creates a user (`201 Created`, returns `UserResponse`).
  - `POST /api/v1/auth/login` authenticates, creates a DB session, sets HTTP-only `apishield_session` cookie and readable `apishield_csrf` cookie, and returns `UserResponse`.
  - `GET /api/v1/auth/me` validates `apishield_session` and returns `UserResponse` (`401` if missing/expired).
  - `POST /api/v1/auth/logout` validates CSRF (`X-CSRF-Token` == `apishield_csrf` cookie), invalidates the session in DB, and clears both cookies.
  - `GET /api/v1/auth/csrf` issues a fresh CSRF token/cookie.
- **Frontend HTTP client (`src/lib/services.ts` lines 27–53):** `http()` sends `credentials: "include"` and reads `document.cookie` for `apishield_csrf`, attaching `X-CSRF-Token` on `POST`, `PUT`, `PATCH`, and `DELETE` requests.
- **Login & Signup pages:** `login.tsx` and `signup.tsx` call `/api/v1/auth/login` and `/api/v1/auth/register` respectively, and `signup.tsx` redirects to `/login` (matching the backend's behavior where `/register` does not set session cookies).

### What Remains Broken or Missing
1. **No `me()` or `logout()` in `services.ts`:** `remote.auth` has no `me()` method calling `GET /api/v1/auth/me` and no `logout()` method calling `POST /api/v1/auth/logout`.
2. **Hardcoded `DEMO_USER` in Sidebar (`src/components/layout.tsx` line 32):** `UserMenu` always displays `"Demo User"` (`demo@apishield.dev`), has no Logout button, and never reflects the logged-in user.
3. **No Route Protection (`src/routes/_app.tsx`):** `_app.tsx` has no `beforeLoad` or auth guard. Unauthenticated users can navigate directly to `/`, `/apis`, `/settings`, etc., causing 401 errors (which are currently masked by silent mock fallbacks!).
4. **No 401 / Expired Session Handling:** `http()` in `services.ts` throws `ServiceError` on 401 without clearing cached user state or redirecting to `/login`.
5. **No Session Persistence Verification on Refresh:** Because `me()` is not called on app/layout load, refreshing the browser does not restore the user object into React Query / UI state (even though the HTTP-only cookie persists).
6. **Forgot Password (`forgot-password.tsx`):** Calls a no-op `requestReset` and displays a mock confirmation; the backend has no password-reset endpoints.

---

## 6. Backend API Contract Summary

All `/api/v1` endpoints (except `/auth/register`, `/auth/login`, `/auth/csrf`, `/health/*`) require the `apishield_session` HTTP-only cookie (`CurrentUser`). All mutating endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require `X-CSRF-Token` matching `apishield_csrf` (`CsrfProtect` / `verify_csrf`) when a session cookie is present.

| Domain | Method & Path | Auth / CSRF | Request Schema / Params | Response Schema |
|---|---|---|---|---|
| **Auth** | `POST /api/v1/auth/register` | Public / Rate-limited | `UserRegisterRequest`: `{ name, email, password }` | `201`: `UserResponse` `{ id, name, email, role }` |
| **Auth** | `POST /api/v1/auth/login` | Public / Rate-limited | `UserLoginRequest`: `{ email, password }` | `200`: `UserResponse` + `Set-Cookie` (`apishield_session`, `apishield_csrf`) |
| **Auth** | `GET /api/v1/auth/me` | `CurrentUser` | — | `200`: `UserResponse` |
| **Auth** | `POST /api/v1/auth/logout` | `CurrentUser` + `CSRF` | — | `200`: `{ message }` + clears cookies |
| **Auth** | `GET /api/v1/auth/csrf` | Public | — | `200`: `CsrfResponse` `{ csrfToken }` |
| **APIs** | `GET /api/v1/apis` | `CurrentUser` | — | `200`: `List[ApiEndpointResponse]` (camelCase via `BaseCamelModel`, `riskThreshold` 0–100) |
| **APIs** | `POST /api/v1/apis` | `CurrentUser` + `CSRF` | `ApiEndpointInput` (camelCase or snake_case, `riskThreshold` 0–100) | `201`: `ApiEndpointResponse` |
| **APIs** | `GET /api/v1/apis/{api_id}` | `CurrentUser` | Path: `api_id` | `200`: `ApiEndpointResponse` |
| **APIs** | `PATCH /api/v1/apis/{api_id}` | `CurrentUser` + `CSRF` | `ApiEndpointUpdate` (partial) | `200`: `ApiEndpointResponse` |
| **APIs** | `DELETE /api/v1/apis/{api_id}` | `CurrentUser` + `CSRF` | Path: `api_id` | `204 No Content` |
| **Testing** | `POST /api/v1/apis/adhoc/test` | `CurrentUser` + `CSRF` | `TestRequestSchema` (includes `secret`, `queryParams`, `headers`, `body`, `timeoutMs`) | `200`: `TestResultResponse` (camelCase) |
| **Testing** | `POST /api/v1/apis/{api_id}/test` | `CurrentUser` + `CSRF` | **No request body** | `200`: `TestResultResponse` (camelCase) |
| **Testing** | `GET /api/v1/apis/{api_id}/history` | `CurrentUser` | Query: `limit` (1–100, default 50) | `200`: `List[TestResultResponse]` |
| **Monitoring** | `GET /api/v1/monitoring/metrics` | `CurrentUser` | Query: `apiId` (or `api_id`), `range` (`1h\|6h\|24h\|7d`) | `200`: `List[MetricPoint]` (camelCase aliases; `availability` nullable) |
| **Predictions** | `POST /api/v1/predictions/{api_id}/predict` | `CurrentUser` + `CSRF` | Query: `is_demo` (bool), `explain_method` (`shap\|lime\|heuristic`) | `200`: `PredictionResponse` (`risk_score` 0–100, `risk_level`, `explanation`, `provenance`) |
| **Predictions** | `GET /api/v1/predictions` | `CurrentUser` | Query: `api_id`, `provenance`, `limit`, `offset` | `200`: `PredictionHistoryResponse` `{ total, items, limit, offset }` |
| **Predictions** | `GET /api/v1/predictions/{id}` | `CurrentUser` | Path: `id` | `200`: `PredictionResponse` |
| **Predictions** | `GET /api/v1/predictions/{id}/explanation` | `CurrentUser` | Query: `method` (`shap\|lime\|heuristic`) | `200`: `{ prediction_id, api_id, risk_score, provenance, requested_method, explanation }` |
| **Diagnostics** | `GET /api/v1/diagnostics/{api_id}` | `CurrentUser` | Path: `api_id` | `200`: `DiagnosticReport` `{ api_id, api_name, time_window, overall_status, findings, summary, generated_at }` |
| **Alerts** | `GET /api/v1/alerts` | `CurrentUser` | Query: `status`, `api_id`, `limit`, `offset` | `200`: `AlertListResponse` `{ total, items: AlertResponse[] }` |
| **Alerts** | `PATCH /api/v1/alerts/{id}/status` | `CurrentUser` + `CSRF` | `AlertStatusUpdate` `{ status: "open\|acknowledged\|resolved" }` | `200`: `AlertResponse` |
| **Reports** | `GET /api/v1/reports/summary` | `CurrentUser` | Query: `apiId` (required), `range` (`1h\|6h\|24h\|7d`) | `200`: `MonitoringReportSummary` |
| **Reports** | `GET /api/v1/reports/export-csv` | `CurrentUser` | Query: `apiId` (required), `limit` (1–5000) | `200`: `text/csv` attachment |
| **Settings** | `GET /api/v1/settings` | `CurrentUser` | — | `200`: `UserSettingsSchema` (7 snake_case fields, `risk_alert_threshold` 0–100) |
| **Settings** | `PUT /api/v1/settings` | `CurrentUser` + `CSRF` | `UserSettingsUpdate` (partial snake_case) | `200`: `UserSettingsSchema` |
| **MLOps** | `GET /api/v1/ml/experiments` | `CurrentUser` | Query: `limit` | `200`: `ExperimentListResponse` `{ total, items: ExperimentRunSchema[] }` |
| **MLOps** | `GET /api/v1/ml/models` | `CurrentUser` | Query: `model_name` (optional) | `200`: `ModelListResponse` `{ total, items: ModelVersionSchema[] }` |
| **MLOps** | `GET /api/v1/ml/models/serving` | `CurrentUser` | — | `200`: `ServingModelResponse` |
| **MLOps** | `POST /api/v1/ml/training-runs` | `CurrentUser` + `CSRF` | `TrainingRunRequest` `{ dataset_path?, api_id? }` | `200`: `TrainingRunResponse` |
| **MLOps** | `GET /api/v1/ml/fairness-reports` | `CurrentUser` | — | `200`: `FairnessReportResponse` |

---

## 7. Identified Bugs and Technical Issues

| # | Severity | Issue | Affected Files | Recommended Fix |
|---|---|---|---|---|
| 1 | **Critical** | **Silent mock-data fallbacks in `remote` mode:** `remote` spreads `...mock` (line 227) and `apis.list`, `apis.get`, `predictions.list`, `predictions.get`, `predictions.predict`, `alerts.list`, `settings.get`, `settings.save` catch errors or empty arrays and return `db.*` / `mock.*`. | `APIShield-Frontend/src/lib/services.ts` | Remove `...mock` spread and all `catch` / `items.length === 0` mock fallbacks in `remote` so real empty states and API errors propagate properly. |
| 2 | **Critical** | **`remote.apis.get` and `remote.apis.list` drop configuration fields:** Manual mapping omits `queryParams`, `headers`, `body`, `expectedStatus`, `validationRule`, `timeoutMs`, `intervalSec`, `maxLatencyMs`, `errorRateThreshold`, `expectedAvailability`, `riskThreshold`, `monitoring`. Calling `api.maxLatencyMs.toLocaleString()` on `ApiDetail` will throw a runtime `TypeError`. | `APIShield-Frontend/src/lib/services.ts` (L243–280), `APIShield-Frontend/src/routes/_app.apis.$id.index.tsx` (L112) | Map all fields returned by `ApiEndpointResponse` (which is already camelCase via `BaseCamelModel`) with safe defaults only if needed. |
| 3 | **Critical** | **Risk threshold 0–1 vs 0–100 mismatch:** Backend `ApiEndpointInput` / `ApiEndpointUpdate` / `ApiEndpointResponse` use `riskThreshold` in `0.0–100.0` (default `70.0`). Frontend `ApiForm` validates `0 < riskThreshold < 1` (default `0.7`) and `ConfigPanel` / `ApiDetail` pass it to `pct()` (multiplies by 100). | `APIShield-Frontend/src/lib/services.ts`, `APIShield-Frontend/src/components/api-form.tsx` (L72, L95), `APIShield-Backend/app/schemas/api.py` (L42, L78, L119) | Convert in `services.ts` mapper: divide backend `riskThreshold` by `100` on read (`list`/`get`/`create`/`update` response) and multiply by `100` on write (`create`/`update` request). |
| 4 | **High** | **Ad-hoc API testing omits `secret`:** `_app.testing.tsx` holds `secret` in state (L43) and renders the input (L140), but `submit()` (L78–88) never passes `secret` in `run.mutate({...})`, and `TestRequest` in `types.ts` (L73–83) lacks `secret?: string`. | `APIShield-Frontend/src/routes/_app.testing.tsx` (L78–88), `APIShield-Frontend/src/lib/types.ts` (L73–83) | Add `secret?: string` to `TestRequest` and include `secret: authType !== "none" ? secret.trim() || undefined : undefined` in `submit()`. |
| 5 | **High** | **Saved API testing sends unnecessary request body:** `TestRunner` (`test-runner.tsx` L34) calls `services.testing.run(req, api.id)`, which sends `body: JSON.stringify(req)` to `POST /api/v1/apis/{apiId}/test`. Backend `test_saved_api` (`apis.py` L148–152) takes no request body. | `APIShield-Frontend/src/lib/services.ts` (L289–295), `APIShield-Frontend/src/components/test-runner.tsx` (L34) | Split or branch `testing.run` so saved-API tests (`apiId` present) send `POST /api/v1/apis/${apiId}/test` with no body. |
| 6 | **High** | **Authentication state & route protection missing:** `DEMO_USER` hardcoded in `layout.tsx` (L32); no `me()` or `logout()` in `services.ts`; `_app.tsx` has no auth guard; no 401 redirect on expired session. | `APIShield-Frontend/src/components/layout.tsx`, `APIShield-Frontend/src/routes/_app.tsx`, `APIShield-Frontend/src/lib/services.ts` | Implement `me()`/`logout()`, TanStack Query auth check in `_app.tsx` `beforeLoad`, real `UserMenu` with logout, and 401 handling in `http()`. |
| 7 | **Medium** | **`PredictionDetail` & `PredictionsPage` fallback & schema issues:** `remote.predictions.get`/`predict` fall back to `db.featurePool(...)` when `top_contributing_features` is empty; `PredictionsPage` doesn't handle backend `risk_level: "critical"` cleanly in filter (`high` vs `critical`). | `APIShield-Frontend/src/lib/services.ts` (L333, L364), `APIShield-Frontend/src/routes/_app.predictions.index.tsx` | Remove `db.featurePool` fallback; normalize or include `"critical"` in `RiskLevel` filter. |
| 8 | **Medium** | **Settings contract mismatch & swallowed errors:** `remote.settings.save` catches and ignores errors, and only sends `risk_alert_threshold`. Backend `UserSettingsSchema` has 7 fields (`alert_cooldown_minutes`, `latency_warning_threshold_ms`, `error_rate_threshold_percent`, `availability_target_percent`, `risk_alert_threshold`, `enable_auto_diagnostics`, `webhook_url`), while frontend `Settings` has unpersisted `profile`, `notifications`, `monitoring.compactTables`, `app.timezone`, `ml.horizonMin`. | `APIShield-Frontend/src/lib/services.ts` (L408–437), `APIShield-Frontend/src/routes/_app.settings.tsx` | Map all 7 backend settings fields, rethrow errors on `save`, and clearly separate or remove unpersisted local-only fields. |
| 9 | **Low** | **Stale `<DemoTag />` and "simulated" copy across integrated pages:** Pages like Dashboard, APIs, API Details, Edit API, Testing, Alerts, Predictions still display `<DemoTag>` and "Simulated" labels even when `isDemo === false`. | Multiple route files and `test-runner.tsx`, `api-form.tsx` | Conditionally render `<DemoTag />` only when `isDemo` is true (or replace with real provenance/status badges). |

---

## 8. Completed Work (Verified in Repository)

1. **Environment configuration:** `APIShield-Frontend/.env` sets `VITE_API_BASE_URL=http://localhost:8000` and `VITE_USE_MOCK_DATA=false`, and `src/lib/config.ts` correctly derives `config.useMock`.
2. **Cookie + CSRF HTTP helper:** `src/lib/services.ts` (`http<T>()`, lines 27–66) sends `credentials: "include"`, reads `apishield_csrf` cookie, attaches `X-CSRF-Token` on `POST`/`PUT`/`PATCH`/`DELETE`, and parses backend `data.error.message`.
3. **Auth forms & registration-to-login redirect:** `login.tsx` and `signup.tsx` are wired to `/api/v1/auth/login` and `/api/v1/auth/register`, with `signup.tsx` redirecting to `/login`.
4. **API CRUD & History wiring:** `remote.apis.{create, update, remove, history}` call `/api/v1/apis` endpoints.
5. **Predictions & Alerts partial wiring:** `remote.predictions.{list, get, predict}` and `remote.alerts.{list, setStatus}` are wired to `/api/v1/predictions` and `/api/v1/alerts`, including the `RunPredictionDialog` in `_app.predictions.index.tsx`.
6. **Backend readiness:** All core FastAPI endpoints, Pydantic schemas, Alembic migrations, ML pipeline, MLflow tracker, DVC config, and Airflow DAGs are implemented in `APIShield-Backend/`.

---

## 9. Remaining Frontend Tasks (Prioritized)

1. **P0 — Critical Contract & Fallback Fixes (`services.ts`, `types.ts`, `_app.testing.tsx`, `test-runner.tsx`):**
   - Remove `...mock` spread and all silent mock fallbacks in `remote` (`apis`, `predictions`, `alerts`, `settings`).
   - Fix `remote.apis.get` and `remote.apis.list` to map all `ApiEndpointResponse` fields.
   - Fix `riskThreshold` `0–1` ↔ `0–100` conversion on API create/update/read.
   - Add `secret` to `TestRequest` and `_app.testing.tsx` submission payload.
   - Fix saved-API test (`POST /api/v1/apis/{api_id}/test`) to send no request body.
2. **P0 — Authentication & Session Management (`services.ts`, `_app.tsx`, `layout.tsx`, `login.tsx`):**
   - Add `auth.me()` (`GET /api/v1/auth/me`) and `auth.logout()` (`POST /api/v1/auth/logout`) + `currentUserQo()`.
   - Add `_app.tsx` `beforeLoad` route guard redirecting unauthenticated users to `/login`.
   - Replace `DEMO_USER` in `layout.tsx` with the authenticated user and add working Sign out action.
   - Handle `401` responses in `http()` (clear auth cache and redirect to `/login`).
   - Update `forgot-password.tsx` to reflect that password reset is not supported by the backend.
3. **P1 — Core Module Integration:**
   - **Fleet Monitoring (`_app.monitoring.tsx`, `_app.index.tsx`, `_app.apis.$id.index.tsx`):** Wire `remote.monitoring.metrics` to `GET /api/v1/monitoring/metrics`.
   - **Root-Cause Diagnostics (`_app.analysis.index.tsx`, `_app.analysis.$id.tsx`):** Wire to `GET /api/v1/diagnostics/{api_id}` (adjusting list/detail UX to per-API diagnostics).
   - **MLflow Experiments (`_app.experiments.tsx`):** Wire to `GET /api/v1/ml/experiments` (and optionally `POST /api/v1/ml/training-runs`).
   - **Model Registry (`_app.models.tsx`):** Wire to `GET /api/v1/ml/models` and `GET /api/v1/ml/models/serving`.
   - **Reports & CSV Export (`_app.reports.tsx`):** Wire to `GET /api/v1/reports/summary` and `GET /api/v1/reports/export-csv`.
4. **P1 — Settings Alignment (`_app.settings.tsx`, `services.ts`, `types.ts`):**
   - Align `Settings` type and UI with `UserSettingsSchema` (7 persisted fields) and remove error swallowing.
5. **P2 — UI Polish & QA:**
   - Gate `<DemoTag />` and "Simulated" labels behind `isDemo`.
   - Add Vitest unit/integration tests for `services.ts`, auth flow, `ApiForm`, `TestingPage`, and all integrated pages.

---

## 10. Backend Dependencies (Requires Friend's Involvement)

1. **Password Reset (if desired):** `APIShield-Backend` has no `/api/v1/auth/forgot-password` or `/api/v1/auth/reset-password` endpoints.
2. **Dashboard Recent Activity Feed:** Backend has no `/api/v1/activity` endpoint (`_app.index.tsx` currently uses `mock.activity.list`).
3. **Fleet-Wide Reports History (optional):** Backend `/api/v1/reports/summary` and `/api/v1/reports/export-csv` require `apiId` (per-API), whereas `_app.reports.tsx` displays a fleet-wide `HistoryEvent[]` table. Either backend adds a fleet-wide history endpoint or frontend adapts Reports to per-API selection.
4. **Root-Cause Diagnostics List (optional):** Backend `/api/v1/diagnostics/{api_id}` is per-API with no list endpoint; either backend adds a list endpoint or frontend queries diagnostics per selected API.
5. **Settings Profile / Notification Preferences (optional):** Backend `UserSettingsSchema` does not store `profile.name`/`email` updates, `monitoring.compactTables`, `app.timezone`, `ml.horizonMin`, or granular notification toggles (`email`, `highRisk`, `failures`, `latency`).

---

## 11. Recommended Implementation Phases

### Phase 1 — Critical Service & Contract Fixes
- **Objective:** Eliminate silent mock fallbacks and fix all broken request/response contracts in `remote` mode.
- **Tasks:** Remove `...mock` spread and `catch`/empty mock fallbacks; fix `apis.list`/`apis.get` field mapping; add `riskThreshold` `0–1` ↔ `0–100` conversion; include `secret` in ad-hoc test payload; send empty body on saved API test.
- **Relevant Files:** `src/lib/services.ts`, `src/lib/types.ts`, `src/routes/_app.testing.tsx`, `src/components/test-runner.tsx`, `src/components/api-form.tsx`.
- **Dependencies:** None (backend contracts already exist).
- **Expected Outcome:** API CRUD, ad-hoc testing (with auth secret), saved API testing, alerts, and predictions work end-to-end against FastAPI without crashing or falling back to mock data.
- **Acceptance Criteria:** Creating, viewing, editing, testing, and deleting an API persists in PostgreSQL; `ApiDetail` renders without `TypeError`; ad-hoc test sends `secret` in network payload; saved test sends no body.

### Phase 2 — Authentication & Session Management
- **Objective:** Enforce real cookie-based authentication, route protection, and user session UI.
- **Tasks:** Implement `remote.auth.me()` and `remote.auth.logout()`; add `currentUserQo` in `queries.ts`; add `beforeLoad` guard in `_app.tsx`; update `UserMenu` in `layout.tsx` with real user + Sign out; handle `401` in `http()`; update `forgot-password.tsx` notice.
- **Relevant Files:** `src/lib/services.ts`, `src/lib/queries.ts`, `src/routes/_app.tsx`, `src/components/layout.tsx`, `src/routes/login.tsx`, `src/routes/forgot-password.tsx`.
- **Dependencies:** Backend `/api/v1/auth/me` and `/api/v1/auth/logout` (both implemented).
- **Expected Outcome:** Unauthenticated users are redirected to `/login`; authenticated users see their name/email in the sidebar, survive page reloads, and can log out cleanly.
- **Acceptance Criteria:** Visiting `/` logged out redirects to `/login`; logging in loads `/` with real user in sidebar; refreshing `/` keeps user signed in; clicking Sign out clears session and redirects to `/login`.

### Phase 3 — Core Module Integration (Monitoring, Diagnostics, MLOps, Reports)
- **Objective:** Replace remaining `mock` modules with real backend integrations.
- **Tasks:** Wire `monitoring.metrics` to `/api/v1/monitoring/metrics`; wire Diagnostics to `/api/v1/diagnostics/{api_id}`; wire Experiments to `/api/v1/ml/experiments`; wire Models to `/api/v1/ml/models` and `/serving`; wire Reports to `/api/v1/reports/summary` and `/export-csv`; handle Dashboard `activity` panel.
- **Relevant Files:** `src/lib/services.ts`, `src/lib/types.ts`, `src/lib/queries.ts`, `src/routes/_app.monitoring.tsx`, `src/routes/_app.index.tsx`, `src/routes/_app.analysis.*.tsx`, `src/routes/_app.experiments.tsx`, `src/routes/_app.models.tsx`, `src/routes/_app.reports.tsx`.
- **Dependencies:** Backend endpoints already exist; per-API vs fleet-wide UX decisions for Diagnostics and Reports.
- **Expected Outcome:** Every page in the sidebar renders real backend data with zero mock fallbacks in `remote` mode.
- **Acceptance Criteria:** All 11 authenticated sections fetch live data from FastAPI and show proper empty/error states when no data exists.

### Phase 4 — Settings Alignment & Demo Tag Cleanup
- **Objective:** Align Settings UI with `UserSettingsSchema` and remove misleading demo badges in live mode.
- **Tasks:** Update `Settings` type, `remote.settings.{get,save}`, and `_app.settings.tsx` to match the 7 backend fields; propagate `save` errors; gate `<DemoTag />` behind `isDemo`.
- **Relevant Files:** `src/lib/types.ts`, `src/lib/services.ts`, `src/routes/_app.settings.tsx`, and route files using `<DemoTag />`.
- **Dependencies:** Backend `/api/v1/settings` (implemented).
- **Expected Outcome:** Saving settings persists all supported fields in PostgreSQL and displays accurate feedback.
- **Acceptance Criteria:** Updating any of the 7 settings fields persists across page reloads; invalid inputs or server errors show an error toast.

### Phase 5 — Frontend Quality Assurance & Testing
- **Objective:** Establish automated test coverage and verify end-to-end workflows.
- **Tasks:** Install frontend dependencies (`npm install`), add Vitest + Testing Library tests for `services.ts` (mocking `fetch` for contract verification), auth guards, `ApiForm`, `TestingPage`, and key routes; run `vitest`, `eslint`, and `vite build`.
- **Relevant Files:** `src/test/*`, `package.json` scripts (`test`, `lint`, `build`).
- **Dependencies:** Phases 1–4 completed.
- **Expected Outcome:** Automated test suite verifies API contracts, auth flows, and UI states.
- **Acceptance Criteria:** `vitest run`, `eslint .`, and `vite build` pass with zero errors.

---

## 12. Testing Status

- **Existing Frontend Tests:** Only 1 test file exists: `APIShield-Frontend/src/test/app-routing.test.tsx` (1 test checking that `/` matches `/_app/`).
- **Executed Checks:** Attempted to run `npx vitest run` and `npx tsc --noEmit` in `APIShield-Frontend/`, **but `APIShield-Frontend/node_modules` is not installed** in this workspace (and `bun` is not installed). Because modifying dependencies is prohibited during this audit, frontend tests and TypeScript compilation **could not be executed** and remain **unverified**.
- **Backend Tests:** `APIShield-Backend/tests/` contains 19 test files (`test_auth.py`, `test_apis.py`, `test_testing.py`, `test_monitoring.py`, `test_predictions.py`, `test_explainability.py`, `test_alerts_reports_settings.py`, `test_ml_endpoints.py`, etc.). Not executed during this frontend-focused read-only audit.
- **Missing Frontend Tests:** Service-layer contract tests, authentication/route-guard tests, form validation tests (`ApiForm`, `TestingPage`), component rendering tests (loading/empty/error states), and end-to-end integration tests.

---

## 13. Final Completion Roadmap

Execute in this exact order:

1. **Install frontend dependencies** (`npm install` in `APIShield-Frontend/`) and verify baseline `npm test` & `npm run build`.
2. **Phase 1: Critical Service & Contract Fixes** (`services.ts`, `types.ts`, `_app.testing.tsx`, `test-runner.tsx`).
3. **Phase 2: Authentication & Session Management** (`me()`, `logout()`, `_app.tsx` guard, `layout.tsx` `UserMenu`, 401 handling).
4. **Phase 3A: Fleet Monitoring Integration** (`_app.monitoring.tsx`, `_app.index.tsx`, `_app.apis.$id.index.tsx` performance tab).
5. **Phase 3B: Root-Cause Diagnostics Integration** (`_app.analysis.index.tsx`, `_app.analysis.$id.tsx`).
6. **Phase 3C: MLOps Integration (Experiments & Model Registry)** (`_app.experiments.tsx`, `_app.models.tsx`).
7. **Phase 3D: Reports & CSV Export Integration** (`_app.reports.tsx`).
8. **Phase 4: Settings Alignment & Demo Tag Cleanup** (`_app.settings.tsx`, `<DemoTag />` gating).
9. **Phase 5: Frontend QA & Automated Test Suite** (service tests, auth tests, component tests, lint, production build).

---

## 14. Immediate Next Task

**Recommended Next Task:** **Phase 1 — Critical Service & Contract Fixes** (`APIShield-Frontend/src/lib/services.ts`, `src/lib/types.ts`, `src/routes/_app.testing.tsx`, `src/components/test-runner.tsx`).

**Why this must be done first:**
1. Right now, `remote.apis.get` drops required fields like `maxLatencyMs` and `riskThreshold`, which causes a runtime crash on `/apis/$id` and data loss on `/apis/$id/edit`.
2. Silent mock fallbacks in `services.ts` (`...mock` spread and `catch` blocks returning `db.*`) hide real HTTP/401/validation errors, making it impossible to test or debug authentication (Phase 2) or any other integration reliably.
3. Fixing the `riskThreshold` (0–1 vs 0–100), ad-hoc `secret` payload, and saved-API test body ensures core API management and testing work cleanly before layering on auth guards and remaining modules.
