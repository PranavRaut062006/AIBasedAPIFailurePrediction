from typing import Any, Dict, List
from sqlalchemy.orm import Session

from app.core.errors import AppException
from app.models.api import ApiEndpoint
from app.models.test_result import TestResultRecord
from app.ml.diagnostics import DiagnosticEngine
from app.ml.features import extract_features_from_observations


class DiagnosticService:
    def __init__(self):
        self.engine = DiagnosticEngine()

    def get_api_diagnostics(
        self,
        db: Session,
        api_id: str,
        user_id: str,
    ) -> Dict[str, Any]:
        api = db.query(ApiEndpoint).filter(ApiEndpoint.id == api_id, ApiEndpoint.user_id == user_id).first()
        if not api:
            raise AppException(status_code=404, code="NOT_FOUND", message="API endpoint not found")

        recent_tests = (
            db.query(TestResultRecord)
            .filter(TestResultRecord.api_id == api_id)
            .order_by(TestResultRecord.tested_at.desc())
            .limit(20)
            .all()
        )

        obs = [
            {
                "passed": t.passed,
                "outcome": t.outcome,
                "status_code": t.status_code,
                "latency_ms": t.latency_ms,
                "tested_at": t.tested_at,
            }
            for t in reversed(recent_tests)
        ]

        features = extract_features_from_observations(obs)
        return self.engine.analyze(
            api_id=api.id,
            api_name=api.name,
            features=features,
            latency_threshold_ms=float(api.max_latency_ms),
            availability_target=float(api.expected_availability),
        )

    def get_fleet_diagnostics(
        self,
        db: Session,
        user_id: str,
        limit: int = 50,
    ) -> List[Dict[str, Any]]:
        """Analyzes telemetry across all APIs owned by the user, ordered by priority."""
        apis = (
            db.query(ApiEndpoint)
            .filter(ApiEndpoint.user_id == user_id)
            .order_by(ApiEndpoint.created_at.desc())
            .limit(limit)
            .all()
        )

        if not apis:
            return []

        api_ids = [api.id for api in apis]

        # Batch load recent test result records for all fetched APIs to eliminate N+1 queries
        all_tests = (
            db.query(TestResultRecord)
            .filter(TestResultRecord.api_id.in_(api_ids))
            .order_by(TestResultRecord.tested_at.desc())
            .all()
        )

        tests_by_api: Dict[str, List[TestResultRecord]] = {aid: [] for aid in api_ids}
        for t in all_tests:
            if len(tests_by_api[t.api_id]) < 20:
                tests_by_api[t.api_id].append(t)

        results: List[Dict[str, Any]] = []
        for api in apis:
            recent_tests = tests_by_api.get(api.id, [])
            obs = [
                {
                    "passed": t.passed,
                    "outcome": t.outcome,
                    "status_code": t.status_code,
                    "latency_ms": t.latency_ms,
                    "tested_at": t.tested_at,
                }
                for t in reversed(recent_tests)
            ]

            features = extract_features_from_observations(obs)
            report = self.engine.analyze(
                api_id=api.id,
                api_name=api.name,
                features=features,
                latency_threshold_ms=float(api.max_latency_ms),
                availability_target=float(api.expected_availability),
            )
            results.append(report)

        return results
