# MedPulse PdM — Phase 0: Data, Physics & Biomedical Engineering Specification

> **Document Purpose:** Ground-truth engineering reference for **MedPulse PdM** (Enterprise Medical Equipment Predictive Maintenance & Anomaly Detection System). All feature engineering, degradation curves, failure thresholds, false-alarm suppression gates, and ML training pipelines are derived from the public benchmark datasets and OEM biomedical operating specifications documented below.

---

## 1. Source Group A: Public Benchmark Datasets & Mapping

### 1.1 NASA C-MAPSS Turbofan Engine Degradation Dataset (`FD001`–`FD004`)
Used to train and benchmark **Remaining Useful Life (RUL)** regression models on thermal and rotational degradation trajectories.

- **Subsets:**
  - `FD001`: 1 operating condition (sea level), 1 fault mode (HPC degradation) — 100 train / 100 test units.
  - `FD002`: 6 operating conditions, 1 fault mode (HPC degradation) — 260 train / 259 test units.
  - `FD003`: 1 operating condition, 2 fault modes (HPC + Fan degradation) — 100 train / 100 test units.
  - `FD004`: 6 operating conditions, 2 fault modes — 249 train / 248 test units.
- **Schema (26 space-delimited columns):** `unit_id`, `cycle`, `op_setting_1`, `op_setting_2`, `op_setting_3`, plus **21 sensors**:
  - Temperatures (°R): `s2` (`T24` LPC outlet), `s3` (`T30` HPC outlet), `s4` (`T50` LPT outlet), `s1` (`T2` fan inlet, constant)
  - Pressures (psia): `s7` (`P30` HPC outlet), `s11` (`Ps30` static HPC outlet), `s5` (`P2`), `s6` (`P15`), `s16` (`farB`)
  - Speeds (rpm): `s8` (`Nf` physical fan), `s9` (`Nc` physical core), `s13` (`NRf`), `s14` (`NRc`)
  - Ratios & Bleeds: `s12` (`phi` fuel/Ps30), `s15` (`BPR` bypass ratio), `s17` (`htBleed`), `s20` (`W31` HPT coolant bleed), `s21` (`W32` LPT coolant bleed)
- **Informative 14 Sensors (dropping constant `s1, s5, s6, s10, s16, s18, s19`):**
  `[s2, s3, s4, s7, s8, s9, s11, s12, s13, s14, s15, s17, s20, s21]`
- **Piecewise-Linear RUL Target:**
  Early-life cycles exhibit flat sensor baselines. True RUL is capped at $R_{\max} = 125$ cycles:
  $$\text{RUL}(t) = \min(T_{\text{fail}} - t,\ 125)$$
- **NASA Asymmetric Scoring Function (PHM08):**
  Let $h_i = \widehat{\text{RUL}}_i - \text{RUL}_i$ (positive $h_i$ = late/overestimated prediction, dangerous in clinical settings):
  $$S = \sum_{i=1}^{N} s_i, \quad s_i = \begin{cases} \exp\left(-\dfrac{h_i}{13}\right) - 1 & \text{if } h_i < 0 \text{ (early)} \\[6pt] \exp\left(\dfrac{h_i}{10}\right) - 1 & \text{if } h_i \ge 0 \text{ (late)} \end{cases}$$

### 1.2 IMS Bearing Dataset (University of Cincinnati) & CWRU Bearing Data
Used to calibrate **FFT spectral energy bands** and **time-domain vibration indicators** for **CT Scanner Gantry bearings** and **MRI Cryocooler compressors**.

- **IMS Experimental Rig:** 4 Rexnord ZA-2115 double-row roller bearings on a shaft at **2000 RPM** ($f_r = 33.33\text{ Hz}$), **6000 lbs** radial load, **$f_s = 20\text{ kHz}$** sampling rate (20,480 samples per 1-second snapshot every 10 minutes).
- **Kinematic Bearing Fault Frequencies (Rexnord ZA-2115: $N_b = 16$, $d_b = 8.4\text{ mm}$, $D_p = 71.5\text{ mm}$, $\alpha = 15.17^\circ$):**
  - $\text{BPFO} \approx 236.4\text{ Hz}$ ($7.11\times f_r$) — Outer race defect (IMS Dataset 2/3 Bearing 3)
  - $\text{BPFI} \approx 296.6\text{ Hz}$ ($8.90\times f_r$) — Inner race defect (IMS Dataset 1 Bearing 3)
  - $\text{BSF} \approx 141.6\text{ Hz}$ ($4.25\times f_r$) — Rolling element defect (IMS Dataset 1 Bearing 4)
  - $\text{FTF} \approx 13.2\text{ Hz}$ ($0.39\times f_r$) — Cage frequency
