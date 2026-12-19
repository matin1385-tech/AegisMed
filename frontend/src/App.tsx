import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FlaskConical,
  HeartPulse,
  RefreshCw,
  ShieldAlert,
  Zap,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BenchmarkMetrics, DeviceStatus, Severity, TelemetryPoint } from "./types";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:3001";

const FAULT_OPTIONS: Record<string, string[]> = {
  MRI: ["MRI_COLD_HEAD_DRIFT", "MRI_CHILLER_DEGRADATION"],
  CT: ["CT_TUBE_COOLING_FAILURE", "CT_GANTRY_BEARING_WEAR", "CT_HV_ARCING"],
  LINAC: ["LINAC_RF_DRIFT"],
  VENTILATOR: ["VENT_VALVE_DRIFT", "VENT_BATTERY_DEGRADATION"],
};

function severityBadge(sev: Severity): string {
  switch (sev) {
    case "CRITICAL":
      return "bg-rose-500/20 text-rose-300 border-rose-500/50";
    case "ACTION_REQUIRED":
      return "bg-amber-500/20 text-amber-300 border-amber-500/50";
    case "WATCH":
      return "bg-sky-500/20 text-sky-300 border-sky-500/50";
    default:
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
  }
}

export default function App() {
  const [devices, setDevices] = useState<DeviceStatus[]>([]);
  const [selectedId, setSelectedId] = useState<string>("MRI-SIEMENS-01");
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [benchmarks, setBenchmarks] = useState<BenchmarkMetrics>({});
  const [faultSpeed, setFaultSpeed] = useState<number>(0.012);
  const [selectedFault, setSelectedFault] = useState<string>("MRI_COLD_HEAD_DRIFT");
  const [producerMode, setProducerMode] = useState<"digital_twin" | "benchmark_replay">("digital_twin");
  const [recentAlerts, setRecentAlerts] = useState<Array<{
    device_id: string;
    severity: Severity;
    health_index: number;
    timestamp: string;
    recommendation: string;
  }>>([]);
  const [statusMsg, setStatusMsg] = useState<string>("");

  // Real-time SSE stream for fleet health matrix & alert feed
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/stream/alerts`);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (Array.isArray(data.devices) && data.devices.length > 0) {
          setDevices(data.devices);
        }
        if (Array.isArray(data.alerts)) {
          setRecentAlerts(data.alerts);
        }
      } catch {
        // ignore parse errors
      }
    };
    return () => es.close();
  }, []);

  // Poll selected device telemetry
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    const loadTelemetry = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/devices/${selectedId}/telemetry?limit=60`);
        if (res.ok && active) {
          const json = await res.json();
          setTelemetry(json.telemetry || []);
        }
      } catch {
        // backend may still be starting
      }
    };
    loadTelemetry();
    const id = setInterval(loadTelemetry, 2000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [selectedId]);

  // Fetch benchmark metrics on mount
  const fetchBenchmarks = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/models/train-benchmark`);
      if (res.ok) setBenchmarks(await res.json());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchBenchmarks();
  }, []);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.device_id === selectedId) || devices[0],
    [devices, selectedId]
  );

  useEffect(() => {
    if (selectedDevice) {
      const opts = FAULT_OPTIONS[selectedDevice.device_type] || [];
      if (opts.length && !opts.includes(selectedFault)) {
        setSelectedFault(opts[0]);
      }
    }
  }, [selectedDevice?.device_type]);

  const chartData = useMemo(() => {
    return telemetry.map((pt, idx) => ({
      idx,
      time: pt.timestamp ? pt.timestamp.slice(11, 19) : `${idx}`,
      health_index: pt.health_index,
      recon_error: Number((pt.reconstruction_error * 100).toFixed(2)),
      ...pt.sensors,
    }));
  }, [telemetry]);

  const sensorKeys = useMemo(() => {
    if (!selectedDevice?.latest_sensors) return [];
    return Object.keys(selectedDevice.latest_sensors).slice(0, 3);
  }, [selectedDevice]);

  const injectFault = async () => {
    if (!selectedDevice) return;
    setStatusMsg(`Injecting ${selectedFault} on ${selectedDevice.device_id}...`);
    await fetch(`${API_BASE}/api/simulator/inject-fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "inject_fault",
        device_id: selectedDevice.device_id,
        fault_type: selectedFault,
        speed: faultSpeed,
      }),
    });
  };

  const clearFault = async () => {
    if (!selectedDevice) return;
    setStatusMsg(`Clearing fault on ${selectedDevice.device_id}...`);
    await fetch(`${API_BASE}/api/simulator/inject-fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "clear_fault",
        device_id: selectedDevice.device_id,
      }),
    });
  };

  const triggerBenchmarkTrain = async () => {
    setStatusMsg("Queued C-MAPSS & AI4I 2020 benchmark training on worker-core...");
    await fetch(`${API_BASE}/api/models/train-benchmark`, { method: "POST" });
    setTimeout(fetchBenchmarks, 5000);
  };

  const switchProducerMode = async (mode: "digital_twin" | "benchmark_replay") => {
    setProducerMode(mode);
    setStatusMsg(`Switching telemetry producer mode to ${mode}...`);
    await fetch(`${API_BASE}/api/simulator/inject-fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set_mode", mode }),
    });
  };

  const alertCount = devices.filter((d) => d.severity !== "NORMAL").length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30">
            <HeartPulse className="w-7 h-7 text-cyan-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">MedPulse PdM</h1>
            <p className="text-sm text-slate-400">
              Clinical Engineering Command Center — Physics-Informed PHM &amp; Multi-Signal Anomaly Detection
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono">
            Fleet: {devices.length} Active Units
          </span>
          <span
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono ${
              alertCount > 0
                ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                : "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
            }`}
          >
            {alertCount > 0 ? `${alertCount} Escalated Alerts` : "All Systems Nominal"}
          </span>
        </div>
      </header>

      {/* Fleet Health Matrix */}
      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-2">
          <Activity className="w-4 h-4 text-cyan-400" /> Fleet Health Matrix
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {devices.map((dev) => {
            const isSelected = dev.device_id === selectedDevice?.device_id;
            return (
              <button
                key={dev.device_id}
                onClick={() => setSelectedId(dev.device_id)}
                className={`text-left p-4 rounded-xl border transition-all ${
                  isSelected
                    ? "bg-slate-900 border-cyan-500/70 ring-1 ring-cyan-500/40"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-mono text-sm font-semibold text-slate-100">{dev.device_id}</span>
                  <span className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${severityBadge(dev.severity)}`}>
                    {dev.severity}
                  </span>
                </div>
                <p className="text-xs text-slate-400 truncate mb-3">{dev.model_name}</p>

                <div className="flex items-end justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500">Health Index</div>
                    <div
                      className={`text-2xl font-bold font-mono ${
                        dev.health_index < 45
                          ? "text-rose-400"
                          : dev.health_index < 75
                          ? "text-amber-400"
                          : "text-emerald-400"
                      }`}
                    >
                      {dev.health_index.toFixed(1)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Conformal RUL</div>
                    <div className="text-sm font-mono text-slate-200">
                      {dev.rul_hours}h <span className="text-slate-400">± {dev.rul_ci_hours}h</span>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Inspector + SHAP Root Cause */}
      {selectedDevice && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Telemetry & Anomaly Inspector */}
          <div className="lg:col-span-2 bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Cpu className="w-5 h-5 text-cyan-400" />
                  {selectedDevice.device_id} — Multi-Sensor Telemetry &amp; Health Decay
                </h3>
                <p className="text-xs text-slate-400">
                  {selectedDevice.location} • Workload Factor: {(selectedDevice.workload_factor * 100).toFixed(0)}%
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Autoencoder Recon Error: {selectedDevice.reconstruction_error.toFixed(4)}
              </span>
            </div>

            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="time" stroke="#64748b" fontSize={11} />
                  <YAxis domain={[0, 100]} stroke="#64748b" fontSize={11} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: "12px" }}
                  />
                  <Line type="monotone" dataKey="health_index" name="Health Index (0-100)" stroke="#22d3ee" strokeWidth={2.5} dot={false} />
                  <Line type="monotone" dataKey="recon_error" name="AE Recon Error (x100)" stroke="#f43f5e" strokeWidth={1.8} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="time" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: "12px" }}
                  />
                  {sensorKeys.map((key, idx) => (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={["#34d399", "#fbbf24", "#a78bfa"][idx % 3]}
                      strokeWidth={2}
                      dot={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Root-Cause & Maintenance Action Card */}
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-amber-400" /> Root-Cause Attribution (SHAP)
              </h3>

              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 text-sm">
                <div className="flex items-center gap-2 font-semibold mb-1">
                  {selectedDevice.severity === "NORMAL" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  )}
                  Clinical Action Recommendation
                </div>
                <p className="text-slate-300 text-xs leading-relaxed">{selectedDevice.recommendation}</p>
              </div>

              {selectedDevice.confirmed_signals.length > 0 && (
                <div className="text-xs">
                  <span className="text-slate-400">Multi-Signal Gate Confirmed: </span>
                  <span className="font-mono text-amber-300">
                    {selectedDevice.confirmed_signals.join(", ")}
                  </span>
                </div>
              )}

              <div className="h-48">
                {selectedDevice.shap_drivers && selectedDevice.shap_drivers.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={selectedDevice.shap_drivers} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis type="number" stroke="#64748b" fontSize={11} />
                      <YAxis dataKey="feature" type="category" width={135} stroke="#94a3b8" fontSize={10} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: "12px" }}
                      />
                      <Bar dataKey="impact" name="Deviation Impact (σ)" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No active multi-signal anomaly — SHAP drivers populate on escalation.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Fault Injection & Benchmark Lab */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold flex items-center gap-2">
            <Zap className="w-4 h-4 text-rose-400" /> Physics-Informed Fault Injection Lab
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={selectedFault}
              onChange={(e) => setSelectedFault(e.target.value)}
              className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
            >
              {(FAULT_OPTIONS[selectedDevice?.device_type || "MRI"] || []).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.002"
              min="0.002"
              max="0.05"
              value={faultSpeed}
              onChange={(e) => setFaultSpeed(Number(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono"
              title="Degradation speed"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={injectFault}
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium transition"
            >
              Inject Physical Fault
            </button>
            <button
              onClick={clearFault}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium transition"
            >
              Restore Healthy Baseline
            </button>
            <button
              onClick={() => switchProducerMode(producerMode === "digital_twin" ? "benchmark_replay" : "digital_twin")}
              className="px-4 py-2 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-sm font-medium transition"
            >
              Mode: {producerMode === "digital_twin" ? "Digital Twin" : "Benchmark Replay"}
            </button>
          </div>
          {statusMsg && <p className="text-xs font-mono text-cyan-300">{statusMsg}</p>}
        </div>

        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-emerald-400" /> Real Benchmark Validation (C-MAPSS &amp; AI4I)
            </h3>
            <button
              onClick={triggerBenchmarkTrain}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Train &amp; Evaluate
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-slate-400">C-MAPSS RMSE</div>
              <div className="text-lg font-mono font-bold text-cyan-300">
                {benchmarks.benchmarks?.cmapss_fd001?.rmse_cycles ?? "—"} cyc
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-slate-400">NASA Asymmetric Score</div>
              <div className="text-lg font-mono font-bold text-amber-300">
                {benchmarks.benchmarks?.cmapss_fd001?.nasa_asymmetric_score ?? "—"}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-slate-400">Conformal 90% CI (±)</div>
              <div className="text-lg font-mono font-bold text-slate-200">
                ±{benchmarks.benchmarks?.cmapss_fd001?.conformal_90_half_width_cycles ?? "—"} cyc
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-slate-400">AI4I 2020 F1-Score</div>
              <div className="text-lg font-mono font-bold text-emerald-300">
                {benchmarks.benchmarks?.ai4i_2020?.f1_score ?? "—"}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-slate-400">AI4I False Alarm Rate</div>
              <div className="text-lg font-mono font-bold text-emerald-300">
                {benchmarks.benchmarks?.ai4i_2020?.false_alarm_rate ?? "—"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Escalated Alert Feed */}
      <section className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400" /> Live Escalated Alert Stream (SSE)
        </h3>
        {recentAlerts.length === 0 ? (
          <p className="text-xs text-slate-500">
            No escalated multi-signal alerts in the active window. False-alarm suppression gate is active.
          </p>
        ) : (
          <div className="divide-y divide-slate-800 max-h-56 overflow-y-auto">
            {recentAlerts.slice(0, 8).map((a, idx) => (
              <div key={`${a.device_id}-${a.timestamp}-${idx}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded border font-semibold ${severityBadge(a.severity)}`}>
                    {a.severity}
                  </span>
                  <span className="font-mono font-semibold text-slate-200">{a.device_id}</span>
                  <span className="text-slate-400">HI: {a.health_index.toFixed(1)}</span>
                </div>
                <span className="text-slate-300 truncate max-w-xl">{a.recommendation}</span>
                <span className="font-mono text-slate-500">{a.timestamp?.slice(11, 19)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
