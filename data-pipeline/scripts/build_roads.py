#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pillow", "numpy", "mapbox-vector-tile"]
# ///
"""国道の線を作る → apps/web/src/maps/2026/road/<地図>.json（SVG のパスの文字列）

使い方: uv run scripts/build_roads.py [--dry-run] [--maps=ward-01100]   --maps は作る地図。省くと県と地方の全部

国土地理院の最適化ベクトルタイル（PMTiles）から、ズーム 10 の「道路中心線」の国道だけを抜く。
タイルは data/interim/roads に置き、ある物は取り直さない。全国の地図では線が潰れるので、県と地方の地図だけに作る。
"""
import bisect
import gzip
import json
import math
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import mapbox_vector_tile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relief_lib as lib  # noqa: E402

URL = "https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/optimal_bvmap-v1.pmtiles"
ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data/interim/roads"
OUT = lib.MAPS / "road"
Z = 10
SIZE = lib.WORLD / 2**Z  # タイルの 1 辺（m）
ONLY = next((a[7:].split(",") for a in sys.argv[1:] if a.startswith("--maps=")), None)
IDS = ONLY or [m for m in lib.map_ids() if m.startswith(("pref-", "region-"))]


def land(map_id):
    """地図のピースを Web メルカトル（m）の多角形で返す。"""
    topo = lib.load_map(map_id)
    mx, my, k = topo["merc"]
    return [[[[mx + x / k, my - y / k] for x, y in ring] for ring in poly] for piece in lib.decode_pieces(topo) for poly in piece]


def needed():
    tiles = set()
    for map_id in (m for m in IDS if ONLY or m.startswith("pref-")):
        for outer, *_ in land(map_id):
            rows = {}
            for x, y in outer:
                tx, ty = int((x + lib.WORLD / 2) / SIZE), int((lib.WORLD / 2 - y) / SIZE)
                rows.setdefault(ty, set()).add(tx)
            tiles |= {(x, y) for y, xs in rows.items() for x in range(min(xs), max(xs) + 1)}
    return sorted(tiles)


# PMTiles v3 の目次（https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md）
def fetch(offset, length):
    req = urllib.request.Request(URL, headers={"Range": f"bytes={offset}-{offset + length - 1}", "User-Agent": "relief-builder/1.0"})
    with urllib.request.urlopen(req, timeout=60) as res:
        if res.status != 206:  # 範囲の指定が効かないと、全部（数十 GB）が来てしまう
            raise SystemExit(f"範囲で取れない: {res.status}")
        return res.read()


def directory(raw):
    data, pos = gzip.decompress(raw), 0

    def number():
        nonlocal pos
        value = shift = 0
        while True:
            byte = data[pos]
            pos += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    count, ids, last = number(), [], 0
    for _ in range(count):
        last += number()
        ids.append(last)
    runs, lengths, offsets = [number() for _ in ids], [number() for _ in ids], []
    for i in range(count):
        value = number()
        offsets.append(offsets[-1] + lengths[i - 1] if value == 0 and i else value - 1)
    return list(zip(ids, runs, lengths, offsets))


def tile_id(x, y):
    """ヒルベルト曲線の番号"""
    d, s = (4**Z - 1) // 3, 2 ** (Z - 1)
    while s:
        rx, ry = int(bool(x & s)), int(bool(y & s))
        d += s * s * (3 * rx ^ ry)
        if not ry:
            if rx:
                x, y = 2**Z - 1 - x, 2**Z - 1 - y
            x, y = y, x
        s //= 2
    return d


def download(tiles, dry):
    path = lambda t: CACHE / f"{t[0]}_{t[1]}.pbf"
    missing = [t for t in tiles if not path(t).exists()]
    if not missing:
        return
    head = fetch(0, 127)
    root, root_length, _, _, leaves, _, data, _ = struct.unpack("<8Q", head[8:72])
    top, opened = directory(fetch(root, root_length)), {}

    def find(number, entries):
        first, run, length, offset = entries[bisect.bisect_right([e[0] for e in entries], number) - 1]
        if not run:
            if offset not in opened:
                opened[offset] = directory(fetch(leaves + offset, length))
            return find(number, opened[offset])
        return (offset, length) if number - first < run else None

    places = {t: find(tile_id(*t), top) for t in missing}
    CACHE.mkdir(parents=True, exist_ok=True)
    runs = []  # ファイルの中で続いているタイルは、1 回でまとめて取る
    for place in sorted({p for p in places.values() if p}):
        if runs and runs[-1][0] + runs[-1][1] == place[0] and runs[-1][1] < 1_000_000:
            runs[-1][1] += place[1]
        else:
            runs.append(list(place))
    print(f"タイル {len(missing)} 枚（うち中身あり {sum(map(bool, places.values()))}）・{sum(n for _, n in runs) / 1e6:.1f} MB・{len(runs)} 回に分けて取る", flush=True)
    if dry:
        return
    for i, (start, length) in enumerate(runs, 1):
        block = fetch(data + start, length)
        for t, place in places.items():
            if place and start <= place[0] < start + length:
                path(t).write_bytes(block[place[0] - start :][: place[1]])
        if i % 50 == 0:
            print(f"{i}/{len(runs)}", flush=True)
        time.sleep(0.4)
    for t, place in places.items():
        if not place:
            path(t).write_bytes(b"")


