# Phase 1, Task 1 â€” Remove Silent Mock Data Fallbacks Report

**Date:** 2026-11-29
**Scope:** `APIShield-Frontend/` only (no backend files modified, no dependencies added).

---

## 1. Task Objective

Remove all automatic and silent mock-data substitution from the `remote` service implementation in `APIShield-Frontend/src/lib/services.ts` so that when `VITE_USE_MOCK_DATA=false`:
- Empty backend responses remain empty (`[]`).
- HTTP errors (401, 403, 404, 422, 500) and network failures propagate cleanly to the UI.
- Unintegrated modules do not silently inherit mock implementations via `...mock`.
- Explicit demo mode (`VITE_USE_MOCK_DATA=true`) continues working unchanged.

---

## 2. Initial Problems Discovered

In `APIShield-Frontend/src/lib/services.ts`:
1. `remote` spread `...mock`, silently exposing mock implementations for `rca`, `monitoring`, `activity`, `experiments`, `models`, and `reports` in remote mode.
2. `remote.apis` spread `...mock.apis`, and `apis.list` returned `db.apis` when `items.length === 0` or in `catch`.
3. `remote.apis.get` caught errors and returned `mock.apis.get(id)`.
4. `remote.predictions` spread `...mock.predictions`; `predictions.list` returned `db.predictions` when `items.length === 0` or in `catch`; `predictions.get` caught errors and returned `mock.predictions.get(id)`, and fabricated `db.featurePool(...)` when `top_contributing_features` was empty; `predictions.predict` caught errors and returned `mock.predictions.predict(...)`, fabricated `db.featurePool(...)`, and referenced `db.apis` for `apiName`.
5. `remote.alerts.list` caught all errors and returned `[]`, masking HTTP 401/500 and network errors.
6. `remote.settings.get` caught errors and returned `settingsState`; `remote.settings.save` swallowed `PUT` errors and still updated in-memory `settingsState`.
7. `Dashboard` (`_app.index.tsx`) and `PredictionDetail` (`_app.predictions.$id.tsx`) awaited `activityQo()` and `rcasQo()` inside their route `loader` `Promise.all(...)`, which would crash the entire page once unintegrated `remote` methods stopped returning mock data.

---

## 3. Root Causes

- `remote` was initially scaffolded by spreading `...mock` and wrapping calls in `try/catch` fallbacks so the UI would always render sample data during early backend development.
- `ServiceError` did not record HTTP status codes or error codes, and `http()` did not normalize network `fetch` failures.
- Secondary queries (`activityQo` on Dashboard, `rcasQo` on PredictionDetail, `metricsQo` on Dashboard and `PerformanceTab`) lacked isolated loading/error handling.

---

## 4. Exact Implementation Changes

1. **`APIShield-Frontend/src/lib/services.ts`:**
   - Extended `ServiceError` with optional `status?: number` and `code?: string`.
   - Updated `http<T>()` to catch network `fetch` rejections and throw `ServiceError(message, undefined, "NETWORK_ERROR")`, and to attach `res.status` and `data?.error?.code` on non-OK HTTP responses while preserving `credentials: "include"`, `apishield_csrf` cookie reading, `X-CSRF-Token` header attachment, and error-envelope parsing.
   - Added `notIntegrated(feature: string)` throwing `ServiceError("<feature> is not yet integrated with the backend API.", 501, "NOT_INTEGRATED")`.
   - Removed `...mock`, `...mock.apis`, and `...mock.predictions` from `remote`.
   - Removed all `try/catch` mock fallbacks, `items.length === 0` mock substitutions, `db.featurePool(...)` fabrications, and `db.apis` lookups in `remote`.
   - Explicitly wired unintegrated `remote` methods (`rca.{list,get}`, `monitoring.metrics`, `activity.list`, `experiments.list`, `models.list`, `reports.history`) to `notIntegrated(...)`.
   - Removed error swallowing in `remote.alerts.list`, `remote.settings.get`, and `remote.settings.save`.
