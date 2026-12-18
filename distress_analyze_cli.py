#!/usr/bin/env python3
"""
CLI for Express: analyze LAS distress (roughness) and optionally emit distress
clusters (centers + point samples) for overlay on the ORIGINAL Potree model.

Does NOT recolor the whole bridge — that is intentional.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import numpy as np
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

# Cap in-memory points for KDTree roughness (multi‑GB LAS → sample only)
MAX_SAMPLE_POINTS = 120_000
MAX_CLUSTERS = 20
MAX_POINTS_PER_CLUSTER_SAMPLE = 2000
# Keep only stronger anomalies (fewer false boxes on healthy concrete)
DEFAULT_PERCENTILE = 90
MIN_RESIDUAL_M = 0.010  # absolute floor — ignore tiny scanner noise
MIN_CLUSTER_POINTS = 8
MAX_CLUSTER_EXTENT_M = 6.0
MIN_SEVERITY_RATIO = 1.10  # mean residual vs threshold

# Exact Superstructure OT distress dropdown labels (ObservationTable.jsx)
# LiDAR can only propose these — Gemini must also pick from this list only.
OT_SUPERSTRUCTURE_DISTRESS_TYPES = [
    "Honeycombing",
    "Delamination",
    "Spalling",
    "Scaling",
    "Corrosion",
    "Efflorescence",
    "Leaching",
    "Seepage Marks",
    "Cracking",
    "Settlement",
    "Scour",
    "Tilting",
    "Rusting in Exposed Steel",
    "Strains",
    "Movements",
    "Vegetation Growth",
    "Hollow Section",
    "Steel Exposed",
    "Other Damages",
    "Abnormal",
    "Transverse Crack",
    "Longitudinal Crack",
    "Hairline Crack",
    "Diagonal Crack",
    "Exposed Reinforcement",
    "Rusting",
    "Bar Diameter Reduction",
    "Wear of Deck Surface",
    "Surface Stains",
    "Rust Stains",
    "Damage Due to Moving Vehicle",
    "Accumulation of Silt and Debris",
    "Buckling",
    "Kinking",
    "Warping",
    "Waviness",
    "Apparent Fracture",
    "Excessive Wear",
    "Excessive Loss of Camber",
    "Excessive Deflections/Deformations",
    "Cracks Around Anchorage Zone",
    "Drainage of Spandrel Fillings Damaged",
]
# Alias used by report / Express
POTREE_DISTRESS_TYPES = OT_SUPERSTRUCTURE_DISTRESS_TYPES


def mask_deck_surface(points: np.ndarray) -> np.ndarray:
    """
    Keep carriageway / deck slab points; drop ground and parapet tops.
    Geometric only (no class labels required).
    """
    from scipy.spatial import cKDTree

    n = len(points)
    if n < 50:
        return np.ones(n, dtype=bool)

    z = points[:, 2]
    z_lo, z_hi = np.percentile(z, [5, 98])
    inlier = (z >= z_lo) & (z <= z_hi)
    z_in = z[inlier]
    if len(z_in) < 50:
        return np.ones(n, dtype=bool)

    # Deck = densest band in the upper half of the structure
    z50 = float(np.percentile(z_in, 50))
    upper = z_in[z_in >= z50]
    if len(upper) < 30:
        upper = z_in
    hist, edges = np.histogram(upper, bins=min(48, max(12, len(upper) // 80)))
    peak = int(np.argmax(hist))
    deck_z = float(0.5 * (edges[peak] + edges[peak + 1]))
    slab = max(0.12, min(0.55, float(np.percentile(upper, 90) - np.percentile(upper, 10)) * 0.35))
    deck = (z >= deck_z - slab) & (z <= deck_z + slab * 1.15)

    # Drop clear ground far below deck
    ground_cut = deck_z - max(0.8, slab * 3)
    deck &= z >= ground_cut

    # Drop parapet / rail: locally tall vertical span, point near local top
    xy = points[:, :2]
    tree = cKDTree(xy)
    idxs = np.where(deck)[0]
    step = 1 if len(idxs) <= 40_000 else 2
    for i in idxs[::step]:
        _d, nbr = tree.query(xy[i], k=min(24, n))
        nbr = np.atleast_1d(nbr)
        local_z = z[nbr]
        if float(np.ptp(local_z)) < 0.45:
            continue
        if z[i] > float(np.median(local_z)) + 0.18:
            deck[i] = False

    # If mask too aggressive, fall back to upper band
    kept = int(np.sum(deck))
    if kept < max(200, n // 20):
        deck = (z >= deck_z - slab * 1.5) & (z <= deck_z + slab * 1.5)
    return deck


def cluster_heightmap_png_b64(points_xyz: np.ndarray, size: int = 64) -> str:
    """Top-down height heatmap PNG (base64) for Gemini vision confirm."""
    import base64
    import struct
    import zlib

    if points_xyz is None or len(points_xyz) < 3:
        return ""
    x = points_xyz[:, 0]
    y = points_xyz[:, 1]
    z = points_xyz[:, 2]
    xmin, xmax = float(np.min(x)), float(np.max(x))
    ymin, ymax = float(np.min(y)), float(np.max(y))
    dx = max(xmax - xmin, 1e-3)
    dy = max(ymax - ymin, 1e-3)
    grid = np.full((size, size), np.nan, dtype=np.float64)
    counts = np.zeros((size, size), dtype=np.int32)
    ix = np.clip(((x - xmin) / dx * (size - 1)).astype(np.int32), 0, size - 1)
    iy = np.clip(((y - ymin) / dy * (size - 1)).astype(np.int32), 0, size - 1)
    for i in range(len(points_xyz)):
        r, c = iy[i], ix[i]
        if np.isnan(grid[r, c]):
            grid[r, c] = z[i]
            counts[r, c] = 1
        else:
            grid[r, c] += z[i]
            counts[r, c] += 1
    valid = counts > 0
    grid[valid] /= counts[valid]
    if not np.any(valid):
        return ""
    zmin, zmax = float(np.nanmin(grid)), float(np.nanmax(grid))
    span = max(zmax - zmin, 1e-4)
    # RGB heatmap: low=blue-ish, high=red (distress height)
    rgb = np.zeros((size, size, 3), dtype=np.uint8)
    norm = np.zeros((size, size), dtype=np.float64)
    norm[valid] = (grid[valid] - zmin) / span
    rgb[..., 0] = np.where(valid, (norm * 255).astype(np.uint8), 20)
    rgb[..., 1] = np.where(valid, ((1 - np.abs(norm - 0.5) * 2) * 180).astype(np.uint8), 20)
    rgb[..., 2] = np.where(valid, ((1 - norm) * 255).astype(np.uint8), 20)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + rgb[r].tobytes() for r in range(size))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 6))
        + chunk(b"IEND", b"")
    )
    return base64.b64encode(png).decode("ascii")


def classify_distress_type(
    size_x: float,
    size_y: float,
    size_z: float,
    mean_r: float,
    threshold: float,
    *,
    size_x_axis: float | None = None,
) -> str:
    """
    Map geometry → Superstructure OT dropdown label (exact string).
    LAS has no photo labels — shape + residual only.
    """
    length = max(size_x, size_y)
    width = min(size_x, size_y)
    height = max(size_z, 0.0)
    aspect = length / max(width, 1e-6)
    area = length * width
    # Prefer X as bridge long axis when available
    long_is_x = True if size_x_axis is None else abs(size_x) >= abs(size_y)

    # Linear cracks
    if aspect >= 5.0 and height <= max(0.12, 0.25 * width) and width <= 0.55:
        if height <= 0.04 and width <= 0.2:
            return "Hairline Crack"
        if aspect >= 8.0:
            return "Longitudinal Crack" if long_is_x else "Transverse Crack"
        return "Diagonal Crack" if 2.5 <= aspect < 8 and height <= 0.15 else "Cracking"
    if aspect >= 3.0 and width <= 0.5 and height <= 0.2:
        return "Cracking"

    # Local material loss / surface
    if height >= 0.2 and length <= 2.2 and width <= 2.2:
        return "Spalling"
    if 0.08 <= height < 0.2 and area >= 0.25:
        return "Delamination"
    if height >= 0.12 and area < 0.25 and mean_r >= threshold * 1.3:
        return "Spalling"
    if height < 0.07 and area >= 0.4:
        return "Scaling" if mean_r < threshold * 1.5 else "Wear of Deck Surface"
    if height < 0.05 and area >= 0.8 and mean_r < threshold * 1.3:
        return "Wear of Deck Surface"
    if mean_r >= threshold * 1.7 and 0.05 <= height < 0.15:
        return "Honeycombing"
    if height >= 0.25 and aspect < 2.5:
        return "Excessive Deflections/Deformations"
    if mean_r < threshold * 1.2 and height < 0.05 and area >= 0.3:
        return "Efflorescence"
    if mean_r >= threshold * 1.55 and height >= 0.06:
        return "Corrosion"
    if height >= 0.15 and area >= 1.0:
        return "Hollow Section"
    return "Other Damages"


def _plane_residuals(pts: np.ndarray) -> np.ndarray:
    """RMS distance of each point to a local PCA plane (true surface irregularity)."""
    if len(pts) < 4:
        return np.zeros(len(pts), dtype=np.float64)
    c = pts.mean(axis=0)
    centered = pts - c
    try:
        _u, _s, vh = np.linalg.svd(centered, full_matrices=False)
        normal = vh[-1]
    except np.linalg.LinAlgError:
        return np.abs(centered[:, 2])
    n = normal / max(np.linalg.norm(normal), 1e-9)
    return np.abs(centered @ n)


def analyze_points(points: np.ndarray, total_points: int, roughness_percentile: int):
    """
    Local plane residual (not raw Z-std) → fewer false boxes on edges / parapets.
    Keep only residuals above BOTH percentile and absolute floor, then local contrast.
    """
    from scipy.spatial import cKDTree

    n = len(points)
    if n < 20:
        empty = np.zeros(n, dtype=np.float64)
        return (
            {
                "total_points": int(total_points),
                "sampled_points": int(n),
                "distress_points": 0,
                "distress_percent": 0.0,
                "roughness_min": 0.0,
                "roughness_max": 0.0,
                "roughness_mean": 0.0,
                "roughness_threshold": 0.0,
            },
            np.zeros(n, dtype=bool),
            empty,
        )

    tree = cKDTree(points)
    k = int(min(32, max(12, n // 800)))
    # Dense enough residual field (every point for ≤120k is OK; stride for larger)
    stride = 1 if n <= 80_000 else 2
    residual = np.zeros(n, dtype=np.float64)
    computed = np.zeros(n, dtype=bool)

    for i in range(0, n, stride):
        _d, nbr = tree.query(points[i], k=k)
        nbr = np.atleast_1d(nbr)
        r = _plane_residuals(points[nbr])
        # residual of the query point within its neighborhood plane
        residual[i] = float(r[0]) if len(r) else 0.0
        computed[i] = True

    # Fill skipped points from nearest computed neighbor
    if stride > 1:
        filled = np.where(computed)[0]
        for i in range(n):
            if computed[i]:
                continue
            j = filled[np.searchsorted(filled, i)]
            if j >= n:
                j = filled[-1]
            # nearest among ±stride window
            lo = max(0, i - stride)
            hi = min(n - 1, i + stride)
            best = lo
            for t in range(lo, hi + 1):
                if computed[t] and abs(t - i) < abs(best - i):
                    best = t
            residual[i] = residual[best] if computed[best] else residual[j]

    pct = int(max(85, min(99, roughness_percentile or DEFAULT_PERCENTILE)))
    threshold = float(np.percentile(residual, pct))
    threshold = max(threshold, MIN_RESIDUAL_M)

    # Local contrast: residual must beat neighborhood median (kills uniform rough zones)
    contrast = np.zeros(n, dtype=np.float64)
    for i in range(0, n, max(1, stride)):
        _d, nbr = tree.query(points[i], k=min(k, 20))
        nbr = np.atleast_1d(nbr)
        med = float(np.median(residual[nbr]))
        contrast[i] = residual[i] - med
    if stride > 1:
        for i in range(n):
            if contrast[i] == 0.0 and i % stride != 0:
                contrast[i] = contrast[i - (i % stride)]

    contrast_floor = max(MIN_RESIDUAL_M * 0.5, float(np.percentile(contrast, 90)))
    distress_mask = (residual >= threshold) & (contrast >= contrast_floor)

    # Cap how many points we flag (top residual among candidates)
    cand = np.where(distress_mask)[0]
    max_flag = max(200, min(8000, n // 8))
    if len(cand) > max_flag:
        order = np.argsort(-residual[cand])[:max_flag]
        keep = np.zeros(n, dtype=bool)
        keep[cand[order]] = True
        distress_mask = keep

    distress_percent = float(100.0 * np.sum(distress_mask) / max(n, 1))
    report = {
        "total_points": int(total_points),
        "sampled_points": int(n),
        "distress_points": int(round(total_points * distress_percent / 100.0)),
        "distress_percent": round(distress_percent, 3),
        "roughness_min": float(np.min(residual)),
        "roughness_max": float(np.max(residual)),
        "roughness_mean": float(np.mean(residual)),
        "roughness_threshold": threshold,
        "method": "local_plane_residual+contrast",
        "percentile_used": pct,
    }
    return report, distress_mask, residual


def _cluster_from_members(member_idx, points, roughness, threshold):
    crough = roughness[member_idx]
    # Core = strongest residual points only (tight box on real anomaly)
    core_cut = float(np.percentile(crough, 55))
    core_mask = crough >= max(core_cut, threshold)
    if int(np.sum(core_mask)) < 5:
        core_mask = np.ones(len(member_idx), dtype=bool)
    core_idx = member_idx[core_mask]
    cpts = points[core_idx]
    mean_r = float(np.mean(roughness[core_idx]))
    severity = (
        "Critical"
        if mean_r >= threshold * 1.8
        else "High"
        if mean_r >= threshold * 1.45
        else "Medium"
        if mean_r >= threshold * 1.2
        else "Low"
    )
    step = max(1, int(np.ceil(len(core_idx) / MAX_POINTS_PER_CLUSTER_SAMPLE)))
    sample = cpts[::step][:MAX_POINTS_PER_CLUSTER_SAMPLE]
    # Percentile bbox (drop spatial outliers)
    lo = np.percentile(cpts, 8, axis=0)
    hi = np.percentile(cpts, 92, axis=0)
    center = (lo + hi) * 0.5
    size = np.maximum(hi - lo, 0.05)
    dtype = classify_distress_type(
        float(size[0]), float(size[1]), float(size[2]), mean_r, threshold
    )
    hm = cluster_heightmap_png_b64(cpts[: min(len(cpts), 4000)], size=64)
    return {
        "point_count": int(len(core_idx)),
        "severity": severity,
        "type": dtype,
        "type_source": "geometry_heuristic",
        "roughness_mean": mean_r,
        "strength": float(mean_r / max(threshold, 1e-6)),
        "center": {"x": float(center[0]), "y": float(center[1]), "z": float(center[2])},
        "bbox": {
            "minX": float(lo[0]),
            "minY": float(lo[1]),
            "minZ": float(lo[2]),
            "maxX": float(hi[0]),
            "maxY": float(hi[1]),
            "maxZ": float(hi[2]),
            "centerX": float(center[0]),
            "centerY": float(center[1]),
            "centerZ": float(center[2]),
            "sizeX": float(size[0]),
            "sizeY": float(size[1]),
            "sizeZ": float(size[2]),
        },
        "point_sample": [[float(p[0]), float(p[1]), float(p[2])] for p in sample],
        "heightmap_png_b64": hm or None,
    }


def cluster_distress(
    points: np.ndarray,
    mask: np.ndarray,
    roughness: np.ndarray,
    threshold: float,
    cell: float | None = None,
    min_points: int | None = None,
):
    """Cluster strong distress points → tight overlay regions (absolute XYZ)."""
    idxs = np.where(mask)[0]
    if len(idxs) == 0:
        return []

    pts = points[idxs]
    if cell is None:
        cell = 0.45
    if min_points is None:
        min_points = MIN_CLUSTER_POINTS

    # XY-only cells (Z split was fragmenting real deck defects)
    cell = max(float(cell), 0.15)
    keys = np.floor(pts[:, :2] / cell).astype(np.int64)
    key_id = keys[:, 0] * 73856093 + keys[:, 1] * 19349663
    uniq, inverse, counts = np.unique(key_id, return_inverse=True, return_counts=True)

    # Seed cells that pass strength, then merge 8-connected XY neighbors
    seed = []
    cell_xy = {}
    for ui in range(len(counts)):
        if counts[ui] < max(4, min_points // 2):
            continue
        member = idxs[inverse == ui]
        mean_r = float(np.mean(roughness[member]))
        if mean_r < threshold * MIN_SEVERITY_RATIO:
            continue
        # representative XY bin
        hit = np.where(inverse == ui)[0][0]
        kx, ky = int(keys[hit, 0]), int(keys[hit, 1])
        seed.append(ui)
        cell_xy[ui] = (kx, ky)

    parent = {ui: ui for ui in seed}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    xy_to_ui = {cell_xy[ui]: ui for ui in seed}
    for ui in seed:
        kx, ky = cell_xy[ui]
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                other = xy_to_ui.get((kx + dx, ky + dy))
                if other is not None:
                    union(ui, other)

    groups: dict[int, list[int]] = {}
    for ui in seed:
        groups.setdefault(find(ui), []).append(ui)

    scored = []
    for members_ui in groups.values():
        member = np.concatenate([idxs[inverse == ui] for ui in members_ui])
        if len(member) < min_points:
            continue
        mean_r = float(np.mean(roughness[member]))
        if mean_r < threshold * MIN_SEVERITY_RATIO:
            continue
        cpts = points[member]
        extent_xy = float(max(np.ptp(cpts[:, 0]), np.ptp(cpts[:, 1])))
        if extent_xy > MAX_CLUSTER_EXTENT_M:
            continue
        score = mean_r * np.sqrt(len(member)) / max(extent_xy, 0.15)
        scored.append((score, member))

    scored.sort(key=lambda t: -t[0])
    clusters = []
    for _score, member in scored[:MAX_CLUSTERS]:
        clusters.append(_cluster_from_members(member, points, roughness, threshold))

    return clusters


def s3_client_and_bucket():
    import boto3

    bucket = (
        os.getenv("AWS_S3_BUCKET_NAME")
        or os.getenv("AWS_STORAGE_BUCKET_NAME")
        or "nhitbucket"
    )
    client = boto3.client(
        "s3",
        region_name=os.getenv("AWS_S3_REGION_NAME", "ap-south-1"),
        aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),
        aws_secret_access_key=os.getenv("AWS_SECRET_ACCESS_KEY"),
    )
    return client, bucket


def _s3_object_size(s3, bucket: str, key: str) -> int:
    try:
        return int(s3.head_object(Bucket=bucket, Key=key).get("ContentLength") or 0)
    except Exception:
        return 0


def _recover_boto_temp(dest: Path, expected: int) -> Path | None:
    """boto3 download_file writes dest.<random> then renames; recover if rename was interrupted."""
    if expected <= 0:
        return None
    parent = dest.parent
    if not parent.is_dir():
        return None
    best = None
    best_size = 0
    for p in parent.iterdir():
        if not p.is_file():
            continue
        name = p.name
        if name != dest.name and not name.startswith(dest.name + "."):
            continue
        try:
            sz = p.stat().st_size
        except OSError:
            continue
        if sz == expected and sz > best_size:
            best = p
            best_size = sz
    if not best:
        return None
    if best.resolve() != dest.resolve():
        try:
            if dest.exists():
                dest.unlink()
        except OSError:
            pass
        best.replace(dest)
    return dest if dest.is_file() and dest.stat().st_size == expected else None


def _largest_partial(dest: Path, expected: int) -> Path | None:
    """Pick largest incomplete dest / dest.* file to resume from."""
    if expected <= 0:
        return None
    parent = dest.parent
    if not parent.is_dir():
        return None
    best = None
    best_size = 0
    for p in parent.iterdir():
        if not p.is_file():
            continue
        if p.name != dest.name and not p.name.startswith(dest.name + "."):
            continue
        try:
            sz = int(p.stat().st_size)
        except OSError:
            continue
        if 0 < sz < expected and sz > best_size:
            best = p
            best_size = sz
    return best


def download_s3_to_file(s3_key: str, dest: Path, job_file: str = "") -> Path:
    """Stream S3 object to disk. Reuses complete cache; resumes incomplete downloads."""
    key = str(s3_key or "").strip().replace("\\", "/").lstrip("/")
    if not key:
        raise ValueError("Empty s3_key")
    s3, bucket = s3_client_and_bucket()
    dest.parent.mkdir(parents=True, exist_ok=True)
    expected = _s3_object_size(s3, bucket, key)
    if dest.is_file() and expected > 0 and dest.stat().st_size == expected:
        return dest
    recovered = _recover_boto_temp(dest, expected)
    if recovered is not None:
        emit_status(job_file, {"status": "cache_recovered", "path": str(dest), "bytes": expected})
        return recovered

    partial = dest.with_suffix(dest.suffix + ".partial")
    donor = _largest_partial(dest, expected)
    start = 0
    if donor is not None:
        try:
            if donor.resolve() != partial.resolve():
                if partial.exists():
                    partial.unlink()
                donor.replace(partial)
        except OSError:
            partial = donor
        start = int(partial.stat().st_size) if partial.is_file() else 0

    emit_status(
        job_file,
        {
            "status": "downloading",
            "s3_key": key,
            "bytes": expected or None,
            "resume_from": start or None,
        },
    )

    if expected > 0 and start > 0 and start < expected:
        # Resume via Range GET — append remaining bytes
        resp = s3.get_object(Bucket=bucket, Key=key, Range=f"bytes={start}-{expected - 1}")
        body = resp["Body"]
        with open(partial, "ab") as out:
            while True:
                chunk = body.read(8 * 1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                got = out.tell()
                if got % (64 * 1024 * 1024) < 8 * 1024 * 1024:
                    emit_status(
                        job_file,
                        {
                            "status": "downloading",
                            "s3_key": key,
                            "bytes": expected,
                            "have": got,
                            "pct": round(100.0 * got / expected, 1),
                        },
                    )
        if partial.stat().st_size != expected:
            raise RuntimeError(
                f"Resume download incomplete: {partial.stat().st_size}/{expected} bytes"
            )
        if dest.exists():
            dest.unlink()
        partial.replace(dest)
        return dest

    # Fresh download (boto3 uses its own temp then renames to dest)
    s3.download_file(bucket, key, str(dest))
    return dest


def load_las_sampled(path: str, sample_rate: int):
    """
    Read LAS/LAZ in chunks and keep only every Nth point.
    Avoids loading multi‑GB clouds fully into memory.
    """
    import laspy

    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"Local LAS not found: {p}")

    sample_rate = max(1, int(sample_rate))
    xs: list[np.ndarray] = []
    ys: list[np.ndarray] = []
    zs: list[np.ndarray] = []
    total_points = 0
    kept = 0

    with laspy.open(str(p)) as reader:
        total_points = int(reader.header.point_count or 0)
        # Cap sample size for roughness + clustering
        effective_rate = max(sample_rate, int(np.ceil(total_points / MAX_SAMPLE_POINTS)) if total_points else sample_rate)
        global_i = 0
        for chunk in reader.chunk_iterator(400_000):
            n = len(chunk.x)
            if n == 0:
                continue
            local = np.arange(n, dtype=np.int64)
            global_idx = local + global_i
            keep = (global_idx % effective_rate) == 0
            if np.any(keep):
                xs.append(np.asarray(chunk.x[keep], dtype=np.float64))
                ys.append(np.asarray(chunk.y[keep], dtype=np.float64))
                zs.append(np.asarray(chunk.z[keep], dtype=np.float64))
                kept += int(np.count_nonzero(keep))
            global_i += n
            # hard stop if we already have enough samples
            if kept >= MAX_SAMPLE_POINTS:
                break

    if not xs:
        raise ValueError("No points sampled from LAS")

    points = np.column_stack([np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)])
    if len(points) > MAX_SAMPLE_POINTS:
        points = points[:MAX_SAMPLE_POINTS]
    return points, total_points, p.stem, int(effective_rate)


def read_stdin_payload() -> dict:
    if sys.stdin.isatty():
        return {}
    raw = sys.stdin.read()
    if not raw or not raw.strip():
        return {}
    data = json.loads(raw)
    return data if isinstance(data, dict) else {}


def read_payload() -> dict:
    """Prefer DISTRESS_PAYLOAD_FILE (detached Node spawn); else stdin JSON."""
    pf = str(os.environ.get("DISTRESS_PAYLOAD_FILE") or "").strip()
    if pf:
        p = Path(pf)
        if p.is_file():
            data = json.loads(p.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
    return read_stdin_payload()


def _patch_job_file(job_file: str, patch: dict) -> None:
    """Atomic-ish update so Node can poll progress across server restarts."""
    if not job_file:
        return
    path = Path(job_file)
    try:
        cur: dict = {}
        if path.is_file():
            try:
                cur = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(cur, dict):
                    cur = {}
            except Exception:
                cur = {}
        cur.update(patch)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(cur), encoding="utf-8")
        tmp.replace(path)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"status": "job_file_warn", "error": str(exc)}), flush=True)


def emit_status(job_file: str, payload: dict) -> None:
    print(json.dumps(payload), flush=True)
    if payload.get("error"):
        _patch_job_file(
            job_file,
            {
                "phase": "error",
                "python_error": payload.get("error"),
                "updatedAt": __import__("datetime").datetime.utcnow().isoformat() + "Z",
            },
        )
        return
    st = str(payload.get("status") or "")
    if not st:
        return
    _patch_job_file(
        job_file,
        {
            "status": "running",
            "phase": st,
            "progress": payload,
            "updatedAt": __import__("datetime").datetime.utcnow().isoformat() + "Z",
        },
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--s3-key", default="")
    parser.add_argument("--local-path", default="")
    parser.add_argument("--sample-rate", type=int, default=100)
    parser.add_argument("--roughness-percentile", type=int, default=DEFAULT_PERCENTILE)
    args = parser.parse_args()

    job_file = ""
    try:
        payload = read_payload()
        job_file = str(payload.get("job_file") or os.environ.get("DISTRESS_JOB_FILE") or "").strip()
        s3_key = str(payload.get("s3_key") or args.s3_key or "").strip()
        local_path = str(payload.get("local_path") or args.local_path or "").strip()
        sample_rate = max(1, int(payload.get("sample_rate") or args.sample_rate or 100))
        roughness_percentile = min(
            99,
            max(1, int(payload.get("roughness_percentile") or args.roughness_percentile or DEFAULT_PERCENTILE)),
        )
        emit_clusters = bool(payload.get("emit_clusters", True))
        cluster_cell = float(payload.get("cluster_cell") or 0.8)
        cache_dir = str(payload.get("cache_dir") or "").strip()

        if local_path:
            las_path = local_path
            bridge_name = Path(local_path).stem
        elif s3_key:
            cache = str(payload.get("local_cache") or "").strip()
            if cache and Path(cache).is_file():
                las_path = cache
            else:
                # Persistent cache (do not delete) — avoids re-download + keeps Node out of the GB path
                import hashlib
                import tempfile

                safe = Path(s3_key).name or "bridge.las"
                digest = hashlib.sha1(s3_key.encode("utf-8")).hexdigest()[:12]
                root = Path(cache_dir) if cache_dir else Path(tempfile.gettempdir()) / "bms-distress-cache"
                root.mkdir(parents=True, exist_ok=True)
                dest = root / f"{digest}-{safe}"
                download_s3_to_file(s3_key, dest, job_file=job_file)
                las_path = str(dest)
            bridge_name = Path(s3_key).stem
        else:
            emit_status(job_file, {"error": "Provide s3_key or local_path"})
            return 1

        emit_status(job_file, {"status": "sampling", "path": las_path})
        points, total_points, _stem, sample_rate_used = load_las_sampled(las_path, sample_rate)
        if not bridge_name:
            bridge_name = _stem

        use_deck = bool(payload.get("deck_mask", True))
        deck = mask_deck_surface(points) if use_deck else np.ones(len(points), dtype=bool)
        deck_points = points[deck]
        if len(deck_points) < 80:
            deck_points = points
            deck = np.ones(len(points), dtype=bool)
            use_deck = False

        emit_status(
            job_file,
            {
                "status": "analyzing",
                "deck_mask": use_deck,
                "deck_points": int(len(deck_points)),
                "all_points": int(len(points)),
            },
        )

        report, distress_mask_deck, roughness_deck = analyze_points(
            deck_points, total_points, roughness_percentile
        )
        # Map deck-local mask/residual back to full sample for clustering coords
        distress_mask = np.zeros(len(points), dtype=bool)
        roughness_full = np.zeros(len(points), dtype=np.float64)
        deck_idx = np.where(deck)[0]
        distress_mask[deck_idx] = distress_mask_deck
        roughness_full[deck_idx] = roughness_deck

        report["bridge_name"] = bridge_name
        report["s3_key"] = s3_key or None
        report["sample_rate_used"] = int(sample_rate_used)
        report["deck_mask"] = bool(use_deck)
        report["deck_points"] = int(len(deck_points))
        report["sampled_points_all"] = int(len(points))

        if emit_clusters:
            report["clusters"] = cluster_distress(
                points,
                distress_mask,
                roughness_full,
                report["roughness_threshold"],
                cell=cluster_cell if cluster_cell > 0 else 0.45,
            )
            report["cluster_count"] = len(report["clusters"])
            report["distress_types"] = POTREE_DISTRESS_TYPES
            report["type_counts"] = {}
            for c in report["clusters"]:
                t = c.get("type") or "Other"
                report["type_counts"][t] = int(report["type_counts"].get(t, 0) + 1)

        print(json.dumps(report), flush=True)
        _patch_job_file(
            job_file,
            {
                "phase": "python_done",
                "python_report": report,
                "updatedAt": __import__("datetime").datetime.utcnow().isoformat() + "Z",
            },
        )
        return 0
    except Exception as exc:  # noqa: BLE001
        emit_status(job_file, {"error": str(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
