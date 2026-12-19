"""Unit tests for MedPulse PdM dual-mode telemetry producer."""

from __future__ import annotations

import sys
from pathlib import Path

PRODUCER_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = PRODUCER_DIR.parent
sys.path.insert(0, str(PRODUCER_DIR))

from benchmark_replay import iter_ai4i_replay, iter_cmapss_replay
from physics_models import build_hospital_fleet


def test_fleet_composition() -> None:
    fleet = build_hospital_fleet()
    assert len(fleet) == 12
    types = [d.device_type for d in fleet.values()]
    assert types.count("MRI") == 2
    assert types.count("CT") == 3
    assert types.count("LINAC") == 1
    assert types.count("VENTILATOR") == 6


def test_circadian_workload_pattern() -> None:
    fleet = build_hospital_fleet()
    mri = fleet["MRI-SIEMENS-01"]
    peak_avg = sum(mri.circadian_workload(12.0) for _ in range(30)) / 30.0
    night_avg = sum(mri.circadian_workload(2.0) for _ in range(30)) / 30.0
    assert peak_avg > night_avg + 0.4


def test_mri_cold_head_drift_and_clear() -> None:
    fleet = build_hospital_fleet()
    mri = fleet["MRI-SIEMENS-01"]
    baseline_pkt = mri.step(dt=1.0)
    assert baseline_pkt["sensors"]["he_vessel_pressure"] < 16.0

    mri.inject_fault("MRI_COLD_HEAD_DRIFT", speed=0.05)
    for _ in range(25):
        fault_pkt = mri.step(dt=1.0)
    assert fault_pkt["sensors"]["he_vessel_pressure"] > baseline_pkt["sensors"]["he_vessel_pressure"] + 0.8
    assert fault_pkt["sensors"]["coldhead_stage2_temp"] > baseline_pkt["sensors"]["coldhead_stage2_temp"] + 0.3

    mri.clear_fault()
    reset_pkt = mri.step(dt=1.0)
    assert reset_pkt["active_fault_injected"] is None
    assert reset_pkt["sensors"]["he_vessel_pressure"] < 16.0


def test_benchmark_replay_streams_real_datasets() -> None:
    data_dir = ROOT_DIR / "data"
    if (data_dir / "raw" / "cmapss" / "train_FD001.txt").exists():
        pkt = next(iter_cmapss_replay(data_dir))
        assert pkt["benchmark_source"] == "NASA_CMAPSS_FD001"
        assert "tube_anode_hu_pct" in pkt["sensors"]

    if (data_dir / "raw" / "ai4i2020.csv").exists():
        pkt = next(iter_ai4i_replay(data_dir))
        assert pkt["benchmark_source"] == "UCI_AI4I_2020"
        assert "he_vessel_pressure" in pkt["sensors"]
