"""標高の絵を作る道具の共通部分: 地図ファイルの読み込み、別枠の座標、タイルの座標、標高タイルの読み込み。"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
MAPS = ROOT / "apps/web/src/maps/2026"
INSETS = ROOT / "data-pipeline/data/ref/inset_sources.json"
R = 6378137.0
WORLD = 2 * math.pi * R
MAX_ZOOM = 14  # dem_png（DEM10B）の上限
# 出力画像の長辺。地図の長辺 1000 の 2 倍の細かさ
SCALE = 2.0


def map_ids():
    return list(json.loads((MAPS / "catalog.json").read_text()))


def load_map(map_id):
    return json.loads((MAPS / f"{map_id}.json").read_text())


def decode_pieces(topo):
    """ピースごとの多角形（リングは [外周, 穴...] の (n,2) 配列）を画面座標で返す。"""
    sc, tr = topo["transform"]["scale"], topo["transform"]["translate"]
    arcs = []
    for a in topo["arcs"]:
        pts = np.cumsum(np.array(a, dtype=float), axis=0)
        pts[:, 0] = pts[:, 0] * sc[0] + tr[0]
        pts[:, 1] = pts[:, 1] * sc[1] + tr[1]
        arcs.append(pts)

    def ring(idx):
        parts = []
        for i in idx:
            p = arcs[i] if i >= 0 else arcs[~i][::-1]
            parts.append(p if not parts else p[1:])
        return np.concatenate(parts)

    out = []
    for g in topo["objects"]["pieces"]["geometries"]:
        polys = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
        out.append([[ring(r) for r in poly] for poly in polys])
    return out


def regions(topo, map_id):
    """主な範囲と別枠ごとの変換。画面座標 vx = sx*X + ox、vy = oy - sx*Y（X, Y は Web メルカトル）。"""
    m0, m1, k = topo["merc"]
    w, h = topo["view"]
    out = [{"name": "main", "rect": (0.0, 0.0, w, h), "sx": k, "ox": -m0 * k, "oy": m1 * k}]
    if not topo["insets"]:
        return out
    sources = json.loads(INSETS.read_text())[map_id]
    for inset, src in zip(topo["insets"], sources):
        if inset["label"] != src["label"]:
            raise ValueError(f"{map_id}: 別枠の順番が inset_sources.json と合わない。export_insets.mjs をやり直す")
        bx, by, bw, bh = inset["box"]
        fx0, fy0, fx1, fy1 = src["from"]
        sk = src["scale"] * k
        wv, hv = (fx1 - fx0) * sk, (fy1 - fy0) * sk
        pad = (bh - hv) / (2 + 35 / 18)  # 別枠の余白は build_web_maps.mjs の inner（labelH は inner の 35/18 倍）
        ox = bx + (bw - wv) / 2 - fx0 * sk
        oy = by + bh - pad + fy0 * sk
        # 島の外の他の陸地を拾わないよう、島の外接枠に 1 だけ足した範囲に絞る
        rect = (max(bx, ox + fx0 * sk - 1), max(by, oy - fy1 * sk - 1), min(bx + bw, ox + fx1 * sk + 1), min(by + bh, oy - fy0 * sk + 1))
        out.append({"name": inset["label"], "rect": rect, "sx": sk, "ox": ox, "oy": oy, "box": (bx, by, bx + bw, by + bh)})
    return out


def zoom_for(sx, scale=SCALE):
    """出力の 1 画素より DEM の 1 画素が細かくなる最小のズーム。"""
    return min(MAX_ZOOM, max(1, math.ceil(math.log2(WORLD * sx * scale / 256))))


def land_mask(topo, scale=SCALE):
    """ピースの形を塗った 0/255 の画像（海は 0）。"""
    w, h = round(topo["view"][0] * scale), round(topo["view"][1] * scale)
    mask = Image.new("L", (w, h), 0)
    for polys in decode_pieces(topo):
        for rings in polys:
            xs = np.concatenate([r[:, 0] for r in rings]) * scale
            ys = np.concatenate([r[:, 1] for r in rings]) * scale
            x0, y0, x1, y1 = int(xs.min()) - 1, int(ys.min()) - 1, int(xs.max()) + 2, int(ys.max()) + 2
            one = Image.new("L", (x1 - x0, y1 - y0), 0)
            d = ImageDraw.Draw(one)
            for i, r in enumerate(rings):
                d.polygon([((x * scale) - x0, (y * scale) - y0) for x, y in r], fill=255 if i == 0 else 0)
            region = mask.crop((x0, y0, x1, y1))
            mask.paste(Image.fromarray(np.maximum(np.asarray(region), np.asarray(one))), (x0, y0))
    return mask


def tiles_of(topo, reg_list, mask, scale=SCALE):
    """陸のあるタイル (z, x, y) の集合。主な範囲では別枠の箱の中を除く。"""
    m = np.asarray(mask) > 0
    wh = m.shape
    boxes = [r["box"] for r in reg_list if "box" in r]
    out = set()
    for reg in reg_list:
        mm = m.copy()
        if "box" in reg:
            keep = np.zeros_like(mm)
            x0, y0, x1, y1 = (int(v * scale) for v in reg["box"])
            keep[y0:y1, x0:x1] = True
            mm &= keep
        else:
            for bx0, by0, bx1, by1 in boxes:
                mm[int(by0 * scale) : int(by1 * scale) + 1, int(bx0 * scale) : int(bx1 * scale) + 1] = False
        # 積分画像で、タイルが画面に落ちる矩形に陸があるかを数える
        ii = np.zeros((wh[0] + 1, wh[1] + 1), dtype=np.int64)
        ii[1:, 1:] = mm.cumsum(0).cumsum(1)
        z = zoom_for(reg["sx"], scale)
        n = 2**z
        vx0, vy0, vx1, vy1 = reg["rect"]
        X0, X1 = (vx0 - reg["ox"]) / reg["sx"], (vx1 - reg["ox"]) / reg["sx"]
        Y0, Y1 = (reg["oy"] - vy1) / reg["sx"], (reg["oy"] - vy0) / reg["sx"]
        tx0, tx1 = (int(math.floor((X + WORLD / 2) / WORLD * n)) for X in (X0, X1))
        ty0, ty1 = (int(math.floor((WORLD / 2 - Y) / WORLD * n)) for Y in (Y1, Y0))
        pad = 2 / scale  # 双一次補間とふちのために、画面で 2 画素ぶん広げて数える
        for tx in range(max(0, tx0), min(n - 1, tx1) + 1):
            for ty in range(max(0, ty0), min(n - 1, ty1) + 1):
                xa, xb = tx / n * WORLD - WORLD / 2, (tx + 1) / n * WORLD - WORLD / 2
                ya, yb = WORLD / 2 - (ty + 1) / n * WORLD, WORLD / 2 - ty / n * WORLD
                va, vb = reg["ox"] + reg["sx"] * xa, reg["ox"] + reg["sx"] * xb
                wa, wb = reg["oy"] - reg["sx"] * yb, reg["oy"] - reg["sx"] * ya
                a = [int(max(0, math.floor((max(va, vx0) - pad) * scale))), int(max(0, math.floor((max(wa, vy0) - pad) * scale))),
                     int(min(wh[1], math.ceil((min(vb, vx1) + pad) * scale))), int(min(wh[0], math.ceil((min(wb, vy1) + pad) * scale)))]
                if a[2] <= a[0] or a[3] <= a[1]:
                    continue
                if ii[a[3], a[2]] - ii[a[1], a[2]] - ii[a[3], a[0]] + ii[a[1], a[0]] > 0:
                    out.add((z, tx, ty))
    return out


def decode_tile(png_bytes_or_path):
    """標高タイルの PNG を (256,256) のメートル値にする。無効値は NaN。"""
    a = np.asarray(Image.open(png_bytes_or_path).convert("RGB")).astype(np.int64)
    x = (a[..., 0] << 16) | (a[..., 1] << 8) | a[..., 2]
    h = np.where(x < 2**23, x, x - 2**24) * 0.01
    h[x == 2**23] = np.nan
    return h.astype(np.float32)


def tile_path(dem_dir, z, x, y):
    return Path(dem_dir) / str(z) / str(x) / f"{y}.png"
