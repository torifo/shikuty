#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pillow", "numpy"]
# ///
"""地図ごとに「標高の色＋陰影＋等高線」の絵を 1 枚作る → apps/web/src/maps/2026/relief/<id>.webp

使い方:
  build_relief.py --dem data/dem [--maps pref-13,japan]   fetch_dem.py で集めたタイルから作る
  build_relief.py --synthetic --out /tmp/relief            合成の標高で作る（見た目の確かめ用。コミットしない）
"""
import argparse
import math
import sys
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
    tx0, tx1 = int(math.floor(u.min() / 256)), int(math.floor(u.max() / 256)) + 1
    ty0, ty1 = int(math.floor(v.min() / 256)), int(math.floor(v.max() / 256)) + 1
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
    iu1, iv1 = np.minimum(iu + 1, big.shape[1] - 1), np.minimum(iv + 1, big.shape[0] - 1)
    return (big[iv, iu] * (1 - fu) + big[iv, iu1] * fu) * (1 - fv) + (big[iv1, iu] * (1 - fu) + big[iv1, iu1] * fu) * fv


def wave_noise(px, py, wavelength, seed, count=7):
    """向きのばらばらな波を足した滑らかな乱数（0〜1）。メルカトル座標でそろうので、別枠でも同じ細かさになる。"""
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


def elevation(topo, regs, mask, args):
    w, h = mask.size
    elev = np.zeros((h, w), dtype=np.float32)
    cell = np.ones((h, w), dtype=np.float32)
    inland = None
    if args.synthetic:
        blur = np.asarray(mask.filter(ImageFilter.GaussianBlur(0.05 * max(w, h)))).astype(np.float32) / 255
        inland = np.clip((blur - 0.08) / 0.5, 0, 1) ** 1.2 * 0.95 + 0.05
    for reg in regs:
        x0, y0, x1, y1 = (int(round(v * lib.SCALE)) for v in reg["rect"])
        x1, y1 = min(w, x1), min(h, y1)
        ys, xs = np.mgrid[y0:y1, x0:x1]
        px = ((xs + 0.5) / lib.SCALE - reg["ox"]) / reg["sx"]
        py = (reg["oy"] - (ys + 0.5) / lib.SCALE) / reg["sx"]
        if args.synthetic:
            e = synthetic(px, py, inland[y0:y1, x0:x1])
        else:
            e = sample_dem(args.dem, lib.zoom_for(reg["sx"]), px, py)
        elev[y0:y1, x0:x1] = e
        cell[y0:y1, x0:x1] = cell_meters(reg["sx"], py, lib.SCALE)
    return elev, cell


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


def contours(elev, cell):
    """等高線の濃さ（0〜1、約 1 画素の線）と、等高線の間隔。5 本ごとに太い線。"""
    med = float(np.median(cell))
    step = 100 if med < 100 else 200 if med < 400 else 500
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
    return line * np.where(index, 0.42, 0.24), step


def render(topo, regs, mask, args):
    elev, cell = elevation(topo, regs, mask, args)
    base = colorize(elev)
    shade = hillshade(elev, cell)
    base *= (1 + (shade - 0.707) * 1.35)[..., None]
    line, step = contours(elev, cell)
    base = base * (1 - line[..., None]) + LINE * line[..., None]
    alpha = np.asarray(mask.filter(ImageFilter.MaxFilter(5)))
    rgba = np.dstack([np.clip(base, 0, 255).astype(np.uint8), alpha])
    rgba[alpha == 0, :3] = 0
    return Image.fromarray(rgba, "RGBA"), step


def save(img, path):
    for q in (86, 80, 74, 68, 62, 56, 50):
        img.save(path, "WEBP", quality=q, method=6, alpha_quality=80)
        if path.stat().st_size <= MAX_BYTES:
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
    for map_id in args.maps.split(",") if args.maps else lib.map_ids():
        topo = lib.load_map(map_id)
        regs = lib.regions(topo, map_id)
        img, step = render(topo, regs, lib.land_mask(topo), args)
        path = out / f"{map_id}.webp"
        q = save(img, path)
        print(f"{map_id}\t{img.size[0]}x{img.size[1]}\t等高線 {step}m\t{path.stat().st_size / 1024:.0f} KB\tq={q}", flush=True)
        if q is None:
            print(f"  {map_id}: 300KB に収まらない", file=sys.stderr)


if __name__ == "__main__":
    main()
