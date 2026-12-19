import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Glass,
  Modal,
  Progress,
  ScrollArea,
  SegmentedControl,
  Select,
  Sheet,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  Slider,
  Spinner,
  Switch,
  Toolbar,
  ToolbarTitle,
} from "glisse";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AppAlert, BenchmarkMetrics, DeviceStatus, PipelineInfo, Severity, TelemetryPoint } from "./types";
import {
  FAULT_OPTIONS,
  RANK,
  SENSOR_RANGES,
  SEVERITY_META,
  TYPE_LABEL,
  effectiveSeverity,
  formatRul,
  friendly,
  timeAgo,
} from "./lib";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:3001";

interface AlertItem {
  device_id: string;
  severity: Severity;
  health_index: number;
  timestamp: string;
  recommendation: string;
}

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const BoltIcon = () => svg("M13 2 4 14h7l-1 8 9-12h-7z");
const FlaskIcon = () => svg("M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3");
const BellIcon = () => svg("M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0");

function beep(kind: "critical" | "warning") {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const pattern = kind === "critical" ? [0, 0.28, 0.56] : [0];
    pattern.forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = kind === "critical" ? 880 : 620;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.25);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {
    /* audio blocked until the user interacts with the page */
  }
}

function SeverityPill({ sev }: { sev: Severity }) {
  const m = SEVERITY_META[sev];
  return (
    <span
      style={{
        color: m.color,
        background: `${m.color}22`,
        border: `1px solid ${m.color}55`,
        borderRadius: 999,
        padding: "2px 10px",
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {m.label}
    </span>
  );
}

export default function App() {
  const [devices, setDevices] = useState<DeviceStatus[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [chartView, setChartView] = useState<string>("health");
  const [sensorKey, setSensorKey] = useState<string>("");
  const [benchmarks, setBenchmarks] = useState<BenchmarkMetrics>({});

  const [labOpen, setLabOpen] = useState(false);
  const [benchOpen, setBenchOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedFault, setSelectedFault] = useState("");
  const [faultSpeed, setFaultSpeed] = useState(30);
  const [training, setTraining] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [toast, setToast] = useState("");

  // Live-connection health, so the user can always tell the screen is really live.
  const [connected, setConnected] = useState(false);
  const [pipeline, setPipeline] = useState<PipelineInfo | null>(null);
  const [lastMsgAt, setLastMsgAt] = useState<number>(0);
  const [tick, setTick] = useState(0);
  const [statusOpen, setStatusOpen] = useState(false);

  // Alarms
  const [alarms, setAlarms] = useState<AppAlert[]>([]);
  const [criticalQueue, setCriticalQueue] = useState<AppAlert[]>([]);
  const prevSev = useRef<Record<string, Severity>>({});
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem("mp_sound") !== "off");
  const soundRef = useRef(soundOn);
  const [notifyOn, setNotifyOn] = useState(
    () => typeof Notification !== "undefined" && Notification.permission === "granted"
  );
  const [perfMode, setPerfMode] = useState(() => localStorage.getItem("mp_perf") === "on");

  useEffect(() => {
    soundRef.current = soundOn;
    localStorage.setItem("mp_sound", soundOn ? "on" : "off");
  }, [soundOn]);

  useEffect(() => {
    document.documentElement.setAttribute("data-glisse-refraction", perfMode ? "off" : "on");
    localStorage.setItem("mp_perf", perfMode ? "on" : "off");
  }, [perfMode]);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);

  const raiseAlarms = useCallback((list: DeviceStatus[]) => {
    const fresh: AppAlert[] = [];
    list.forEach((d) => {
      const eff = effectiveSeverity(d);
      const prev = prevSev.current[d.device_id];
      prevSev.current[d.device_id] = eff;
      if (RANK[eff] >= 1 && RANK[eff] > RANK[prev ?? "NORMAL"]) {
        const when = d.rul_hours < 720 ? ` Predicted time to failure: about ${formatRul(d.rul_hours)} (±${Math.round(d.rul_ci_hours)} h).` : "";
        fresh.push({
          id: `${d.device_id}-${eff}-${Date.now()}`,
          device_id: d.device_id,
          location: d.location,
          severity: eff,
          message: `${d.location} is now "${SEVERITY_META[eff].label}".${when} ${d.recommendation}`,
          at: Date.now(),
        });
      }
    });
    if (fresh.length === 0) return;
    setAlarms((a) => [...fresh, ...a].slice(0, 6));
    const crit = fresh.filter((f) => f.severity === "CRITICAL");
    if (crit.length) setCriticalQueue((q) => [...q, ...crit]);
    if (soundRef.current) beep(crit.length ? "critical" : "warning");
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      fresh.filter((f) => RANK[f.severity] >= 2).forEach((f) => new Notification(`MedPulse: ${f.device_id}`, { body: f.message }));
    }
    // Watch-level toasts disappear by themselves; real problems stay until dismissed.
    fresh.filter((f) => f.severity === "WATCH").forEach((f) =>
      setTimeout(() => setAlarms((a) => a.filter((x) => x.id !== f.id)), 12000)
    );
  }, []);

  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/stream/alerts`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        setConnected(true);
        setLastMsgAt(Date.now());
        if (data.pipeline) setPipeline(data.pipeline);
        if (Array.isArray(data.devices) && data.devices.length > 0) {
          setDevices(data.devices);
          raiseAlarms(data.devices);
        }
        if (Array.isArray(data.alerts)) setAlerts(data.alerts);
      } catch {
        /* ignore */
      }
    };
    return () => es.close();
  }, [raiseAlarms]);

  useEffect(() => {
    if (!selectedId && devices.length > 0) setSelectedId(devices[0].device_id);
  }, [devices, selectedId]);

  const selected = useMemo(
    () => devices.find((d) => d.device_id === selectedId) ?? devices[0],
    [devices, selectedId]
  );

  useEffect(() => {
    if (!selected) return;
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/devices/${selected.device_id}/telemetry?limit=60`);
        if (res.ok && active) setTelemetry((await res.json()).telemetry || []);
      } catch {
        /* backend starting */
      }
    };
    setTelemetry([]);
    load();
    const t = setInterval(load, 1000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [selected?.device_id]);

  const sensorKeys = useMemo(() => Object.keys(selected?.latest_sensors ?? {}), [selected?.device_id]);
  useEffect(() => {
    if (sensorKeys.length && !sensorKeys.includes(sensorKey)) setSensorKey(sensorKeys[0]);
  }, [sensorKeys, sensorKey]);

  const msgAge = lastMsgAt ? (Date.now() - lastMsgAt) / 1000 : null;
  const dataAge =
    pipeline?.newest_data_age_sec != null && msgAge != null ? pipeline.newest_data_age_sec + msgAge : null;
  void tick;
  const liveState: "live" | "stale" | "offline" = !connected
    ? "offline"
    : msgAge != null && msgAge > 8
    ? "offline"
    : dataAge != null && dataAge > 15
    ? "stale"
    : "live";
  const LIVE_META = {
    live: { color: "#34d399", label: "Live" },
    stale: { color: "#fbbf24", label: "No new data" },
    offline: { color: "#fb7185", label: "Disconnected" },
  }[liveState];

  const activeProblems = useMemo(
    () => devices.filter((d) => RANK[effectiveSeverity(d)] >= 2).sort((a, b) => RANK[effectiveSeverity(b)] - RANK[effectiveSeverity(a)]),
    [devices]
  );

  useEffect(() => {
    document.title = activeProblems.length ? `⚠ ${activeProblems.length} · MedPulse` : "MedPulse PdM";
  }, [activeProblems.length]);

  const enableNotifications = async (on: boolean) => {
    if (!on) return setNotifyOn(false);
    if (typeof Notification === "undefined") return showToast("This browser doesn't support desktop notifications.");
    const perm = await Notification.requestPermission();
    setNotifyOn(perm === "granted");
    if (perm !== "granted") showToast("Notifications were blocked in the browser settings.");
  };

  const faultList = FAULT_OPTIONS[selected?.device_type ?? "MRI"] ?? [];
  useEffect(() => {
    if (faultList.length && !faultList.some((f) => f.value === selectedFault)) {
      setSelectedFault(faultList[0].value);
    }
  }, [selected?.device_type]);

  const fetchBenchmarks = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/models/train-benchmark`);
      if (res.ok) setBenchmarks(await res.json());
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    fetchBenchmarks();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 4500);
  };

  const post = (body: Record<string, unknown>) =>
    fetch(`${API_BASE}/api/simulator/inject-fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const injectFault = async () => {
    if (!selected) return;
    setConfirmOpen(false);
    setLabOpen(false);
    await post({
      action: "inject_fault",
      device_id: selected.device_id,
      fault_type: selectedFault,
      speed: faultSpeed / 2500,
    });
    showToast(`Simulating "${selectedFault.replace(/_/g, " ").toLowerCase()}" on ${selected.device_id}. Watch the health score fall.`);
  };

  const restore = async () => {
    if (!selected) return;
    await post({ action: "clear_fault", device_id: selected.device_id });
    showToast(`${selected.device_id} restored to a healthy baseline.`);
  };

  const toggleReplay = async (on: boolean) => {
    setReplayMode(on);
    await post({ action: "set_mode", mode: on ? "benchmark_replay" : "digital_twin" });
    showToast(on ? "Replaying real NASA / AI4I benchmark data." : "Back to the live hospital simulation.");
  };

  const train = async () => {
    setTraining(true);
    await fetch(`${API_BASE}/api/models/train-benchmark`, { method: "POST" });
    setTimeout(async () => {
      await fetchBenchmarks();
      setTraining(false);
    }, 8000);
  };

  const groups = useMemo(() => {
    const g: Record<string, DeviceStatus[]> = {};
    devices.forEach((d) => (g[d.device_type] ||= []).push(d));
    return g;
  }, [devices]);

  const counts = useMemo(() => {
    const c = { total: devices.length, ok: 0, attention: 0, critical: 0 };
    devices.forEach((d) => {
      if (d.severity === "NORMAL") c.ok++;
      else if (d.severity === "CRITICAL") c.critical++;
      else c.attention++;
    });
    return c;
  }, [devices]);

  const chartData = useMemo(
    () =>
      telemetry.map((pt, i) => ({
        time: pt.timestamp ? pt.timestamp.slice(11, 19) : String(i),
        health: pt.health_index,
        sensor: pt.sensors?.[sensorKey],
      })),
    [telemetry, sensorKey]
  );

  const range = SENSOR_RANGES[sensorKey];
  const shap = (selected?.shap_drivers ?? []).map((d) => ({ ...d, name: friendly(d.feature) }));
  const meta = selected ? SEVERITY_META[selected.severity] : SEVERITY_META.NORMAL;
  const bm = benchmarks.benchmarks;

  const tooltipStyle = {
    background: "rgba(15,23,42,0.85)",
    border: "1px solid rgba(255,255,255,0.15)",
    borderRadius: 12,
    fontSize: 12,
  };

  return (
    <div data-theme="dark" className="app-shell">
      <div className="scene" data-glisse-backdrop="" aria-hidden="true" />

      <SidebarProvider>
        <Sidebar
          collapsible="offcanvas"
          value={selected?.device_id ?? null}
          onValueChange={(v) => v && setSelectedId(v)}
        >
          <SidebarHeader>
            <div style={{ padding: "6px 8px" }}>
              <div style={{ fontSize: 18, fontWeight: 700 }}>MedPulse</div>
              <div className="muted" style={{ fontSize: 12 }}>
                Hospital equipment health
              </div>
            </div>
          </SidebarHeader>

          <SidebarContent>
            {Object.entries(groups).map(([type, list]) => (
              <SidebarGroup key={type}>
                <SidebarGroupLabel>{TYPE_LABEL[type] ?? type}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {list.map((d) => (
                      <SidebarMenuItem key={d.device_id}>
                        <SidebarMenuButton value={d.device_id} tooltip={d.device_id}>
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: "50%",
                              background: SEVERITY_META[d.severity].color,
                              flex: "none",
                            }}
                          />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{d.location}</span>
                        </SidebarMenuButton>
                        <SidebarMenuBadge>{Math.round(d.health_index)}</SidebarMenuBadge>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </SidebarContent>

          <SidebarFooter>
            {[
              { label: "Alert sound", sub: "Beep when a problem appears", checked: soundOn, set: setSoundOn },
              { label: "Desktop notifications", sub: "Even when this tab is hidden", checked: notifyOn, set: enableNotifications },
              { label: "Smooth mode", sub: "Turns off glass bending if slow", checked: perfMode, set: setPerfMode },
              { label: "Replay real datasets", sub: "NASA C-MAPSS & AI4I 2020", checked: replayMode, set: toggleReplay },
            ].map((r) => (
              <label key={r.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "4px 8px", fontSize: 13 }}>
                <span>
                  {r.label}
                  <span className="muted" style={{ display: "block", fontSize: 11 }}>{r.sub}</span>
                </span>
                <Switch aria-label={r.label} checked={r.checked} onCheckedChange={r.set} />
              </label>
            ))}
          </SidebarFooter>
        </Sidebar>

        <SidebarInset style={{ position: "relative", height: "100%" }}>
          <Toolbar
            aria-label="Command center"
            style={{ position: "absolute", top: 14, left: 16, right: 16, zIndex: 5 }}
            items={[
              <SidebarTrigger key="trig" />,
              <ToolbarTitle
                key="title"
                title={selected ? selected.location : "Loading fleet…"}
                subtitle={selected ? `${selected.model_name} · ${selected.device_id}` : undefined}
              />,
              "spacer",
              <Button key="live" size="sm" onClick={() => setStatusOpen(true)} aria-label={`System status: ${LIVE_META.label}`}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: "50%",
                      background: LIVE_META.color,
                      boxShadow: `0 0 8px ${LIVE_META.color}`,
                    }}
                  />
                  {LIVE_META.label}
                  {liveState === "live" && msgAge != null && <span className="muted">{msgAge < 1 ? "<1s" : `${Math.round(msgAge)}s`}</span>}
                </span>
              </Button>,
              [
                { label: `Problems (${activeProblems.length})`, icon: <BellIcon />, onSelect: () => setAlertsOpen(true), pressed: activeProblems.length > 0 },
                { label: "Model accuracy", icon: <FlaskIcon />, onSelect: () => setBenchOpen(true) },
                { label: "Test a fault", icon: <BoltIcon />, onSelect: () => setLabOpen(true), disabled: !selected },
              ],
            ]}
          />

          <ScrollArea bar={76} style={{ height: "100%" }}>
            <div className="content-pad">
              {!selected ? (
                <div style={{ display: "flex", justifyContent: "center", padding: 80 }}>
                  <Spinner size="lg" aria-label="Loading fleet" />
                </div>
              ) : (
                <div style={{ display: "grid", gap: 20 }}>
                  {liveState !== "live" && (
                    <Glass className="card" tint={liveState === "offline" ? "rgba(251,113,133,0.35)" : "rgba(251,191,36,0.3)"} style={{ borderRadius: 24, padding: "14px 20px" }} role="alert">
                      <b>{liveState === "offline" ? "Connection lost." : "Sensors stopped sending data."}</b>{" "}
                      What you see may be out of date. {liveState === "offline" ? "Reconnecting automatically…" : "Check the telemetry producer and worker."}
                    </Glass>
                  )}

                  {activeProblems.length > 0 && (
                    <Glass className="card" tint="rgba(251,113,133,0.22)" style={{ borderRadius: 28 }} role="alert">
                      <div className="card-title" style={{ color: "#fecdd3", opacity: 1 }}>
                        {activeProblems.length} device{activeProblems.length > 1 ? "s" : ""} predicted to fail
                      </div>
                      <div style={{ display: "grid", gap: 10 }}>
                        {activeProblems.map((d) => {
                          const sev = effectiveSeverity(d);
                          return (
                            <div key={d.device_id} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                              <SeverityPill sev={sev} />
                              <b>{d.location}</b>
                              <span className="muted" style={{ fontSize: 13 }}>
                                fails in about {formatRul(d.rul_hours)} (±{Math.round(d.rul_ci_hours)} h)
                              </span>
                              <span style={{ flex: 1 }} />
                              <Button size="sm" onClick={() => setSelectedId(d.device_id)}>Open</Button>
                            </div>
                          );
                        })}
                      </div>
                    </Glass>
                  )}

                  {/* Fleet summary */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 16 }}>
                    {[
                      { k: "Devices monitored", v: counts.total, c: "#e2e8f0" },
                      { k: "Healthy", v: counts.ok, c: SEVERITY_META.NORMAL.color },
                      { k: "Need attention", v: counts.attention, c: SEVERITY_META.ACTION_REQUIRED.color },
                      { k: "Critical", v: counts.critical, c: SEVERITY_META.CRITICAL.color },
                    ].map((s) => (
                      <Glass key={s.k} className="card" style={{ borderRadius: 28 }}>
                        <div className="muted" style={{ fontSize: 13 }}>{s.k}</div>
                        <div style={{ fontSize: 40, fontWeight: 700, color: s.c, lineHeight: 1.1 }}>{s.v}</div>
                      </Glass>
                    ))}
                  </div>

                  {/* Selected device status */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 20 }}>
                    <Glass className="card">
                      <div className="card-title">Health right now</div>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 64, fontWeight: 700, color: meta.color, lineHeight: 1 }}>
                          {Math.round(selected.health_index)}
                        </span>
                        <span className="muted">/ 100</span>
                        <SeverityPill sev={selected.severity} />
                      </div>
                      <div style={{ margin: "14px 0 6px" }}>
                        <Progress aria-label="Health score" value={selected.health_index} max={100} />
                      </div>
                      <p style={{ fontSize: 14, margin: "10px 0 0" }}>{meta.blurb}</p>

                      <div style={{ display: "flex", gap: 24, marginTop: 18, flexWrap: "wrap" }}>
                        <div>
                          <div className="muted" style={{ fontSize: 12 }}>Estimated time to failure</div>
                          <div style={{ fontSize: 22, fontWeight: 600 }}>{formatRul(selected.rul_hours)}</div>
                          <div className="muted" style={{ fontSize: 12 }}>± {Math.round(selected.rul_ci_hours)} h confidence</div>
                        </div>
                        <div>
                          <div className="muted" style={{ fontSize: 12 }}>Clinical workload</div>
                          <div style={{ fontSize: 22, fontWeight: 600 }}>{Math.round(selected.workload_factor * 100)}%</div>
                          <div className="muted" style={{ fontSize: 12 }}>used to avoid false alarms</div>
                        </div>
                      </div>

                      {selected.active_fault_injected && (
                        <div style={{ marginTop: 16 }}>
                          <Button size="sm" onClick={restore}>Restore healthy baseline</Button>
                          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                            Simulating: {selected.active_fault_injected.replace(/_/g, " ").toLowerCase()}
                          </div>
                        </div>
                      )}
                    </Glass>

                    <Glass className="card">
                      <div className="card-title">What should we do?</div>
                      <p style={{ fontSize: 16, lineHeight: 1.5, margin: 0 }}>{selected.recommendation}</p>
                      {selected.confirmed_signals.length > 0 && (
                        <div style={{ marginTop: 16 }}>
                          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                            Confirmed by several related sensors:
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {selected.confirmed_signals.map((s) => (
                              <span
                                key={s}
                                style={{
                                  fontSize: 12,
                                  padding: "3px 10px",
                                  borderRadius: 999,
                                  background: "rgba(251,191,36,0.15)",
                                  border: "1px solid rgba(251,191,36,0.4)",
                                  color: "#fcd34d",
                                }}
                              >
                                {friendly(s)}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="muted" style={{ fontSize: 12, marginTop: 16 }}>
                        Updated {timeAgo(selected.updated_at)} · AI reconstruction error {selected.reconstruction_error.toFixed(3)}
                      </div>
                    </Glass>
                  </div>

                  {/* Charts + root cause */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))", gap: 20 }}>
                    <Glass className="card" style={{ gridColumn: "span 2", minWidth: 0 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                        <div className="card-title" style={{ margin: 0 }}>Trends</div>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          {chartView === "sensor" && (
                            <Select
                              aria-label="Sensor"
                              size="sm"
                              value={sensorKey}
                              onValueChange={setSensorKey}
                              items={sensorKeys.map((k) => ({ value: k, label: friendly(k) }))}
                            />
                          )}
                          <SegmentedControl
                            aria-label="Chart view"
                            size="sm"
                            value={chartView}
                            onValueChange={setChartView}
                            items={[
                              { value: "health", label: "Health score" },
                              { value: "sensor", label: "Sensor" },
                            ]}
                          />
                        </div>
                      </div>
                      <div style={{ height: 280 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            {chartView === "health" ? (
                              <>
                                <ReferenceArea y1={75} y2={100} fill="#34d399" fillOpacity={0.12} />
                                <ReferenceArea y1={45} y2={75} fill="#fbbf24" fillOpacity={0.1} />
                                <ReferenceArea y1={0} y2={45} fill="#fb7185" fillOpacity={0.12} />
                              </>
                            ) : range ? (
                              <>
                                <ReferenceArea y1={range[0]} y2={range[1]} fill="#34d399" fillOpacity={0.14} />
                                {range[2] != null && (
                                  <ReferenceLine y={range[2]} stroke="#fbbf24" strokeDasharray="5 4" label={{ value: "warning limit", fill: "#fbbf24", fontSize: 11, position: "insideTopRight" }} />
                                )}
                              </>
                            ) : null}
                            <XAxis dataKey="time" stroke="rgba(255,255,255,0.5)" fontSize={11} />
                            <YAxis
                              stroke="rgba(255,255,255,0.5)"
                              fontSize={11}
                              domain={
                                chartView === "health"
                                  ? [0, 100]
                                  : range
                                  ? [
                                      (m: number) => Math.min(m, range[0]),
                                      (m: number) => Math.max(m, range[2] ?? range[1]),
                                    ]
                                  : ["auto", "auto"]
                              }
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Line
                              type="monotone"
                              dataKey={chartView === "health" ? "health" : "sensor"}
                              name={chartView === "health" ? "Health score" : friendly(sensorKey)}
                              stroke={chartView === "health" ? "#22d3ee" : "#a78bfa"}
                              strokeWidth={3}
                              dot={false}
                              isAnimationActive={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                      <p className="muted" style={{ fontSize: 12, margin: "10px 0 0", lineHeight: 1.5 }}>
                        {chartView === "health"
                          ? "Green = healthy (75–100), amber = watch, red = act. The score is smoothed, so small wiggles are normal; worry when it keeps falling."
                          : range
                          ? "Green zone = normal range from the manufacturer's specs. Wiggles inside it are normal; act when the line leaves the zone and stays out."
                          : "Raw sensor reading over the last minute."}
                      </p>
                    </Glass>

                    <Glass className="card" style={{ minWidth: 0 }}>
                      <div className="card-title">Why? (root cause)</div>
                      {shap.length > 0 ? (
                        <div style={{ height: 280 }}>
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={shap} layout="vertical" margin={{ left: 0, right: 12 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                              <XAxis type="number" stroke="rgba(255,255,255,0.5)" fontSize={11} />
                              <YAxis dataKey="name" type="category" width={150} stroke="rgba(255,255,255,0.75)" fontSize={11} />
                              <Tooltip contentStyle={tooltipStyle} />
                              <Bar dataKey="impact" name="Impact" fill="#fbbf24" radius={[0, 8, 8, 0]} isAnimationActive={false} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
                          Nothing is wrong, so there is nothing to explain. If a problem appears, the sensors that
                          caused it will be ranked here.
                        </p>
                      )}
                    </Glass>
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>

          {toast && (
            <Glass
              role="status"
              style={{
                position: "absolute",
                bottom: 24,
                left: "50%",
                transform: "translateX(-50%)",
                borderRadius: 999,
                padding: "12px 22px",
                fontSize: 14,
                zIndex: 10,
                maxWidth: "90%",
              }}
            >
              {toast}
            </Glass>
          )}
        </SidebarInset>
      </SidebarProvider>

      {/* Alarm toasts */}
      <div style={{ position: "fixed", top: 80, left: "50%", transform: "translateX(-50%)", zIndex: 20, display: "grid", gap: 10, width: "min(560px, 92vw)" }}>
        {alarms.map((a) => (
          <Glass
            key={a.id}
            role="alert"
            tint={`${SEVERITY_META[a.severity].color}55`}
            style={{ borderRadius: 24, padding: "14px 16px", display: "grid", gap: 8 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <SeverityPill sev={a.severity} />
              <b style={{ flex: 1 }}>{a.device_id}</b>
              <Button size="sm" onClick={() => { setSelectedId(a.device_id); setAlarms((x) => x.filter((t) => t.id !== a.id)); }}>View</Button>
              <Button size="sm" aria-label="Dismiss" onClick={() => setAlarms((x) => x.filter((t) => t.id !== a.id))}>✕</Button>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.45 }}>{a.message}</div>
          </Glass>
        ))}
      </div>

      <Dialog
        open={criticalQueue.length > 0}
        dismissible={false}
        onOpenChange={() => {}}
        title={criticalQueue[0] ? `CRITICAL: ${criticalQueue[0].device_id}` : ""}
        description={criticalQueue[0]?.message}
        actions={
          <>
            <Button onClick={() => setCriticalQueue((q) => q.slice(1))}>Acknowledge</Button>
            <Button
              variant="filled"
              destructive
              onClick={() => {
                if (criticalQueue[0]) setSelectedId(criticalQueue[0].device_id);
                setCriticalQueue((q) => q.slice(1));
              }}
            >
              Open device
            </Button>
          </>
        }
      />

      {/* System status */}
      <Modal open={statusOpen} onOpenChange={setStatusOpen} size="md" title="Is it working?" footer={<Button onClick={() => setStatusOpen(false)}>Close</Button>}>
        <div style={{ display: "grid", gap: 14, fontSize: 14 }}>
          {[
            {
              ok: connected && (msgAge ?? 99) <= 8,
              name: "Browser ↔ server connection",
              detail: connected ? `Last update received ${msgAge != null ? msgAge.toFixed(1) : "–"} s ago` : "Disconnected, retrying…",
            },
            {
              ok: dataAge != null && dataAge <= 15,
              name: "Fresh sensor data",
              detail: dataAge != null ? `Newest reading is ${dataAge.toFixed(1)} s old` : "No data yet",
            },
            {
              ok: !!pipeline && pipeline.devices_reporting === pipeline.devices_total && pipeline.devices_total > 0,
              name: "Devices reporting",
              detail: pipeline ? `${pipeline.devices_reporting} of ${pipeline.devices_total} sent data in the last 15 s` : "–",
            },
          ].map((c) => (
            <div key={c.name} style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <span style={{ width: 12, height: 12, borderRadius: "50%", background: c.ok ? "#34d399" : "#fb7185", boxShadow: `0 0 8px ${c.ok ? "#34d399" : "#fb7185"}` }} />
              <div>
                <b>{c.name}</b>
                <div className="muted" style={{ fontSize: 12 }}>{c.detail}</div>
              </div>
            </div>
          ))}
          <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.6 }}>
            Quick self-check: the “Live” badge counts seconds since the last update and should stay under ~2 s. Sensor
            values should change every second. If the badge turns amber or red, the data on screen is stale.
            Test the whole alarm chain any time with <b>Test a fault</b>.
          </p>
        </div>
      </Modal>

      {/* Fault lab */}
      <Modal
        open={labOpen}
        onOpenChange={setLabOpen}
        size="md"
        title="Test a fault"
        footer={
          <>
            <Button onClick={() => setLabOpen(false)}>Cancel</Button>
            <Button variant="filled" destructive onClick={() => setConfirmOpen(true)}>
              Start simulation
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 18 }}>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            Safely simulate a real failure on <b>{selected?.device_id}</b> to see how early MedPulse detects it.
            Nothing here touches real equipment.
          </p>
          <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
            What kind of failure?
            <Select aria-label="Fault type" value={selectedFault} onValueChange={setSelectedFault} items={faultList} />
          </label>
          <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
            How fast does it get worse? <b>{faultSpeed < 25 ? "Slow" : faultSpeed < 65 ? "Medium" : "Fast"}</b>
            <Slider aria-label="Degradation speed" min={5} max={100} value={faultSpeed} onValueChange={setFaultSpeed} />
          </label>
        </div>
      </Modal>

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Start this simulation?"
        description={`${selected?.device_id} will begin to degrade. You can restore it any time.`}
        actions={
          <>
            <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button variant="filled" onClick={injectFault}>Start</Button>
          </>
        }
      />

      {/* Alerts */}
      <Sheet open={alertsOpen} onOpenChange={setAlertsOpen} title="Alert history" closeButton snapPoints={[0.5, 0.9]}>
        <div style={{ padding: "8px 20px 24px", display: "grid", gap: 10 }}>
          {alerts.length === 0 ? (
            <p className="muted">No alerts. The false-alarm filter only raises one when several related sensors agree.</p>
          ) : (
            alerts.slice(0, 15).map((a, i) => (
              <div
                key={`${a.device_id}-${a.timestamp}-${i}`}
                style={{ display: "grid", gap: 4, padding: "10px 0", borderBottom: "1px solid rgba(255,255,255,0.1)" }}
              >
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <SeverityPill sev={a.severity} />
                  <b>{a.device_id}</b>
                  <span className="muted" style={{ fontSize: 12 }}>health {a.health_index.toFixed(0)} · {timeAgo(a.timestamp)}</span>
                </div>
                <div style={{ fontSize: 13 }}>{a.recommendation}</div>
              </div>
            ))
          )}
        </div>
      </Sheet>

      {/* Model accuracy */}
      <Modal
        open={benchOpen}
        onOpenChange={setBenchOpen}
        size="md"
        title="How accurate is it?"
        footer={
          <>
            <Button onClick={() => setBenchOpen(false)}>Close</Button>
            <Button variant="filled" loading={training} onClick={train}>
              Re-train &amp; test
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 14, fontSize: 14 }}>
          <p className="muted" style={{ margin: 0 }}>
            Scored on real public datasets, not made-up numbers.
          </p>
          <div>
            <b>Predicting remaining life</b> <span className="muted">(NASA turbofan data)</span>
            <div style={{ display: "flex", gap: 24, marginTop: 8, flexWrap: "wrap" }}>
              <div><div style={{ fontSize: 26, fontWeight: 700 }}>{bm?.cmapss_fd001?.rmse_cycles ?? "—"}</div><div className="muted" style={{ fontSize: 12 }}>typical error (cycles)</div></div>
              <div><div style={{ fontSize: 26, fontWeight: 700 }}>{bm?.cmapss_fd001?.mae_cycles ?? "—"}</div><div className="muted" style={{ fontSize: 12 }}>average error</div></div>
              <div><div style={{ fontSize: 26, fontWeight: 700 }}>±{bm?.cmapss_fd001?.conformal_90_half_width_cycles ?? "—"}</div><div className="muted" style={{ fontSize: 12 }}>90% range</div></div>
            </div>
          </div>
          <div>
            <b>Spotting failures</b> <span className="muted">(AI4I 2020 machine data)</span>
            <div style={{ display: "flex", gap: 24, marginTop: 8 }}>
              <div><div style={{ fontSize: 26, fontWeight: 700 }}>{bm?.ai4i_2020?.f1_score ?? "—"}</div><div className="muted" style={{ fontSize: 12 }}>F1 score</div></div>
              <div><div style={{ fontSize: 26, fontWeight: 700 }}>{bm?.ai4i_2020?.false_alarm_rate != null ? `${(bm.ai4i_2020.false_alarm_rate * 100).toFixed(1)}%` : "—"}</div><div className="muted" style={{ fontSize: 12 }}>false alarms</div></div>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
