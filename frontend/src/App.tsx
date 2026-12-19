import { useEffect, useMemo, useState } from "react";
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BenchmarkMetrics, DeviceStatus, Severity, TelemetryPoint } from "./types";
import {
  FAULT_OPTIONS,
  SEVERITY_META,
  TYPE_LABEL,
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

  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/stream/alerts`);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (Array.isArray(data.devices) && data.devices.length > 0) setDevices(data.devices);
        if (Array.isArray(data.alerts)) setAlerts(data.alerts);
      } catch {
        /* ignore */
      }
    };
    return () => es.close();
  }, []);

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
    const t = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [selected?.device_id]);

  const sensorKeys = useMemo(() => Object.keys(selected?.latest_sensors ?? {}), [selected?.device_id]);
  useEffect(() => {
    if (sensorKeys.length && !sensorKeys.includes(sensorKey)) setSensorKey(sensorKeys[0]);
  }, [sensorKeys, sensorKey]);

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
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 8px", fontSize: 13 }}>
              <span>
                Replay real datasets
                <span className="muted" style={{ display: "block", fontSize: 11 }}>
                  NASA C-MAPSS &amp; AI4I 2020
                </span>
              </span>
              <Switch aria-label="Replay real benchmark datasets" checked={replayMode} onCheckedChange={toggleReplay} />
            </label>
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
              [
                { label: `Alerts (${alerts.length})`, icon: <BellIcon />, onSelect: () => setAlertsOpen(true) },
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
                            <XAxis dataKey="time" stroke="rgba(255,255,255,0.5)" fontSize={11} />
                            <YAxis
                              stroke="rgba(255,255,255,0.5)"
                              fontSize={11}
                              domain={chartView === "health" ? [0, 100] : ["auto", "auto"]}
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
      <Sheet open={alertsOpen} onOpenChange={setAlertsOpen} title="Recent alerts" closeButton snapPoints={[0.5, 0.9]}>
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
