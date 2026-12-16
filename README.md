# MedPulse PdM (AegisMed)

**Enterprise Medical Equipment Predictive Maintenance & Anomaly Detection System** for critical hospital fleets (**MRI Scanners, Multi-Slice CT Scanners, Linear Accelerators, and ICU Ventilators**).

## Architecture
- **`docs/RESEARCH_AND_PHYSICS_SPEC.md`** — Phase 0 research grounding: NASA C-MAPSS (`FD001`–`FD004`), IMS Bearing (`20 kHz` FFT signatures), UCI AI4I 2020, FDA MAUDE failure taxonomy, and OEM biomedical operating ranges.
- **`telemetry-producer/`** — Dual-mode RabbitMQ producer (`digital_twin` with circadian clinical workload + Wiener/exponential/thermal degradation physics, and `benchmark_replay` for NASA C-MAPSS / AI4I 2020).
- **`worker-core/`** — Python 3.12 ML & Signal Processing worker: load-normalized features, `scipy.fft` vibration analysis, PyTorch LSTM Autoencoder + IsolationForest Health Index (`0–100`), LightGBM Conformal RUL predictor, Multi-Signal Confirmation Gate (false-alarm suppression), and SHAP root-cause attribution.
- **`backend/`** — Next.js App Router (TypeScript) BFF API (`/api/fleet`, `/api/devices/[id]/telemetry`, `/api/simulator/inject-fault`, `/api/models/train-benchmark`, `/api/stream/alerts` SSE).
- **`frontend/`** — React + TypeScript + Tailwind CSS + Recharts Clinical Engineering Command Center.
- **`docker-compose.yml`** — Full stack: `mongodb`, `rabbitmq`, `minio`, `minio-setup`, `telemetry-producer`, `python-ml-worker`, `nextjs-backend`, `react-frontend`.

## Quick Start

1. **Download real benchmark datasets (NASA C-MAPSS FD001 & UCI AI4I 2020):**
   ```bash
   python3 scripts/download_datasets.py --subsets FD001
   ```

2. **Launch the full platform:**
   ```bash
   docker compose up --build
   ```
   - **Clinical Engineering Dashboard:** `http://localhost:5173`
   - **Next.js BFF API:** `http://localhost:3001/api/fleet`
   - **RabbitMQ Management:** `http://localhost:15672` (`medpulse` / `medpulse_secret`)
   - **MinIO Console:** `http://localhost:9001` (`medpulse_minio` / `medpulse_minio_secret`)

3. **Run ML unit & validation tests:**
   ```bash
   pytest -v worker-core/tests/test_ml_pipeline.py
   ```
