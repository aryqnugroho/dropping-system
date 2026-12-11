"""Utilitas inspeksi STL dan konversi CAD STEP (.stp/.step) -> .stl / .glb untuk aset viewer 3D.

Contoh penggunaan:
1. Inspeksi orientasi & dimensi mesh STL (tidak memerlukan library CAD tambahan):
   python assets/convert_step.py --inspect assets/LELA.stl

2. Konversi STEP ke STL / GLB (memerlukan cadquery/OCP atau FreeCADCmd terpasang):
   python assets/convert_step.py --input assets/LELA.stp --output assets/LELA_from_stp.stl
   python assets/convert_step.py --input assets/LELA.stp --output assets/LELA.glb --tolerance 0.5
"""

from __future__ import annotations

import argparse
from pathlib import Path
import shutil
import struct
import subprocess
import sys
from typing import List, Tuple


def inspect_stl(stl_path: Path) -> dict:
    """Membaca file STL biner atau ASCII lalu mengembalikan ringkasan dimensi (unit mesh)."""
    data = stl_path.read_bytes()
    is_ascii = data[:5].lower() == b"solid" and b"facet" in data[:300].lower()

    xs: List[float] = []
    ys: List[float] = []
    zs: List[float] = []
    tri_count = 0

    if not is_ascii and len(data) >= 84:
        tri_count = struct.unpack("<I", data[80:84])[0]
        expected_size = 84 + tri_count * 50
        if len(data) >= expected_size:
            for i in range(tri_count):
                base = 84 + i * 50 + 12
                for j in range(3):
                    vx, vy, vz = struct.unpack("<3f", data[base + j * 12 : base + (j + 1) * 12])
                    xs.append(vx)
                    ys.append(vy)
                    zs.append(vz)
    else:
        for line in data.decode("utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s.startswith("vertex "):
                parts = s.split()
                if len(parts) == 4:
                    xs.append(float(parts[1]))
                    ys.append(float(parts[2]))
                    zs.append(float(parts[3]))
        tri_count = len(xs) // 3

    if not xs:
        raise ValueError(f"Tidak ada vertex terbaca di {stl_path}")

    bbox = {
        "x_min": min(xs),
        "x_max": max(xs),
        "x_span": max(xs) - min(xs),
        "y_min": min(ys),
        "y_max": max(ys),
        "y_span": max(ys) - min(ys),
        "z_min": min(zs),
        "z_max": max(zs),
        "z_span": max(zs) - min(zs),
    }
    return {
        "file": str(stl_path),
        "format": "ASCII STL" if is_ascii else "Binary STL",
        "triangles": tri_count,
        "bbox": bbox,
    }


def convert_with_cadquery(
    step_path: Path, output_path: Path, tolerance: float = 0.5, angular_tol: float = 0.2
) -> bool:
    """Konversi memakai CadQuery / OCP (OpenCascade) jika tersedia."""
    try:
        import cadquery as cq  # type: ignore
    except ImportError:
        return False

    shape = cq.importers.importStep(str(step_path))
    ext = output_path.suffix.lower()
    if ext == ".stl":
        cq.exporters.export(
            shape,
            str(output_path),
            exportType="STL",
            tolerance=tolerance,
            angularTolerance=angular_tol,
        )
        return True
    if ext in (".gltf", ".glb"):
        cq.exporters.export(
            shape,
            str(output_path),
            exportType="GLTF",
            tolerance=tolerance,
            angularTolerance=angular_tol,
        )
        return True
    raise ValueError(f"Format output tidak didukung untuk CadQuery: {ext}")


def convert_with_freecad(step_path: Path, output_path: Path, tolerance: float = 0.5) -> bool:
    """Konversi memakai FreeCADCmd headless jika terpasang di PATH atau Program Files."""
    freecad_cmd = shutil.which("FreeCADCmd") or shutil.which("freecadcmd")
    if freecad_cmd is None:
        for candidate in Path("C:/Program Files").glob("FreeCAD*/bin/FreeCADCmd.exe"):
            freecad_cmd = str(candidate)
            break
    if freecad_cmd is None:
        return False

    ext = output_path.suffix.lower()
    if ext != ".stl":
        raise ValueError("Konversi FreeCADCmd CLI saat ini mendukung output .stl")

    script = (
        "import Part, MeshPart\n"
        f"shape = Part.read(r'{step_path}')\n"
        f"mesh = MeshPart.meshFromShape(Shape=shape, LinearDeflection={tolerance}, AngularDeflection=0.2, Relative=False)\n"
        f"mesh.write(r'{output_path}')\n"
    )
    tmp_py = output_path.parent / "_freecad_convert_tmp.py"
    tmp_py.write_text(script, encoding="utf-8")
    try:
        res = subprocess.run([freecad_cmd, str(tmp_py)], check=False, capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"FreeCADCmd gagal: {res.stderr}\n{res.stdout}")
        return output_path.exists()
    finally:
        if tmp_py.exists():
            tmp_py.unlink()


def main() -> int:
    parser = argparse.ArgumentParser(description="Inspeksi STL & konversi STEP (.stp) ke .stl/.glb")
    parser.add_argument("--inspect", type=Path, help="Inspeksi dimensi dan orientasi file STL")
    parser.add_argument("--input", type=Path, help="Path file input .stp / .step")
    parser.add_argument("--output", type=Path, help="Path file output .stl atau .glb")
    parser.add_argument(
        "--tolerance",
        type=float,
        default=0.5,
        help="Toleransi defleksi linear tessellation dalam satuan file CAD (default: 0.5 mm)",
    )
    args = parser.parse_args()

    if args.inspect:
        info = inspect_stl(args.inspect)
        b = info["bbox"]
        print(f"File     : {info['file']} ({info['format']})")
        print(f"Segitiga : {info['triangles']}")
        print(f"X range  : [{b['x_min']:.2f}, {b['x_max']:.2f}] (span {b['x_span']:.2f})")
        print(f"Y range  : [{b['y_min']:.2f}, {b['y_max']:.2f}] (span {b['y_span']:.2f})")
        print(f"Z range  : [{b['z_min']:.2f}, {b['z_max']:.2f}] (span {b['z_span']:.2f})")
        return 0

    if not args.input or not args.output:
        parser.print_help()
        return 1

    if not args.input.exists():
        print(f"[ERROR] File input tidak ditemukan: {args.input}", file=sys.stderr)
        return 1

    args.output.parent.mkdir(parents=True, exist_ok=True)
    if convert_with_cadquery(args.input, args.output, tolerance=args.tolerance):
        print(f"[OK] Konversi via CadQuery/OCP selesai: {args.output}")
        return 0
    if convert_with_freecad(args.input, args.output, tolerance=args.tolerance):
        print(f"[OK] Konversi via FreeCADCmd selesai: {args.output}")
        return 0

    print(
        "[INFO] CadQuery/OCP maupun FreeCADCmd tidak ditemukan di mesin ini.\n"
        "Untuk mengaktifkan konversi .stp -> .stl/.glb, pasang salah satu:\n"
        "  1. Python CadQuery (OpenCascade): pip install cadquery\n"
        "  2. FreeCAD (headless FreeCADCmd): https://www.freecad.org/\n"
        "Catatan: Aset STL siap pakai sudah tersedia di assets/LELA.stl.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
