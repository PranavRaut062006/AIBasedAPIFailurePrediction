# APIShield — Comprehensive Project Handover Guide

> **Document Classification:** Comprehensive Academic Project Handover & Technical Specification  
> **Repository:** `AIBasedAPIFailurePrediction`  
> **Active Branch:** `integration`  
> **Platform Version:** APIShield v0.1.0  
> **Primary Technology Stack:** FastAPI, PostgreSQL / SQLite, scikit-learn, MLflow, DVC, React 19, Vite, TanStack Router  
> **Intended Audience:** Academic Evaluators, Capstone Project Examiners, Full-Stack Engineers, MLOps Engineers

---

## Table of Contents

1. [Executive Summary & Project Objectives](#1-executive-summary--project-objectives)
2. [Problem Statement & Proposed Solution](#2-problem-statement--proposed-solution)
3. [System Architecture, Architecture Diagram & Data Flow](#3-system-architecture-architecture-diagram--data-flow)
4. [Repository Structure & Directory Layout](#4-repository-structure--directory-layout)
5. [Technology Stack & Architectural Roles](#5-technology-stack--architectural-roles)
6. [Backend Architecture, Database Models & API Endpoints](#6-backend-architecture-database-models--api-endpoints)
7. [Frontend Architecture, Routes, Components & Workflows](#7-frontend-architecture-routes-components--workflows)
8. [Machine Learning Architecture, Telemetry Features & Explainability](#8-machine-learning-architecture-telemetry-features--explainability)
9. [MLOps Implementation: DVC, MLflow, Serving & Monitoring](#9-mlops-implementation-dvc-mlflow-serving--monitoring)
10. [Database Configuration, Schema Initialization & SQLite Fallback](#10-database-configuration-schema-initialization--sqlite-fallback)
11. [Environment Variables & Configuration](#11-environment-variables--configuration)
12. [Complete Windows Setup Instructions from Fresh Clone](#12-complete-windows-setup-instructions-from-fresh-clone)
13. [Step-by-Step Execution, Startup & Test Commands](#13-step-by-step-execution-startup--test-commands)
14. [Demo Credentials & Presentation Demonstration Script](#14-demo-credentials--presentation-demonstration-script)
15. [API Documentation & Representative HTTP Request Examples](#15-api-documentation--representative-http-request-examples)
16. [Verification, Test Suites & Verification Taxonomy](#16-verification-test-suites--verification-taxonomy)
17. [Existing Reports & Documentation Index](#17-existing-reports--documentation-index)
18. [Assumptions, Limitations, Security & Future Work](#18-assumptions-limitations-security--future-work)
19. [Troubleshooting Guide](#19-troubleshooting-guide)
20. [Conclusion](#20-conclusion)

---

## 1. Executive Summary & Project Objectives

**APIShield** is an AI-driven API failure prediction, telemetry monitoring, root-cause diagnostics, and MLOps platform developed as an academic demonstration capstone project.

### Core Objectives
1. **Proactive Failure Prediction:** Shift from reactive incident alerting to predictive risk assessment by evaluating chronological telemetry degradation patterns before catastrophic outages occur.
2. **Transparent Explainability:** Provide engineers with local interpretable explanations (using dynamic SHAP and LIME algorithms) detailing which features drove a high-risk prediction.
3. **Automated Root-Cause Diagnostics:** Combine machine learning predictions with rule-based heuristics to identify confirmed facts, infer latency degradation, and produce actionable remediation advice.
4. **Reproducible MLOps Lifecycle:** Implement automated data version control (DVC), experiment tracking and model registry management (MLflow), automated retraining pipelines, and group fairness evaluations (Fairlearn & IBM AIF360).
5. **Seamless Full-Stack Integration:** Deliver a responsive client dashboard (React, Vite, TanStack Router) communicating with a robust backend (FastAPI, SQLAlchemy, SQLite/PostgreSQL) over secure session-based cookie authentication with CSRF protection.

> [!NOTE]
> **Academic Demonstration Notice:** This platform is designed and evaluated using synthetic baseline telemetry datasets and seeded demonstration scenarios. It is not connected to a live production multi-region cloud cluster. All prediction scores represent estimated failure likelihood based on sliding-window statistical degradation.

---

## 2. Problem Statement & Proposed Solution

### The Problem
Modern distributed architectures rely heavily on external and internal REST APIs. Conventional monitoring systems exhibit significant shortcomings:
- **Reactive Alerting:** Alerts trigger only after 5xx error spikes or latency thresholds are breached, causing user-facing downtime.
- **Alert Fatigue:** Static threshold alerts frequently fire during transient micro-spikes, leading teams to silence notifications.
- **Black-Box Opacity:** When complex ML models predict failures, operational teams lack the interpretability required to determine why an alert fired or how to fix it.
- **Uncontrolled Model Lifecycles:** Ad-hoc ML scripts lack data versioning, lineage tracking, experiment auditing, and regression safeguards, risking degraded serving models in production.

### The APIShield Solution
APIShield addresses these operational gaps through a multi-tiered architecture:
1. **Sliding-Window Telemetry Engineering:** Continuously transforms raw request/response observations (latency, status codes, error patterns) into a chronological 15-feature tabular vector.
2. **Gated Candidate Model Promotion:** Evaluates candidate `RandomForestClassifier` models against a deterministic `RuleBasedBaseline`. A candidate is promoted to production only if its test F1-score exceeds the baseline and passes fairness constraints.
3. **Dual Explainability Engine:** Generates on-demand local feature attributions via both SHAP (`TreeExplainer`) and LIME (`LimeTabularExplainer`), showing whether response time variance or 5xx frequency increased failure risk.
4. **Resilient Local Demonstration:** Supports instant startup without third-party cloud dependencies by gracefully falling back from PostgreSQL to an embedded SQLite database in non-production environments.

---

## 3. System Architecture, Architecture Diagram & Data Flow

### High-Level Architecture

```mermaid
flowchart TD
    subgraph ClientLayer["Frontend Client (React 19 / Vite)"]
        UI["Web Dashboard :5173"]
        State["TanStack Query + Router"]
        ClientService["services.ts (Remote API Client)"]
        UI --> State
        State --> ClientService
    end

    subgraph SecurityLayer["Security & Gateway (FastAPI)"]
        CORS["CORS Middleware"]
        SessionMgr["Session Auth (apishield_session)"]
        CSRFMgr["CSRF Verifier (apishield_csrf / X-CSRF-Token)"]
        RateLimiter["In-Memory Rate Limiter"]
    end

    subgraph ServiceLayer["Backend Services (FastAPI :8000)"]
        AuthSvc["AuthService (Argon2id)"]
        ApiSvc["ApiService (CRUD + Ownership)"]
        TestSvc["TestExecutionService (HTTP Probing)"]
        MonSvc["MonitoringService (Scheduler)"]
        PredSvc["PredictionService (Serving Model)"]
        DiagSvc["DiagnosticService (RCA Rules)"]
        ReportSvc["ReportService (CSV Export)"]
        MLOpsSvc["RetrainingService & ModelRegistry"]
    end

    subgraph MLLayer["Machine Learning & MLOps"]
        Model["RandomForestClassifier (latest_model.joblib)"]
        Baseline["RuleBasedBaseline"]
        SHAP["SHAP TreeExplainer"]
        LIME["LIME TabularExplainer"]
        MLflow["MLflow SQLite Store (mlruns.db)"]
        DVC["DVC Pipeline (dvc.yaml / dvc.lock)"]
    end

    subgraph DataLayer["Storage Layer"]
        DB[("Database (PostgreSQL / SQLite fallback)")]
    end

    ClientService -- "HTTP + Cookies" --> CORS
    CORS --> SessionMgr
    SessionMgr --> CSRFMgr
    CSRFMgr --> RateLimiter
    RateLimiter --> ServiceLayer

    AuthSvc --> DB
    ApiSvc --> DB
    TestSvc --> DB
    MonSvc --> TestSvc
    PredSvc --> Model
    PredSvc --> Baseline
    PredSvc --> SHAP
    PredSvc --> LIME
    PredSvc --> DB
    DiagSvc --> DB
    ReportSvc --> DB
    MLOpsSvc --> MLflow
    MLOpsSvc --> DVC
    MLOpsSvc --> DB
```

### Telemetry & Prediction Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Operator / Demo User
    participant Frontend as APIShield Frontend
    participant API as FastAPI Backend
    participant Probe as Test Execution Service
    participant Feat as Feature Extractor
    participant ML as Prediction Engine
    participant Expl as Explainability (LIME/SHAP)
    participant DB as Database (SQLite/PostgreSQL)

    User->>Frontend: Trigger API Test / View Dashboard
    Frontend->>API: POST /api/v1/apis/{id}/test (with CSRF header)
    API->>Probe: Dispatch HTTP Probe to Target URL
    Probe->>DB: Save TestResultRecord (latency, status, headers)
    Probe-->>API: Test Result Payload
    API-->>Frontend: HTTP 200 (Test Completed)

    Note over API,ML: Real-Time Prediction Request
    Frontend->>API: POST /api/v1/predictions/{id}/predict?explain_method=shap
    API->>Feat: Extract 15 Chronological Features from DB
    Feat->>ML: Pass Feature Vector
    ML->>ML: Evaluate RandomForestClassifier (Fallback to Baseline if unpromoted)
    ML->>Expl: Generate Local Feature Attributions (SHAP/LIME)
    Expl-->>ML: Feature Weights & Directionality
    ML->>DB: Persist PredictionRecord
    ML-->>API: PredictionResponse (risk_score, risk_level, explanation)
    API-->>Frontend: HTTP 200 (Rendered Gauge + Feature Impact Waterfall)
```

---

## 4. Repository Structure & Directory Layout

```text
AIBasedAPIFailurePrediction/
├── APIShield-Backend/                 # FastAPI Backend & MLOps Core
│   ├── airflow/                       # Apache Airflow DAGs (local pipeline automation)
│   │   └── dags/
│   │       ├── dag_telemetry_prep.py  # Feature preparation & validation DAG
│   │       └── dag_model_training.py  # Automated model retraining DAG
│   ├── app/
│   │   ├── api/
│   │   │   ├── deps.py                # Dependency injection (Auth, DB, CSRF, RateLimit)
│   │   │   └── v1/
│   │   │       ├── endpoints/         # 11 REST endpoint routers
│   │   │       │   ├── alerts.py      # Alert listing and status modification
│   │   │       │   ├── apis.py        # Monitored API endpoint CRUD
│   │   │       │   ├── auth.py        # Registration, login, session, logout, CSRF
│   │   │       │   ├── diagnostics.py # Fleet and single API root-cause diagnostics
│   │   │       │   ├── health.py      # /health, /health/live, /health/ready
│   │   │       │   ├── ml.py          # MLflow experiments, models, retraining
│   │   │       │   ├── monitoring.py  # Background telemetry scheduler & metrics
│   │   │       │   ├── predictions.py # Real-time risk predictions & explanations
│   │   │       │   ├── reports.py     # Summary metrics & sanitized CSV exports
│   │   │       │   ├── settings.py    # User configuration persistence
│   │   │       │   └── testing.py     # Ad-hoc and saved API probing engine
│   │   │       └── router.py          # Consolidated API v1 router
│   │   ├── core/                      # Application core (config, security, errors, metrics)
│   │   │   ├── config.py              # Pydantic Settings & environment schemas
│   │   │   ├── errors.py              # Standardized AppException envelope
│   │   │   ├── logging.py             # Redacted JSON-structured logger
│   │   │   ├── metrics.py             # Prometheus metrics registry
│   │   │   ├── middleware.py          # Request ID, rate limiting & CSRF verification
│   │   │   └── security.py            # Argon2id password hashing, Fernet encryption
│   │   ├── db/
│   │   │   ├── base.py                # SQLAlchemy DeclarativeBase
│   │   │   ├── seed.py                # Idempotent academic demo data seeder
│   │   │   └── session.py             # Engine initialization & SQLite fallback logic
│   │   ├── ml/                        # Machine learning & data engineering
│   │   │   ├── candidate_evaluator.py # Experimental candidate model evaluator
│   │   │   ├── dataset.py             # Chronological dataset builder & purge-gap split
│   │   │   ├── diagnostics.py         # Heuristic root-cause analysis engine
│   │   │   ├── explainability.py      # SHAP TreeExplainer & LIME TabularExplainer
│   │   │   ├── fairness.py            # Fairlearn & IBM AIF360 parity metrics
│   │   │   ├── features.py            # 15 chronological sliding-window features
│   │   │   ├── mlflow_tracker.py      # MLflow tracking wrapper
│   │   │   ├── model.py               # RandomForestClassifier & RuleBasedBaseline
│   │   │   ├── model_registry.py      # SQLite model registry management
│   │   │   ├── pipeline.py            # Dataset preparation & training pipeline entrypoints
│   │   │   └── provenance.py          # Model provenance resolver
│   │   ├── models/                    # SQLAlchemy ORM database models
│   │   ├── schemas/                   # Pydantic schemas (BaseCamelModel validation)
│   │   ├── services/                  # Business logic services
│   │   └── main.py                    # FastAPI entrypoint, CORS, lifespan startup
│   ├── artifacts/                     # Versioned ML binaries and metadata
│   │   ├── models/                    # Production model weights and JSON metadata
│   │   └── experimental/              # Isolated experimental candidate outputs
│   ├── data/                          # Versioned telemetry datasets (DVC tracked)
│   │   ├── telemetry_dataset.json     # Production baseline dataset
│   │   └── experimental_telemetry_dataset.json # Experimental evaluation dataset
│   ├── migrations/                    # Alembic database migrations
│   ├── monitoring/                    # Prometheus scraping & Grafana dashboard specs
│   ├── scripts/                       # Verification & helper scripts
│   │   └── verify_full_integration.py # 35-action live HTTP integration test harness
│   ├── tests/                         # 170 automated pytest test suites
│   ├── .env                           # Backend local environment configuration
│   ├── dvc.yaml                       # 4-stage reproducible DVC pipeline definition
│   ├── dvc.lock                       # DVC reproducible pipeline lockfile
│   └── requirements.txt               # Backend Python dependencies
│
├── APIShield-Frontend/                # React 19 / Vite Single-Page Application
│   ├── src/
│   │   ├── components/                # Reusable UI widgets & Radix UI primitives
│   │   │   ├── api-dialog.tsx         # API creation and editing modal
│   │   │   ├── api-form.tsx           # Validated API endpoint form
│   │   │   ├── app-header.tsx         # Header navigation bar
│   │   │   ├── app-sidebar.tsx        # Collapsible side navigation menu
│   │   │   ├── metric-card.tsx        # Stat cards with trend indicators
│   │   │   ├── page-header.tsx        # Standard page title and action container
│   │   │   ├── status-badge.tsx       # Health & risk status badges
│   │   │   └── ui/                    # 40+ Radix UI styled components
│   │   ├── hooks/                     # Custom React hooks (auth, mobile, notifications)
│   │   ├── lib/                       # Utility functions & Tailwind merge
│   │   ├── routes/                    # TanStack Router file-based route tree
│   │   │   ├── _app.tsx               # Authenticated application shell layout
│   │   │   ├── _app.index.tsx         # Main overview dashboard
│   │   │   ├── _app.apis.index.tsx    # Monitored APIs list view
│   │   │   ├── _app.apis.new.tsx      # Register new API route
│   │   │   ├── _app.apis.$id.index.tsx# Single API detailed overview
│   │   │   ├── _app.apis.$id.edit.tsx # Edit existing API route
│   │   │   ├── _app.testing.tsx       # Test runner & probe console
│   │   │   ├── _app.monitoring.tsx    # Latency, throughput, and error charts
│   │   │   ├── _app.predictions.index.tsx # Historical prediction logs
│   │   │   ├── _app.predictions.$id.tsx   # Detailed prediction & LIME/SHAP waterfall
│   │   │   ├── _app.analysis.index.tsx    # Fleet root-cause diagnostics
│   │   │   ├── _app.analysis.$id.tsx      # Single API diagnostics view
│   │   │   ├── _app.alerts.tsx        # Incident alerts lifecycle management
│   │   │   ├── _app.reports.tsx       # Telemetry reports & CSV export
│   │   │   ├── _app.experiments.tsx   # MLflow experiments & retraining console
│   │   │   ├── _app.models.tsx        # Registered models & fairness evaluation
│   │   │   ├── _app.settings.tsx      # System thresholds & alert settings
│   │   │   ├── login.tsx              # User login page
│   │   │   ├── signup.tsx             # User registration page
│   │   │   └── forgot-password.tsx    # Password reset stub
│   │   ├── services/
│   │   │   ├── services.ts            # Centralized API client (mock + remote mode)
│   │   │   ├── mock-data.ts           # In-memory fallback mock dataset
│   │   │   └── types.ts               # TypeScript contract interfaces
│   │   └── test/                      # 52 Vitest unit & integration tests
│   ├── .env                           # Frontend environment configuration
│   ├── package.json                   # Node.js dependencies & scripts
│   ├── vite.config.ts                 # Vite bundler configuration
│   └── vitest.config.ts               # Vitest test runner configuration
│
├── .mlops-cp/                         # Pre-configured Python 3.12/3.13 virtualenv
├── API_CONTRACT.md                    # Authoritative backend-frontend API contract
├── INTEGRATION_REPORT.md              # Full integration verification report
├── PROJECT_HANDOVER_GUIDE.md          # This handover document
└── [Protected Historical Reports]     # Preserved audit & phase documentation files
```

---

## 5. Technology Stack & Architectural Roles

| Layer / Technology | Version | Architectural Role in APIShield |
| :--- | :--- | :--- |
| **Python** | `3.12 / 3.13` | Backend runtime, machine learning training, and test execution. |
| **FastAPI** | `^0.115.0` | Asynchronous high-performance REST API gateway. |
| **Pydantic** | `^2.10.0` | Strict data validation, schema enforcement, and `camelCase` serialization. |
| **SQLAlchemy** | `^2.0.36` | ORM database mapping, transaction control, and dialect abstraction. |
| **PostgreSQL** | `14+` | Primary target relational database for production environments. |
| **SQLite** | `3.x` | Zero-configuration local database fallback for academic demonstration. |
| **Alembic** | `^1.14.0` | Schema migration versioning (revisions `0001` through `0004`). |
| **scikit-learn** | `^1.6.0` | Production `RandomForestClassifier`, feature scalers, and imputation pipelines. |
| **SHAP** | `^0.46.0` | Fast local TreeExplainer feature attributions for random forest models. |
| **LIME** | `^0.2.0` | Model-agnostic local surrogate explainability (`LimeTabularExplainer`). |
| **MLflow** | `^2.19.0` | Experiment logging, metric tracking (F1, AUC), and model registry. |
| **DVC** | `^3.56.0` | Data version control, pipeline reproducibility, and dataset provenance. |
| **Fairlearn** | `^0.12.0` | Demographic parity and equalized odds evaluation across API clusters. |
| **IBM AIF360** | `^0.6.1` | Disparate impact analysis and fairness metric validation. |
| **Apache Airflow** | `3.3.0` | Directed Acyclic Graph (DAG) workflow scheduling for ML retraining. |
| **Prometheus Client** | `^0.21.0` | Metric instrumentation exposing `/metrics` for scrape targets. |
| **Node.js / npm** | `20+ / 10+` | Frontend runtime and package management. |
| **React** | `^19.0.0` | Modern declarative component library. |
| **Vite** | `^6.2.0` | High-speed frontend development server and production bundler. |
| **TanStack Router** | `^1.170.0` | Fully type-safe file-based client routing. |
| **TanStack Query** | `^5.66.0` | Server-state caching, optimistic updates, and background refetching. |
| **Tailwind CSS** | `^4.0.0` | Utility-first responsive dark/light UI design system. |
| **Radix UI** | Latest | Accessible, unstyled UI primitives (dialogs, tooltips, dropdowns). |
| **Vitest** | `^3.0.0` | Fast Vite-native unit and component test runner. |

---

## 6. Backend Architecture, Database Models & API Endpoints

### 6.1 Database Models (`app/models/`)

1. **`User` (`users` table):**
   - Stores user identity (`id`, `email`, `hashed_password`, `name`, `is_active`, `is_superuser`, `created_at`).
   - Uses Argon2id via `pwd_context` for cryptographically secure password hashing.
2. **`UserSession` (`user_sessions` table):**
   - Server-side session tracking (`id`, `user_id`, `token_hash`, `csrf_token`, `expires_at`, `is_revoked`, `ip_address`, `user_agent`).
   - Enables instant server-side revocation upon logout.
3. **`ApiEndpoint` (`api_endpoints` table):**
   - Monitored API configurations (`id`, `user_id`, `name`, `url`, `method`, `headers`, `query_params`, `body`, `timeout_ms`, `interval_sec`, `risk_threshold`, `monitoring`, `health`, `risk`).
4. **`TestResultRecord` (`test_results` table):**
   - Historical probe results (`id`, `api_id`, `user_id`, `status_code`, `latency_ms`, `passed`, `outcome`, `error_message`, `response_body_snippet`, `created_at`).
5. **`PredictionRecord` (`prediction_records` table):**
   - Inference records (`id`, `api_id`, `user_id`, `risk_score`, `risk_level`, `prediction`, `provenance`, `model_version`, `features`, `explanation`, `created_at`).
6. **`AlertRecord` (`alert_records` table):**
   - Operational incidents (`id`, `api_id`, `user_id`, `title`, `description`, `severity`, `status`, `fingerprint`, `source`, `created_at`, `resolved_at`).
7. **`SettingRecord` (`user_settings` table):**
   - User alert preferences (`user_id`, `settings` JSON column: `alert_cooldown_minutes`, `latency_warning_threshold_ms`, `error_rate_threshold_percent`, etc.).

### 6.2 Security, Session Lifecycle & CSRF Architecture

- **Stateful Cookies:** Authentication relies on two cookies:
  - `apishield_session`: HTTP-only cookie storing the random UUIDv4 session token. Inaccessible to JavaScript, defending against XSS credential theft.
  - `apishield_csrf`: Accessible cookie storing the CSRF token.
- **Double-Submit / Header Matching:** On all mutating HTTP calls (`POST`, `PUT`, `PATCH`, `DELETE`), the client reads `apishield_csrf` and attaches its value in the `X-CSRF-Token` HTTP header.
- **SSRF Protection:** `TestExecutionService` validates destination URLs against RFC 1918 private subnets, localhost, and AWS/cloud link-local metadata addresses (`169.254.169.254`), preventing server-side request forgery.

### 6.3 Consolidated API Endpoints

| Method | Endpoint Path | Summary | Auth Required | CSRF Required |
| :--- | :--- | :--- | :---: | :---: |
| `GET` | `/health` | Basic status check | No | No |
| `GET` | `/health/live` | Process liveness check | No | No |
| `GET` | `/health/ready` | Database readiness check | No | No |
| `GET` | `/metrics` | Prometheus metrics scrape endpoint | No | No |
| `POST` | `/api/v1/auth/register` | Register new user account & set session | No | No |
| `POST` | `/api/v1/auth/login` | Authenticate user & set session cookies | No | No |
| `GET` | `/api/v1/auth/me` | Fetch active user profile | Yes | No |
| `POST` | `/api/v1/auth/logout` | Revoke server session & clear cookies | Yes | Yes |
| `GET` | `/api/v1/auth/csrf` | Fetch CSRF token for safe initialization | No | No |
| `GET` | `/api/v1/apis` | List all saved APIs for authenticated user | Yes | No |
| `POST` | `/api/v1/apis` | Create a new monitored API endpoint | Yes | Yes |
| `GET` | `/api/v1/apis/{id}` | Retrieve specific API endpoint details | Yes | No |
| `PUT` / `PATCH` | `/api/v1/apis/{id}` | Update existing API configuration | Yes | Yes |
| `DELETE` | `/api/v1/apis/{id}` | Delete monitored API endpoint | Yes | Yes |
| `POST` | `/api/v1/apis/{id}/test`| Execute test probe on saved API with overrides| Yes | Yes |
| `GET` | `/api/v1/apis/{id}/history`| Fetch historical probe runs for an API | Yes | No |
| `POST` | `/api/v1/apis/adhoc/test`| Execute ad-hoc test without saving API | Yes | Yes |
| `GET` | `/api/v1/monitoring/metrics`| Fetch time-series telemetry charts | Yes | No |
| `GET` | `/api/v1/predictions` | List historical failure predictions | Yes | No |
| `GET` | `/api/v1/predictions/{id}` | Retrieve single prediction details | Yes | No |
| `GET` | `/api/v1/predictions/{id}/explanation` | Dynamic explanation (LIME / SHAP) | Yes | No |
| `POST` | `/api/v1/predictions/{api_id}/predict` | Real-time failure prediction inference | Yes | Yes |
| `GET` | `/api/v1/diagnostics` | Fleet-wide root-cause diagnostics | Yes | No |
| `GET` | `/api/v1/diagnostics/{api_id}` | Single API root-cause diagnostics report | Yes | No |
| `GET` | `/api/v1/alerts` | List operational alerts | Yes | No |
| `PATCH` | `/api/v1/alerts/{id}/status` | Update alert status (`acknowledged`, `resolved`) | Yes | Yes |
| `GET` | `/api/v1/reports/summary` | Telemetry summary metrics report | Yes | No |
| `GET` | `/api/v1/reports/export` | Download sanitized telemetry records as CSV | Yes | No |
| `GET` | `/api/v1/reports/export-csv` | Alias for CSV export | Yes | No |
| `GET` | `/api/v1/settings` | Get user application settings | Yes | No |
| `PUT` | `/api/v1/settings` | Update user application settings | Yes | Yes |
| `GET` | `/api/v1/ml/models` | List MLflow registered models | Yes | No |
| `GET` | `/api/v1/ml/models/serving` | Retrieve active serving model metadata | Yes | No |
| `GET` | `/api/v1/ml/experiments` | List MLflow experiment tracking runs | Yes | No |
| `GET` | `/api/v1/ml/fairness-reports` | Group fairness evaluation metrics | Yes | No |
| `POST` | `/api/v1/ml/training-runs` | Trigger automated model retraining job | Yes | Yes |

---

## 7. Frontend Architecture, Routes, Components & Workflows

### 7.1 Client Architecture & Dual-Mode Operations

The frontend is architected as a React 19 Single Page Application built on TanStack Start / Vite.
- **Remote Mode (`VITE_USE_MOCK_DATA=false`):** All actions issue live HTTP requests to `VITE_API_BASE_URL` (`http://localhost:8000`), attaching cookies and CSRF headers.
- **Mock Mode (`VITE_USE_MOCK_DATA=true`):** Uses an in-memory client-side mock store (`src/services/mock-data.ts`) allowing offline demonstration if the backend is not running.
- **Field Normalization:** `services.ts` translates between frontend decimal risk thresholds (`0.0`–`1.0`) and backend percentage thresholds (`0.0`–`100.0`), and ensures snake_case payload mapping for settings.

### 7.2 Page Routes & Capabilities

| Route Path | Component File | Description & Workflow |
| :--- | :--- | :--- |
| `/login` | `login.tsx` | User login form; captures session cookies on submit. |
| `/signup` | `signup.tsx` | User registration; automatically initiates authenticated session. |
| `/` | `_app.index.tsx` | Main Dashboard showing fleet health, open alerts, risk distribution, and quick actions. |
| `/apis` | `_app.apis.index.tsx` | Fleet directory listing all monitored endpoints with latency and risk status. |
| `/apis/new` | `_app.apis.new.tsx` | New API registration form with validation. |
| `/apis/:id` | `_app.apis.$id.index.tsx` | Endpoint deep-dive showing configuration, recent tests, and historical telemetry. |
| `/apis/:id/edit`| `_app.apis.$id.edit.tsx` | Edit existing API headers, body, thresholds, and interval. |
| `/testing` | `_app.testing.tsx` | Live Test Runner console supporting saved and ad-hoc API probing with header/body overrides. |
| `/monitoring` | `_app.monitoring.tsx` | Interactive Recharts showing latency trends, throughput, and error rates across time ranges. |
| `/predictions`| `_app.predictions.index.tsx` | Historical failure prediction audit log. |
| `/predictions/:id` | `_app.predictions.$id.tsx` | Prediction inspection with interactive toggle between LIME and SHAP waterfall charts. |
| `/analysis` | `_app.analysis.index.tsx` | Fleet-wide root-cause analysis findings and recommendation cards. |
| `/analysis/:id` | `_app.analysis.$id.tsx` | Single API diagnostic facts, rule inferences, and concrete remediation steps. |
| `/alerts` | `_app.alerts.tsx` | Incident management board for acknowledging and resolving operational alerts. |
| `/reports` | `_app.reports.tsx` | High-level summary metrics with one-click sanitized CSV download. |
| `/experiments` | `_app.experiments.tsx` | MLOps experiment runs list with button to trigger on-demand model retraining. |
| `/models` | `_app.models.tsx` | Model registry viewer showing active model version, parameters, and group fairness metrics. |
| `/settings` | `_app.settings.tsx` | Threshold configuration form (alert cooldown, warning thresholds, availability targets). |

---

## 8. Machine Learning Architecture, Telemetry Features & Explainability

### 8.1 15 Extracted Telemetry Features (`app/ml/features.py`)

Raw request observations are processed through a sliding window into 15 normalized tabular features:

1. `latency_mean`: Rolling arithmetic mean of response latency (ms).
2. `latency_std`: Rolling standard deviation of latency (indicates jitter/instability).
3. `latency_p95`: Estimated 95th percentile latency (ms).
4. `error_rate`: Ratio of non-2xx/3xx HTTP responses over the window.
5. `failure_rate`: Ratio of probe runs with timeout or socket errors.
6. `status_4xx_rate`: Proportion of client-side error status codes.
7. `status_5xx_rate`: Proportion of server-side error status codes (e.g., 500, 502, 503).
8. `timeout_rate`: Proportion of requests exceeding the configured timeout threshold.
9. `latency_trend`: Slope of linear regression across latency observations over time.
10. `jitter`: Mean absolute difference between consecutive latency measurements.
11. `consecutive_errors`: Current count of consecutive failing probes.
12. `payload_size_bytes`: Average size of response payloads.
13. `interval_variance`: Variance in probing schedule regularity.
14. `hour_of_day`: Normalized cyclical temporal factor (`0`–`23`).
15. `day_of_week`: Normalized cyclical day factor (`0`–`6`).

### 8.2 Baseline Dataset Generation & Leakage Prevention

- **Synthetic Production Baseline:** Defined in `app/ml/dataset.py:generate_production_baseline_dataset`. Generates 800 deterministic samples (random seed `100`) simulating realistic operational patterns (nominal, degraded, failing).
- **Leakage Prevention:** To avoid data leakage across chronological time-series samples, the dataset implements an 80/20 train/validation split with a **5-sample purge-gap embargo** (`purge_gap=5`) between the training and validation windows.

### 8.3 Model Architecture & Promotion Criteria

- **Algorithm:** `RandomForestClassifier(n_estimators=100, max_depth=6, random_state=42)`.
- **Baseline Comparison:** Every candidate model is evaluated against the deterministic `RuleBasedBaseline` (`app/ml/model.py`).
- **Promotion Threshold:** A candidate is only promoted to production if its validation F1-score exceeds `min_f1_threshold` (default `0.65`) AND surpasses the baseline model's performance.

### 8.4 Interpreting Risk Scores

- The backend outputs a `risk_score` from `0.0` to `100.0` and categorizes it into risk levels:
  - `0.0` – `29.9`: **Low Risk** (nominal API behavior)
  - `30.0` – `69.9`: **Medium Risk** (minor latency elevation or sporadic client errors)
  - `70.0` – `89.9`: **High Risk** (sustained latency degradation, p95 spike, or elevated 5xx rate)
  - `90.0` – `100.0`: **Critical Risk** (severe instability, immediate failure imminent)
- **Important Qualification:** The score reflects the statistical similarity of the current sliding window to historical degradation patterns. It is an operational decision-support metric, not a mathematical certainty of failure.

### 8.5 Explainability Engine (`app/ml/explainability.py`)

- **SHAP (SHapley Additive exPlanations):** Uses `shap.TreeExplainer` on the production random forest model to compute exact Shapley feature attributions.
- **LIME (Local Interpretable Model-agnostic Explanations):** Uses `lime.lime_tabular.LimeTabularExplainer` to fit a local linear surrogate model around the prediction instance.
- **Dynamic Selection:** The frontend allows toggling dynamically between LIME and SHAP via `GET /api/v1/predictions/{id}/explanation?method=lime|shap`.

---

## 9. MLOps Implementation: DVC, MLflow, Serving & Monitoring

### 9.1 DVC Reproducible Pipeline (`dvc.yaml` & `dvc.lock`)

APIShield defines 4 fully reproducible DVC stages:

1. `prepare_experimental`: Generates experimental telemetry dataset (`data/experimental_telemetry_dataset.json`).
2. `evaluate_candidate`: Evaluates candidate model candidates in strict isolation without overwriting production weights.
3. `prepare_dataset`: Prepares production dataset (`data/telemetry_dataset.json`) from database observations or deterministic baseline generator.
4. `train_model`: Trains `RandomForestClassifier`, evaluates baseline gating, and outputs `artifacts/models/latest_model.joblib`.

### 9.2 MLflow Tracking & Model Registry (`app/ml/mlflow_tracker.py`)

- **Local Storage:** Configured to log tracking data to a local SQLite store (`sqlite:///mlruns.db` or `sqlite:///mlflow.db`).
- **Logged Entities:** Each training run records:
  - Parameters: `n_estimators`, `max_depth`, `random_state`, `window_size`.
  - Metrics: `accuracy`, `precision`, `recall`, `f1_score`, `roc_auc`.
  - Tags: `dataset_version`, `model_type`, `environment`.
- **Model Registry:** Tracks model promotion across lifecycle stages (`Staging`, `Production`, `Archived`).

### 9.3 Atomic Serving Model Swapping (`app/ml/model.py`)

- To prevent corrupt model reads during serving, newly promoted model weights and metadata are written to temporary files and atomically swapped using `Path.replace()`.
- Active weights are backed up to `previous_model.joblib`. If loading or evaluation fails, the previous active model is automatically restored.
- If no model binary exists on disk, the system seamlessly falls back to `RuleBasedBaseline` without throwing 500 errors.

### 9.4 Continuous Retraining & Thread Safety (`app/services/retraining_service.py`)

- Implements an asynchronous retraining service with a thread-safe `threading.Lock()` to prevent overlapping training runs.
- Triggerable programmatically or via the frontend `/experiments` view (`POST /api/v1/ml/training-runs`).

---

## 10. Database Configuration, Schema Initialization & SQLite Fallback

### 10.1 Primary Database vs Local Fallback

- **Target Engine:** PostgreSQL 14+ (`postgresql://apishield:apishield@localhost:5432/apishield`).
- **Academic Fallback:** Configured in `app/db/session.py`. When running locally without an active PostgreSQL daemon, the engine tests connectivity with a fast 3-second timeout:
  ```python
  if "postgres" in db_url and settings.ENVIRONMENT != "production":
      try:
          with eng.connect() as conn:
              conn.execute(text("SELECT 1"))
      except Exception:
          logger.warning("Falling back to local SQLite database (sqlite:///./apishield.db)...")
          return create_engine("sqlite:///./apishield.db", ...)
  ```
- **Production Guard:** This fallback is strictly restricted by `settings.ENVIRONMENT != "production"`. In production, a database connection failure will fail fast and raise an exception.

### 10.2 Automatic Schema Creation & Demo Seeding

- On server startup (`app/main.py:lifespan`), the application executes `Base.metadata.create_all(bind=engine)`.
- It then invokes `seed_demo_data()` (`app/db/seed.py`):
  - Strictly exits if `settings.ENVIRONMENT == "production"`.
  - Checks if `demo@apishield.dev` already exists; if so, exits without modifying tables.
  - If new, creates:
    - User: `demo@apishield.dev`
    - User Settings: Alert cooldowns, warning thresholds
    - 4 Monitored APIs: `Payments Service`, `User Auth`, `Orders API`, `Inventory Sync`
    - 48 Historical Probes: Latency and status records for time-series charts
    - 4 ML Predictions: With feature attributions
    - 2 Operational Alerts: With deduplication fingerprints

---

## 11. Environment Variables & Configuration

### 11.1 Backend Configuration (`APIShield-Backend/.env`)

```ini
# Core Application Settings
PROJECT_NAME="APIShield-Backend"
VERSION="0.1.0"
ENVIRONMENT="development"
DEBUG=true
APP_HOST="0.0.0.0"
APP_PORT=8000
API_V1_STR="/api/v1"

# Security & Secrets (Use safe random tokens in local development)
SECRET_KEY="development_insecure_secret_key_change_in_production"
CREDENTIALS_ENCRYPTION_KEY="development_fernet_key_base64_encoded_dummy"

# Session & Cookie Security
SESSION_COOKIE_NAME="apishield_session"
CSRF_COOKIE_NAME="apishield_csrf"
SESSION_MAX_AGE_SECONDS=604800
SESSION_COOKIE_SECURE=false
SESSION_COOKIE_SAMESITE="lax"

# Database Configuration (Postgres target with SQLite auto-fallback)
DATABASE_URL="postgresql://apishield:apishield@localhost:5432/apishield"
DATABASE_ECHO=false

# CORS Allowed Origins
BACKEND_CORS_ORIGINS=["http://localhost:5173","http://localhost:3000","http://127.0.0.1:5173","http://127.0.0.1:3000"]

# Monitoring & Rate Limiting
MONITORING_ENABLED=true
MONITORING_TICK_SECONDS=60
AUTH_RATE_LIMIT_PER_MINUTE=20
```

### 11.2 Frontend Configuration (`APIShield-Frontend/.env`)

```ini
# Backend API Base URL
VITE_API_BASE_URL="http://localhost:8000"

# Operational Mode (false = connect to live FastAPI backend; true = in-memory mock data)
VITE_USE_MOCK_DATA="false"

# Auto-refresh polling toggle
VITE_ENABLE_AUTO_REFRESH="false"
```

---

## 12. Complete Windows Setup Instructions from Fresh Clone

### Prerequisites
- Windows 10 or 11 (64-bit)
- Python 3.11, 3.12, or 3.13 installed and added to PATH
- Node.js 18+ or 20+ and npm installed and added to PATH
- Git for Windows installed

### Step 1: Clone the Repository
```powershell
git clone <repository-url> AIBasedAPIFailurePrediction
cd AIBasedAPIFailurePrediction
git checkout integration
```

### Step 2: Set Up Backend Virtual Environment
```powershell
cd APIShield-Backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
cd ..
```
*(Alternatively, use the existing pre-configured `.mlops-cp` virtual environment located in the project root).*

### Step 3: Install Frontend Dependencies
```powershell
cd APIShield-Frontend
npm install
cd ..
```

---

## 13. Step-by-Step Execution, Startup & Test Commands

### 13.1 Start the Application

#### Terminal 1 — Start the FastAPI Backend:
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Backend
..\.mlops-cp\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
- The backend initializes tables, applies SQLite fallback if Postgres is offline, and starts on `http://127.0.0.1:8000`.
- Verify in browser: `http://localhost:8000/health` (returns `{"status":"healthy",...}`).

#### Terminal 2 — Start the React Frontend:
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Frontend
npm run dev
```
- The Vite dev server starts on `http://localhost:5173`.
- Open browser to `http://localhost:5173`.

---

### 13.2 Execute Test Suites

#### Run Backend Pytest Suite (170 Tests):
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Backend
..\.mlops-cp\Scripts\python.exe -m pytest -q
```

#### Run Frontend Vitest Suite (52 Tests):
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Frontend
npm run test
```

#### Run Live End-to-End HTTP Integration Test Harness (35 Tests):
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Backend
..\.mlops-cp\Scripts\python.exe scripts/verify_full_integration.py
```

#### Run DVC Pipeline Reproduction:
```powershell
cd AIBasedAPIFailurePrediction\APIShield-Backend
..\.mlops-cp\Scripts\python.exe -m dvc repro
```

---

## 14. Demo Credentials & Presentation Demonstration Script

### Demo Credentials
- **Login Email:** `demo@apishield.dev`
- **Login Password:** `DemoPassword123!`

### Step-by-Step Evaluator Demonstration Script

1. **Sign In:**
   - Navigate to `http://localhost:5173/login`.
   - Enter `demo@apishield.dev` and `DemoPassword123!`. Click **Sign In**.
   - Notice instant redirection to `/` with the dashboard loaded and session cookies established.
2. **Dashboard Overview (`/`):**
   - Point out the 4 seeded APIs: `Payments Service`, `User Auth`, `Orders API`, and `Inventory Sync`.
   - Highlight the health status distribution (1 Healthy, 1 Degraded, 1 Failing) and active incidents counter.
3. **Monitored APIs Directory (`/apis`):**
   - Click **APIs** in the sidebar.
   - Click **+ Register API** to show the validation modal. Enter an endpoint name, URL (`https://httpbin.org/status/200`), and risk threshold (`0.75`). Save and observe real-time list insertion.
4. **Interactive API Test Runner (`/testing`):**
   - Click **Testing** in the sidebar.
   - Select `Payments Service` from the dropdown.
   - Enter a test query parameter or custom header override. Click **Run Test**.
   - Inspect the live probe result: HTTP status `200`, latency (ms), and response payload.
5. **Real-Time Telemetry & Metrics (`/monitoring`):**
   - Navigate to **Monitoring**.
   - Observe the 48 historical data points charting average latency and error rates over the last 24 hours.
6. **AI Failure Prediction & Explainability (`/predictions`):**
   - Navigate to **Predictions**.
   - Click on the top prediction for `Payments Service` (Risk Score: `74.0` — High Risk).
   - In the Prediction Detail view, examine the feature attribution waterfall chart.
   - Toggle the explanation method selector between **SHAP** and **LIME** to demonstrate on-demand dynamic model explainability.
7. **Root-Cause Diagnostics (`/analysis`):**
   - Navigate to **Analysis**.
   - Inspect the diagnostic findings for `Payments Service`. Show the confirmed facts (e.g., latency p95 degradation) and recommended remediation actions.
8. **Operational Alerts Lifecycle (`/alerts`):**
   - Navigate to **Alerts**.
   - View the active alert for `Payments Service Latency Degradation`.
   - Click **Acknowledge** to update alert state, demonstrating mutating CSRF-protected lifecycle management.
9. **Telemetry Export (`/reports`):**
   - Navigate to **Reports**.
   - Click **Export CSV** to download the sanitized historical telemetry dataset.
10. **MLOps Model Registry & Retraining (`/models` & `/experiments`):**
    - Navigate to **Models** to inspect the active serving model metadata (`RandomForestClassifier`, 15 features).
    - Navigate to **Experiments** and click **Trigger Retraining** to demonstrate the automated retraining pipeline.

---

## 15. API Documentation & Representative HTTP Request Examples

Interactive documentation is automatically generated by FastAPI:
- **Swagger UI:** `http://localhost:8000/docs`
- **ReDoc:** `http://localhost:8000/redoc`
- **OpenAPI JSON:** `http://localhost:8000/openapi.json`

### Representative `curl` Examples

#### 1. Authenticate & Obtain Session Cookies
```bash
curl -X POST http://localhost:8000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email": "demo@apishield.dev", "password": "DemoPassword123!"}'
```

#### 2. Query Current User Profile
```bash
curl -X GET http://localhost:8000/api/v1/auth/me \
  -b cookies.txt
```

#### 3. Execute Real-Time Failure Prediction with SHAP
```bash
# Extract CSRF token from cookies.txt (e.g. CSRF_TOKEN="...")
curl -X POST "http://localhost:8000/api/v1/predictions/demo-api-payments/predict?explain_method=shap" \
  -b cookies.txt \
  -H "X-CSRF-Token: $CSRF_TOKEN"
```

#### 4. Export Telemetry CSV
```bash
curl -X GET "http://localhost:8000/api/v1/reports/export?apiId=demo-api-payments" \
  -b cookies.txt \
  -o telemetry_export.csv
```

---

## 16. Verification, Test Suites & Verification Taxonomy

### Verification Summary Table

| Verification Target | Command | Passing | Failing | Exit Code | Verified Status |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Backend Unit & Regression** | `pytest -q` | 170 | 0 | `0` | **VERIFIED PASS** |
| **Frontend Unit & Component** | `npm run test` (vitest) | 52 | 0 | `0` | **VERIFIED PASS** |
| **Live End-to-End HTTP** | `verify_full_integration.py`| 35 | 0 | `0` | **VERIFIED PASS** |
| **Frontend Production Build** | `npm run build` | 0 errors | 0 | `0` | **VERIFIED PASS** |
| **Browser-Based UI E2E** | Headless Chrome / Playwright | — | — | — | **UNVERIFIED** |

### Clarification on Testing Scope
- **Backend Tests (170):** Comprehensive coverage across auth, models, schemas, feature engineering, explainability, fairness, DVC pipeline, and Alembic migrations.
- **Frontend Tests (52):** Component and unit tests running in Vitest with `jsdom`, verifying route navigation, contracts, mock fallbacks, form validation, and settings persistence.
- **Live HTTP Integration (35):** Automated real-server HTTP test harness exercising all API endpoints sequentially against live Uvicorn.
- **Browser-Based E2E:** The repository does not include an automated browser automation suite (such as Playwright, Cypress, or Puppeteer). Browser-level end-to-end testing is therefore unverified.

---

## 17. Existing Reports & Documentation Index

The repository maintains an archive of historical audit, implementation, and verification reports:

| Report File | Description & Purpose |
| :--- | :--- |
| `API_CONTRACT.md` | Canonical specification of API endpoints, Pydantic schemas, and serialization formats. |
| `BACKEND_AUDIT_REPORT.md` | Initial comprehensive technical audit of backend defects, coverage gaps, and mock usages. |
| `BACKEND_TEST_FAILURES_FIX_REPORT.md` | Documentation of the candidate evaluator dataset and model loader test fixes. |
| `PHASE_1_BACKEND_IMPLEMENTATION_REPORT.md` | Integration changes for registration session creation, risk normalization, and overrides. |
| `PHASE_2_BACKEND_PRODUCTION_READINESS_REPORT.md`| Security hardening, CSRF enforcement, ownership checks, and Argon2id password security. |
| `PHASE_3_MLOPS_IMPLEMENTATION_REPORT.md` | MLflow experiment tracking, SHAP/LIME explainability, and Fairlearn bias evaluation. |
| `DVC_REPRODUCIBILITY_REPAIR_REPORT.md` | Resolution of DVC stage reproduction, dataset baseline generation, and model isolation. |
| `FINAL_MLOPS_PRODUCTION_SAFETY_AUDIT.md` | Code-level audit of synthetic fallback guards, atomic model swapping, and candidate isolation. |
| `INTEGRATION_REPORT.md` | Detailed report of the full backend-frontend live integration and verification test harness. |
| `tech_report.md` | Foundational whole-project technical audit and architecture evaluation document. |

---

## 18. Assumptions, Limitations, Security & Future Work

### Assumptions & Limitations
1. **Synthetic Data Focus:** Telemetry datasets and seeded records are synthetic. In a real-world enterprise setting, high-cardinality distributed tracing (e.g., OpenTelemetry) would provide continuous streaming data.
2. **SQLite Fallback Concurrency:** The non-production SQLite fallback serializes write transactions (`check_same_thread=False`). High-concurrency production deployments must utilize PostgreSQL.
3. **Browser E2E Gap:** While the frontend components have 100% passing Vitest coverage and the backend has 100% passing live HTTP integration coverage, automated cross-browser testing with Playwright or Cypress remains future work.

### Security Hardening Measures
- Passwords hashed using Argon2id with unique salts.
- Session tokens stored as SHA-256 hashes in `user_sessions`.
- All mutating endpoints enforce double-submit CSRF verification.
- Probing requests validated against SSRF private network access.
- Structured logger masks bearer tokens, session identifiers, and sensitive query parameters.

### Recommended Future Enhancements
1. **Streaming Telemetry Ingestion:** Transition from periodic scheduled polling to Apache Kafka or RabbitMQ event-driven streaming.
2. **Deep Learning Forecasting:** Complement the tabular `RandomForestClassifier` with an LSTM or Temporal Fusion Transformer (TFT) for multi-horizon sequence prediction.
3. **Automated Playwright E2E Suite:** Introduce automated browser regression tests into the CI/CD pipeline.

---

## 19. Troubleshooting Guide

### Issue 1: Backend Port 8000 Conflict
- **Symptom:** `ERROR: [Errno 10048] error while attempting to bind on address ('0.0.0.0', 8000)`
- **Solution:** Identify and terminate the occupying process in PowerShell:
  ```powershell
  Get-Process -Id (Get-NetTCPConnection -LocalPort 8000).OwningProcess | Stop-Process -Force
  ```

### Issue 2: Frontend Port 5173 In Use
- **Symptom:** Vite starts on `5174` instead of `5173`.
- **Solution:** Kill the previous Node process:
  ```powershell
  Stop-Process -Name node -Force
  ```

### Issue 3: 403 Forbidden / CSRF Error on Mutating Requests
- **Symptom:** API returns `{"error":{"code":"CSRF_ERROR","message":"CSRF token missing or invalid"}}`.
- **Solution:** Ensure your client includes `credentials: "include"` and reads the `apishield_csrf` cookie value, sending it in the `X-CSRF-Token` header.

### Issue 4: Database Connection Warnings
- **Symptom:** Backend log displays: `PostgreSQL connection failed. Falling back to local SQLite database...`
- **Explanation:** This is expected behavior when running locally without a PostgreSQL service on port 5432. The system seamlessly runs on `sqlite:///./apishield.db`.

---

## 20. Conclusion

APIShield successfully demonstrates an end-to-end, reproducible, and explainable AI failure prediction architecture for microservice APIs. By bridging machine learning pipelines (DVC, MLflow, scikit-learn, SHAP/LIME) with a modern web dashboard and a hardened FastAPI backend, the platform showcases how operations teams can transition from reactive alert firefighting to proactive failure prevention.