- **Extracted Vibration Features:**
  - **RMS:** $\text{RMS} = \sqrt{\frac{1}{N}\sum_{i=1}^N x_i^2}$ (tracks overall energy growth; rises sharply in late-stage spalling)
  - **Kurtosis:** $\kappa = \frac{\frac{1}{N}\sum (x_i - \mu)^4}{\sigma^4}$ (healthy $\approx 3.0$; rises $> 4.5$ on early micro-impacts)
  - **Crest Factor:** $\text{CF} = \frac{\max |x_i|}{\text{RMS}}$ (sensitive to early localized impact spikes before RMS rises)
  - **Spectral Energy Bands:** FFT power integrated across low ($< 2 f_r$), mid ($2 f_r\text{--}6 f_r$), and bearing-fault ($6 f_r\text{--}12 f_r$) harmonic bands.

### 1.3 AI4I 2020 Predictive Maintenance Dataset (UCI ML Repository #601)
Direct CSV: `https://archive.ics.uci.edu/ml/machine-learning-databases/00601/ai4i2020.csv` (10,000 rows, 14 columns).
- **Continuous Sensors:** `Air temperature [K]` ($\mu \approx 300\text{ K}, \sigma = 2$), `Process temperature [K]` ($\approx T_{\text{air}} + 10\text{ K}, \sigma = 1$), `Rotational speed [rpm]`, `Torque [Nm]` ($\mu = 40, \sigma = 10$), `Tool wear [min]`.
- **Failure Modes Mapped to Medical Subsystems:**
  - `HDF` (Heat Dissipation Failure: $\Delta T < 8.6\text{ K}$ & low speed) $\rightarrow$ **CT Tube Oil Cooler / MRI Gradient Chiller Clogging**
  - `PWF` (Power Failure: $P = \tau \cdot \omega$ outside $[3500, 9000]\text{ W}$) $\rightarrow$ **CT HV Generator / LINAC Magnetron Power Drift**
  - `OSF` (Overstrain Failure: $\text{wear} \times \tau > \text{limit}$) $\rightarrow$ **CT Gantry Bearing / Ventilator Valve Overstrain**
  - `TWF` (Tool Wear Failure: wear $> 200\text{--}240\text{ min}$) $\rightarrow$ **Consumable X-Ray Tube Filament / Bearing Fatigue**

### 1.4 FDA MAUDE Clinical Failure Mode Taxonomy
Post-market surveillance from FDA MAUDE informs our clinical fault taxonomy:
- **MRI:** Cold head / cryocooler thermal drift leading to helium boil-off & quench risk; gradient chiller flow/temp faults.
- **CT Scanner:** X-ray tube dielectric oil overheating / cooling decay; HV generator arcing (`kV`/`mA` instability); gantry bearing wear causing image motion artifacts.
- **Linear Accelerator (LINAC):** RF modulator/magnetron arcing, waveguide SF6 gas pressure drop, MLC leaf motor current drift.
- **ICU Ventilator:** Pre-use check & in-service failures from airway pressure transducer drift, inspiratory proportional flow valve solenoid current increase (sticky membrane / feather-spring fatigue), and backup battery internal resistance ($R_i$) rise causing load-collapse on AC loss.

---

## 2. Source Group B: Biomedical Equipment Physical Operating Ranges

### 2.1 1.5T / 3.0T Superconducting MRI Scanner (Siemens Magnetom / GE Signa / Philips Ingenia)
| Sensor ID | Parameter | Nominal Baseline | Watch / Warning | Critical / Action Required | Units |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `he_vessel_pressure` | Magnet Helium Vessel Pressure | `14.7 – 16.0` (0.5–1.3 psig) | `16.1 – 17.5` | `> 17.5` (Quench relief ~18–20 psia) | `psia` |
| `coldhead_stage1_temp` | Cryocooler 1st Stage (Shield) | `42.0 – 52.0` | `52.1 – 62.0` | `> 62.0` | `K` |
| `coldhead_stage2_temp` | Cryocooler 2nd Stage (4K Condenser) | `3.9 – 4.3` | `4.4 – 4.8` | `> 4.8` | `K` |
| `compressor_diff_pressure` | Helium Compressor $\Delta P$ (Supply–Return) | `180 – 210` | `160 – 179` or `> 220` | `< 155` or `> 235` | `psi` |
| `gradient_water_temp` | Gradient Coil Cooling Water Temp | `18.0 – 24.0` | `24.1 – 28.0` | `> 28.0` | `°C` |
| `chiller_vibration_rms` | Cryo/Gradient Chiller Vibration | `0.4 – 1.8` (ISO Zone A) | `1.9 – 4.5` (Zone B/C) | `> 4.5` (Zone D) | `mm/s RMS` |

