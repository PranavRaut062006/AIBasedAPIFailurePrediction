"""
Feature Drift and Prediction Distribution Drift Detection for APIShield.

Implements statistical drift monitoring comparing production inference observations
against reference baseline distributions:
1. Feature Drift:
   - Kolmogorov-Smirnov (KS) test for continuous numerical features.
   - Population Stability Index (PSI) for distributional divergence.
   - Guard against small sample noise: Requires configurable minimum sample size (e.g. >= 30).
2. Prediction Distribution Drift:
   - Chi-squared test and proportion divergence on binary predicted risk states.
   - Monitors changes in failure rate prediction frequencies over sliding windows.
3. Drift Persistence:
   - Records drift metrics, detected drift status, p-values, test statistics, and timestamps.
"""

from datetime import UTC, datetime
import math
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from app.ml.features import FEATURE_NAMES


def calculate_psi(
    reference: list[float] | np.ndarray,
    current: list[float] | np.ndarray,
    num_buckets: int = 10,
    epsilon: float = 1e-4,
) -> float:
    """
    Computes Population Stability Index (PSI) between reference and current feature distributions.
    PSI < 0.1: No significant change / stable.
    0.1 <= PSI < 0.25: Moderate change.
    PSI >= 0.25: Significant drift.
    """
    ref_arr = np.array(reference, dtype=float)
    cur_arr = np.array(current, dtype=float)

    if len(ref_arr) == 0 or len(cur_arr) == 0:
        return 0.0

    # Determine quantile bins based on reference
    percentiles = np.linspace(0, 100, num_buckets + 1)
    bins = np.percentile(ref_arr, percentiles)
    bins = np.unique(bins)

    if len(bins) < 2:
        return 0.0

    bins[0] = -np.inf
    bins[-1] = np.inf

    ref_counts, _ = np.histogram(ref_arr, bins=bins)
    cur_counts, _ = np.histogram(cur_arr, bins=bins)

    ref_pct = (ref_counts / len(ref_arr)) + epsilon
    cur_pct = (cur_counts / len(cur_arr)) + epsilon

    ref_pct /= np.sum(ref_pct)
    cur_pct /= np.sum(cur_pct)

    psi_val = np.sum((cur_pct - ref_pct) * np.log(cur_pct / ref_pct))
    return float(round(psi_val, 4))


def ks_test_2samp_safe(
    reference: list[float] | np.ndarray,
    current: list[float] | np.ndarray,
) -> Tuple[float, float]:
    """
    Two-sample Kolmogorov-Smirnov test returning (statistic, p_value).
    Uses scipy.stats if available, or robust numpy implementation.
    """
    ref_arr = np.array(reference, dtype=float)
    cur_arr = np.array(current, dtype=float)

    if len(ref_arr) == 0 or len(cur_arr) == 0:
        return 0.0, 1.0

    try:
        from scipy.stats import ks_2samp
        res = ks_2samp(ref_arr, cur_arr)
        return float(round(res.statistic, 4)), float(round(res.pvalue, 6))
    except Exception:
        # Robust empirical CDF distance fallback
        data_all = np.sort(np.concatenate([ref_arr, cur_arr]))
        cdf_ref = np.searchsorted(np.sort(ref_arr), data_all, side="right") / len(ref_arr)
        cdf_cur = np.searchsorted(np.sort(cur_arr), data_all, side="right") / len(cur_arr)
        d_stat = float(np.max(np.abs(cdf_ref - cdf_cur)))

        # Approximate p-value using asymptotic distribution
        n1 = len(ref_arr)
        n2 = len(cur_arr)
        en = math.sqrt((n1 * n2) / (n1 + n2))
        lambda_val = (en + 0.12 + 0.11 / en) * d_stat
        p_val = 2.0 * math.exp(-2.0 * lambda_val * lambda_val)
        p_val = max(0.0, min(1.0, p_val))
        return round(d_stat, 4), round(p_val, 6)


