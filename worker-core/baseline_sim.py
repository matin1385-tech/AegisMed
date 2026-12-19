"""
Healthy-baseline generator.

The unsupervised Health Index must be trained *strictly on healthy steady-state
data that looks like the real telemetry*. Instead of hand-picked distributions,
we run the physics-informed digital twins (no fault injected) across the whole
24h clinical workload cycle and extract the exact same load-normalized features
the worker computes at runtime.
"""

from __future__ import annotations

import sys
from collections import deque
from pathlib import Path

import numpy as np

from features import extract_load_normalized_features


def _import_physics():
    here = Path(__file__).resolve().parent
    for cand in (here, here.parent / "telemetry-producer"):
        if (cand / "physics_models.py").exists():
            if str(cand) not in sys.path:
                sys.path.insert(0, str(cand))
            import physics_models  # type: ignore

            return physics_models
    return None


def simulate_healthy_features(
    schemas: dict[str, list[str]], steps: int = 900, seed: int = 7
) -> dict[str, np.ndarray] | None:
    """Return {device_type: matrix[n_samples, n_features]} from healthy twins, or None."""
    physics = _import_physics()
    if physics is None:
        return None

    fleet = physics.build_hospital_fleet()
    # One representative twin per device type, re-seeded for reproducibility.
    reps = {}
    for twin in fleet.values():
        reps.setdefault(twin.device_type, twin)

    out: dict[str, np.ndarray] = {}
    for dev_type, twin in reps.items():
        twin.rng = np.random.default_rng(seed)
        twin.clear_fault()
        hist: deque = deque(maxlen=60)
        rows = []
        for i in range(steps):
            hour = (i * 24.0 / steps * 3) % 24.0  # three full daily cycles
            pkt = twin.step(dt=1.0, hour=hour)
            feats = extract_load_normalized_features(
                dev_type, pkt["sensors"], pkt["workload_factor"], hist
            )
            hist.append(pkt)
            if i >= 30:  # skip warm-up transient
                rows.append([feats[k] for k in schemas[dev_type]])
        out[dev_type] = np.asarray(rows, dtype=np.float64)
    return out
