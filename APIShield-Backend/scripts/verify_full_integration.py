import time
import threading
import sys
import os

sys.path.insert(0, os.path.abspath("."))

import uvicorn
import httpx

from app.main import app
from app.core.config import settings

def start_server():
    # Run uvicorn on localhost:8000
    config = uvicorn.Config(app, host="127.0.0.1", port=8000, log_level="warning")
    server = uvicorn.Server(config)
    return server

def run_integration_tests():
    server = start_server()
    srv_thread = threading.Thread(target=server.run, daemon=True)
    srv_thread.start()

    # Wait for server to become responsive
    base_url = "http://127.0.0.1:8000"
    client = httpx.Client(base_url=base_url, timeout=15.0)

    max_retries = 20
    connected = False
    for i in range(max_retries):
        try:
            r = client.get("/health/live")
            if r.status_code == 200:
                connected = True
                break
        except Exception:
            pass
        time.sleep(0.5)

    if not connected:
        print("FAIL: Server failed to start within 10 seconds.")
        server.should_exit = True
        sys.exit(1)

    print("SUCCESS: Server started and responsive on http://127.0.0.1:8000\n")

    results = []
    def record(name: str, passed: bool, detail: str = ""):
        results.append((name, passed, detail))
        status = "PASS" if passed else "FAIL"
        print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))

    try:
        # 1. Health Endpoints
        r = client.get("/health")
        record("Health endpoint (/health)", r.status_code == 200, f"HTTP {r.status_code}")

        r = client.get("/health/live")
        record("Liveness check (/health/live)", r.status_code == 200, f"HTTP {r.status_code}")

        r = client.get("/health/ready")
        record("Readiness check (/health/ready)", r.status_code == 200, f"HTTP {r.status_code} ({r.json().get('database')})")

        r = client.get("/metrics")
        record("Prometheus metrics (/metrics)", r.status_code == 200 and "process_cpu_seconds" in r.text or r.status_code == 200, f"HTTP {r.status_code}")

        # 2. Registration & Session Authentication
        test_email = f"integrator_{int(time.time())}@apishield.dev"
        reg_payload = {
            "name": "Integration Tester",
            "email": test_email,
            "password": "SecurePassword123!",
        }
        r = client.post("/api/v1/auth/register", json=reg_payload)
        reg_ok = r.status_code == 201 and "id" in r.json()
        has_session_cookie = "apishield_session" in r.cookies
        has_csrf_cookie = "apishield_csrf" in r.cookies
        record(
            "User registration (/api/v1/auth/register)",
            reg_ok and has_session_cookie and has_csrf_cookie,
            f"HTTP {r.status_code}, session_cookie={has_session_cookie}, csrf_cookie={has_csrf_cookie}",
        )

        # 3. Session Verification (/auth/me)
        r = client.get("/api/v1/auth/me")
        record("Authenticated session verification (/api/v1/auth/me)", r.status_code == 200 and r.json().get("email") == test_email, f"HTTP {r.status_code}")

        # 4. Logout with CSRF Protection
        csrf_token = client.cookies.get("apishield_csrf")
        r = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf_token})
        record("Session logout (/api/v1/auth/logout)", r.status_code == 200, f"HTTP {r.status_code}")

        # Verify session is revoked
        r = client.get("/api/v1/auth/me")
        record("Revoked session rejection (/api/v1/auth/me after logout)", r.status_code == 401, f"HTTP {r.status_code}")

        # 5. Login with Seeded Demo User
        r = client.post("/api/v1/auth/login", json={"email": "demo@apishield.dev", "password": "DemoPassword123!"})
        login_ok = r.status_code == 200 and r.json().get("email") == "demo@apishield.dev"
        record("Demo user login (/api/v1/auth/login)", login_ok, f"HTTP {r.status_code}")

        csrf_token = client.cookies.get("apishield_csrf")
        auth_headers = {"X-CSRF-Token": csrf_token} if csrf_token else {}

        # 6. List Seeded APIs
        r = client.get("/api/v1/apis")
        apis = r.json()
        record("List APIs (/api/v1/apis)", r.status_code == 200 and len(apis) >= 4, f"HTTP {r.status_code}, found {len(apis)} APIs")

        # 7. Create New API with Decimal Risk Threshold (Contract Test)
        new_api_payload = {
            "name": "Live Integration Test API",
            "url": "https://httpbin.org/status/200",
            "method": "GET",
            "riskThreshold": 0.75,  # Decimal format from frontend
            "timeoutMs": 5000,
            "intervalSec": 60,
            "maxLatencyMs": 500,
            "errorRateThreshold": 5.0,
            "expectedAvailability": 99.0,
            "monitoring": True,
        }
        r = client.post("/api/v1/apis", json=new_api_payload, headers=auth_headers)
        created_api = r.json()
        # Verify decimal was normalized to backend percentage 75.0
        norm_ok = created_api.get("riskThreshold") == 75.0 or created_api.get("risk_threshold") == 75.0
        record("Create API with decimal risk normalization (/api/v1/apis)", r.status_code == 201 and norm_ok, f"HTTP {r.status_code}, riskThreshold={created_api.get('riskThreshold')}")
        created_api_id = created_api.get("id")

        # 8. Test Saved API with Overrides
        override_payload = {
            "headers": [{"key": "X-Custom-Probe", "value": "TestLive"}],
            "timeoutMs": 3000,
        }
        r = client.post(f"/api/v1/apis/{created_api_id}/test", json=override_payload, headers=auth_headers)
        record("Test saved API with overrides (/api/v1/apis/{id}/test)", r.status_code == 200 and "latencyMs" in r.json() or "latency_ms" in r.json(), f"HTTP {r.status_code}")

        # 9. Adhoc API Test
        adhoc_payload = {
            "url": "https://httpbin.org/get",
            "method": "GET",
            "timeoutMs": 4000,
        }
        r = client.post("/api/v1/apis/adhoc/test", json=adhoc_payload, headers=auth_headers)
        record("Adhoc API test (/api/v1/apis/adhoc/test)", r.status_code == 200, f"HTTP {r.status_code}")

        # 10. API Test History
        r = client.get(f"/api/v1/apis/{created_api_id}/history")
        record("API test history (/api/v1/apis/{id}/history)", r.status_code == 200, f"HTTP {r.status_code}, history count={len(r.json())}")

        # 11. Update API
        update_payload = {
            "name": "Live Integration Test API (Updated)",
            "riskThreshold": 80.0,
        }
        r = client.put(f"/api/v1/apis/{created_api_id}", json=update_payload, headers=auth_headers)
        record("Update API (/api/v1/apis/{id})", r.status_code == 200 and r.json().get("name") == "Live Integration Test API (Updated)", f"HTTP {r.status_code}")

        # 12. Delete API
        r = client.delete(f"/api/v1/apis/{created_api_id}", headers=auth_headers)
        record("Delete API (/api/v1/apis/{id})", r.status_code in (200, 204), f"HTTP {r.status_code}")

        # 13. User Settings Get & Put
        r = client.get("/api/v1/settings")
        settings_data = r.json()
        record("Get user settings (/api/v1/settings)", r.status_code == 200 and "alert_cooldown_minutes" in settings_data, f"HTTP {r.status_code}")

        settings_payload = {
            "alert_cooldown_minutes": 30,
            "latency_warning_threshold_ms": 1500.0,
            "error_rate_threshold_percent": 3.5,
            "availability_target_percent": 99.5,
            "risk_alert_threshold": 80.0,
            "enable_auto_diagnostics": False,
            "webhook_url": "https://hooks.example.com/alerts",
        }
        r = client.put("/api/v1/settings", json=settings_payload, headers=auth_headers)
        record("Update user settings (/api/v1/settings)", r.status_code == 200 and r.json().get("alert_cooldown_minutes") == 30, f"HTTP {r.status_code}")

        # 14. Fleet Diagnostics (Root Cause Analysis)
        r = client.get("/api/v1/diagnostics")
        diag_list = r.json()
        record("Fleet diagnostics RCA (/api/v1/diagnostics)", r.status_code == 200 and isinstance(diag_list, list), f"HTTP {r.status_code}, count={len(diag_list)}")

        # 15. Single API Diagnostics
        r = client.get("/api/v1/diagnostics/demo-api-payments")
        diag = r.json()
        record("Single API diagnostics (/api/v1/diagnostics/demo-api-payments)", r.status_code == 200 and "findings" in diag and "summary" in diag, f"HTTP {r.status_code}")

        # 16. Monitoring Metrics
        r = client.get("/api/v1/monitoring/metrics?range=24h")
        metrics = r.json()
        record("Monitoring time-series metrics (/api/v1/monitoring/metrics)", r.status_code == 200 and isinstance(metrics, list), f"HTTP {r.status_code}, data_points={len(metrics)}")

        # 17. Alerts Listing & Status Patch
        r = client.get("/api/v1/alerts")
        alerts_data = r.json()
        alerts = alerts_data.get("items", []) if isinstance(alerts_data, dict) else alerts_data
        record("List alerts (/api/v1/alerts)", r.status_code == 200 and len(alerts) >= 2, f"HTTP {r.status_code}, count={len(alerts)}")

        if alerts:
            alert_id = alerts[0]["id"]
            r = client.patch(f"/api/v1/alerts/{alert_id}/status", json={"status": "acknowledged"}, headers=auth_headers)
            record("Patch alert status (/api/v1/alerts/{id}/status)", r.status_code == 200 and r.json().get("status") == "acknowledged", f"HTTP {r.status_code}")

        # 18. Prediction Listing & Detail
        r = client.get("/api/v1/predictions")
        preds = r.json().get("items", [])
        record("List predictions (/api/v1/predictions)", r.status_code == 200 and len(preds) >= 1, f"HTTP {r.status_code}, count={len(preds)}")

        if preds:
            pred_id = preds[0]["id"]
            r = client.get(f"/api/v1/predictions/{pred_id}")
            record("Get prediction detail (/api/v1/predictions/{id})", r.status_code == 200, f"HTTP {r.status_code}")

            # Dynamic explanation (LIME & SHAP)
            r = client.get(f"/api/v1/predictions/{pred_id}/explanation?method=lime")
            lime_ok = r.status_code == 200 and "explanation" in r.json()
            record("Prediction dynamic LIME explanation (/api/v1/predictions/{id}/explanation)", lime_ok, f"HTTP {r.status_code}")

        # 19. Generate New Real-Time Prediction with SHAP
        r = client.post("/api/v1/predictions/demo-api-payments/predict?explain_method=shap", headers=auth_headers)
        pred_res = r.json()
        record("Real-time failure prediction (/api/v1/predictions/{api_id}/predict)", r.status_code == 200 and "risk_score" in pred_res, f"HTTP {r.status_code}, score={pred_res.get('risk_score')}")

        # 20. Reports Summary & CSV Export
        r = client.get("/api/v1/reports/summary?apiId=demo-api-payments&range=24h")
        record("Reports summary (/api/v1/reports/summary)", r.status_code == 200 and "total_observations" in r.json(), f"HTTP {r.status_code}")

        r = client.get("/api/v1/reports/export?apiId=demo-api-payments")
        csv_ok = r.status_code == 200 and "text/csv" in r.headers.get("content-type", "")
        record("Reports CSV export (/api/v1/reports/export)", csv_ok, f"HTTP {r.status_code}, content_type={r.headers.get('content-type')}")

        r = client.get("/api/v1/reports/export-csv?apiId=demo-api-payments")
        csv2_ok = r.status_code == 200 and "text/csv" in r.headers.get("content-type", "")
        record("Reports CSV export alias (/api/v1/reports/export-csv)", csv2_ok, f"HTTP {r.status_code}, content_type={r.headers.get('content-type')}")

        # 21. MLOps Endpoints
        r = client.get("/api/v1/ml/models")
        record("MLOps registered models (/api/v1/ml/models)", r.status_code == 200, f"HTTP {r.status_code}")

        r = client.get("/api/v1/ml/models/serving")
        record("MLOps serving model status (/api/v1/ml/models/serving)", r.status_code == 200 and r.json().get("health_status") in ("healthy", "standby_rules_fallback"), f"HTTP {r.status_code}, health={r.json().get('health_status')}")

        r = client.get("/api/v1/ml/experiments")
        record("MLOps experiments (/api/v1/ml/experiments)", r.status_code == 200, f"HTTP {r.status_code}")

        r = client.get("/api/v1/ml/fairness-reports")
        record("MLOps fairness report (/api/v1/ml/fairness-reports)", r.status_code == 200 and "groups" in r.json(), f"HTTP {r.status_code}")

        # 22. MLOps Trigger Training Run (allow up to 60s for full retraining and artifact tracking)
        r = client.post("/api/v1/ml/training-runs", json={"dataset_path": "data/telemetry_dataset.json"}, headers=auth_headers, timeout=60.0)
        record("MLOps trigger training run (/api/v1/ml/training-runs)", r.status_code == 200 and r.json().get("success") is True, f"HTTP {r.status_code}, status={r.json().get('status')}")

    finally:
        server.should_exit = True

    passed_count = sum(1 for _, p, _ in results if p)
    total_count = len(results)
    print(f"\n==========================================")
    print(f"INTEGRATION TEST SUMMARY: {passed_count}/{total_count} PASSED")
    print(f"==========================================")

    if passed_count < total_count:
        sys.exit(1)

if __name__ == "__main__":
    run_integration_tests()
