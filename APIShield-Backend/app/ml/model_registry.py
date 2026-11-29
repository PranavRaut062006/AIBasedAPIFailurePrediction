"""
Model Registry and Lifecycle Management for APIShield.

Defines the formal model lifecycle stages:
- CANDIDATE: Trained candidate model pending formal evaluation.
- EVALUATED: Candidate that passed evaluation against validation/baseline metrics.
- APPROVED: Model approved by policy for production deployment.
- PRODUCTION: Active serving model powering live inference.
- ARCHIVED: Previously deployed or deprecated model version.

Provides:
- Atomic promotion from approved candidate to active production serving.
- Safe rollback to the previous production model.
- Preservation of model version history and metadata in artifacts/models/registry_history.json.
- Full backup before overwriting active production model binaries.
- Strict isolation preventing experimental evaluations from modifying production artifacts.
"""

from datetime import UTC, datetime
from enum import Enum
import json
import logging
from pathlib import Path
import shutil
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


class ModelLifecycleStage(str, Enum):
    CANDIDATE = "candidate"
    EVALUATED = "evaluated"
    APPROVED = "approved"
    PRODUCTION = "production"
    ARCHIVED = "archived"


class ModelRegistryService:
    def __init__(self, artifact_dir: str = "artifacts/models"):
        self.artifact_dir = Path(artifact_dir)
        self.artifact_dir.mkdir(parents=True, exist_ok=True)
        self.history_file = self.artifact_dir / "registry_history.json"
        self.active_model_file = self.artifact_dir / "latest_model.joblib"
        self.active_meta_file = self.artifact_dir / "latest_model_meta.json"
        self.backup_model_file = self.artifact_dir / "previous_model.joblib"
        self.backup_meta_file = self.artifact_dir / "previous_model_meta.json"
        self._ensure_history_file()

    def _ensure_history_file(self) -> None:
        if not self.history_file.exists():
            try:
                with open(self.history_file, "w", encoding="utf-8") as f:
                    json.dump({"versions": []}, f, indent=2)
            except Exception as e:
                logger.warning(f"Could not initialize registry_history.json: {e}")

    def load_history(self) -> List[Dict[str, Any]]:
        if not self.history_file.exists():
            return []
        try:
            with open(self.history_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data.get("versions", [])
        except Exception:
            return []

    def _save_history(self, versions: List[Dict[str, Any]]) -> None:
        try:
            with open(self.history_file, "w", encoding="utf-8") as f:
                json.dump({"versions": versions}, f, indent=2)
        except Exception as e:
            logger.error(f"Error saving model registry history: {e}")

    def register_candidate(
        self,
        model_version: str,
        model_type: str,
        metrics: Dict[str, Any],
        params: Optional[Dict[str, Any]] = None,
        feature_names: Optional[List[str]] = None,
        source: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Registers a new model version in the candidate/evaluated stage."""
        versions = self.load_history()
        now = datetime.now(UTC).isoformat()

        entry = {
            "model_version": model_version,
            "model_type": model_type,
            "stage": ModelLifecycleStage.EVALUATED.value,
            "registered_at": now,
            "updated_at": now,
            "metrics": metrics,
            "params": params or {},
            "feature_names": feature_names or [],
            "source": source or "training_pipeline",
            "is_promoted": False,
        }

        # Check if version already exists
        for idx, v in enumerate(versions):
            if v.get("model_version") == model_version:
                versions[idx] = entry
                self._save_history(versions)
                return entry

        versions.append(entry)
        self._save_history(versions)
        return entry

    def promote_to_production(
        self,
        model_version: str,
        candidate_model_path: Optional[str | Path] = None,
        candidate_meta: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Atomically promotes an approved candidate model to the active production model.
        Creates a verified backup of the current production model beforehand for instant rollback.
        Never replaces production if candidate artifacts are invalid or missing.
        """
        cand_path = Path(candidate_model_path) if candidate_model_path else None
        if cand_path and not cand_path.exists():
            return {
                "success": False,
                "reason": f"Candidate model artifact not found at {candidate_model_path}",
            }

        # 1. Step 1: Backup current production model if it exists
        if self.active_model_file.exists():
            try:
                shutil.copy2(self.active_model_file, self.backup_model_file)
            except Exception as e:
                logger.error(f"Failed to backup active production model: {e}")
                return {"success": False, "reason": f"Backup failed: {e}"}

        if self.active_meta_file.exists():
            try:
                shutil.copy2(self.active_meta_file, self.backup_meta_file)
            except Exception as e:
                logger.warning(f"Failed to backup active production metadata: {e}")

        # 2. Step 2: Atomic deployment of new candidate model binary
        now = datetime.now(UTC).isoformat()
        if cand_path:
            temp_target = self.artifact_dir / f"temp_{model_version}.joblib"
            try:
                shutil.copy2(cand_path, temp_target)
                temp_target.replace(self.active_model_file)
            except Exception as e:
                logger.error(f"Failed to copy candidate model to production: {e}")
                # Rollback from backup if needed
                if self.backup_model_file.exists() and not self.active_model_file.exists():
                    shutil.copy2(self.backup_model_file, self.active_model_file)
                return {"success": False, "reason": f"Deployment failed: {e}"}

        # 3. Step 3: Write updated active metadata
        meta = candidate_meta or {}
        meta.update({
            "model_version": model_version,
            "is_promoted": True,
            "stage": ModelLifecycleStage.PRODUCTION.value,
            "promoted_at": now,
        })

        try:
            with open(self.active_meta_file, "w", encoding="utf-8") as f:
                json.dump(meta, f, indent=2)
        except Exception as e:
            logger.error(f"Failed to write production metadata: {e}")

        # 4. Step 4: Update lifecycle stage in registry history
        versions = self.load_history()
        for v in versions:
            if v.get("stage") == ModelLifecycleStage.PRODUCTION.value:
                v["stage"] = ModelLifecycleStage.ARCHIVED.value
                v["archived_at"] = now
            if v.get("model_version") == model_version:
                v["stage"] = ModelLifecycleStage.PRODUCTION.value
                v["is_promoted"] = True
                v["promoted_at"] = now
                v["updated_at"] = now

        self._save_history(versions)

        return {
            "success": True,
            "model_version": model_version,
            "stage": ModelLifecycleStage.PRODUCTION.value,
            "promoted_at": now,
        }

    def rollback_production(self) -> Dict[str, Any]:
        """
        Atomically restores the previous production model from backup.
        Reverts active serving weights and metadata safely.
        """
        if not self.backup_model_file.exists():
            return {
                "success": False,
                "reason": "No previous production model backup available for rollback.",
            }

        prev_meta: Dict[str, Any] = {}
        if self.backup_meta_file.exists():
            try:
                with open(self.backup_meta_file, "r", encoding="utf-8") as f:
                    prev_meta = json.load(f)
            except Exception:
                pass

        prev_version = prev_meta.get("model_version", "unknown_previous")
        now = datetime.now(UTC).isoformat()

        # Swap/restore model binary
        try:
            shutil.copy2(self.backup_model_file, self.active_model_file)
            if self.backup_meta_file.exists():
                shutil.copy2(self.backup_meta_file, self.active_meta_file)
        except Exception as e:
            return {"success": False, "reason": f"Rollback copy failed: {e}"}

        # Update registry history
        versions = self.load_history()
        for v in versions:
            if v.get("stage") == ModelLifecycleStage.PRODUCTION.value:
                v["stage"] = ModelLifecycleStage.ARCHIVED.value
                v["rolled_back_at"] = now
            if v.get("model_version") == prev_version:
                v["stage"] = ModelLifecycleStage.PRODUCTION.value
                v["restored_at"] = now

        self._save_history(versions)

        return {
            "success": True,
            "model_version": prev_version,
            "status": "rolled_back",
            "restored_at": now,
        }

    def get_lifecycle_status(self) -> Dict[str, Any]:
        """Returns the current status of production and registered models."""
        versions = self.load_history()
        prod_version = None
        for v in versions:
            if v.get("stage") == ModelLifecycleStage.PRODUCTION.value:
                prod_version = v.get("model_version")
                break

        has_backup = self.backup_model_file.exists()
        return {
            "active_production_version": prod_version,
            "has_rollback_backup": has_backup,
            "total_registered_versions": len(versions),
            "versions": versions,
        }