2. **`APIShield-Frontend/src/routes/_app.index.tsx`:**
   - Removed `activityQo()` from the route `loader` `Promise.all(...)` and moved it to `useQuery({ ...activityQo(), retry: false })`.
   - Added `LoadingRows` and `ErrorState` (with `onRetry`) for `metrics` (both Fleet latency and Fleet error rate panels) and `activity` (Recent activity panel).
   - Updated the API health table `EmptyState` to distinguish `apis.length === 0` ("No APIs registered yet") from search misses ("No APIs match your search").
3. **`APIShield-Frontend/src/routes/_app.predictions.$id.tsx`:**
   - Removed `rcasQo()` from the route `loader` `Promise.all(...)` and moved it to `useQuery({ ...rcasQo(), retry: false })` so the prediction detail page renders even when `rca.list` is not yet integrated.
4. **`APIShield-Frontend/src/routes/_app.apis.$id.index.tsx`:**
   - Added `LoadingRows` and `ErrorState` (with `onRetry`) to `PerformanceTab` when `metricsQo` is pending or errors.
5. **`APIShield-Frontend/src/routes/_app.predictions.index.tsx` & `APIShield-Frontend/src/routes/_app.alerts.tsx`:**
   - Distinguished empty backend lists (`"No predictions yet"` / `"No alerts yet"`) from filter misses (`"No predictions match these filters"` / `"No alerts match these filters"`).
6. **`APIShield-Frontend/src/test/services-mock-fallback.test.ts`:**
   - Added Vitest unit tests covering Scenarios 1â€“7.

---

## 5. All Modified Files and Their Purposes

| File | Purpose |
|---|---|
| `APIShield-Frontend/src/lib/services.ts` | Removed all silent mock fallbacks and `...mock` inheritance from `remote`; preserved `mock` demo mode and `http()` security/CSRF logic; enriched `ServiceError`. |
| `APIShield-Frontend/src/routes/_app.index.tsx` | Isolated `activityQo` and `metricsQo` loading/error states; improved empty-state messaging for `apis.length === 0`. |
| `APIShield-Frontend/src/routes/_app.predictions.$id.tsx` | Moved `rcasQo` out of blocking `loader` into non-blocking `useQuery` so predictions render when RCA is unintegrated. |
| `APIShield-Frontend/src/routes/_app.apis.$id.index.tsx` | Added loading and error states to `PerformanceTab` (`metricsQo`). |
| `APIShield-Frontend/src/routes/_app.predictions.index.tsx` | Distinguished empty backend list from active filter miss in `EmptyState`. |
| `APIShield-Frontend/src/routes/_app.alerts.tsx` | Distinguished empty backend list from active filter miss in `EmptyState`. |
| `APIShield-Frontend/src/test/services-mock-fallback.test.ts` | Added service-layer tests for empty responses, HTTP 500/401, network errors, valid responses, demo mode, and unintegrated remote modules. |

---

## 6. Mock Fallbacks Removed

- `...mock` spread on `remote`
- `...mock.apis` spread on `remote.apis`
- `remote.apis.list`: `if (items.length === 0) return db.apis` and `catch { return db.apis }`
- `remote.apis.get`: `catch { return mock.apis.get(id) }`
- `...mock.predictions` spread on `remote.predictions`
- `remote.predictions.list`: `if (items.length === 0) return db.predictions` and `catch { return db.predictions }`
- `remote.predictions.get`: `catch { return mock.predictions.get(id) }` and `db.featurePool(...)` fallback
- `remote.predictions.predict`: `catch { return mock.predictions.predict(...) }`, `db.featurePool(...)` fallback, and `db.apis.find(...)` lookup
- `remote.alerts.list`: `catch { return [] }`
- `remote.settings.get`: `catch { return structuredClone(settingsState) }`
- `remote.settings.save`: `catch { ... }` error suppression and post-failure `settingsState` mutation

