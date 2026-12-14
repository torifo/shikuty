#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pillow", "numpy", "scikit-image"]
# ///
"""湖の形を作る → apps/web/src/maps/lakes.json

使い方: uv run scripts/build_lakes.py（data/dem と data/interim/base-1950.msx・base-2000.msx が要る。1 分ほど）

2005年より後の N03 は、湖の水面まで市町村の区域に入っていて、そのまま塗ると湖が陸になる。
湖の水面は標高が完全に同じなので、標高タイルで同じ値が続く所を取り出す。海抜 0m の平地なども混ざるので、
湖かどうかは data/ref/lake_list.json（[経度, 緯度, 名前, ダム湖なら 1]。5 つのモデルの多数決で選んだもの）で決める。
"""
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from skimage import filters, measure

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relief_lib as lib  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DEM = ROOT / "data/dem"
MIN_KM2 = 0.4


def mosaic(topo):
    """地図を覆う標高を、タイルの画素のまま並べる。無い所は NaN。"""
    mx, my, k = topo["merc"]
    fx, fy, fw, fh = topo.get("frame", [0, 0, *topo["view"]])
    z = lib.zoom_for(k)
    px = lib.WORLD / 2**z / 256
    to = lambda x, y: ((x + lib.WORLD / 2) / px / 256, (lib.WORLD / 2 - y) / px / 256)
    (x0, y0), (x1, y1) = to(mx + fx / k, my - fy / k), to(mx + (fx + fw) / k, my - (fy + fh) / k)
    x0, y0, x1, y1 = math.floor(x0), math.floor(y0), math.floor(x1), math.floor(y1)
    big = np.full(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.nan, dtype=np.float32)
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            p = lib.tile_path(DEM, z, tx, ty)
            if p.exists() and p.stat().st_size:
                big[(ty - y0) * 256 : (ty - y0 + 1) * 256, (tx - x0) * 256 : (tx - x0 + 1) * 256] = lib.decode_tile(p)
    return big, px, x0 * 256 * px - lib.WORLD / 2, lib.WORLD / 2 - y0 * 256 * px


out = []
for map_id in sorted(m for m in lib.map_ids() if m.startswith("pref-")):
    elev, px, left, top = mosaic(lib.load_map(map_id))
    level = np.where(np.isnan(elev), -10**6, np.rint(np.nan_to_num(elev) * 100)).astype(np.int64)
    # 上下左右のどれかと同じ値の画素をつなぎ、同じ標高のかたまりにする
    labels = measure.label(level, background=-10**6, connectivity=1)
    cos = math.cos(2 * math.atan(math.exp((top - elev.shape[0] * px / 2) / lib.R)) - math.pi / 2)
    km2 = (px * cos / 1000) ** 2
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    for label in np.flatnonzero((sizes * km2 >= MIN_KM2) & (sizes >= 24)):
        rows, cols = np.nonzero(labels == label)
        r0, c0 = rows.min() - 4, cols.min() - 4
        mask = np.zeros((rows.max() - r0 + 5, cols.max() - c0 + 5), dtype=np.float32)
        mask[rows - r0, cols - c0] = 1
        # 川や海沿いの細い帯は、内側へ入ると残らないことで落とす
        if (filters.gaussian(mask, 2) > 0.93).sum() < 0.12 * len(rows):
            continue
        at = lambda r, c: [round(left + (c + c0 + 0.5) * px), round(top - (r + r0 + 0.5) * px)]
        rings = [[at(r, c) for r, c in ring] for ring in measure.find_contours(filters.gaussian(mask, 0.7), 0.45) if len(ring) >= 8]
        x, y = at(rows.mean() - r0, cols.mean() - c0)
        lon, lat = math.degrees(x / lib.R), math.degrees(2 * math.atan(math.exp(y / lib.R)) - math.pi / 2)
        out.append({"map": map_id, "km2": round(len(rows) * km2, 2), "elev": int(level[rows[0], cols[0]]) / 100, "lon": round(lon, 4), "lat": round(lat, 4), "rings": rings})
    print(map_id, len(out), flush=True)


def area(ring):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2


def inside(ring, x, y):
    hit, (px, py) = False, ring[-1]
    for qx, qy in ring:
        if (qy > y) != (py > y) and x < (px - qx) * (y - qy) / (py - qy) + qx:
            hit = not hit
        px, py = qx, qy
    return hit


def polygons(rings):
    """大きい順に見て、ほかの輪の中にある輪は島（穴）にする。"""
    out = []
    for ring in sorted(rings, key=lambda r: -abs(area(r))):
        ring = ring if ring[0] == ring[-1] else ring + ring[:1]
        host = next((p for p in out if inside(p[0], *ring[0])), None)
        (host if host is not None else out.append([]) or out[-1]).append(ring)
    return out


def mapshaper(*args):
    subprocess.run([str(ROOT / "node_modules/.bin/mapshaper-xl"), "6gb", *map(str, args)], check=True, capture_output=True)


with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    features = [{"type": "Feature", "properties": {"elev": x["elev"]}, "geometry": {"type": "MultiPolygon", "coordinates": polygons(x["rings"])}} for x in out]
    (tmp / "in.json").write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    # 県の地図ごとに切れている同じ湖を 1 つにする
    mapshaper("-i", tmp / "in.json", "-dissolve2", "elev", "-explode", "-clean", "gap-fill-area=200000", "-simplify", "interval=40", "visvalingam", "planar", "keep-shapes",
              "-filter", "this.area>300000", "-o", tmp / "one.json", "format=geojson", "precision=1")
    lakes = [f["geometry"]["coordinates"] for f in json.loads((tmp / "one.json").read_text())["features"]]
    holes = {}
    for year in (1950, 2000):
        mapshaper("-i", ROOT / f"data/interim/base-{year}.msx", "-filter", "!!city && code.slice(2) != '000'", "-dissolve", "-o", tmp / "land.json", "format=geojson", "precision=1")
        land = json.loads((tmp / "land.json").read_text())
        geoms = land.get("geometries") or [f["geometry"] for f in land["features"]]
        holes[year] = [h for g in geoms for p in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]) for h in p[1:]]

result, names = [], []
for lon, lat, name, dam in json.loads((ROOT / "data/ref/lake_list.json").read_text()):
    x, y = math.radians(lon) * lib.R, lib.R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
    found = next((p for p in lakes if inside(p[0], x, y)), None)
    if not found:
        print("見つからない", name, lon, lat)
        continue
    km2 = (abs(area(found[0])) - sum(abs(area(r)) for r in found[1:])) * math.cos(math.radians(lat)) ** 2 / 1e6
    # 地図の年ごとに、もともと抜けている湖。重ねると岸が二重になる
    missing = [year for year, rings in holes.items() if any(inside(r, x, y) for r in rings)]
    delta = [[v for i, (px, py) in enumerate(r[:-1]) for v in ((px, py) if not i else (px - r[i - 1][0], py - r[i - 1][1]))] for r in found]
    result.append({"km2": round(km2, 1), **({"dam": 1} if dam else {}), **({"holes": missing} if missing else {}), "rings": delta})
    names.append((name, round(km2, 1), missing))
path = lib.MAPS.parent / "lakes.json"
path.write_text(json.dumps(result, separators=(",", ":")) + "\n")
print(len(result), "湖", round(path.stat().st_size / 1024), "KB", sorted(names, key=lambda n: -n[1])[:12])
