# MedPulse PdM (AegisMed)

**Enterprise Medical Equipment Predictive Maintenance & Anomaly Detection System** for critical hospital fleets (**MRI Scanners, Multi-Slice CT Scanners, Linear Accelerators, and ICU Ventilators**).

## Architecture
- **`docs/RESEARCH_AND_PHYSICS_SPEC.md`** — Phase 0 research grounding: NASA C-MAPSS (`FD001`–`FD004`), IMS Bearing (`20 kHz` FFT signatures), UCI AI4I 2020, FDA MAUDE failure taxonomy, and OEM biomedical operating ranges.
- **`telemetry-producer/`** — Dual-mode RabbitMQ producer (`digital_twin` with circadian clinical workload + Wiener/exponential/thermal degradation physics, and `benchmark_replay` for NASA C-MAPSS / AI4I 2020).
- **`worker-core/`** — Python 3.12 ML & Signal Processing worker: load-normalized features, `scipy.fft` vibration analysis, PyTorch LSTM Autoencoder + IsolationForest Health Index (`0–100`), LightGBM Conformal RUL predictor, Multi-Signal Confirmation Gate (false-alarm suppression), and SHAP root-cause attribution.
- **`backend/`** — Next.js App Router (TypeScript) BFF API (`/api/fleet`, `/api/devices/[id]/telemetry`, `/api/simulator/inject-fault`, `/api/models/train-benchmark`, `/api/stream/alerts` SSE).
- **`frontend/`** — React + TypeScript + Tailwind CSS + Recharts Clinical Engineering Command Center (with live SSE Alert Feed & Digital Twin / Benchmark Replay mode switcher).
- **`docker-compose.yml`** — Full stack with parameterized host ports (`.env.example`) to avoid conflicts with local services.

## Verified Benchmark Results
- **NASA C-MAPSS FD001 (`LightGBM` + Conformal RUL):**
  - `RMSE = 18.114` cycles | `MAE = 13.449` cycles | `NASA Asymmetric Score = 546.58` | `90% Conformal CI = ±28.06` cycles
- **UCI AI4I 2020 (`XGBoost` Fault Classifier):**
  - `F1-Score = 0.731` | `False Alarm Rate = 0.0166` (1.66%)

## Quick Start

1. **Download real benchmark datasets (NASA C-MAPSS FD001 & UCI AI4I 2020):**
   ```bash
   python3 scripts/download_datasets.py --subsets FD001
   ```

2. **Launch the full platform:**
   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```
   - **Clinical Engineering Dashboard:** `http://localhost:5173`
   - **Next.js BFF API:** `http://localhost:3001/api/fleet`
   - **RabbitMQ Management:** `http://localhost:15673` (`medpulse` / `medpulse_secret`)
   - **MinIO Console:** `http://localhost:9003` (`medpulse_minio` / `medpulse_minio_secret`)
   - **MongoDB:** `localhost:27018/medpulse`

3. **Run unit & E2E verification tests:**
   ```bash
   pytest -v worker-core/tests/test_ml_pipeline.py
   pytest -v telemetry-producer/tests/test_producer.py
   bash scripts/verify_e2e.sh
   ```
