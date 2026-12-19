"""
Physics-Informed Digital Twin Models for Hospital Equipment Fleet.

Ground-truth operating ranges and degradation equations are specified in:
docs/RESEARCH_AND_PHYSICS_SPEC.md
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import numpy as np


@dataclass
class FaultState:
    fault_type: str | None = None
    severity: float = 0.0  # 0.0 (healthy) -> 1.0+ (critical/failure)
    speed: float = 0.005   # degradation increment per second
    injected_at: float | None = None


@dataclass
class MedicalDeviceTwin:
    device_id: str
    device_type: str  # MRI | CT | LINAC | VENTILATOR
    model_name: str
    location: str
    rng: np.random.Generator = field(default_factory=lambda: np.random.default_rng())
    fault: FaultState = field(default_factory=FaultState)
    # Internal physical state variables
    tube_temp_c: float = 36.0
    anode_hu_pct: float = 12.0
    he_pressure_psia: float = 15.1
    stage1_temp_k: float = 46.0
    stage2_temp_k: float = 4.10
    wiener_state: float = 0.0
    step_count: int = 0

    def circadian_workload(self, hour_utc: float) -> float:
        """
        Hospital clinical workload factor in [0.1, 1.0].
        Peak clinical schedule 08:00-16:00, moderate 16:00-22:00, standby overnight.
        ICU Ventilators operate continuously around 0.65-0.85.
        """
        if self.device_type == "VENTILATOR":
            return float(np.clip(0.75 + 0.10 * math.sin(hour_utc * math.pi / 12.0), 0.55, 0.95))

        if 8.0 <= hour_utc <= 16.0:
            base = 0.80 + 0.15 * math.sin((hour_utc - 8.0) * math.pi / 8.0)
        elif 16.0 < hour_utc <= 22.0:
            base = 0.45 - 0.15 * ((hour_utc - 16.0) / 6.0)
        else:
            base = 0.12
        # Occasional emergency scan burst
        burst = 0.20 if self.rng.random() < 0.05 else 0.0
        return float(np.clip(base + burst + self.rng.normal(0, 0.03), 0.08, 1.0))

    def inject_fault(self, fault_type: str, speed: float = 0.008) -> None:
        self.fault = FaultState(
            fault_type=fault_type,
            severity=0.02,
            speed=max(0.0005, min(0.1, speed)),
            injected_at=time.time(),
        )
        self.wiener_state = 0.0

    def clear_fault(self) -> None:
        self.fault = FaultState()
        self.wiener_state = 0.0
        self.he_pressure_psia = 15.1
        self.stage1_temp_k = 46.0
        self.stage2_temp_k = 4.10
        self.tube_temp_c = 36.0
        self.anode_hu_pct = 12.0

    def step(self, dt: float = 1.0, hour: float | None = None) -> dict[str, Any]:
        """Advance the twin one step. `hour` overrides wall-clock time (used to
        generate healthy baselines that cover the whole daily workload cycle)."""
        self.step_count += 1
        now = datetime.now(timezone.utc)
        if hour is None:
            hour = now.hour + now.minute / 60.0
        workload = self.circadian_workload(hour)

        if self.fault.fault_type is not None:
            # Wiener process + exponential drift
            dW = float(self.rng.normal(0, math.sqrt(dt))) * 0.015
            self.wiener_state = max(0.0, self.wiener_state + self.fault.speed * dt + dW)
            exp_term = 0.25 * (math.exp(min(2.5, 1.4 * self.wiener_state)) - 1.0)
            self.fault.severity = float(min(1.5, self.wiener_state + exp_term))

        if self.device_type == "MRI":
            sensors = self._step_mri(workload, dt)
        elif self.device_type == "CT":
            sensors = self._step_ct(workload, dt)
        elif self.device_type == "LINAC":
            sensors = self._step_linac(workload, dt)
        else:
            sensors = self._step_ventilator(workload, dt)

        return {
            "device_id": self.device_id,
            "device_type": self.device_type,
            "model_name": self.model_name,
            "location": self.location,
            "timestamp": now.isoformat(),
            "workload_factor": round(workload, 4),
            "active_fault_injected": self.fault.fault_type,
            "fault_severity_ground_truth": round(self.fault.severity, 4),
            "sensors": sensors,
        }

    def _step_mri(self, workload: float, dt: float) -> dict[str, float]:
        sev = self.fault.severity if self.fault.fault_type == "MRI_COLD_HEAD_DRIFT" else 0.0
        chiller_sev = self.fault.severity if self.fault.fault_type == "MRI_CHILLER_DEGRADATION" else 0.0

        # Cold head 2nd stage (nominal ~4.1K) & 1st stage (nominal ~46K)
        target_s2 = 4.10 + 1.15 * sev + float(self.rng.normal(0, 0.03))
        self.stage2_temp_k += 0.25 * (target_s2 - self.stage2_temp_k) * dt
        target_s1 = 46.0 + 22.0 * sev + float(self.rng.normal(0, 0.25))
        self.stage1_temp_k += 0.20 * (target_s1 - self.stage1_temp_k) * dt

        # Helium vessel pressure rises as 2nd stage warms above 4.2K
        target_he = 15.1 + 3.4 * max(0.0, sev) + 0.15 * workload + float(self.rng.normal(0, 0.04))
        self.he_pressure_psia += 0.18 * (target_he - self.he_pressure_psia) * dt

        comp_dp = 196.0 - 48.0 * sev + float(self.rng.normal(0, 1.2))
        grad_water_temp = 19.5 + 4.0 * workload + 10.5 * chiller_sev + float(self.rng.normal(0, 0.15))
        chiller_vib = 0.85 + 0.45 * workload + 4.2 * chiller_sev + 1.1 * sev + float(self.rng.normal(0, 0.08))

        return {
            "he_vessel_pressure": round(max(14.0, self.he_pressure_psia), 3),
            "coldhead_stage1_temp": round(max(38.0, self.stage1_temp_k), 2),
            "coldhead_stage2_temp": round(max(3.8, self.stage2_temp_k), 3),
            "compressor_diff_pressure": round(max(100.0, comp_dp), 2),
            "gradient_water_temp": round(max(16.0, grad_water_temp), 2),
            "chiller_vibration_rms": round(max(0.2, chiller_vib), 3),
        }

    def _step_ct(self, workload: float, dt: float) -> dict[str, float]:
        cool_sev = self.fault.severity if self.fault.fault_type == "CT_TUBE_COOLING_FAILURE" else 0.0
        bear_sev = self.fault.severity if self.fault.fault_type == "CT_GANTRY_BEARING_WEAR" else 0.0
        arc_sev = self.fault.severity if self.fault.fault_type == "CT_HV_ARCING" else 0.0

        # Newton cooling + Joule heating proportional to workload
        k_cool = 0.085 * math.exp(-1.35 * cool_sev)
        heat_input = 3.2 * workload
        dT = (heat_input - k_cool * (self.tube_temp_c - 24.0)) * dt
        self.tube_temp_c = float(np.clip(self.tube_temp_c + dT + self.rng.normal(0, 0.15), 24.0, 88.0))

        # Anode Heat Units %
        target_hu = 10.0 + 52.0 * workload + 32.0 * cool_sev
        self.anode_hu_pct = float(np.clip(self.anode_hu_pct + 0.15 * (target_hu - self.anode_hu_pct) + self.rng.normal(0, 0.8), 4.0, 99.0))

        # Load-normalized cooling rate (kHU/min)
        cooling_rate = 2100.0 * math.exp(-1.1 * cool_sev) + float(self.rng.normal(0, 35.0))

        # Gantry RPM & Tri-axial Bearing Vibration (ISO 10816)
        rpm_base = 180.0 if workload > 0.25 else 0.0
        gantry_rpm = max(0.0, rpm_base + (self.rng.normal(0, 0.2) if rpm_base > 0 else 0.0) - 6.5 * bear_sev)
        gantry_vib = (0.95 + 0.6 * workload if rpm_base > 0 else 0.25) + 4.4 * bear_sev + float(self.rng.normal(0, 0.09))

        # HV Generator Arcing events
        arc_prob = 0.002 + 0.35 * arc_sev
        hv_arcs = int(self.rng.poisson(max(0.0, arc_prob * 4.0)))
        oil_temp = self.tube_temp_c + 4.0 * arc_sev + float(self.rng.normal(0, 0.2))

        return {
            "tube_anode_hu_pct": round(self.anode_hu_pct, 2),
            "tube_cooling_rate": round(max(400.0, cooling_rate), 1),
            "oil_tank_temp": round(oil_temp, 2),
            "gantry_rpm": round(gantry_rpm, 2),
            "gantry_vib_rms": round(max(0.15, gantry_vib), 3),
            "hv_arc_count": float(hv_arcs),
        }

    def _step_linac(self, workload: float, dt: float) -> dict[str, float]:
        sev = self.fault.severity if self.fault.fault_type == "LINAC_RF_DRIFT" else 0.0
        sf6_psi = 32.2 - 6.5 * sev + float(self.rng.normal(0, 0.12))
        mag_curr = 99.5 + 3.0 * workload + 16.0 * sev + float(self.rng.normal(0, 0.4))
        target_temp = 22.0 + 3.2 * workload + 9.5 * sev + float(self.rng.normal(0, 0.15))
        mlc_curr = 202.0 + 18.0 * workload + 95.0 * sev + float(self.rng.normal(0, 3.0))
        return {
            "sf6_waveguide_pressure": round(max(20.0, sf6_psi), 2),
            "magnetron_current": round(mag_curr, 2),
            "target_cooling_temp": round(target_temp, 2),
            "mlc_motor_current": round(mlc_curr, 1),
        }

    def _step_ventilator(self, workload: float, dt: float) -> dict[str, float]:
        valve_sev = self.fault.severity if self.fault.fault_type == "VENT_VALVE_DRIFT" else 0.0
        batt_sev = self.fault.severity if self.fault.fault_type == "VENT_BATTERY_DEGRADATION" else 0.0

        pressure_offset = 0.05 + 0.95 * valve_sev + float(self.rng.normal(0, 0.04))
        valve_curr = 168.0 + 22.0 * workload + 110.0 * valve_sev + float(self.rng.normal(0, 2.5))
        chassis_temp = 29.5 + 3.5 * workload + 11.0 * batt_sev + 6.0 * valve_sev + float(self.rng.normal(0, 0.2))
        batt_ri = 17.5 + 32.0 * batt_sev + float(self.rng.normal(0, 0.4))

        return {
            "airway_pressure_offset": round(pressure_offset, 3),
            "insp_valve_current": round(valve_curr, 1),
            "chassis_temp": round(chassis_temp, 2),
            "battery_internal_res": round(max(10.0, batt_ri), 2),
        }


def build_hospital_fleet() -> dict[str, MedicalDeviceTwin]:
    """Instantiate a realistic 12-device critical hospital fleet."""
    specs = [
        ("MRI-SIEMENS-01", "MRI", "Siemens Magnetom Vida 3.0T", "Radiology Wing A - Bay 1"),
        ("MRI-GE-02", "MRI", "GE SIGNA Premier 3.0T", "Radiology Wing A - Bay 2"),
        ("CT-SIEMENS-01", "CT", "Siemens SOMATOM Force Dual-Source", "Emergency Trauma CT-1"),
        ("CT-PHILIPS-02", "CT", "Philips Incisive CT 128", "Outpatient Imaging CT-2"),
        ("CT-GE-03", "CT", "GE Revolution Apex 256", "Cardiac Imaging CT-3"),
        ("LINAC-VARIAN-01", "LINAC", "Varian TrueBeam STx", "Oncology Bunker 1"),
        ("VENT-MAQUET-01", "VENTILATOR", "Getinge Servo-U ICU", "ICU Bed 01"),
        ("VENT-MAQUET-02", "VENTILATOR", "Getinge Servo-U ICU", "ICU Bed 02"),
        ("VENT-MAQUET-03", "VENTILATOR", "Getinge Servo-U ICU", "ICU Bed 03"),
        ("VENT-PB980-04", "VENTILATOR", "Medtronic Puritan Bennett 980", "ICU Bed 04"),
        ("VENT-PB980-05", "VENTILATOR", "Medtronic Puritan Bennett 980", "ICU Bed 05"),
        ("VENT-PB980-06", "VENTILATOR", "Medtronic Puritan Bennett 980", "NICU Bed 06"),
    ]
    fleet: dict[str, MedicalDeviceTwin] = {}
    for idx, (dev_id, dev_type, model, loc) in enumerate(specs):
        fleet[dev_id] = MedicalDeviceTwin(
            device_id=dev_id,
            device_type=dev_type,
            model_name=model,
            location=loc,
            rng=np.random.default_rng(seed=42 + idx),
        )
    return fleet
