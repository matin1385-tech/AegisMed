"""
MedPulse PdM — Real Benchmark Training & Validation Pipeline.

Trains and evaluates:
1. LightGBM RUL Regressor + Split-Conformal Prediction on NASA C-MAPSS FD001
2. XGBoost Multi-Fault Classifier on UCI AI4I 2020
Uploads artifacts & evaluation reports to MinIO (`ml-models`, `diagnostic-reports`).
"""

from __future__ import annotations

import io
import json
import os
import pickle
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
import xgboost as xgb
from minio import Minio
from sklearn.metrics import f1_score, mean_absolute_error, root_mean_squared_error
from sklearn.model_selection import train_test_split

from models import nasa_asymmetric_score

DATA_DIR = Path(os.getenv("DATA_DIR", str(Path(__file__).resolve().parent.parent / "data")))
MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "medpulse_minio")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "medpulse_minio_secret")

CMAPSS_COLS = (
    ["unit_id", "cycle", "op_setting_1", "op_setting_2", "op_setting_3"]
    + [f"s{i}" for i in range(1, 22)]
)
INFORMATIVE_SENSORS = [
    "s2", "s3", "s4", "s7", "s8", "s9", "s11",
    "s12", "s13", "s14", "s15", "s17", "s20", "s21",
]


def train_cmapss_rul(data_dir: Path) -> tuple[dict[str, Any], bytes]:
    """Train LightGBM RUL regressor with conformal calibration on NASA C-MAPSS FD001."""
    cmapss_dir = data_dir / "raw" / "cmapss"
    train_df = pd.read_csv(cmapss_dir / "train_FD001.txt", sep=r"\s+", header=None, names=CMAPSS_COLS)
    test_df = pd.read_csv(cmapss_dir / "test_FD001.txt", sep=r"\s+", header=None, names=CMAPSS_COLS)
    rul_true = pd.read_csv(cmapss_dir / "RUL_FD001.txt", header=None, names=["rul"])["rul"].values
    rul_true = np.clip(rul_true, 0, 125)

    # Piecewise-linear RUL cap at 125 cycles (Phase 0 spec)
    max_cyc = train_df.groupby("unit_id")["cycle"].transform("max")
    train_df["rul"] = (max_cyc - train_df["cycle"]).clip(upper=125)

    feature_cols = INFORMATIVE_SENSORS + ["cycle"]
    units = train_df["unit_id"].unique()
    tr_units, cal_units = train_test_split(units, test_size=0.2, random_state=42)

    tr_mask = train_df["unit_id"].isin(tr_units)
    cal_mask = train_df["unit_id"].isin(cal_units)

    X_tr, y_tr = train_df.loc[tr_mask, feature_cols], train_df.loc[tr_mask, "rul"]
    X_cal, y_cal = train_df.loc[cal_mask, feature_cols], train_df.loc[cal_mask, "rul"]

    model = lgb.LGBMRegressor(
        n_estimators=250,
        learning_rate=0.05,
        num_leaves=31,
        subsample=0.8,
        random_state=42,
        verbose=-1,
    )
    model.fit(X_tr, y_tr)

    # Split-conformal 90% prediction interval half-width
    cal_preds = np.clip(model.predict(X_cal), 0, 125)
    cal_residuals = np.abs(y_cal.values - cal_preds)
    conformal_half_width = float(np.quantile(cal_residuals, 0.90))

    # Evaluate on last cycle of each FD001 test unit
    test_last = test_df.groupby("unit_id").last().reset_index()
    test_preds = np.clip(model.predict(test_last[feature_cols]), 0, 125)

    rmse = float(root_mean_squared_error(rul_true, test_preds))
    mae = float(mean_absolute_error(rul_true, test_preds))
    nasa_score = nasa_asymmetric_score(rul_true, test_preds)

    metrics = {
        "dataset": "NASA_CMAPSS_FD001",
        "model": "LightGBM_Conformal_RUL",
        "train_samples": int(len(X_tr)),
        "test_units": int(len(rul_true)),
        "rmse_cycles": round(rmse, 3),
        "mae_cycles": round(mae, 3),
        "nasa_asymmetric_score": round(nasa_score, 2),
        "conformal_90_half_width_cycles": round(conformal_half_width, 2),
    }
    artifact_bytes = pickle.dumps({"model": model, "conformal_half_width": conformal_half_width})
    return metrics, artifact_bytes