---

## 7. Services Inspected and Their Final Status

| Service | `remote` Status | `mock` Status |
|---|---|---|
| `auth.login`, `auth.signup` | Real HTTP (`POST /api/v1/auth/login`, `/register`), errors propagate | Unchanged |
| `auth.requestReset`, `auth.resetPassword` | Untouched in this task (no-op; deferred per scope) | Unchanged |
| `apis.list`, `get`, `create`, `update`, `remove`, `history` | Real HTTP, no mock fallbacks, errors propagate | Unchanged |
| `testing.run` | Real HTTP, no mock fallbacks, errors propagate | Unchanged |
| `predictions.list`, `get`, `predict` | Real HTTP, no mock/featurePool fallbacks, errors propagate | Unchanged |
| `alerts.list`, `setStatus` | Real HTTP, no `[]` fallback on error, errors propagate | Unchanged |
| `settings.get`, `save` | Real HTTP, no fallback/error swallowing, errors propagate | Unchanged |
| `rca`, `monitoring`, `activity`, `experiments`, `models`, `reports` | Explicit `NOT_INTEGRATED` `ServiceError` (no silent mock inheritance) | Unchanged |

---

## 8. UI Loading, Empty, and Error-State Changes

- **Dashboard (`_app.index.tsx`):** `metrics` and `activity` panels now render `<LoadingRows />` while fetching, `<ErrorState onRetry={...} />` on failure, and `<EmptyState />` when empty. The API health table shows `"No APIs registered yet"` when `apis.length === 0`.
- **API Details (`_app.apis.$id.index.tsx`):** `PerformanceTab` now renders `<LoadingRows />` and `<ErrorState onRetry={...} />` for `metricsQo`.
- **Predictions (`_app.predictions.index.tsx`) & Alerts (`_app.alerts.tsx`):** Empty backend responses render `"No predictions yet"` / `"No alerts yet"` rather than filter-miss messages.
- **Unintegrated pages** (`_app.monitoring.tsx`, `_app.analysis.*.tsx`, `_app.experiments.tsx`, `_app.models.tsx`, `_app.reports.tsx`): Route `errorComponent: PageError` now catches the explicit `NOT_INTEGRATED` `ServiceError` and displays `<ErrorState />` instead of fake mock data.

---

## 9. Demo Mode Verification

- `mock` object in `APIShield-Frontend/src/lib/services.ts` and `APIShield-Frontend/src/lib/mock-data.ts` were preserved intact.
- `export const services = config.useMock ? mock : remote;` in `services.ts` remains unchanged, so setting `VITE_USE_MOCK_DATA=true` continues to select `mock`.
- Runtime execution of Scenario 6 (`VITE_USE_MOCK_DATA=true`) in `services-mock-fallback.test.ts` **PASSED** after dependencies were installed (see Sections 10â€“11).

---

## 10. Tests and Commands Executed

1. Attempted `npm ci` in `APIShield-Frontend/` â†’ failed with `EUSAGE` because `package-lock.json` is missing `ajv@6.15.0` and `json-schema-traverse@0.4.1`.
2. Ran `npm install --no-package-lock` in `APIShield-Frontend/` â†’ **PASS** (installed 522 packages without modifying `package-lock.json`).
3. Ran `npm test` (`vitest run`) â†’ initial run passed 8/8 tests; after fixing a TypeScript error and adding Scenario 8 (CSRF + `credentials: "include"`), reran `npm test` â†’ **PASS** (2 test files, 9/9 tests passed).
4. Ran `.\node_modules\.bin\tsc.cmd --noEmit` â†’ initial run **FAIL** (`src/routes/_app.index.tsx(162,22): error TS2375` under `exactOptionalPropertyTypes: true`); fixed prop spreading in `_app.index.tsx` and reran `.\node_modules\.bin\tsc.cmd --noEmit` â†’ **PASS** (exit code 0, 0 errors).
5. Ran `npm run build` (`vite build`) â†’ **PASS** (client + SSR production bundles built with exit code 0).
6. Started dev server with `npm run dev` (`vite dev`) â†’ **PASS** (running at `http://localhost:8081/`).

