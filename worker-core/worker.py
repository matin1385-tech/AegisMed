"""
MedPulse PdM — Real-Time ML Inference & Prognostics Worker.

Consumes `telemetry.stream` from RabbitMQ, computes load-normalized features,
Health Index (0-100), RUL ± Conformal CI, Multi-Signal Confirmation Gate,
and SHAP root-cause explanations; persists state & alerts to MongoDB.
"""

from __future__ import annotations

import json
import os
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pika
from pymongo import DESCENDING, MongoClient

from baseline_sim import simulate_healthy_features
from features import extract_load_normalized_features
from models import (
    DeviceHealthModel,
    MultiSignalGate,
    compute_shap_root_cause,
    estimate_rul_with_conformal,
)
from train_benchmarks import run_benchmark_training

RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://medpulse:medpulse_secret@localhost:5672/")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/medpulse")
DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data"))

TELEMETRY_QUEUE = "telemetry.stream"
MODEL_CMD_QUEUE = "model.commands"

DEVICE_FEATURE_SCHEMAS: dict[str, list[str]] = {
    "MRI": [
        "workload_ema",
        "he_pressure_excess",
        "stage2_temp_excess",
        "stage1_temp_excess",
        "compressor_dp_deficit",
        "gradient_temp_load_norm",
        "chiller_vib_load_norm",
    ],
    "CT": [
        "workload_ema",
        "oil_temp_load_residual",
        "anode_hu_load_residual",
        "cooling_efficiency_ratio",
        "gantry_vib_load_norm",
        "hv_arc_count",
    ],
    "LINAC": [
        "workload_ema",
        "sf6_pressure_deficit",
        "magnetron_curr_load_norm",
        "target_temp_load_residual",
        "mlc_curr_load_residual",
    ],
    "VENTILATOR": [
        "workload_ema",
        "pressure_abs_offset",
        "valve_curr_load_residual",
        "chassis_temp_load_residual",
        "battery_ri_excess",
    ],
}


def build_healthy_models() -> dict[str, DeviceHealthModel]:
    """Initialize and fit per-device-type models on healthy steady-state baselines."""
    rng = np.random.default_rng(101)
    models: dict[str, DeviceHealthModel] = {}
    n_samples = 180

    # Healthy steady-state residual distributions around 0 (except workload_ema & cooling_efficiency_ratio)
    baselines: dict[str, dict[str, tuple[float, float]]] = {
        "MRI": {
            "workload_ema": (0.5, 0.25),
            "he_pressure_excess": (0.05, 0.08),
            "stage2_temp_excess": (0.0, 0.03),
            "stage1_temp_excess": (0.0, 0.35),
            "compressor_dp_deficit": (0.0, 1.5),
            "gradient_temp_load_norm": (5.0, 1.2),
            "chiller_vib_load_norm": (1.1, 0.15),
        },
        "CT": {
            "workload_ema": (0.5, 0.25),
            "oil_temp_load_residual": (0.0, 1.1),
            "anode_hu_load_residual": (0.0, 2.5),
            "cooling_efficiency_ratio": (1.0, 0.03),
            "gantry_vib_load_norm": (1.1, 0.15),
            "hv_arc_count": (0.0, 0.05),
        },
        "LINAC": {
            "workload_ema": (0.5, 0.25),
            "sf6_pressure_deficit": (0.0, 0.15),
            "magnetron_curr_load_norm": (0.5, 0.6),
            "target_temp_load_residual": (0.2, 0.4),
            "mlc_curr_load_residual": (1.0, 4.0),
        },
        "VENTILATOR": {
            "workload_ema": (0.75, 0.10),
            "pressure_abs_offset": (0.05, 0.04),
            "valve_curr_load_residual": (0.0, 3.5),
            "chassis_temp_load_residual": (0.0, 0.3),
            "battery_ri_excess": (0.0, 0.5),
        },
    }

    simulated = simulate_healthy_features(DEVICE_FEATURE_SCHEMAS)
    print(f"[Worker] Healthy baseline source: {'digital-twin simulation' if simulated else 'synthetic fallback'}")

    for dev_type, feat_names in DEVICE_FEATURE_SCHEMAS.items():
        if simulated is not None and dev_type in simulated:
            X_healthy = simulated[dev_type]
        else:
            cols = [
                rng.normal(loc=baselines[dev_type][f][0], scale=baselines[dev_type][f][1], size=n_samples)
                for f in feat_names
            ]
            X_healthy = np.column_stack(cols)
        m = DeviceHealthModel(device_type=dev_type, feature_names=feat_names)
        m.fit_healthy_baseline(X_healthy, epochs=12)
        models[dev_type] = m
        print(f"[Worker] Fitted healthy baseline model for {dev_type}")

    return models


def connect_rabbitmq(url: str) -> pika.BlockingConnection:
    params = pika.URLParameters(url)
    params.heartbeat = 60
    for attempt in range(30):
        try:
            return pika.BlockingConnection(params)
        except Exception as exc:
            print(f"[Worker] Waiting for RabbitMQ ({attempt + 1}/30): {exc}")
            time.sleep(2)
    raise RuntimeError("Could not connect to RabbitMQ")


