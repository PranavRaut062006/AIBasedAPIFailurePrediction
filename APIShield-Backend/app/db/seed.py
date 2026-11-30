from datetime import datetime, timezone, timedelta
import random
import logging
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import engine, SessionLocal
from app.models.user import User
from app.models.api import ApiEndpoint
from app.models.test_result import TestResultRecord
from app.models.ml import PredictionRecord, AlertRecord, SettingRecord
from app.schemas.auth import UserRegisterRequest
from app.services.auth_service import register_user

logger = logging.getLogger(__name__)


def seed_demo_data():
    """Seeds demo user and sample APIs if the database has no users in non-production environments."""
    if settings.ENVIRONMENT == "production":
        return

    db: Session = SessionLocal()
    try:
        existing_user = db.query(User).filter(User.email == "demo@apishield.dev").first()
        if existing_user:
            return

        logger.info("Seeding initial academic demonstration data...")
        req = UserRegisterRequest(
            name="Demo Engineer",
            email="demo@apishield.dev",
            password="DemoPassword123!",
        )
        user = register_user(db, req)

        # Create demo settings
        user_settings = SettingRecord(
            user_id=user.id,
            settings={
                "drift_threshold": 0.15,
                "min_f1_threshold": 0.65,
                "auto_promote": True,
                "monitoring_interval": 60,
                "retraining_cooldown_hours": 24,
                "max_daily_retrains": 5,
            },
        )
        db.add(user_settings)

        now = datetime.now(timezone.utc)
        api_definitions = [
            {
                "id": "demo-api-payments",
                "name": "Payments Service",
                "url": "https://api.acme-demo.dev/v2/payments",
                "method": "POST",
                "health": "degraded",
                "risk": "high",
                "risk_score": 74.0,
                "risk_threshold": 70.0,
                "timeout_ms": 5000,
                "interval_sec": 60,
                "max_latency_ms": 1000,
                "error_rate_threshold": 5.0,
                "expected_availability": 99.0,
                "monitoring": True,
                "last_status_code": 200,
                "last_latency_ms": 842.0,
            },
            {
                "id": "demo-api-auth",
                "name": "User Auth",
                "url": "https://auth.acme-demo.dev/v1/token",
                "method": "POST",
                "health": "healthy",
                "risk": "low",
                "risk_score": 12.0,
                "risk_threshold": 70.0,
                "timeout_ms": 3000,
                "interval_sec": 60,
                "max_latency_ms": 500,
                "error_rate_threshold": 2.0,
                "expected_availability": 99.9,
                "monitoring": True,
                "last_status_code": 200,
                "last_latency_ms": 118.0,
            },
            {
                "id": "demo-api-orders",
                "name": "Orders API",
                "url": "https://api.acme-demo.dev/v2/orders",
                "method": "GET",
                "health": "healthy",
                "risk": "medium",
                "risk_score": 41.0,
                "risk_threshold": 70.0,
                "timeout_ms": 4000,
                "interval_sec": 60,
                "max_latency_ms": 800,
                "error_rate_threshold": 5.0,
                "expected_availability": 99.0,
                "monitoring": True,
                "last_status_code": 200,
                "last_latency_ms": 204.0,
            },
            {
                "id": "demo-api-inventory",
                "name": "Inventory Sync",
                "url": "https://inventory.acme-demo.dev/sync",
                "method": "PUT",
                "health": "failing",
                "risk": "critical",
                "risk_score": 88.0,
                "risk_threshold": 70.0,
                "timeout_ms": 10000,
                "interval_sec": 120,
                "max_latency_ms": 2000,
                "error_rate_threshold": 10.0,
                "expected_availability": 95.0,
                "monitoring": True,
                "last_status_code": 503,
                "last_latency_ms": 5012.0,
            },
        ]

        for apidef in api_definitions:
            api = ApiEndpoint(
                id=apidef["id"],
                user_id=user.id,
                name=apidef["name"],
                url=apidef["url"],
                method=apidef["method"],
                health=apidef["health"],
                risk=apidef["risk"],
                risk_score=apidef["risk_score"],
                risk_threshold=apidef["risk_threshold"],
                timeout_ms=apidef["timeout_ms"],
                interval_sec=apidef["interval_sec"],
                max_latency_ms=apidef["max_latency_ms"],
                error_rate_threshold=apidef["error_rate_threshold"],
                expected_availability=apidef["expected_availability"],
                monitoring=apidef["monitoring"],
                last_status_code=apidef["last_status_code"],
                last_latency_ms=apidef["last_latency_ms"],
                last_checked_at=now,
                created_at=now - timedelta(days=7),
            )
            db.add(api)

            # Add test history records for metrics
            for h in range(12):
                tested_at = now - timedelta(hours=h)
                latency = apidef["last_latency_ms"] + random.uniform(-20.0, 30.0)
                is_err = apidef["health"] == "failing" and (h % 3 == 0)
                tr = TestResultRecord(
                    api_id=apidef["id"],
                    user_id=user.id,
                    passed=not is_err,
                    outcome="error" if is_err else "success",
                    status_code=503 if is_err else apidef["last_status_code"],
                    expected_status=200,
                    latency_ms=max(round(latency, 2), 20.0),
                    tested_at=tested_at,
                )
                db.add(tr)

            # Add prediction record
            pr = PredictionRecord(
                api_id=apidef["id"],
                user_id=user.id,
                prediction=1 if apidef["risk_score"] >= 70.0 else 0,
                risk_score=apidef["risk_score"],
                risk_level=apidef["risk"],
                provenance="trained_model",
                model_version="model_v20261129_demo",
                features={
                    "avg_latency_ms": apidef["last_latency_ms"],
                    "p95_latency_ms": apidef["last_latency_ms"] * 1.3,
                    "p50_latency_ms": apidef["last_latency_ms"] * 0.95,
                    "std_latency_ms": 45.0,
                    "max_latency_ms": apidef["last_latency_ms"] * 1.8,
                    "latency_trend": 1.25,
                    "error_rate": 15.0 if apidef["health"] == "failing" else 0.0,
                    "timeout_rate": 0.0,
                    "http_4xx_rate": 0.0,
                    "http_5xx_rate": 15.0 if apidef["health"] == "failing" else 0.0,
                    "availability": 85.0 if apidef["health"] == "failing" else 99.5,
                    "recent_consecutive_failures": 3 if apidef["health"] == "failing" else 0,
                    "total_observations": 50,
                    "hour_of_day": now.hour,
                    "day_of_week": now.weekday(),
                },
                explanation={
                    "method": "shap",
                    "base_value": 0.25,
                    "top_contributing_features": [
                        {
                            "feature": "avg_latency_ms",
                            "attribution_score": 0.32,
                            "direction": "increases_risk",
                            "observed_value": apidef["last_latency_ms"],
                            "description": f"Average latency is {apidef['last_latency_ms']}ms",
                        },
                        {
                            "feature": "error_rate",
                            "attribution_score": 0.21,
                            "direction": "increases_risk" if apidef["health"] == "failing" else "decreases_risk",
                            "observed_value": 15.0 if apidef["health"] == "failing" else 0.0,
                            "description": "Error rate observed in recent sliding window",
                        },
                    ],
                },
                created_at=now,
            )
            db.add(pr)

        # Add sample alerts
        alert1 = AlertRecord(
            api_id="demo-api-payments",
            user_id=user.id,
            title="Payments Service Latency Degradation",
            description="Payments Service latency increased 4.2x above historical p95 threshold.",
            severity="warning",
            status="open",
            source="monitoring",
            fingerprint="fp_demo_payments_latency",
            created_at=now - timedelta(minutes=45),
        )
        alert2 = AlertRecord(
            api_id="demo-api-inventory",
            user_id=user.id,
            title="Inventory Sync 503 Errors",
            description="Inventory Sync returning persistent HTTP 503 Service Unavailable errors.",
            severity="critical",
            status="open",
            source="monitoring",
            fingerprint="fp_demo_inventory_503",
            created_at=now - timedelta(minutes=20),
        )
        db.add(alert1)
        db.add(alert2)

        db.commit()
        logger.info("Demo user 'demo@apishield.dev' and sample APIs successfully seeded.")
    except Exception as e:
        db.rollback()
        logger.warning(f"Demo seeding notice: {e}")
    finally:
        db.close()
