"""Unit test model referensi fisika dropping paket KRTI LELA (pytest)."""

from __future__ import annotations

import math
from pathlib import Path
import sys

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from model.ref_model import (  # noqa: E402
    G_ACCEL,
    PayloadParams,
    air_density_kg_m3,
    compute_release_offset,
    distance_ne_e7,
    offset_location_e7,
    simulate_drop,
    wind_from_met,
)


def test_user_payload_geometry_and_cd_area() -> None:
    """Verifikasi dimensi balok 14.5 x 7.0 x 6.5 cm, bobot 500 g, dan Cauchy Cd*A."""
    p = PayloadParams()
    assert p.shape == "box"
    assert p.mass_kg == pytest.approx(0.500)
    assert p.length_m == pytest.approx(0.145)
    assert p.width_m == pytest.approx(0.070)
    assert p.height_m == pytest.approx(0.065)
    expected_area = 0.5 * (0.145 * 0.070 + 0.145 * 0.065 + 0.070 * 0.065)
    assert p.area_mean_m2 == pytest.approx(expected_area, rel=1e-9)
    assert p.cd_area_m2 == pytest.approx(1.05 * expected_area, rel=1e-9)


def test_zero_wind_drag_and_rk4_convergence() -> None:
    """Tanpa angin: drag memperpendek jarak lempar & memperlama waktu jatuh vs vakum."""
    p = PayloadParams(servo_delay_s=0.0)
    h = 60.0
    v0 = (0.0, 20.0, 0.0)  # terbang lurus Timur 20 m/s
    res = simulate_drop(v0, (0.0, 0.0, 0.0), h, payload=p, dt=0.02, record_trajectory=True)
    res_fine = simulate_drop(v0, (0.0, 0.0, 0.0), h, payload=p, dt=0.001)

    t_vac = math.sqrt(2.0 * h / G_ACCEL)
    e_vac = 20.0 * t_vac

    assert res.t_fall_s > t_vac
    assert 0.0 < res.impact_e_m < e_vac
    assert abs(res.impact_n_m) < 1e-9
    # Konvergensi RK4 dt=0.02s vs dt=0.001s harus sangat rapat (< 5 mm)
    assert abs(res.impact_e_m - res_fine.impact_e_m) < 0.005
    assert abs(res.t_fall_s - res_fine.t_fall_s) < 0.002
    assert res.trajectory[0].pd == 0.0
    assert res.trajectory[-1].pd == pytest.approx(h)


def test_tailwind_and_headwind_symmetry() -> None:
    """Angin searah memperpanjang jangkauan jatuh; angin melawan memperpendeknya."""
    p = PayloadParams()
    h = 60.0
    # Terbang Timur pada airspeed 20 m/s
    sol_zero = compute_release_offset((0.0, 20.0, 0.0), (0.0, 0.0, 0.0), h, payload=p)
    # Tailwind: angin DARI Barat (270 deg) 5 m/s -> airspeed 20 m/s => groundspeed 25 m/s
    w_tail = wind_from_met(5.0, 270.0)
    sol_tail = compute_release_offset((0.0, 25.0, 0.0), w_tail, h, payload=p)
    # Headwind: angin DARI Timur (90 deg) 5 m/s -> airspeed 20 m/s => groundspeed 15 m/s
    w_head = wind_from_met(5.0, 90.0)
    sol_head = compute_release_offset((0.0, 15.0, 0.0), w_head, h, payload=p)

    assert w_tail[1] == pytest.approx(5.0, abs=1e-9)
    assert w_head[1] == pytest.approx(-5.0, abs=1e-9)
    assert sol_head.offset_e_m < sol_zero.offset_e_m < sol_tail.offset_e_m
    assert sol_head.offset_n_m == pytest.approx(0.0, abs=1e-9)
    assert sol_tail.offset_n_m == pytest.approx(0.0, abs=1e-9)


def test_crosswind_drift_and_zero_miss_at_release_point() -> None:
    """Angin menyamping membelokkan paket; lepas dari titik optimal memberi miss ~ 0."""
    p = PayloadParams(servo_delay_s=0.15)
    h = 60.0
    v0 = (0.0, 20.0, 0.0)  # groundspeed Timur 20 m/s
    w_cross = wind_from_met(6.0, 0.0)  # angin dari Utara -> mendorong ke Selatan (N < 0)

    sol = compute_release_offset(v0, w_cross, h, payload=p)
    assert sol.offset_n_m < -1.0  # terbawa cukup jauh ke Selatan

    # Simulasi ulang mulai dari posisi trigger (-offset_n, -offset_e)
    trig_n = -sol.offset_n_m
    trig_e = -sol.offset_e_m
    rel_n = trig_n + v0[0] * p.servo_delay_s
    rel_e = trig_e + v0[1] * p.servo_delay_s
    drop = simulate_drop(v0, w_cross, h, payload=p)
    hit_n = rel_n + drop.impact_n_m
    hit_e = rel_e + drop.impact_e_m
    miss = math.hypot(hit_n, hit_e)
    assert miss < 1e-6


@pytest.mark.parametrize("height_m", [30.0, 60.0, 90.0, 120.0])
def test_altitude_scaling(height_m: float) -> None:
    """Semakin tinggi lepas, waktu jatuh dan jangkauan maju bertambah monoton."""
    p = PayloadParams()
    res_low = simulate_drop((0.0, 20.0, 0.0), (0.0, 0.0, 0.0), height_m * 0.5, payload=p)
    res_hi = simulate_drop((0.0, 20.0, 0.0), (0.0, 0.0, 0.0), height_m, payload=p)
    assert res_hi.t_fall_s > res_low.t_fall_s
    assert res_hi.impact_e_m > res_low.impact_e_m


def test_servo_delay_compensation() -> None:
    """Kompensasi delay servo menggeser release offset tepat sebesar v0 * delay."""
    p0 = PayloadParams(servo_delay_s=0.0)
    p1 = PayloadParams(servo_delay_s=0.20)
    v0 = (3.0, 21.0, -0.5)
    w = (1.0, -2.0, 0.0)
    s0 = compute_release_offset(v0, w, 60.0, payload=p0)
    s1 = compute_release_offset(v0, w, 60.0, payload=p1)
    assert s1.offset_n_m - s0.offset_n_m == pytest.approx(3.0 * 0.20, abs=1e-9)
    assert s1.offset_e_m - s0.offset_e_m == pytest.approx(21.0 * 0.20, abs=1e-9)


def test_air_density_and_int32_degE7_roundtrip() -> None:
    """Validasi densitas barometrik dan presisi koordinat integer 1e7."""
    rho_isa = air_density_kg_m3(101325.0, 15.0)
    assert rho_isa == pytest.approx(1.225, abs=0.001)
    assert air_density_kg_m3(None, 25.0) == pytest.approx(1.225)
    assert air_density_kg_m3(1000.0, 25.0) == pytest.approx(1.225)

    tgt_lat_e7 = -79770000
    tgt_lon_e7 = 1105685000
    rel_lat_e7, rel_lon_e7 = offset_location_e7(tgt_lat_e7, tgt_lon_e7, -14.25, -72.80)
    dn, de = distance_ne_e7(tgt_lat_e7, tgt_lon_e7, rel_lat_e7, rel_lon_e7)
    assert abs(dn - (-14.25)) < 0.02
    assert abs(de - (-72.80)) < 0.02
