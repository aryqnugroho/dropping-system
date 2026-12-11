"""Model referensi independen 3-DOF RK4 untuk lintasan jatuh paket dengan drag kuadratik.

Digunakan untuk:
1. Validasi silang perhitungan titik lepas skrip Lua (`lua/drop_calc.lua`).
2. Referensi fisika untuk unit test (`pytest`) dan visualisasi 3D.

Konvensi frame:
- Kecepatan & posisi lokal memakai NED (North, East, Down) dalam satuan meter & m/s.
- `wind_ned` adalah vektor kecepatan massa udara (air-mass velocity) dalam NED (m/s),
  konsisten dengan `ahrs:wind_estimate()` di ArduPilot (`v_rel = v_ground - wind_ned`).
  Catatan: `SIM_WIND_DIR` dan `MAVLink WIND.direction` menyatakan arah *ASAL* angin,
  sehingga gunakan `wind_from_met(speed, from_dir_deg)` untuk konversinya.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import List, Optional, Tuple

G_ACCEL = 9.80665
R_AIR = 287.058
RHO_STD = 1.225
# ArduPilot AP_Common/Location.cpp: LOCATION_SCALING_FACTOR = 0.011131884502145034
LOCATION_SCALING_FACTOR = 0.011131884502145034


@dataclass(frozen=True)
class PayloadParams:
    """Parameter fisik paket balok/kubus (default KRTI LELA: 14.5 x 7.0 x 6.5 cm, 500 g)."""

    mass_kg: float = 0.500
    length_m: float = 0.145
    width_m: float = 0.070
    height_m: float = 0.065
    shape: str = "box"
    cd: float = 1.05
    servo_delay_s: float = 0.15
    cd_area_override_m2: Optional[float] = None

    @property
    def area_mean_m2(self) -> float:
        """Luas proyeksi rata-rata (teorema Cauchy S_total / 4 untuk balok cembung)."""
        if self.shape == "box":
            return 0.5 * (
                self.length_m * self.width_m
                + self.length_m * self.height_m
                + self.width_m * self.height_m
            )
        if self.shape == "sphere":
            radius = 0.5 * self.width_m
            return math.pi * radius * radius
        raise ValueError(f"Bentuk payload tidak didukung: {self.shape!r}")

    @property
    def cd_area_m2(self) -> float:
        """Luas drag efektif Cd * A (m^2)."""
        if self.cd_area_override_m2 is not None:
            return float(self.cd_area_override_m2)
        return self.cd * self.area_mean_m2


@dataclass(frozen=True)
class TrajectoryPoint:
    t: float
    pn: float
    pe: float
    pd: float
    vn: float
    ve: float
    vd: float


@dataclass(frozen=True)
class DropResult:
    t_fall_s: float
    impact_n_m: float
    impact_e_m: float
    v_impact_ned: Tuple[float, float, float]
    trajectory: Tuple[TrajectoryPoint, ...]


@dataclass(frozen=True)
class ReleaseSolution:
    """Offset horizontal titik jatuh dari posisi pesawat saat trigger (termasuk delay servo)."""

    offset_n_m: float
    offset_e_m: float
    servo_travel_n_m: float
    servo_travel_e_m: float
    drop: DropResult


def air_density_kg_m3(
    pressure_pa: Optional[float],
    temp_c: Optional[float],
    fallback_rho: float = RHO_STD,
) -> float:
    """Hitung densitas udara ideal-gas dari tekanan barometrik (Pa) dan suhu (C)."""
    if pressure_pa is None or temp_c is None:
        return fallback_rho
    if not (50000.0 <= pressure_pa <= 120000.0 and -50.0 <= temp_c <= 70.0):
        return fallback_rho
    temp_k = temp_c + 273.15
    return pressure_pa / (R_AIR * temp_k)


def wind_from_met(
    speed_ms: float, from_dir_deg: float, down_ms: float = 0.0
) -> Tuple[float, float, float]:
    """Konversi angin meteorologis (arah ASAL angin, true deg) -> vektor massa udara NED."""
    rad = math.radians(from_dir_deg)
    return (-speed_ms * math.cos(rad), -speed_ms * math.sin(rad), down_ms)


def _accel_ned(
    vn: float,
    ve: float,
    vd: float,
    wn: float,
    we: float,
    wd: float,
    k_drag: float,
) -> Tuple[float, float, float]:
    rn = vn - wn
    re = ve - we
    rd = vd - wd
    rmag = math.sqrt(rn * rn + re * re + rd * rd)
    return (
        -k_drag * rmag * rn,
        -k_drag * rmag * re,
        G_ACCEL - k_drag * rmag * rd,
    )


def simulate_drop(
    v0_ned: Tuple[float, float, float],
    wind_ned: Tuple[float, float, float],
    height_m: float,
    payload: PayloadParams = PayloadParams(),
    rho: float = RHO_STD,
    dt: float = 0.02,
    max_fall_s: float = 30.0,
    record_trajectory: bool = False,
) -> DropResult:
    """Integrasi RK4 gerak jatuh paket 3-DOF dari tinggi `height_m` di atas bidang target."""
    if height_m <= 0.0:
        raise ValueError(f"height_m harus > 0, diterima {height_m}")
    if payload.mass_kg <= 0.0:
        raise ValueError(f"mass_kg harus > 0, diterima {payload.mass_kg}")
    if dt <= 0.0:
        raise ValueError(f"dt harus > 0, diterima {dt}")

    pn, pe, pd = 0.0, 0.0, 0.0
    vn, ve, vd = float(v0_ned[0]), float(v0_ned[1]), float(v0_ned[2])
    wn, we, wd = float(wind_ned[0]), float(wind_ned[1]), float(wind_ned[2])
    k_drag = 0.5 * rho * payload.cd_area_m2 / payload.mass_kg

    traj: List[TrajectoryPoint] = []
    if record_trajectory:
        traj.append(TrajectoryPoint(0.0, pn, pe, pd, vn, ve, vd))

    t = 0.0
    steps = int(math.ceil(max_fall_s / dt))
    for _ in range(steps):
        pn_prev, pe_prev, pd_prev = pn, pe, pd
        vn_prev, ve_prev, vd_prev = vn, ve, vd
        t_prev = t

        an1, ae1, ad1 = _accel_ned(vn, ve, vd, wn, we, wd, k_drag)
        k1_pn, k1_pe, k1_pd = vn, ve, vd
        k1_vn, k1_ve, k1_vd = an1, ae1, ad1

        vn2 = vn + 0.5 * dt * k1_vn
        ve2 = ve + 0.5 * dt * k1_ve
        vd2 = vd + 0.5 * dt * k1_vd
        an2, ae2, ad2 = _accel_ned(vn2, ve2, vd2, wn, we, wd, k_drag)
        k2_pn, k2_pe, k2_pd = vn2, ve2, vd2
        k2_vn, k2_ve, k2_vd = an2, ae2, ad2

        vn3 = vn + 0.5 * dt * k2_vn
        ve3 = ve + 0.5 * dt * k2_ve
        vd3 = vd + 0.5 * dt * k2_vd
        an3, ae3, ad3 = _accel_ned(vn3, ve3, vd3, wn, we, wd, k_drag)
        k3_pn, k3_pe, k3_pd = vn3, ve3, vd3
        k3_vn, k3_ve, k3_vd = an3, ae3, ad3

        vn4 = vn + dt * k3_vn
        ve4 = ve + dt * k3_ve
        vd4 = vd + dt * k3_vd
        an4, ae4, ad4 = _accel_ned(vn4, ve4, vd4, wn, we, wd, k_drag)
        k4_pn, k4_pe, k4_pd = vn4, ve4, vd4
        k4_vn, k4_ve, k4_vd = an4, ae4, ad4

        pn += (dt / 6.0) * (k1_pn + 2.0 * k2_pn + 2.0 * k3_pn + k4_pn)
        pe += (dt / 6.0) * (k1_pe + 2.0 * k2_pe + 2.0 * k3_pe + k4_pe)
        pd += (dt / 6.0) * (k1_pd + 2.0 * k2_pd + 2.0 * k3_pd + k4_pd)
        vn += (dt / 6.0) * (k1_vn + 2.0 * k2_vn + 2.0 * k3_vn + k4_vn)
        ve += (dt / 6.0) * (k1_ve + 2.0 * k2_ve + 2.0 * k3_ve + k4_ve)
        vd += (dt / 6.0) * (k1_vd + 2.0 * k2_vd + 2.0 * k3_vd + k4_vd)
        t += dt

        if pd >= height_m:
            dpd = pd - pd_prev
            frac = (height_m - pd_prev) / dpd if dpd > 1e-9 else 1.0
            frac = max(0.0, min(1.0, frac))
            t_hit = t_prev + frac * dt
            n_hit = pn_prev + frac * (pn - pn_prev)
            e_hit = pe_prev + frac * (pe - pe_prev)
            vn_hit = vn_prev + frac * (vn - vn_prev)
            ve_hit = ve_prev + frac * (ve - ve_prev)
            vd_hit = vd_prev + frac * (vd - vd_prev)
            if record_trajectory:
                traj.append(
                    TrajectoryPoint(t_hit, n_hit, e_hit, height_m, vn_hit, ve_hit, vd_hit)
                )
            return DropResult(
                t_fall_s=t_hit,
                impact_n_m=n_hit,
                impact_e_m=e_hit,
                v_impact_ned=(vn_hit, ve_hit, vd_hit),
                trajectory=tuple(traj),
            )

        if record_trajectory:
            traj.append(TrajectoryPoint(t, pn, pe, pd, vn, ve, vd))

    raise RuntimeError(f"Paket tidak mencapai tanah dalam {max_fall_s}s (pd={pd:.2f}m)")


def compute_release_offset(
    v0_ned: Tuple[float, float, float],
    wind_ned: Tuple[float, float, float],
    height_m: float,
    payload: PayloadParams = PayloadParams(),
    rho: float = RHO_STD,
    dt: float = 0.02,
) -> ReleaseSolution:
    """Hitung offset jatuh total sejak perintah trigger (kompensasi servo_delay + balistik)."""
    drop = simulate_drop(v0_ned, wind_ned, height_m, payload=payload, rho=rho, dt=dt)
    travel_n = v0_ned[0] * payload.servo_delay_s
    travel_e = v0_ned[1] * payload.servo_delay_s
    return ReleaseSolution(
        offset_n_m=travel_n + drop.impact_n_m,
        offset_e_m=travel_e + drop.impact_e_m,
        servo_travel_n_m=travel_n,
        servo_travel_e_m=travel_e,
        drop=drop,
    )


def longitude_scale_e7(lat_e7: int) -> float:
    """Faktor skala cos(lat) identik dengan AP_Common/Location::longitude_scale."""
    scale = math.cos(math.radians(lat_e7 * 1.0e-7))
    return max(0.01, scale)


def distance_ne_e7(lat1_e7: int, lon1_e7: int, lat2_e7: int, lon2_e7: int) -> Tuple[float, float]:
    """Vektor (North, East) meter dari titik 1 ke titik 2 memakai int32 degE7."""
    d_lat = float(lat2_e7 - lat1_e7)
    d_lon = float(lon2_e7 - lon1_e7)
    avg_lat_e7 = (lat1_e7 + lat2_e7) // 2
    n_m = d_lat * LOCATION_SCALING_FACTOR
    e_m = d_lon * LOCATION_SCALING_FACTOR * longitude_scale_e7(avg_lat_e7)
    return (n_m, e_m)


def offset_location_e7(
    lat_e7: int, lon_e7: int, ofs_north_m: float, ofs_east_m: float
) -> Tuple[int, int]:
    """Geser koordinat int32 degE7 sejauh (ofs_north_m, ofs_east_m) meter."""
    d_lat_e7 = int(round(ofs_north_m / LOCATION_SCALING_FACTOR))
    new_lat_e7 = lat_e7 + d_lat_e7
    scale = longitude_scale_e7((lat_e7 + new_lat_e7) // 2)
    d_lon_e7 = int(round(ofs_east_m / (LOCATION_SCALING_FACTOR * scale)))
    return (new_lat_e7, lon_e7 + d_lon_e7)