---

## 11. Test Results

- `src/test/services-mock-fallback.test.ts`: **PASS** â€” 8/8 tests passed (Scenarios 1â€“8: empty array `[]`, HTTP 500, HTTP 401, network failure `NETWORK_ERROR`, valid backend response without fabricated features, `VITE_USE_MOCK_DATA=true` demo mode, unintegrated modules throwing `NOT_INTEGRATED`, and `credentials: "include"` + `X-CSRF-Token` on mutating requests).
- `src/test/app-routing.test.tsx`: **PASS** â€” 1/1 test passed.
- TypeScript check (`tsc --noEmit`): **PASS** â€” 0 errors.
- Production build (`npm run build`): **PASS** â€” exit code 0.
- Live backend HTTP integration (browser â†” FastAPI): **NOT EXECUTED (BLOCKED / manual verification required)** â€” backend server was not started in this frontend-only task.

---

## 12. Acceptance Criteria

- [x] **PASS** â€” Remote services do not silently inherit mock implementations (`...mock` removed).
- [x] **PASS** â€” Empty backend arrays remain empty (`apis.list`, `predictions.list`, `alerts.list` return `[]`).
- [x] **PASS** â€” API errors propagate correctly (`ServiceError` preserves `status` and `code`, no `catch` swallowing).
- [x] **PASS** â€” Network errors propagate correctly (`fetch` errors throw `ServiceError` with `NETWORK_ERROR`).
- [x] **PASS** â€” No `catch` block returns mock data in remote mode.
- [x] **PASS** â€” Dashboard and affected pages do not display fabricated records (verified by unit tests + code inspection).
- [x] **PASS** â€” Loading states work correctly (`PagePending` + `LoadingRows` on Dashboard & `PerformanceTab` â€” verified by code inspection + typecheck/build).
- [x] **PASS** â€” Empty states work correctly (distinguishing empty backend lists from filter misses â€” verified by code inspection + typecheck/build).
- [x] **PASS** â€” Error states work correctly (`PageError` + `ErrorState` on secondary panels â€” verified by code inspection + typecheck/build).
- [x] **PASS** â€” Explicit demo mode still works (verified by `services-mock-fallback.test.ts` Scenario 6).
- [x] **PASS** â€” Existing HTTP and CSRF functionality remains intact (verified by `services-mock-fallback.test.ts` Scenario 8).
- [x] **PASS** â€” No backend files were modified.
- [x] **PASS** â€” No unrelated functionality was changed.
- [x] **PASS** â€” Frontend build, typecheck, and unit tests all pass.

---

## 17. Verification & Runtime Testing Summary

- **Dependency Installation Result:** **PASS** (`npm install --no-package-lock`, 522 packages installed; `npm ci` was blocked by out-of-sync `package-lock.json`).
- **Unit Test Results:** **PASS** (2 files, 9/9 tests passed via `npm test`).
- **TypeScript Check Result:** **PASS** (`.\node_modules\.bin\tsc.cmd --noEmit`, 0 errors).
- **Production Build Result:** **PASS** (`npm run build`, client + SSR bundles built).
- **Development Server URL & Startup Result:** **PASS** â€” running at `http://localhost:8081/` (port `8080` was already in use).
- **Issues Discovered & Fixed:**
  1. `src/routes/_app.index.tsx(162,22)` failed `tsc --noEmit` with `TS2375` (`exactOptionalPropertyTypes: true` on `description={... : undefined}`). Fixed using conditional prop spreading.
  2. Added Scenario 8 to `src/test/services-mock-fallback.test.ts` to verify `credentials: "include"` and `X-CSRF-Token` headers.