class DriftDetector:
    """
    Monitors feature and prediction distribution drift against reference baselines.
    Prevents false alerts on insufficient sample counts.
    """

    def __init__(
        self,
        min_sample_size: int = 30,
        psi_threshold: float = 0.25,
        p_value_threshold: float = 0.05,
    ):
        self.min_sample_size = min_sample_size
        self.psi_threshold = psi_threshold
        self.p_value_threshold = p_value_threshold

    def detect_feature_drift(
        self,
        reference_data: List[Dict[str, float]],
        current_data: List[Dict[str, float]],
        feature_names: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """
        Analyzes individual feature distributions for drift using KS-test and PSI.
        """
        features_to_check = feature_names or FEATURE_NAMES
        ref_n = len(reference_data)
        cur_n = len(current_data)

        if ref_n < self.min_sample_size or cur_n < self.min_sample_size:
            return {
                "drift_detected": False,
                "status": "insufficient_data",
                "message": (
                    f"Sample size too small for reliable drift test "
                    f"(reference={ref_n}, current={cur_n}, minimum={self.min_sample_size})"
                ),
                "reference_samples": ref_n,
                "current_samples": cur_n,
                "drifted_features": [],
                "feature_metrics": {},
                "evaluated_at": datetime.now(UTC).isoformat(),
            }

        drifted_features: List[str] = []
        feature_metrics: Dict[str, Any] = {}

        for feat in features_to_check:
            ref_vals = [float(row.get(feat, 0.0)) for row in reference_data]
            cur_vals = [float(row.get(feat, 0.0)) for row in current_data]

            ks_stat, p_val = ks_test_2samp_safe(ref_vals, cur_vals)
            psi_val = calculate_psi(ref_vals, cur_vals)

            # Drift is detected if PSI >= threshold (distribution shift) OR KS test detects significant shift
            is_drifted = (psi_val >= self.psi_threshold) or (p_val < self.p_value_threshold and ks_stat >= 0.25)
            if is_drifted:
                drifted_features.append(feat)

            feature_metrics[feat] = {
                "ks_statistic": ks_stat,
                "p_value": p_val,
                "psi": psi_val,
                "is_drifted": is_drifted,
                "ref_mean": round(float(np.mean(ref_vals)), 4),
                "cur_mean": round(float(np.mean(cur_vals)), 4),
            }

        drift_detected = len(drifted_features) > 0

        return {
            "drift_detected": drift_detected,
            "status": "drift_detected" if drift_detected else "stable",
            "reference_samples": ref_n,
            "current_samples": cur_n,
            "drifted_features": drifted_features,
            "drift_ratio": round(len(drifted_features) / len(features_to_check), 4),
            "feature_metrics": feature_metrics,
            "evaluated_at": datetime.now(UTC).isoformat(),
        }

    def detect_prediction_drift(
        self,
        reference_predictions: List[int],
        current_predictions: List[int],
    ) -> Dict[str, Any]:
        """
        Monitors drift in binary prediction output distribution (failure risk frequency).
        """
        ref_n = len(reference_predictions)
        cur_n = len(current_predictions)

        if ref_n < self.min_sample_size or cur_n < self.min_sample_size:
            return {
                "drift_detected": False,
                "status": "insufficient_data",
                "message": (
                    f"Sample size too small for prediction drift check "
                    f"(reference={ref_n}, current={cur_n}, minimum={self.min_sample_size})"
                ),
                "reference_samples": ref_n,
                "current_samples": cur_n,
                "evaluated_at": datetime.now(UTC).isoformat(),
            }

        ref_pos_rate = sum(reference_predictions) / ref_n
        cur_pos_rate = sum(current_predictions) / cur_n
        rate_diff = abs(cur_pos_rate - ref_pos_rate)

        # Standard two-proportion z-test approximation
        p_pool = (sum(reference_predictions) + sum(current_predictions)) / (ref_n + cur_n)
        se = math.sqrt(p_pool * (1 - p_pool) * (1 / ref_n + 1 / cur_n)) if 0 < p_pool < 1 else 0.0

        z_stat = (rate_diff / se) if se > 0 else 0.0
        # Normal approximation p-value
        p_val = 2.0 * (1.0 - 0.5 * (1.0 + math.erf(z_stat / math.sqrt(2))))
        p_val = max(0.0, min(1.0, p_val))

        # Prediction drift threshold: statistically significant shift AND >= 10% absolute divergence
        is_drifted = (p_val < self.p_value_threshold) and (rate_diff >= 0.10)

        return {
            "drift_detected": is_drifted,
            "status": "drift_detected" if is_drifted else "stable",
            "reference_positive_rate": round(ref_pos_rate, 4),
            "current_positive_rate": round(cur_pos_rate, 4),
            "rate_difference": round(rate_diff, 4),
            "z_statistic": round(z_stat, 4),
            "p_value": round(p_val, 6),
            "reference_samples": ref_n,
            "current_samples": cur_n,
            "evaluated_at": datetime.now(UTC).isoformat(),
        }
