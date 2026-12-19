import type { Severity } from "./types";

export const SEVERITY_META: Record<Severity, { label: string; color: string; emoji: string; blurb: string }> = {
  NORMAL: { label: "Healthy", color: "#34d399", emoji: "✓", blurb: "Operating normally. No action needed." },
  WATCH: { label: "Watch", color: "#38bdf8", emoji: "👁", blurb: "Early signs of drift. Keep an eye on it." },
  ACTION_REQUIRED: { label: "Needs service", color: "#fbbf24", emoji: "🔧", blurb: "Plan maintenance soon to avoid downtime." },
  CRITICAL: { label: "Critical", color: "#fb7185", emoji: "⚠", blurb: "Failure is likely. Act now." },
};

export const TYPE_LABEL: Record<string, string> = {
  MRI: "MRI scanners",
  CT: "CT scanners",
  LINAC: "Linear accelerators",
  VENTILATOR: "ICU ventilators",
};

export const FAULT_OPTIONS: Record<string, { value: string; label: string }[]> = {
  MRI: [
    { value: "MRI_COLD_HEAD_DRIFT", label: "Cold head drift (helium pressure rises)" },
    { value: "MRI_CHILLER_DEGRADATION", label: "Chiller degradation (water temp & vibration)" },
  ],
  CT: [
    { value: "CT_TUBE_COOLING_FAILURE", label: "X-ray tube cooling failure" },
    { value: "CT_GANTRY_BEARING_WEAR", label: "Gantry bearing wear (vibration)" },
    { value: "CT_HV_ARCING", label: "High-voltage arcing" },
  ],
  LINAC: [{ value: "LINAC_RF_DRIFT", label: "RF / waveguide drift" }],
  VENTILATOR: [
    { value: "VENT_VALVE_DRIFT", label: "Flow valve & pressure sensor drift" },
    { value: "VENT_BATTERY_DEGRADATION", label: "Backup battery degradation" },
  ],
};

const FRIENDLY: Record<string, string> = {
  he_vessel_pressure: "Helium pressure",
  coldhead_stage1_temp: "Cold head stage 1 temp",
  coldhead_stage2_temp: "Cold head stage 2 temp",
  compressor_diff_pressure: "Compressor ΔP",
  gradient_water_temp: "Gradient water temp",
  chiller_vibration_rms: "Chiller vibration",
  tube_anode_hu_pct: "Tube heat load",
  tube_cooling_rate: "Tube cooling rate",
  oil_tank_temp: "Oil tank temp",
  gantry_rpm: "Gantry speed",
  gantry_vib_rms: "Gantry vibration",
  hv_arc_count: "HV arc events",
  sf6_waveguide_pressure: "SF6 waveguide pressure",
  magnetron_current: "Magnetron current",
  target_cooling_temp: "Target cooling temp",
  mlc_motor_current: "MLC motor current",
  airway_pressure_offset: "Airway pressure offset",
  insp_valve_current: "Inspiratory valve current",
  chassis_temp: "Chassis temp",
  battery_internal_res: "Battery resistance",
  he_pressure_excess: "Helium pressure above normal",
  stage2_temp_excess: "Cold head 4K stage warmer than normal",
  stage1_temp_excess: "Cold head shield warmer than normal",
  compressor_dp_deficit: "Compressor pressure drop",
  gradient_temp_load_norm: "Gradient water temp (load-adjusted)",
  chiller_vib_load_norm: "Chiller vibration (load-adjusted)",
  oil_temp_load_residual: "Oil temp above load-adjusted normal",
  anode_hu_load_residual: "Tube heat above load-adjusted normal",
  cooling_efficiency_ratio: "Cooling efficiency",
  gantry_vib_load_norm: "Gantry vibration (load-adjusted)",
  sf6_pressure_deficit: "SF6 pressure loss",
  magnetron_curr_load_norm: "Magnetron current (load-adjusted)",
  target_temp_load_residual: "Target temp above normal",
  mlc_curr_load_residual: "MLC current above normal",
  pressure_abs_offset: "Pressure sensor offset",
  valve_curr_load_residual: "Valve current above normal",
  chassis_temp_load_residual: "Chassis temp above normal",
  battery_ri_excess: "Battery resistance above normal",
};

export function friendly(name: string): string {
  return FRIENDLY[name] ?? name.replace(/_/g, " ");
}

export function formatRul(hours: number): string {
  if (hours >= 48) return `${(hours / 24).toFixed(1)} days`;
  return `${Math.round(hours)} hours`;
}


export function timeAgo(iso?: string): string {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}
