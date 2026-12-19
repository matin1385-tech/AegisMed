"""Unit and benchmark validation tests for MedPulse PdM ML pipeline."""

from __future__ import annotations

import sys
from collections import deque
from pathlib import Path

import numpy as np
import pytest

WORKER_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKER_DIR))

from features import compute_vibration_features, extract_load_normalized_features
from models import (
    DeviceHealthModel,
    MultiSignalGate,
    compute_shap_root_cause,
    nasa_asymmetric_score,
)


def test_vibration_fft_detects_bearing_fault_band() -> None:
    fs = 20000.0
    t = np.arange(0, 1.0, 1.0 / fs)
    healthy = 0.05 * np.sin(2 * np.pi * 33.3 * t)
    # Simulate 236.4 Hz BPFO bearing fault + impulsive transients
    faulty = healthy + 0.35 * np.sin(2 * np.pi * 236.4 * t)
    faulty[::400] += 1.5

    h_feats = compute_vibration_features(healthy, fs=fs)
    f_feats = compute_vibration_features(faulty, fs=fs)

    assert f_feats["rms"] > h_feats["rms"]
    assert f_feats["kurtosis"] > 4.0
    assert f_feats["fft_fault_band_energy"] > h_feats["fft_fault_band_energy"] * 10.0


def test_load_normalized_features_suppress_heavy_workload() -> None:
    hist: deque = deque([{"workload_factor": 0.90} for _ in range(10)], maxlen=60)
    # High workload (0.90) -> expected oil temp ~ 26 + 24*0.90 = 47.6 C
    sensors_heavy_normal = {
        "tube_anode_hu_pct": 56.0,
        "tube_cooling_rate": 2100.0,
        "oil_tank_temp": 48.0,
        "gantry_rpm": 180.0,
        "gantry_vib_rms": 1.4,
        "hv_arc_count": 0.0,
    }
    feats = extract_load_normalized_features("CT", sensors_heavy_normal, 0.90, hist)
    assert abs(feats["oil_temp_load_residual"]) < 2.0
    assert feats["cooling_efficiency_ratio"] >= 0.95


def test_multi_signal_gate_suppresses_single_sensor_spike() -> None:
    gate = MultiSignalGate(window_size=5, min_sustained_hits=3)
    # Single-sensor spike only (he_pressure_excess high, all others normal)
    single_spike = {
        "he_pressure_excess": 2.5,
        "stage2_temp_excess": 0.01,
        "stage1_temp_excess": 0.1,
        "compressor_dp_deficit": 0.5,
    }
    for _ in range(5):
        sev, _ = gate.evaluate("MRI", single_spike, health_index=55.0)
        assert sev == "NORMAL"

    # Now two correlated signals deviate simultaneously over 3+ steps
    correlated_fault = {
        "he_pressure_excess": 2.5,
        "stage2_temp_excess": 0.75,
        "stage1_temp_excess": 8.0,
        "compressor_dp_deficit": 20.0,
    }
    severities = [gate.evaluate("MRI", correlated_fault, health_index=48.0)[0] for _ in range(4)]
    assert severities[-1] == "ACTION_REQUIRED"


def test_nasa_asymmetric_scoring_penalizes_late_predictions_more() -> None:
    y_true = np.array([50.0])
    early_score = nasa_asymmetric_score(y_true, np.array([35.0]))  # h = -15
    late_score = nasa_asymmetric_score(y_true, np.array([65.0]))   # h = +15
    assert late_score > early_score * 1.5


def test_health_model_and_shap_attribution() -> None:
    rng = np.random.default_rng(7)
    feat_names = ["he_pressure_excess", "stage2_temp_excess", "stage1_temp_excess", "compressor_dp_deficit"]
    X_healthy = rng.normal(0.0, 0.1, size=(120, 4))

    model = DeviceHealthModel(device_type="MRI", feature_names=feat_names)
    model.fit_healthy_baseline(X_healthy, epochs=10)

    hi_ok, _ = model.score_health_index(np.array([0.05, 0.02, -0.04, 0.01]))
    assert hi_ok > 85.0

    bad_vec = np.array([2.2, 0.85, 6.0, 15.0])
    hi_bad, _ = model.score_health_index(bad_vec)
    assert hi_bad < 65.0

    drivers, rec = compute_shap_root_cause(model, bad_vec, "MRI")
    assert len(drivers) > 0
    assert "Cryocooler" in rec