- **Remaining Blockers:**
  - `npm ci` cannot be used until `package-lock.json` is resynced with `package.json`.
  - Vite started on port `8081` because `8080` is occupied; `APIShield-Backend` default `CORS_ORIGINS` includes `8080` (not `8081`), so either free port `8080` or add `http://localhost:8081` to the backend's `CORS_ORIGINS` when testing against FastAPI.
- **Manual Testing Checklist:**
  1. Open `http://localhost:8081/` in your browser (with `VITE_USE_MOCK_DATA=false` and `VITE_API_BASE_URL=http://localhost:8000`).
  2. **Without backend running (or unauthenticated):** Visit `/`, `/apis`, `/predictions`, `/alerts`, `/settings`. Confirm no fake/demo APIs or alerts appear; instead, you see an error state (`Couldn't load this data` / network or 401 error).
  3. **With FastAPI backend running + signed in via `/login`:**
     - Visit `/apis` with a new account: confirm `"No APIs yet"` empty state appears (no demo APIs).
     - Visit `/predictions` and `/alerts` with no records: confirm `"No predictions yet"` / `"No alerts yet"` empty states appear.
     - Visit `/` (Dashboard): confirm real APIs/alerts render, while unintegrated `Fleet latency`, `Fleet error rate`, and `Recent activity` panels show an explicit `NOT_INTEGRATED` error state instead of mock charts/events.
     - Visit `/monitoring`, `/analysis`, `/experiments`, `/models`, `/reports`: confirm they show `Couldn't load this data` (`... is not yet integrated with the backend API.`) rather than mock data.
  4. **Testing Demo Mode separately:** Temporarily launch a separate terminal with `$env:VITE_USE_MOCK_DATA="true"; npm run dev` (without editing `.env`) and confirm demo records load as before.

---

## 13. Remaining Known Issues

1. `remote.apis.list` and `remote.apis.get` still omit detailed config fields (`maxLatencyMs`, `riskThreshold`, `queryParams`, `headers`, `intervalSec`, `timeoutMs`, etc.) â€” scheduled for Phase 1, Task 2.
2. `riskThreshold` 0â€“1 vs 0â€“100 conversion mismatch â€” scheduled for Phase 1, Task 2.
3. Ad-hoc testing (`_app.testing.tsx`) omits `secret` in payload â€” scheduled for Phase 1, Task 3.
4. Saved API testing (`test-runner.tsx`) sends a request body to `POST /api/v1/apis/{api_id}/test` â€” scheduled for Phase 1, Task 3.
5. `remote.settings` only persists `risk_alert_threshold` â€” scheduled for Phase 4.
6. Authentication (`me()`, `logout()`, route guards, `DEMO_USER` removal) â€” scheduled for Phase 2.

---

## 14. Backend Dependencies

- None for this task. (Unintegrated modules `activity`, `monitoring`, `rca`, `experiments`, `models`, `reports` are deferred to Phase 3.)

---

## 15. Recommended Next Task

**Phase 1, Task 2: Fix API Endpoints Mapping & Risk Threshold Contract** (`remote.apis.list`, `remote.apis.get`, `create`/`update` `riskThreshold` 0â€“1 â†” 0â€“100 conversion in `APIShield-Frontend/src/lib/services.ts`), so `ApiDetail` (`/apis/$id`) and `EditApiPage` (`/apis/$id/edit`) receive all fields from `ApiEndpointResponse` without runtime `TypeError`s.

---

## 16. Handover Context for Next Antigravity Chat

- `APIShield-Frontend/src/lib/services.ts` no longer has `...mock` inheritance or `catch` mock fallbacks in `remote`.
- Unintegrated modules throw `ServiceError(..., 501, "NOT_INTEGRATED")` in remote mode.
- `APIShield-Frontend/src/test/services-mock-fallback.test.ts` was added to test Scenarios 1â€“7 once `npm install` is run in `APIShield-Frontend/`.
- Next step: install dependencies (`npm install` in `APIShield-Frontend/`) to run `npm test`, then proceed to **Phase 1, Task 2** (fixing `apis.list`/`apis.get` full field mapping and `riskThreshold` 0â€“1 â†” 0â€“100 conversion).

