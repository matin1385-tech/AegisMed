"""
Load-Normalized Feature Engineering & FFT Vibration Signal Processing.

Implements:
- Circadian workload normalization (suppressing false alarms during peak clinical hours)
- IMS/CWRU-calibrated time-domain & FFT spectral vibration indicators
"""

from __future__ import annotations

from collections import deque
from typing import Any

import numpy as np
from scipy.fft import rfft, rfftfreq
from scipy.stats import kurtosis


def compute_vibration_features(signal: np.ndarray, fs: float = 20000.0) -> dict[str, float]:
    """
    Extract IMS-calibrated time & frequency-domain vibration features.
    - RMS, Kurtosis, Crest Factor
    - Spectral energy bands (low <66Hz, mid 66-200Hz, bearing-fault 200-400Hz)
    """
    if len(signal) == 0:
        return {
            "rms": 0.0,
            "kurtosis": 3.0,
            "crest_factor": 1.0,
            "fft_low_energy": 0.0,
            "fft_mid_energy": 0.0,
            "fft_fault_band_energy": 0.0,
        }

    x = np.asarray(signal, dtype=np.float64)
    rms = float(np.sqrt(np.mean(x ** 2)))
    kurt = float(kurtosis(x, fisher=False)) if np.std(x) > 1e-12 else 3.0
    peak = float(np.max(np.abs(x)))
    crest = float(peak / rms) if rms > 1e-12 else 1.0

    freqs = rfftfreq(len(x), d=1.0 / fs)
    power = (np.abs(rfft(x)) ** 2) / len(x)

    low_e = float(np.sum(power[(freqs >= 5.0) & (freqs < 66.0)]))
    mid_e = float(np.sum(power[(freqs >= 66.0) & (freqs < 200.0)]))
    fault_e = float(np.sum(power[(freqs >= 200.0) & (freqs <= 400.0)]))

    return {
        "rms": round(rms, 5),
        "kurtosis": round(kurt, 4),
        "crest_factor": round(crest, 4),
        "fft_low_energy": round(low_e, 5),
        "fft_mid_energy": round(mid_e, 5),
        "fft_fault_band_energy": round(fault_e, 5),
    }


def extract_load_normalized_features(
    device_type: str,
    sensors: dict[str, float],
    workload: float,
    history: deque[dict[str, Any]],
) -> dict[str, float]:
    """
    Compute load-normalized features so high clinical throughput (08:00-16:00)
    does not trigger false thermal or power alarms.
    """
    safe_load = max(0.15, float(workload))
    ema_load = safe_load
    if history:
        loads = [float(h.get("workload_factor", safe_load)) for h in list(history)[-30:]]
        ema_load = max(0.15, float(np.mean(loads)))

    feats: dict[str, float] = {
        "workload_ema": round(ema_load, 4),
    }

    if device_type == "MRI":
        he_p = sensors.get("he_vessel_pressure", 15.1)
        s1 = sensors.get("coldhead_stage1_temp", 46.0)
        s2 = sensors.get("coldhead_stage2_temp", 4.1)
        dp = sensors.get("compressor_diff_pressure", 195.0)
        gw = sensors.get("gradient_water_temp", 20.0)
        vib = sensors.get("chiller_vibration_rms", 0.9)

        feats.update({
            "he_pressure_excess": round(he_p - 15.1, 4),
            "stage2_temp_excess": round(s2 - 4.1, 4),
            "stage1_temp_excess": round(s1 - 46.0, 4),
            "compressor_dp_deficit": round(195.0 - dp, 4),
            "gradient_temp_load_norm": round((gw - 18.0) / ema_load, 4),
            "chiller_vib_load_norm": round(vib / (0.6 + 0.5 * ema_load), 4),
        })
    elif device_type == "CT":
        hu = sensors.get("tube_anode_hu_pct", 25.0)
        cool = sensors.get("tube_cooling_rate", 2100.0)
        oil = sensors.get("oil_tank_temp", 38.0)
        vib = sensors.get("gantry_vib_rms", 1.0)
        arcs = sensors.get("hv_arc_count", 0.0)

        # Expected oil temp rises naturally with EMA workload
        expected_oil = 26.0 + 24.0 * ema_load
        expected_hu = 10.0 + 52.0 * ema_load
        feats.update({
            "oil_temp_load_residual": round(oil - expected_oil, 4),
            "anode_hu_load_residual": round(hu - expected_hu, 4),
            "cooling_efficiency_ratio": round(cool / 2100.0, 4),
            "gantry_vib_load_norm": round(vib / (0.6 + 0.7 * ema_load), 4),
            "hv_arc_count": float(arcs),
        })
    elif device_type == "LINAC":
        sf6 = sensors.get("sf6_waveguide_pressure", 32.0)
        mag = sensors.get("magnetron_current", 100.0)
        t_temp = sensors.get("target_cooling_temp", 23.0)
        mlc = sensors.get("mlc_motor_current", 205.0)

        feats.update({
            "sf6_pressure_deficit": round(32.0 - sf6, 4),
            "magnetron_curr_load_norm": round((mag - 99.0) - 3.0 * ema_load, 4),
            "target_temp_load_residual": round(t_temp - (21.5 + 3.5 * ema_load), 4),
            "mlc_curr_load_residual": round(mlc - (200.0 + 20.0 * ema_load), 4),
        })
    else:  # VENTILATOR
        p_off = sensors.get("airway_pressure_offset", 0.0)
        v_curr = sensors.get("insp_valve_current", 170.0)
        c_temp = sensors.get("chassis_temp", 31.0)
        ri = sensors.get("battery_internal_res", 17.5)

        feats.update({
            "pressure_abs_offset": round(abs(p_off), 4),
            "valve_curr_load_residual": round(v_curr - (168.0 + 22.0 * ema_load), 4),
            "chassis_temp_load_residual": round(c_temp - (29.5 + 3.5 * ema_load), 4),
            "battery_ri_excess": round(ri - 17.5, 4),
        })

    return feats