def main() -> None:
    mongo_client = MongoClient(MONGO_URI)
    db = mongo_client.get_default_database()
    db.telemetry.create_index([("device_id", 1), ("timestamp", DESCENDING)])
    db.alerts.create_index([("device_id", 1), ("timestamp", DESCENDING)])

    models = build_healthy_models()
    history_buffers: dict[str, deque[dict[str, Any]]] = defaultdict(lambda: deque(maxlen=60))
    feature_windows: dict[str, deque[np.ndarray]] = defaultdict(lambda: deque(maxlen=10))
    gates: dict[str, MultiSignalGate] = defaultdict(MultiSignalGate)
    smoothed_hi: dict[str, float] = {}
    HI_ALPHA = 0.25  # EMA smoothing: damps sensor noise so the score only moves on real trends

    conn = connect_rabbitmq(RABBITMQ_URL)
    channel = conn.channel()
    channel.queue_declare(queue=TELEMETRY_QUEUE, durable=True)
    channel.queue_declare(queue=MODEL_CMD_QUEUE, durable=True)
    channel.basic_qos(prefetch_count=20)

    def on_telemetry(ch, method, _properties, body: bytes) -> None:
        try:
            pkt = json.loads(body.decode("utf-8"))
            dev_id = pkt["device_id"]
            dev_type = pkt["device_type"]
            sensors = pkt["sensors"]
            workload = float(pkt.get("workload_factor", 0.5))

            hist = history_buffers[dev_id]
            feats = extract_load_normalized_features(dev_type, sensors, workload, hist)
            hist.append(pkt)

            schema = DEVICE_FEATURE_SCHEMAS[dev_type]
            x_vec = np.array([feats[k] for k in schema], dtype=np.float64)
            feature_windows[dev_id].append(x_vec)

            model = models[dev_type]
            seq_win = np.array(feature_windows[dev_id], dtype=np.float64)
            raw_hi, recon_err = model.score_health_index(x_vec, seq_win)
            prev_hi = smoothed_hi.get(dev_id, raw_hi)
            # Fall fast (fail-safe), recover slowly: a real fault must never be hidden by smoothing.
            alpha = 0.5 if raw_hi < prev_hi else HI_ALPHA
            health_idx = round(prev_hi + alpha * (raw_hi - prev_hi), 2)
            smoothed_hi[dev_id] = health_idx

            severity, confirmed_signals = gates[dev_id].evaluate(dev_type, feats, health_idx)
            rul_hours, rul_ci = estimate_rul_with_conformal(health_idx)

            shap_drivers: list[dict[str, Any]] = []
            recommendation = "Nominal operation — continue standard clinical schedule."
            if severity != "NORMAL":
                shap_drivers, recommendation = compute_shap_root_cause(model, x_vec, dev_type)

            now_iso = pkt.get("timestamp") or datetime.now(timezone.utc).isoformat()

            # Upsert live device state
            db.devices.update_one(
                {"device_id": dev_id},
                {
                    "$set": {
                        "device_id": dev_id,
                        "device_type": dev_type,
                        "model_name": pkt.get("model_name", dev_type),
                        "location": pkt.get("location", "Hospital"),
                        "health_index": health_idx,
                        "health_index_raw": raw_hi,
                        "reconstruction_error": recon_err,
                        "rul_hours": rul_hours,
                        "rul_ci_hours": rul_ci,
                        "severity": severity,
                        "confirmed_signals": confirmed_signals,
                        "shap_drivers": shap_drivers,
                        "recommendation": recommendation,
                        "workload_factor": workload,
                        "latest_sensors": sensors,
                        "active_fault_injected": pkt.get("active_fault_injected"),
                        "updated_at": now_iso,
                    }
                },
                upsert=True,
            )

            # Store telemetry point
            db.telemetry.insert_one({
                "device_id": dev_id,
                "device_type": dev_type,
                "timestamp": now_iso,
                "workload_factor": workload,
                "health_index": health_idx,
                "reconstruction_error": recon_err,
                "severity": severity,
                "sensors": sensors,
            })

            # Emit alert document if escalated
            if severity in ("WATCH", "ACTION_REQUIRED", "CRITICAL"):
                db.alerts.insert_one({
                    "device_id": dev_id,
                    "device_type": dev_type,
                    "timestamp": now_iso,
                    "severity": severity,
                    "health_index": health_idx,
                    "rul_hours": rul_hours,
                    "rul_ci_hours": rul_ci,
                    "confirmed_signals": confirmed_signals,
                    "shap_drivers": shap_drivers,
                    "recommendation": recommendation,
                })

            ch.basic_ack(delivery_tag=method.delivery_tag)
        except Exception as exc:
            print(f"[Worker] Telemetry processing error: {exc}")
            ch.basic_nack(delivery_tag=method.delivery_tag, requeue=False)

    def on_model_cmd(ch, method, _properties, body: bytes) -> None:
        try:
            cmd = json.loads(body.decode("utf-8"))
            if cmd.get("action") == "train_benchmark":
                print("[Worker] Running benchmark training pipeline...")
                report = run_benchmark_training(DATA_DIR)
                db.benchmarks.insert_one(report)
                print("[Worker] Benchmark training complete.")
        except Exception as exc:
            print(f"[Worker] Model command error: {exc}")
        finally:
            ch.basic_ack(delivery_tag=method.delivery_tag)

    channel.basic_consume(queue=TELEMETRY_QUEUE, on_message_callback=on_telemetry)
    channel.basic_consume(queue=MODEL_CMD_QUEUE, on_message_callback=on_model_cmd)
    print("[Worker] Listening on telemetry.stream and model.commands...")
    channel.start_consuming()


if __name__ == "__main__":
    main()
