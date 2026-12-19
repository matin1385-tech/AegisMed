"""
MedPulse PdM — Dual-Model Intelligence, Multi-Signal Gate & SHAP Attribution.

Implements:
1. PyTorch LSTM Autoencoder + IsolationForest Health Index (0-100)
2. Multi-Signal Confirmation Gate (false-alarm suppression)
3. NASA PHM08 Asymmetric Scoring Function
4. SHAP Root-Cause Attribution & Clinical Preventive Recommendations
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import shap
import torch
import torch.nn as nn
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import RobustScaler


def nasa_asymmetric_score(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """
    NASA PHM08 Asymmetric Scoring Function.
    Penalizes late predictions (h >= 0, overestimating RUL) more severely than early ones.
    """
    h = np.asarray(y_pred, dtype=np.float64) - np.asarray(y_true, dtype=np.float64)
    scores = np.where(h < 0, np.exp(-h / 13.0) - 1.0, np.exp(h / 10.0) - 1.0)
    return float(np.sum(scores))


class LSTMAutoencoder(nn.Module):
    """Lightweight 1D-LSTM Autoencoder for unsupervised telemetry reconstruction."""

    def __init__(self, n_features: int, hidden_dim: int = 16) -> None:
        super().__init__()
        self.encoder = nn.LSTM(n_features, hidden_dim, batch_first=True)
        self.decoder = nn.LSTM(hidden_dim, n_features, batch_first=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        _, (h_n, _) = self.encoder(x)
        # Repeat latent state across sequence length
        seq_len = x.size(1)
        repeated = h_n.squeeze(0).unsqueeze(1).repeat(1, seq_len, 1)
        out, _ = self.decoder(repeated)
        return out


@dataclass
class DeviceHealthModel:
    """Per-device-type unsupervised Health Index (0-100) + RUL estimator."""

    device_type: str
    feature_names: list[str]
    scaler: RobustScaler = field(default_factory=RobustScaler)
    iso_forest: IsolationForest = field(
        default_factory=lambda: IsolationForest(contamination=0.02, random_state=42, n_estimators=100)
    )
    autoencoder: LSTMAutoencoder | None = None
    baseline_mean: np.ndarray | None = None
    baseline_std: np.ndarray | None = None
    is_fitted: bool = False

    def fit_healthy_baseline(self, X_healthy: np.ndarray, epochs: int = 15) -> None:
        """Train RobustScaler, IsolationForest, and LSTM Autoencoder on healthy steady-state data."""
        X_scaled = self.scaler.fit_transform(X_healthy)
        self.iso_forest.fit(X_scaled)
        self.baseline_mean = np.mean(X_healthy, axis=0)
        # Floor the spread so near-constant healthy features (e.g. arc counts) can't explode z-scores.
        self.baseline_std = np.maximum(
            np.std(X_healthy, axis=0), 0.05 * np.maximum(np.abs(self.baseline_mean), 1.0)
        )

        # Train LSTM Autoencoder on sliding windows of length 5
        n_feat = X_healthy.shape[1]
        self.autoencoder = LSTMAutoencoder(n_features=n_feat, hidden_dim=max(4, n_feat // 2))
        if len(X_scaled) >= 10:
            seqs = np.array([X_scaled[i : i + 5] for i in range(len(X_scaled) - 5)], dtype=np.float32)
            tensor_x = torch.from_numpy(seqs)
            opt = torch.optim.Adam(self.autoencoder.parameters(), lr=1e-2)
            loss_fn = nn.MSELoss()
            self.autoencoder.train()
            for _ in range(epochs):
                opt.zero_grad()
                recon = self.autoencoder(tensor_x)
                loss = loss_fn(recon, tensor_x)
                loss.backward()
                opt.step()
            self.autoencoder.eval()
        self.is_fitted = True

    def score_health_index(self, x_vec: np.ndarray, seq_window: np.ndarray | None = None) -> tuple[float, float]:
        """
        Return (health_index_0_to_100, reconstruction_error).
        100 = pristine baseline; <40 = severe degradation.
        """
        if not self.is_fitted:
            return 100.0, 0.0

        x_2d = x_vec.reshape(1, -1)
        x_scaled = self.scaler.transform(x_2d)

        # IsolationForest decision_function: >0 inlier, <0 outlier
        iso_score = float(self.iso_forest.decision_function(x_scaled)[0])
        iso_penalty = max(0.0, (0.15 - iso_score) * 140.0)

        # Autoencoder reconstruction error
        recon_err = 0.0
        if self.autoencoder is not None and seq_window is not None and len(seq_window) >= 5:
            win_scaled = self.scaler.transform(seq_window[-5:]).astype(np.float32)
            with torch.no_grad():
                t_in = torch.from_numpy(win_scaled).unsqueeze(0)
                t_out = self.autoencoder(t_in)
                recon_err = float(torch.mean((t_out - t_in) ** 2).item())

        # Z-score magnitude on physical residuals
        z_scores = np.clip(np.abs((x_vec - self.baseline_mean) / self.baseline_std), 0.0, 8.0)
        rms_z = float(np.sqrt(np.mean(z_scores ** 2)))
        z_penalty = max(0.0, (rms_z - 1.2) * 14.0)

        total_penalty = 0.45 * iso_penalty + 0.35 * z_penalty + 0.20 * (recon_err * 18.0)
        health_index = float(np.clip(100.0 - total_penalty, 0.0, 100.0))
        return round(health_index, 2), round(recon_err, 4)


# Correlated physical signal pairs per device type for Multi-Signal Confirmation Gate
CORRELATED_SIGNAL_GROUPS: dict[str, list[tuple[str, ...]]] = {
    "MRI": [
        ("he_pressure_excess", "stage2_temp_excess", "stage1_temp_excess", "compressor_dp_deficit"),
        ("gradient_temp_load_norm", "chiller_vib_load_norm"),
    ],
    "CT": [
        ("oil_temp_load_residual", "anode_hu_load_residual", "cooling_efficiency_ratio"),
        ("gantry_vib_load_norm", "oil_temp_load_residual"),
        ("hv_arc_count", "oil_temp_load_residual"),
    ],
    "LINAC": [
        ("sf6_pressure_deficit", "magnetron_curr_load_norm"),
        ("target_temp_load_residual", "mlc_curr_load_residual"),
    ],
    "VENTILATOR": [
        ("pressure_abs_offset", "valve_curr_load_residual"),
        ("battery_ri_excess", "chassis_temp_load_residual"),
    ],
}

FEATURE_THRESHOLDS: dict[str, float] = {
    "he_pressure_excess": 0.9,
    "stage2_temp_excess": 0.25,
    "stage1_temp_excess": 5.0,
    "compressor_dp_deficit": 12.0,
    "gradient_temp_load_norm": 12.0,
    "chiller_vib_load_norm": 2.0,
    "oil_temp_load_residual": 6.5,
    "anode_hu_load_residual": 12.0,
    "cooling_efficiency_ratio": -0.20,  # Special: lower is worse (handled via < 0.80)
    "gantry_vib_load_norm": 1.8,
    "hv_arc_count": 1.0,
    "sf6_pressure_deficit": 2.0,
    "magnetron_curr_load_norm": 4.5,
    "target_temp_load_residual": 3.0,
    "mlc_curr_load_residual": 30.0,
    "pressure_abs_offset": 0.35,
    "valve_curr_load_residual": 35.0,
    "chassis_temp_load_residual": 3.5,
    "battery_ri_excess": 7.5,
}


@dataclass
class MultiSignalGate:
    """
    False-alarm suppression gate:
    Requires >= 2 physically correlated signals deviating simultaneously
    over a sustained rolling window before escalating an alert.
    """

    window_size: int = 5
    min_sustained_hits: int = 3
    history: deque[set[str]] = field(default_factory=lambda: deque(maxlen=5))

    def evaluate(
        self,
        device_type: str,
        features: dict[str, float],
        health_index: float,
    ) -> tuple[str, list[str]]:
        """Return (severity_triage, confirmed_deviating_signals)."""
        deviating: set[str] = set()
        for feat_name, val in features.items():
            if feat_name == "cooling_efficiency_ratio":
                if val < 0.82:
                    deviating.add(feat_name)
            elif feat_name in FEATURE_THRESHOLDS:
                if val > FEATURE_THRESHOLDS[feat_name]:
                    deviating.add(feat_name)

        self.history.append(deviating)

        # Count signals that deviated in at least `min_sustained_hits` of last `window_size` steps
        signal_counts: dict[str, int] = {}
        for step_set in self.history:
            for sig in step_set:
                signal_counts[sig] = signal_counts.get(sig, 0) + 1

        sustained = {sig for sig, cnt in signal_counts.items() if cnt >= self.min_sustained_hits}

        # Check correlated pairs/groups
        groups = CORRELATED_SIGNAL_GROUPS.get(device_type, [])
        confirmed_correlated = False
        for grp in groups:
            overlap = [s for s in grp if s in sustained]
            if len(overlap) >= 2:
                confirmed_correlated = True
                break

        if not confirmed_correlated:
            # Single-sensor spike or transient noise -> suppress alarm!
            return "NORMAL", sorted(sustained)

        if health_index < 35.0:
            return "CRITICAL", sorted(sustained)
        if health_index < 60.0:
            return "ACTION_REQUIRED", sorted(sustained)
        if health_index < 82.0:
            return "WATCH", sorted(sustained)
        return "NORMAL", sorted(sustained)


def estimate_rul_with_conformal(
    health_index: float,
    residual_half_width: float = 9.0,
) -> tuple[float, float]:
    """
    Map Health Index + conformal calibration half-width to RUL (hours) ± CI.
    """
    # Non-linear mapping: HI=100 -> ~720h (30d), HI=50 -> ~96h, HI=20 -> ~14h
    rul_hours = float(np.clip(7.2 * (health_index ** 1.02) * 0.95, 2.0, 720.0))
    if health_index < 75.0:
        rul_hours = float(np.clip((health_index / 75.0) ** 1.6 * 180.0, 2.0, 180.0))
    ci_hours = float(np.clip(residual_half_width * (1.0 + (100.0 - health_index) / 100.0), 4.0, 36.0))
    return round(rul_hours, 1), round(ci_hours, 1)


def compute_shap_root_cause(
    model: DeviceHealthModel,
    x_vec: np.ndarray,
    device_type: str,
) -> tuple[list[dict[str, Any]], str]:
    """
    Compute per-feature attribution (normalized z-deviation / IsolationForest SHAP)
    and return top drivers + clinical preventive action recommendation.
    """
    if not model.is_fitted or model.baseline_mean is None or model.baseline_std is None:
        return [], "Continue routine monitoring."

    # Compute standardized deviation contribution
    contributions: list[dict[str, Any]] = []
    for idx, fname in enumerate(model.feature_names):
        if fname == "workload_ema":
            continue
        val = float(x_vec[idx])
        mean = float(model.baseline_mean[idx])
        std = float(model.baseline_std[idx])
        if fname == "cooling_efficiency_ratio":
            impact = max(0.0, (mean - val) / std)
        else:
            impact = max(0.0, (val - mean) / std)
        contributions.append({
            "feature": fname,
            "impact": round(impact, 3),
            "value": round(val, 3),
        })

    contributions.sort(key=lambda c: c["impact"], reverse=True)
    top_drivers = contributions[:4]

    # Try real TreeExplainer on IsolationForest first tree if available for auditability
    try:
        explainer = shap.TreeExplainer(model.iso_forest)
        shap_vals = explainer.shap_values(model.scaler.transform(x_vec.reshape(1, -1)))
        if isinstance(shap_vals, np.ndarray) and shap_vals.ndim == 2:
            for item in top_drivers:
                f_idx = model.feature_names.index(item["feature"])
                item["shap_value"] = round(float(shap_vals[0, f_idx]), 4)
    except Exception:
        pass

    top_name = top_drivers[0]["feature"] if top_drivers else ""
    recommendation = _clinical_recommendation(device_type, top_name)
    return top_drivers, recommendation


def _clinical_recommendation(device_type: str, top_feature: str) -> str:
    if device_type == "MRI":
        if "he_pressure" in top_feature or "stage" in top_feature or "compressor" in top_feature:
            return "Schedule Cryocooler / Cold Head inspection during off-peak window (22:00–06:00); verify helium compressor ΔP and prevent quench."
        return "Inspect MRI gradient coil chiller water loop and pump bearings."
    if device_type == "CT":
        if "cooling" in top_feature or "oil" in top_feature or "anode" in top_feature:
            return "Inspect X-Ray tube oil cooler radiator & flow loop; enforce inter-scan cooling intervals until serviced."
        if "gantry" in top_feature:
            return "Schedule CT gantry bearing vibration & dynamic balance check (ISO 10816 Zone C/D threshold approached)."
        return "Inspect HV generator oil tank and slip-ring assembly for arcing."
    if device_type == "LINAC":
        return "Verify SF6 waveguide pressure and RF magnetron pulse current during daily QA."
    if "battery" in top_feature:
        return "Replace ICU ventilator backup battery pack; elevated internal resistance risks load collapse on AC loss."
    return "Run Extended Self-Test (EST) and inspect inspiratory proportional flow valve & pressure transducer calibration."
