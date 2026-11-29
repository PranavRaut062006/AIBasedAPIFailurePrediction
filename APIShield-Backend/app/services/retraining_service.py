"""
Automated Model Retraining Service for APIShield.

Coordinates:
1. Automated retraining triggered by detected feature/prediction drift or scheduled cycles.
2. Prevention of overlapping/concurrent retraining runs via atomic lock.
3. Strict requirement of candidate evaluation before production promotion.
4. Promotion policy enforcement: Never automatically promotes unless candidate metrics
   exceed baseline/production thresholds.
5. Isolation: Retraining failure never affects production model serving.
"""

import threading
from datetime import UTC, datetime
import logging
from pathlib import Path
from typing import Any, Dict, Optional

from app.ml.model_registry import ModelRegistryService
from app.ml.pipeline import train_and_log_pipeline

logger = logging.getLogger(__name__)


class RetrainingService:
    def __init__(self, artifact_dir: str = "artifacts/models"):
        self.artifact_dir = Path(artifact_dir)
        self.registry = ModelRegistryService(artifact_dir=str(self.artifact_dir))
        self._is_retraining: bool = False
        self._lock = threading.Lock()
        self._last_run_result: Optional[Dict[str, Any]] = None

    def is_running(self) -> bool:
        with self._lock:
            return self._is_retraining

    def trigger_retraining(
        self,
        trigger_reason: str = "manual",
        dataset_path: str = "data/telemetry_dataset.json",
        min_f1_threshold: float = 0.50,
    ) -> Dict[str, Any]:
        """
        Executes a controlled retraining cycle.
        Ensures mutual exclusion so parallel or overlapping retraining cannot execute.
        """
        with self._lock:
            if self._is_retraining:
                return {
                    "success": False,
                    "status": "already_running",
                    "message": "A model retraining pipeline is currently running.",
                }
            self._is_retraining = True

        start_time = datetime.now(UTC).isoformat()

        try:
            logger.info(f"Triggering automated retraining pipeline. Reason: {trigger_reason}")
            # Step 1: Run training and evaluation pipeline
            result = train_and_log_pipeline(
                dataset_path=dataset_path,
                artifact_dir=str(self.artifact_dir),
            )

            if not result.get("success"):
                self._last_run_result = {
                    "success": False,
                    "status": "failed",
                    "trigger_reason": trigger_reason,
                    "reason": result.get("reason", "Pipeline failed"),
                    "started_at": start_time,
                    "completed_at": datetime.now(UTC).isoformat(),
                }
                return self._last_run_result

            model_version = result.get("model_version")
            candidate_metrics = result.get("candidate_metrics", {})
            baseline_metrics = result.get("baseline_metrics", {})
            f1 = candidate_metrics.get("f1", 0.0)

            # Step 2: Policy check - candidate must meet absolute threshold AND beat/match baseline
            policy_passed = (f1 >= min_f1_threshold) and (f1 >= baseline_metrics.get("f1", 0.0))

            # Step 3: Register candidate in model registry
            self.registry.register_candidate(
                model_version=model_version,
                model_type=result.get("model_type", "RandomForestClassifier"),
                metrics=candidate_metrics,
                source=f"automated_retrain_{trigger_reason}",
            )

            # Step 4: Promote if policy satisfied
            promoted = False
            if policy_passed and result.get("is_promoted", False):
                cand_model_path = self.artifact_dir / "latest_model.joblib"
                promo_res = self.registry.promote_to_production(
                    model_version=model_version,
                    candidate_model_path=cand_model_path if cand_model_path.exists() else None,
                    candidate_meta=result,
                )
                promoted = promo_res.get("success", False)

            self._last_run_result = {
                "success": True,
                "status": "promoted" if promoted else "evaluated_unpromoted",
                "trigger_reason": trigger_reason,
                "model_version": model_version,
                "is_promoted": promoted,
                "policy_passed": policy_passed,
                "candidate_metrics": candidate_metrics,
                "baseline_metrics": baseline_metrics,
                "started_at": start_time,
                "completed_at": datetime.now(UTC).isoformat(),
            }
            return self._last_run_result

        except Exception as e:
            logger.error(f"Unexpected error in retraining service: {e}")
            self._last_run_result = {
                "success": False,
                "status": "error",
                "trigger_reason": trigger_reason,
                "reason": str(e),
                "started_at": start_time,
                "completed_at": datetime.now(UTC).isoformat(),
            }
            return self._last_run_result
        finally:
            with self._lock:
                self._is_retraining = False

    def get_last_run_status(self) -> Optional[Dict[str, Any]]:
        return self._last_run_result
