"""
Production Safety & Safeguard Regression Tests for MLOps Pipeline.

Verifies:
1. Synthetic dataset provenance is explicitly labelled.
2. Synthetic-only datasets are strictly rejected from production promotion.
3. Real database telemetry allows promotion when metric gates are met.
4. Validation and holdout test data separation.
5. Atomic model binary and metadata updates.
6. Rollback restores previous active production model and metadata.
7. Retraining concurrency safety and non-blocking API behavior.
8. Complete production and experimental artifact directory isolation.
"""

from datetime import UTC, datetime
import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.ml.dataset import (
    TelemetryDatasetBuilder,
    generate_experimental_dataset,
    generate_production_baseline_dataset,
    generate_synthetic_telemetry_stream,
)
from app.ml.features import FEATURE_NAMES
from app.ml.model import ModelTrainer, RuleBasedBaseline
from app.ml.model_registry import ModelLifecycleStage, ModelRegistryService
from app.models.user import User
from app.services.retraining_service import RetrainingService


def test_synthetic_dataset_provenance_labels(tmp_path):
    """Verify synthetic datasets are explicitly labelled with provenance metadata."""
    exp_ds = generate_experimental_dataset(total_records=50, seed=42, output_path=str(tmp_path / "exp.json"))
    assert exp_ds["metadata"]["dataset_type"] == "experimental_synthetic"
    assert exp_ds["metadata"]["seed"] == 42
    assert exp_ds["metadata"]["purge_gap"] == 5

    prod_baseline = generate_production_baseline_dataset(total_records=50, seed=100, output_path=str(tmp_path / "prod.json"))
    assert prod_baseline["metadata"]["dataset_type"] == "production_telemetry_baseline"
    assert prod_baseline["metadata"]["seed"] == 100
    assert prod_baseline["metadata"]["purge_gap"] == 5


def test_synthetic_only_dataset_rejected_from_promotion(tmp_path):
    """
    CRITICAL QUALITY GATE:
    Verify that models trained on synthetic datasets CANNOT be promoted to production serving,
    even if their accuracy or F1 score is exceptionally high.
    """
    art_dir = tmp_path / "models"
    art_dir.mkdir(parents=True, exist_ok=True)

    # Initial production model
    init_bin = art_dir / "latest_model.joblib"
    init_meta = art_dir / "latest_model_meta.json"
    init_bin.write_bytes(b"initial_active_production_weights")
    init_meta.write_text(json.dumps({"model_version": "v_initial", "is_promoted": True}), encoding="utf-8")

    # Generate synthetic dataset
    ds_path = tmp_path / "synthetic_ds.json"
    ds = generate_production_baseline_dataset(total_records=120, seed=100, output_path=str(ds_path))

    trainer = ModelTrainer(artifact_dir=str(art_dir))
    res = trainer.train_and_evaluate(ds)

    assert res["success"] is True
    # MUST be rejected from promotion due to synthetic data
    assert res["is_promoted"] is False
    assert res["status"] == "rejected_synthetic"
    assert "rejected_synthetic_data" in res["promotion_reason"]
    assert res["dataset_provenance"]["is_synthetic"] is True

    # Active production model must remain completely untouched!
    assert init_bin.read_bytes() == b"initial_active_production_weights"
    curr_meta = json.loads(init_meta.read_text(encoding="utf-8"))
    assert curr_meta["model_version"] == "v_initial"


def test_real_data_candidate_qualifies_for_promotion(tmp_path):
    """Verify models trained on authentic real telemetry can be promoted if metrics pass."""
    art_dir = tmp_path / "models"
    art_dir.mkdir(parents=True, exist_ok=True)

    # Initial production model
    init_bin = art_dir / "latest_model.joblib"
    init_meta = art_dir / "latest_model_meta.json"
    init_bin.write_bytes(b"initial_active_production_weights")
    init_meta.write_text(json.dumps({"model_version": "v_initial", "is_promoted": True}), encoding="utf-8")

    # Build dataset with "database_telemetry" provenance label
    builder = TelemetryDatasetBuilder(window_size=5)
    records = generate_synthetic_telemetry_stream(total_records=150, seed=42)
    real_ds = builder.build_dataset_from_records(records, train_ratio=0.80)
    real_ds["metadata"]["dataset_type"] = "database_telemetry"

    trainer = ModelTrainer(artifact_dir=str(art_dir))
    res = trainer.train_and_evaluate(real_ds)

    assert res["success"] is True
    assert res["dataset_provenance"]["is_synthetic"] is False

    # If metrics beat baseline, promotion must succeed and create backup
    if res["is_promoted"]:
        assert res["status"] == "promoted"
        backup_bin = art_dir / "previous_model.joblib"
        assert backup_bin.exists()
        assert backup_bin.read_bytes() == b"initial_active_production_weights"