def train_ai4i_classifier(data_dir: Path) -> tuple[dict[str, Any], bytes]:
    """Train XGBoost failure classifier on UCI AI4I 2020."""
    df = pd.read_csv(data_dir / "raw" / "ai4i2020.csv")
    df["temp_diff"] = df["Process temperature [K]"] - df["Air temperature [K]"]
    df["power_w"] = df["Torque [Nm]"] * (df["Rotational speed [rpm]"] * 2.0 * np.pi / 60.0)

    feat_cols = [
        "Air temperature [K]",
        "Process temperature [K]",
        "Rotational speed [rpm]",
        "Torque [Nm]",
        "Tool wear [min]",
        "temp_diff",
        "power_w",
    ]
    X = df[feat_cols].values
    y = df["Machine failure"].values

    X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.25, stratify=y, random_state=42)
    pos_weight = float((y_tr == 0).sum() / max(1, (y_tr == 1).sum()))

    clf = xgb.XGBClassifier(
        n_estimators=150,
        max_depth=5,
        learning_rate=0.08,
        scale_pos_weight=pos_weight,
        random_state=42,
        eval_metric="logloss",
    )
    clf.fit(X_tr, y_tr)
    preds = clf.predict(X_te)

    f1 = float(f1_score(y_te, preds))
    fp = int(((preds == 1) & (y_te == 0)).sum())
    tn = int(((preds == 0) & (y_te == 0)).sum())
    far = float(fp / max(1, fp + tn))

    metrics = {
        "dataset": "UCI_AI4I_2020",
        "model": "XGBoost_Fault_Classifier",
        "samples": int(len(df)),
        "f1_score": round(f1, 4),
        "false_alarm_rate": round(far, 4),
    }
    return metrics, pickle.dumps(clf)


def upload_to_minio(bucket: str, object_name: str, payload: bytes, content_type: str) -> bool:
    try:
        client = Minio(
            MINIO_ENDPOINT,
            access_key=MINIO_ACCESS_KEY,
            secret_key=MINIO_SECRET_KEY,
            secure=False,
        )
        if not client.bucket_exists(bucket):
            client.make_bucket(bucket)
        client.put_object(bucket, object_name, io.BytesIO(payload), len(payload), content_type=content_type)
        return True
    except Exception as exc:
        print(f"[Train] MinIO upload skipped ({bucket}/{object_name}): {exc}")
        return False


def run_benchmark_training(data_dir: Path = DATA_DIR) -> dict[str, Any]:
    """Execute full benchmark training & return evaluation summary."""
    results: dict[str, Any] = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "benchmarks": {},
    }

    cmapss_train = data_dir / "raw" / "cmapss" / "train_FD001.txt"
    if cmapss_train.exists():
        rul_metrics, rul_bytes = train_cmapss_rul(data_dir)
        results["benchmarks"]["cmapss_fd001"] = rul_metrics
        upload_to_minio("ml-models", "cmapss_fd001_lgbm_rul.pkl", rul_bytes, "application/octet-stream")

    ai4i_csv = data_dir / "raw" / "ai4i2020.csv"
    if ai4i_csv.exists():
        ai4i_metrics, ai4i_bytes = train_ai4i_classifier(data_dir)
        results["benchmarks"]["ai4i_2020"] = ai4i_metrics
        upload_to_minio("ml-models", "ai4i_2020_xgb_fault.pkl", ai4i_bytes, "application/octet-stream")

    out_dir = data_dir / "processed"
    out_dir.mkdir(parents=True, exist_ok=True)
    report_bytes = json.dumps(results, indent=2).encode("utf-8")
    (out_dir / "benchmark_metrics.json").write_bytes(report_bytes)
    upload_to_minio("diagnostic-reports", "benchmark_metrics.json", report_bytes, "application/json")
    return results


if __name__ == "__main__":
    summary = run_benchmark_training()
    print(json.dumps(summary, indent=2))