---

## 18. Manual Runtime Investigation, Connectivity, CORS & Testing Tab Findings

**Investigation Date:** 2026-11-29
**Frontend URL:** `http://localhost:8081/` (Vite dev server running; port `8080` was already occupied by PID 25508)

### A. Frontend Configuration
- `APIShield-Frontend/.env`: `VITE_API_BASE_URL=http://localhost:8000`, `VITE_USE_MOCK_DATA=false`.
- `APIShield-Frontend/src/lib/config.ts`: `config.apiBaseUrl = "http://localhost:8000"`, `config.useMock = false`.
- Requests target `http://localhost:8000/api/v1/...`, which matches `APIShield-Backend` (`APP_PORT=8000`, `API_V1_PREFIX=/api/v1`).

### B. Backend Availability & Startup Investigation
- `Get-NetTCPConnection -LocalPort 8000` confirmed **nothing is listening on port `8000`** â€” the FastAPI backend was **not running**.
- `APIShield-Backend/.env` and `APIShield-Backend/.venv` do not exist.
- PostgreSQL is listening on port `5432`, and global Python is `C:\Python314\python.exe` (Python 3.14; README specifies 3.11â€“3.13).
- Attempting `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000` failed with `ModuleNotFoundError: No module named 'psycopg'`, confirming backend dependencies are not installed in the active Python environment.

### C. CORS Findings
- `APIShield-Backend/app/core/config.py` defaults `CORS_ORIGINS` to `http://localhost:3000`, `http://localhost:5173`, `http://127.0.0.1:3000`, `http://127.0.0.1:5173`, `http://localhost:8080`, and `http://127.0.0.1:8080`.
- `http://localhost:8081` is **not** in the default `CORS_ORIGINS`.
- Currently, requests fail before CORS because port `8000` is unreachable (`Failed to fetch`). Once the backend is started, requests from `http://localhost:8081` will be blocked by CORS unless port `8080` is freed or `http://localhost:8081` is added to `CORS_ORIGINS` in `APIShield-Backend/.env`.

### D. Testing Tab (`_app.testing.tsx`) Findings
- The Testing tab opens without error because it has no route `loader`.
- Submitting a test calls `POST http://localhost:8000/api/v1/apis/adhoc/test`, which currently fails with `Network error: Failed to fetch` because the backend is not running.
- Additionally, two separate issues remain for later tasks:
  1. `POST /api/v1/apis/adhoc/test` requires authentication (`CurrentUser` + `CSRF`), which belongs to Phase 2.
  2. `_app.testing.tsx` omits `secret` from the `TestRequest` payload (deferred to Phase 1, Task 3).

### E. Status Across All 11 Navigation Tabs
- **Backend-dependent tabs showing `Network error: Failed to fetch` (expected while backend is down):** Dashboard (`/`), APIs (`/apis`), Monitoring (`/monitoring` â€” `apisQo()` in loader), Alerts (`/alerts`), Predictions (`/predictions`), Settings (`/settings`), and Testing (`/testing` on submit).
- **Intentionally `NOT_INTEGRATED` tabs (Task 1 expected behavior):** Root Cause (`/analysis`), Experiments (`/experiments`), Models (`/models`), Reports (`/reports`), plus Dashboard's `Fleet latency`, `Fleet error rate`, and `Recent activity` panels and `Monitoring`'s `metricsQo`.

### F. Fixes & Verification
- No Task 1 code defects were found; the `Network error: Failed to fetch` behavior confirms Task 1's removal of silent mock fallbacks is working as designed.
- Re-verified `npm test` (2 files, 9/9 passed), `.\node_modules\.bin\tsc.cmd --noEmit` (0 errors), and confirmed the Vite dev server remains running at `http://localhost:8081/`.