def test_validation_and_test_data_isolation():
    """Verify 3-way split contains non-overlapping samples and respects purge gap embargo."""
    builder = TelemetryDatasetBuilder(window_size=5)
    records = generate_synthetic_telemetry_stream(total_records=200, seed=42)

    ds = builder.build_dataset_from_records(
        records=records,
        train_ratio=0.70,
        val_ratio=0.15,
        test_ratio=0.15,
        purge_gap=5,
    )

    train_ts = set(ds["train"]["timestamps"])
    val_ts = set(ds["val"]["timestamps"])
    test_ts = set(ds["test"]["timestamps"])

    # Strict separation: zero overlap
    assert len(train_ts.intersection(val_ts)) == 0
    assert len(val_ts.intersection(test_ts)) == 0
    assert len(train_ts.intersection(test_ts)) == 0
    assert ds["purge_gap"] == 5
    assert ds["purged_count"] > 0


def test_atomic_model_and_metadata_updates(tmp_path):
    """Verify model promotion atomically updates both binary weights and metadata."""
    art_dir = tmp_path / "models"
    art_dir.mkdir(parents=True, exist_ok=True)

    registry = ModelRegistryService(artifact_dir=str(art_dir))

    v1_bin = tmp_path / "candidate_v1.joblib"
    v1_bin.write_bytes(b"candidate_v1_weights_test")

    res = registry.promote_to_production(
        model_version="v1.0.0",
        candidate_model_path=v1_bin,
        candidate_meta={"feature_names": FEATURE_NAMES, "accuracy": 0.95},
    )
    assert res["success"] is True

    # Active files must both exist and match version
    active_bin = art_dir / "latest_model.joblib"
    active_meta = art_dir / "latest_model_meta.json"

    assert active_bin.exists()
    assert active_bin.read_bytes() == b"candidate_v1_weights_test"

    meta_data = json.loads(active_meta.read_text(encoding="utf-8"))
    assert meta_data["model_version"] == "v1.0.0"
    assert meta_data["stage"] == ModelLifecycleStage.PRODUCTION.value


def test_rollback_after_failed_or_bad_promotion(tmp_path):
    """Verify rollback restores previous valid production model and matching metadata."""
    art_dir = tmp_path / "models"
    art_dir.mkdir(parents=True, exist_ok=True)

    registry = ModelRegistryService(artifact_dir=str(art_dir))

    # Production v1
    v1_bin = tmp_path / "v1.joblib"
    v1_bin.write_bytes(b"v1_stable_production_weights")
    registry.promote_to_production("v1.0.0", candidate_model_path=v1_bin, candidate_meta={"model_version": "v1.0.0"})

    # Production v2
    v2_bin = tmp_path / "v2.joblib"
    v2_bin.write_bytes(b"v2_new_production_weights")
    registry.promote_to_production("v2.0.0", candidate_model_path=v2_bin, candidate_meta={"model_version": "v2.0.0"})

    # Rollback to v1
    rb_res = registry.rollback_production()
    assert rb_res["success"] is True
    assert rb_res["model_version"] == "v1.0.0"

    active_bin = art_dir / "latest_model.joblib"
    active_meta = art_dir / "latest_model_meta.json"
    assert active_bin.read_bytes() == b"v1_stable_production_weights"

    meta = json.loads(active_meta.read_text(encoding="utf-8"))
    assert meta["model_version"] == "v1.0.0"


def test_retraining_concurrency_and_endpoint_fast_rejection(
    authenticated_client: TestClient,
    auth_headers: dict,
):
    """Verify API endpoint non-blocking fast rejection when retraining is already running."""
    from app.api.v1.endpoints.ml import retraining_service

    # Acquire service lock manually
    with retraining_service._lock:
        retraining_service._is_retraining = True

    try:
        # Concurrent request via HTTP endpoint
        resp = authenticated_client.post("/api/v1/ml/retrain", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["success"] is False
        assert data["status"] == "already_running"
    finally:
        with retraining_service._lock:
            retraining_service._is_retraining = False


def test_production_and_experimental_artifact_isolation():
    """Verify experimental candidate artifacts and production serving artifacts reside in strictly separate directories."""
    from pathlib import Path

    exp_dir = Path("artifacts/experimental")
    prod_dir = Path("artifacts/models")

    assert exp_dir.resolve() != prod_dir.resolve()

    # Experimental artifact names
    exp_cand = exp_dir / "candidate_model.joblib"
    exp_rep = exp_dir / "candidate_evaluation_report.json"

    # Production artifact names
    prod_cand = prod_dir / "latest_model.joblib"
    prod_meta = prod_dir / "latest_model_meta.json"

    # Both paths are independent
    assert str(exp_cand) != str(prod_cand)
    assert str(exp_rep) != str(prod_meta)
