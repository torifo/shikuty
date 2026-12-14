#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pillow", "numpy"]
# ///
"""陸のある升に標高の色・陰影・等高線を描く → relief/<id>/<x>_<y>_<w>_<h>.webp

使い方:
  build_relief.py --dem data/dem [--maps pref-13,japan]   fetch_dem.py で集めたタイルから作る
  build_relief.py --synthetic --out /tmp/relief            合成の標高で作る（見た目の確かめ用。コミットしない）
"""
import argparse
import json
import math
import sys
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relief_lib as lib  # noqa: E402

MAX_BYTES = 300 * 1024
# 標高(m) → 色。平野は落ち着いた緑、山は黄土から茶色、高山は灰色がかった明るい色
RAMP = [
    (0, (143, 169, 124)), (80, (158, 181, 128)), (250, (182, 192, 135)), (500, (205, 196, 134)),
    (900, (206, 178, 120)), (1400, (184, 148, 104)), (2000, (156, 123, 96)), (2600, (140, 120, 108)), (3300, (190, 184, 176)),
]
LINE = np.array((84, 62, 44), dtype=np.float32)


def sample_dem(dem_dir, z, px, py):
    """メルカトル座標 (px, py) の標高を、タイルを並べた画像から双一次補間で取る。タイルが無い所は 0。"""
    n = 2**z
    u = (px + lib.WORLD / 2) / lib.WORLD * n * 256 - 0.5
    v = (lib.WORLD / 2 - py) / lib.WORLD * n * 256 - 0.5
    tx0, tx1 = int(math.floor(u.min() / 256)), (math.floor(u.max()) + 1) // 256 + 1
    ty0, ty1 = int(math.floor(v.min() / 256)), (math.floor(v.max()) + 1) // 256 + 1
    big = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), dtype=np.float32)
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            p = lib.tile_path(dem_dir, z, tx % n, ty)
            if 0 <= ty < n and p.exists() and p.stat().st_size:
                h = lib.decode_tile(p)
                big[(ty - ty0) * 256 : (ty - ty0 + 1) * 256, (tx - tx0) * 256 : (tx - tx0 + 1) * 256] = np.nan_to_num(h, nan=0.0)
    uu, vv = u - tx0 * 256, v - ty0 * 256
    iu, iv = np.floor(uu).astype(int), np.floor(vv).astype(int)
    fu, fv = (uu - iu).astype(np.float32), (vv - iv).astype(np.float32)
    iu1, iv1 = iu + 1, iv + 1
    return (big[iv, iu] * (1 - fu) + big[iv, iu1] * fu) * (1 - fv) + (big[iv1, iu] * (1 - fu) + big[iv1, iu1] * fu) * fv


def wave_noise(px, py, wavelength, seed, count=7):
    """向きのばらばらな波を足した滑らかな乱数（0〜1）。メルカトル座標でそろうので、隣の升でも同じ細かさになる。"""
    rng = np.random.default_rng(seed)
    total = np.zeros_like(px, dtype=np.float32)
    for angle, phase in zip(rng.uniform(0, math.pi, count), rng.uniform(0, 2 * math.pi, count)):
        total += np.sin(2 * math.pi * (px * math.cos(angle) + py * math.sin(angle)) / wavelength + phase)
    return total / (2 * math.sqrt(count) * 0.9) + 0.5


def synthetic(px, py, inland):
    """山と谷をそれらしく作った標高。内陸ほど高く、尾根筋は細く、谷は深く。"""
    ridge = np.zeros_like(px, dtype=np.float32)
    amp, total = 1.0, 0.0
    for i, wave in enumerate((120e3, 52e3, 22e3, 9e3, 3.8e3)):
        n = 1 - np.abs(2 * np.clip(wave_noise(px, py, wave, 11 + i), 0, 1) - 1)
        ridge += amp * n
        total += amp
        amp *= 0.5
    ridge /= total
    return (4 + 2600 * inland * ridge ** 2.2 + 60 * inland).astype(np.float32)


def cell_meters(sx, py, scale):
    lat = 2 * np.arctan(np.exp(py / lib.R)) - math.pi / 2
    return (1 / (sx * scale) * np.cos(lat)).astype(np.float32)


def elevation(topo, rect, mask, args):
    x, y = rect[:2]
    mx, my, k = topo["merc"]
    ys, xs = np.mgrid[:mask.height, :mask.width]
    px = mx + (x + (xs-lib.HALO+0.5)/lib.SCALE)/k
    py = my - (y + (ys-lib.HALO+0.5)/lib.SCALE)/k
    if args.synthetic:
        blur = np.asarray(mask.filter(ImageFilter.GaussianBlur(2))).astype(np.float32) / 255
        inland = np.clip((blur - 0.08) / 0.5, 0, 1) ** 1.2 * 0.95 + 0.05
        elev = synthetic(px, py, inland)
    else:
        elev = sample_dem(args.dem, lib.zoom_for(k), px, py)
    return elev, cell_meters(k, py, lib.SCALE)


