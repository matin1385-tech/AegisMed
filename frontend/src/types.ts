export type Severity = "NORMAL" | "WATCH" | "ACTION_REQUIRED" | "CRITICAL";

export interface ShapDriver {
  feature: string;
  impact: number;
  value: number;
  shap_value?: number;
}

export interface DeviceStatus {
  device_id: string;
  device_type: "MRI" | "CT" | "LINAC" | "VENTILATOR";
  model_name: string;
  location: string;
  health_index: number;
  reconstruction_error: number;
  rul_hours: number;
  rul_ci_hours: number;
  severity: Severity;
  confirmed_signals: string[];
  shap_drivers: ShapDriver[];
  recommendation: string;
  workload_factor: number;
  latest_sensors: Record<string, number>;
  active_fault_injected?: string | null;
  updated_at: string;
}

export interface TelemetryPoint {
  timestamp: string;
  health_index: number;
  reconstruction_error: number;
  workload_factor: number;
  severity: Severity;
  sensors: Record<string, number>;
}

export interface BenchmarkMetrics {
  trained_at?: string;
  benchmarks?: {
    cmapss_fd001?: {
      dataset: string;
      model: string;
      rmse_cycles: number;
      mae_cycles: number;
      nasa_asymmetric_score: number;
      conformal_90_half_width_cycles: number;
    };
    ai4i_2020?: {
      dataset: string;
      model: string;
      f1_score: number;
      false_alarm_rate: number;
    };
  };
}
