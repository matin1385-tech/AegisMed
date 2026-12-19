"""
Benchmark Dataset Replay Loader for MedPulse PdM.

Streams real trajectories from:
- NASA C-MAPSS (FD001) mapped to CT Thermal/Rotational telemetry
- AI4I 2020 (UCI #601) mapped to Gantry/Chiller electromechanical telemetry
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Any

import pandas as pd

CMAPSS_COLS = (
    ["unit_id", "cycle", "op_setting_1", "op_setting_2", "op_setting_3"]
    + [f"s{i}" for i in range(1, 22)]
)


def iter_cmapss_replay(data_dir: Path) -> Iterator[dict[str, Any]]:
    """Yield NASA C-MAPSS FD001 rows mapped to CT Scanner subsystem telemetry."""
    train_path = data_dir / "raw" / "cmapss" / "train_FD001.txt"
    if not train_path.exists():
        return

    df = pd.read_csv(train_path, sep=r"\s+", header=None, names=CMAPSS_COLS)
    # Compute piecewise-linear RUL capped at 125 cycles (Phase 0 spec)
    max_cycles = df.groupby("unit_id")["cycle"].transform("max")
    df["rul_true"] = (max_cycles - df["cycle"]).clip(upper=125)

    for _, row in df.iterrows():
        # Map C-MAPSS T30 (s3), T50 (s4), Nc (s9), Ps30 (s11) to CT physical ranges
        t30_norm = (float(row["s3"]) - 1580.0) / 30.0
        ps30_norm = (float(row["s11"]) - 47.0) / 1.5
        nc_norm = (float(row["s9"]) - 9050.0) / 50.0

        yield {
            "device_id": f"BENCH-CMAPSS-CT-{int(row['unit_id']):03d}",
            "device_type": "CT",
            "model_name": "C-MAPSS FD001 Benchmark Unit",
            "location": "Benchmark Replay Lab",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "workload_factor": round(max(0.1, min(1.0, 0.5 + 0.2 * float(row["op_setting_1"]))), 4),
            "benchmark_source": "NASA_CMAPSS_FD001",
            "benchmark_cycle": int(row["cycle"]),
            "benchmark_rul_true": float(row["rul_true"]),
            "sensors": {
                "tube_anode_hu_pct": round(max(5.0, min(98.0, 38.0 + 18.0 * t30_norm)), 2),
                "tube_cooling_rate": round(max(500.0, 2050.0 - 380.0 * ps30_norm), 1),
                "oil_tank_temp": round(38.0 + 9.0 * t30_norm, 2),
                "gantry_rpm": round(180.0 + 2.5 * nc_norm, 2),
                "gantry_vib_rms": round(max(0.3, 1.4 + 1.1 * ps30_norm), 3),
                "hv_arc_count": float(1 if row["rul_true"] < 20 else 0),
            },
        }


def iter_ai4i_replay(data_dir: Path) -> Iterator[dict[str, Any]]:
    """Yield AI4I 2020 rows mapped to MRI Chiller/Gantry telemetry."""
    csv_path = data_dir / "raw" / "ai4i2020.csv"
    if not csv_path.exists():
        return

    df = pd.read_csv(csv_path)
    for _, row in df.iterrows():
        air_k = float(row["Air temperature [K]"])
        proc_k = float(row["Process temperature [K]"])
        rpm = float(row["Rotational speed [rpm]"])
        torque = float(row["Torque [Nm]"])
        wear = float(row["Tool wear [min]"])

        yield {
            "device_id": "BENCH-AI4I-MRI-001",
            "device_type": "MRI",
            "model_name": "AI4I 2020 Benchmark Unit",
            "location": "Benchmark Replay Lab",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "workload_factor": round(min(1.0, torque / 70.0), 4),
            "benchmark_source": "UCI_AI4I_2020",
            "benchmark_failure": int(row["Machine failure"]),
            "sensors": {
                "he_vessel_pressure": round(15.0 + (wear / 250.0) * 2.5, 3),
                "coldhead_stage1_temp": round(45.0 + (proc_k - air_k - 10.0) * 4.0, 2),
                "coldhead_stage2_temp": round(4.05 + (wear / 250.0) * 0.7, 3),
                "compressor_diff_pressure": round(195.0 - (wear / 250.0) * 30.0, 2),
                "gradient_water_temp": round(proc_k - 273.15 - 15.0, 2),
                "chiller_vibration_rms": round(max(0.3, (rpm / 1500.0) + (torque / 60.0)), 3),
            },
        }