def colorize(elev):
    e = np.clip(elev, 0, None)
    xs, cols = [r[0] for r in RAMP], np.array([r[1] for r in RAMP], dtype=np.float32)
    return np.stack([np.interp(e, xs, cols[:, i]) for i in range(3)], axis=-1).astype(np.float32)


def hillshade(elev, cell, azimuth=315.0, altitude=45.0):
    # 地図が小さいほど起伏がなだらかに見えるので、1 画素の大きさに合わせて高さを強調する
    ze = np.clip(np.sqrt(cell / 40), 1.4, 6.0)
    gy, gx = np.gradient(elev)
    de, dn = gx / cell * ze, -gy / cell * ze
    inv = 1 / np.sqrt(de * de + dn * dn + 1)
    az, alt = math.radians(azimuth), math.radians(altitude)
    return (-de * math.sin(az) * math.cos(alt) - dn * math.cos(az) * math.cos(alt) + math.sin(alt)) * inv


def blur(a, sigma):
    r = int(sigma * 3)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    h = sum(k[i] * np.pad(a, ((0, 0), (r, r)), mode="edge")[:, i : i + a.shape[1]] for i in range(2 * r + 1))
    return sum(k[i] * np.pad(h, ((r, r), (0, 0)), mode="edge")[i : i + a.shape[0], :] for i in range(2 * r + 1)).astype(np.float32)


def contours(elev, step):
    """等高線の濃さ（0〜1、約 1 画素の線）と、等高線の間隔。5 本ごとに太い線。"""
    smooth = blur(elev, 1.0)
    gy, gx = np.gradient(smooth)
    slope = np.maximum(np.hypot(gx, gy), 1e-3)  # 1 画素あたりの標高差 m
    d = smooth / step
    near = np.abs(d - np.round(d)) * step / slope  # いちばん近い等高線までの距離（画素）
    index = (np.round(d) % 5 == 0)
    width = np.where(index, 0.95, 0.6)
    line = np.clip(width - near + 0.5, 0, 1)
    line *= np.clip(slope / 0.35, 0, 1)  # 平らな所は線にしない
    line[smooth < step * 0.5] = 0
    return line * np.where(index, 0.42, 0.24)


def render(topo, rect, mask, args):
    elev, cell = elevation(topo, rect, mask, args)
    base = colorize(elev)
    shade = hillshade(elev, cell)
    # 影は光より弱くする。急な山で真っ黒になると、上に載る境界と地名が読めない
    light = shade - 0.707
    base *= (1 + np.where(light < 0, light * 0.9, light * 1.35))[..., None]
    _, my, k = topo["merc"]
    meters = cell_meters(k, my-topo["view"][1]/(2*k), lib.SCALE)
    step = 100 if meters < 100 else 200 if meters < 400 else 500
    line = contours(elev, step)
    base = base * (1 - line[..., None]) + LINE * line[..., None]
    alpha = np.asarray(mask.filter(ImageFilter.MaxFilter(5)))
    rgba = np.dstack([np.clip(base, 0, 255).astype(np.uint8), alpha])
    rgba[alpha == 0, :3] = 0
    return Image.fromarray(rgba).crop((lib.HALO,lib.HALO,mask.width-lib.HALO,mask.height-lib.HALO)), step


def save(img, path):
    for q in (86, 80, 74, 68, 62, 56, 50, 40, 30, 20, 10, 1):
        with BytesIO() as buf:
            img.save(buf, "WEBP", quality=q, method=6, alpha_quality=80)
            if buf.tell() <= MAX_BYTES:
                path.write_bytes(buf.getvalue())
                return q
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dem", help="fetch_dem.py の出力フォルダー（z/x/y.png）")
    ap.add_argument("--synthetic", action="store_true", help="合成の標高で作る")
    ap.add_argument("--maps", help="地図 ID をカンマ区切りで。省くと全部")
    ap.add_argument("--out", default=str(lib.MAPS / "relief"))
    args = ap.parse_args()
    if bool(args.dem) == args.synthetic:
        ap.error("--dem か --synthetic のどちらか 1 つ")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    index_path = out / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {}
    for map_id in args.maps.split(",") if args.maps else lib.map_ids():
        if map_id == "home":
            continue
        topo = lib.load_map(map_id)
        dest = out / map_id
        dest.mkdir(exist_ok=True)
        files = set()
        for rect, mask in lib.land_cells(topo):
            img, step = render(topo, rect, mask, args)
            path = dest / ("_".join(map(str, rect)) + ".webp")
            q = save(img, path)
            if q is None:
                raise ValueError(f"{path}: 300KB に収まらない")
            files.add(path)
            print(f"{path.name} ({map_id}) {img.width}x{img.height} 等高線 {step}m {path.stat().st_size / 1024:.0f} KB", flush=True)
        for old in dest.glob("*.webp"):
            if old not in files:
                old.unlink()
        index[map_id] = topo["merc"]
    index_path.write_text(json.dumps(index, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