def clip(line, size):
    """線をタイルの枠で切る（となりのタイルと重なる余白を落とす）。"""
    out = []
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        a, b = 0, 1
        for p, d in ((x0, x1 - x0), (y0, y1 - y0)):
            if d:
                low, high = sorted(((0 - p) / d, (size - p) / d))
                a, b = max(a, low), min(b, high)
            elif not 0 <= p <= size:
                b = -1
        if a >= b:
            continue
        start, end = [x0 + (x1 - x0) * a, y0 + (y1 - y0) * a], [x0 + (x1 - x0) * b, y0 + (y1 - y0) * b]
        if out and out[-1][-1] == start:
            out[-1].append(end)
        else:
            out.append([start, end])
    return out


def national_roads(tiles):
    lines = []
    for x, y in tiles:
        raw = (CACHE / f"{x}_{y}.pbf").read_bytes()
        layer = raw and mapbox_vector_tile.decode(gzip.decompress(raw)).get("RdCL")
        if not layer:
            continue
        size = layer["extent"]
        left, bottom = x * SIZE - lib.WORLD / 2, lib.WORLD / 2 - (y + 1) * SIZE
        for f in layer["features"]:
            if f["properties"].get("vt_rdctg") != "国道":
                continue
            g = f["geometry"]
            for line in [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]:
                lines += [[[left + px * SIZE / size, bottom + py * SIZE / size] for px, py in part] for part in clip(line, size)]
    return lines


def mapshaper(*args):
    subprocess.run([str(ROOT / "node_modules/.bin/mapshaper-xl"), "6gb", *map(str, args)], check=True, capture_output=True)


def geojson(path, kind, coordinates):
    path.write_text(json.dumps({"type": kind, "coordinates": coordinates}))


def svg_path(lines, merc):
    """地図の座標で小数 1 桁、はじめの点からの差で書く。"""
    mx, my, k = merc
    number = lambda n: ("-" if n < 0 else "") + f"{abs(n) / 10:.1f}".removesuffix(".0").removeprefix("0") if n else "0"
    d = ""
    for line in lines:
        points = [(round((x - mx) * k * 10), round((my - y) * k * 10)) for x, y in line]
        points = [p for i, p in enumerate(points) if not i or p != points[i - 1]]
        if len(points) < 2:
            continue
        d += f"M{number(points[0][0])} {number(points[0][1])}l" + " ".join(f"{number(b[0] - a[0])} {number(b[1] - a[1])}" for a, b in zip(points, points[1:]))
    return d.replace(" -", "-")


def main():
    tiles, dry = needed(), "--dry-run" in sys.argv
    download(tiles, dry)
    if dry:
        return
    lines = national_roads(tiles)
    print(len(lines), "本", round(sum(math.dist(a, b) for line in lines for a, b in zip(line, line[1:])) / 1000), "km（メルカトル）", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        geojson(tmp / "all.json", "MultiLineString", lines)
        # タイルの枠で切れた所をつなぎ、1 本の線にまとめる
        mapshaper("-i", tmp / "all.json", "snap", f"snap-interval={SIZE / 4096 * 1.6}", "-dissolve", "-o", tmp / "joined.json", "format=geojson", "precision=0.1")
        for map_id in IDS:
            topo = lib.load_map(map_id)
            geojson(tmp / "land.json", "MultiPolygon", land(map_id))
            mapshaper("-i", tmp / "joined.json", "-clip", tmp / "land.json", "-simplify", f"interval={0.5 / topo['merc'][2]}", "visvalingam", "planar", "-o", tmp / "out.json", "format=geojson", "precision=0.1")
            out = json.loads((tmp / "out.json").read_text())
            parts = []
            for g in out.get("geometries") or [f["geometry"] for f in out.get("features", [])]:
                parts += [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
            text = json.dumps(svg_path(parts, topo["merc"])) + "\n"
            (OUT / f"{map_id}.json").write_text(text)
            total += len(text)
            print(map_id, len(parts), "本", round(len(text) / 1024), "KB", flush=True)
    print("合計", round(total / 1024), "KB")


main()
