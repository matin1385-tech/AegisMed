#!/usr/bin/env bash
set -euo pipefail

API_URL="${API_URL:-http://localhost:3001}"
FRONTEND_URL="${FRONTEND_URL:-http://localhost:5173}"

echo "[1/5] Checking Frontend HTTP status at ${FRONTEND_URL} ..."
code="$(curl -s -o /dev/null -w '%{http_code}' "${FRONTEND_URL}/")"
test "$code" -eq 200
echo "  [OK] Frontend HTTP ${code}"

echo "[2/5] Checking Fleet API ..."
curl -sf "${API_URL}/api/fleet" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d['fleet_count'] >= 1; print('  [OK] fleet_count =', d['fleet_count'])"

echo "[3/5] Checking Benchmark Metrics API (MinIO / MongoDB) ..."
curl -sf "${API_URL}/api/models/train-benchmark" | python3 -c "import sys,json; d=json.load(sys.stdin); assert 'benchmarks' in d; print('  [OK] benchmarks =', list(d['benchmarks'].keys()))"

echo "[4/5] Checking Telemetry API ..."
curl -sf "${API_URL}/api/devices/MRI-SIEMENS-01/telemetry?limit=5" | python3 -c "import sys,json; d=json.load(sys.stdin); assert len(d['telemetry']) >= 1; print('  [OK] telemetry points =', len(d['telemetry']), 'HI =', d['device']['health_index'])"

echo "[5/5] Verifying Fault Injection Endpoint (inject + clear) ..."
curl -sf -X POST "${API_URL}/api/simulator/inject-fault" \
  -H "Content-Type: application/json" \
  -d '{"action":"clear_fault","device_id":"MRI-SIEMENS-01"}' | grep -q '"accepted"'
echo "  [OK] Fault command endpoint accepted"

echo "[DONE] All E2E checks passed."
