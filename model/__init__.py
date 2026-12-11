"""Package model untuk simulasi fisika dropping payload UAV fixed-wing KRTI LELA."""

from .ref_model import (
    G_ACCEL,
    LOCATION_SCALING_FACTOR,
    RHO_STD,
    R_AIR,
    DropResult,
    PayloadParams,
    ReleaseSolution,
    TrajectoryPoint,
    air_density_kg_m3,
    compute_release_offset,
    distance_ne_e7,
    longitude_scale_e7,
    offset_location_e7,
    simulate_drop,
    wind_from_met,
)

__all__ = [
    "G_ACCEL",
    "LOCATION_SCALING_FACTOR",
    "RHO_STD",
    "R_AIR",
    "DropResult",
    "PayloadParams",
    "ReleaseSolution",
    "TrajectoryPoint",
    "air_density_kg_m3",
    "compute_release_offset",
    "distance_ne_e7",
    "longitude_scale_e7",
    "offset_location_e7",
    "simulate_drop",
    "wind_from_met",
]