### 2.2 Multi-Slice CT Scanner (64–256 Slice)
| Sensor ID | Parameter | Nominal Baseline | Watch / Warning | Critical / Action Required | Units |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tube_anode_hu_pct` | X-Ray Tube Anode Heat Units | `5 – 65` | `66 – 82` | `> 82` (Scan lockout @ 90%) | `% MHU` |
| `tube_cooling_rate` | Load-Normalized Anode Cooling Rate | `1800 – 2400` | `1200 – 1799` | `< 1200` | `kHU/min` |
| `oil_tank_temp` | Tube Housing Dielectric Oil Temp | `32.0 – 52.0` | `52.1 – 62.0` | `> 62.0` | `°C` |
| `gantry_rpm` | Gantry Rotational Speed (Active) | `120 – 200` ($\pm 0.5$) | $\Delta > 2.0$ | $\Delta > 5.0$ | `RPM` |
| `gantry_vib_rms` | Gantry Bearing Tri-Axial Vibration | `0.5 – 2.2` (ISO Zone A) | `2.3 – 4.5` (Zone B/C) | `> 4.5` (Zone D) | `mm/s RMS` |
| `hv_arc_count` | HV Generator Arcing Events (15-min) | `0` | `1 – 2` | `>= 3` | `count` |

### 2.3 Linear Accelerator (LINAC — Radiotherapy)
| Sensor ID | Parameter | Nominal Baseline | Watch / Warning | Critical / Action Required | Units |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `sf6_waveguide_pressure` | Waveguide SF6 Dielectric Gas Pressure | `30.0 – 34.0` | `27.0 – 29.9` | `< 27.0` | `psig` |
| `magnetron_current` | RF Magnetron / Klystron Pulse Current | `95.0 – 105.0` | `105.1 – 112.0` | `> 112.0` | `A` |
| `target_cooling_temp` | Bending Magnet / Target Water Temp | `20.0 – 26.0` | `26.1 – 30.0` | `> 30.0` | `°C` |
| `mlc_motor_current` | Multi-Leaf Collimator Drive Current | `180 – 240` | `241 – 290` | `> 290` | `mA` |

### 2.4 ICU Mechanical Ventilator
| Sensor ID | Parameter | Nominal Baseline | Watch / Warning | Critical / Action Required | Units |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `airway_pressure_offset` | Pressure Transducer Zero-Drift | `-0.3 – +0.3` | `0.4 – 0.8` (abs) | `> 0.8` (abs) | `cmH2O` |
| `insp_valve_current` | Inspiratory Proportional Valve Current | `140 – 210` | `211 – 265` | `> 265` | `mA` |
| `chassis_temp` | Internal Pneumatic Chassis Temp | `26.0 – 36.0` | `36.1 – 42.0` | `> 42.0` | `°C` |
| `battery_internal_res` | Backup Battery Internal Resistance ($R_i$) | `12 – 25` | `26 – 42` | `> 42` | `mΩ` |

---

## 3. Physics-Informed Degradation & False-Alarm Suppression Equations

### 3.1 Wiener Process + Exponential Drift (MRI Cold Head & Bearing Wear)
Health degradation state $X(t)$ evolves as a Brownian motion with exponential drift:
$$X(t) = X_0 + \mu t + \sigma B(t) + \alpha \left(e^{\beta t} - 1\right)$$
where $\mu$ is linear wear rate, $\sigma B(t)$ is stochastic sensor noise ($\Delta B \sim \mathcal{N}(0, \Delta t)$), and $\alpha(e^{\beta t} - 1)$ captures accelerating late-stage degradation (e.g., 2nd-stage cold head warming driving helium pressure up).

### 3.2 Thermal Fatigue & Cooling Decay (CT X-Ray Tube)
Tube temperature $T(t)$ follows first-order Newton cooling + Joule heating proportional to active scan power $P(t) = \text{kVp} \cdot \text{mA}$:
$$\frac{dT}{dt} = \frac{\eta P(t)}{C_{\text{th}}} - k_{\text{cool}}(t)\left(T(t) - T_{\text{amb}}\right)$$
Under oil-cooler clogging, $k_{\text{cool}}(t) = k_0 \cdot e^{-\lambda_{\text{clog}} t}$ decays over time.

### 3.3 Load-Normalized Feature Engineering (False-Alarm Suppression)
To prevent high daytime clinical throughput (08:00–16:00) from triggering false thermal alarms:
$$\tilde{T}_{\text{norm}}(t) = \frac{T(t) - T_{\text{amb}}}{\max\left(\text{EMA}_{30\text{m}}(P(t)),\ P_{\min}\right)}$$
and residual cooling efficiency:
$$\eta_{\text{cool}}(t) = \frac{\text{Observed } (-dT/dt)_{\text{idle}}}{\text{Expected } k_0 (T(t) - T_{\text{amb}})}$$
An alert is **only** escalated by the **Multi-Signal Confirmation Gate** when $\ge 2$ physically correlated signals exceed $z > 2.5\sigma$ over a sustained rolling window (e.g., 5 consecutive windows), eliminating transient single-sensor spikes.
