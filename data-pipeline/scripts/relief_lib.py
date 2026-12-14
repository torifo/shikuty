"""標高の絵を作る道具の共通部分: 地図ファイルの読み込み、升と地図の座標、タイルの座標、標高タイルの読み込み。"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
MAPS = ROOT / "apps/web/src/maps/2026"
R = 6378137.0
WORLD = 2 * math.pi * R
MAX_ZOOM = 14  # dem_png（DEM10B）の上限
SCALE = 2  # 地図の 1 座標 = 2 画素
GRID = 1000
HALO = 12  # 画素。陰影・等高線を切り口の外まで計算する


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


def zoom_for(sx, scale=SCALE):
    """出力の 1 画素より DEM の 1 画素が細かくなる最小のズーム。"""
    return min(MAX_ZOOM, max(1, math.ceil(math.log2(WORLD * sx * scale / 256))))


def land_cells(topo):
    """陸のある升を (x,y,w,h) と周囲 HALO 画素を含むマスクで返す。"""
    width, height = (math.ceil(v) for v in topo["view"])
    fx, fy = (round(v) for v in topo.get("frame", [0, 0])[:2])
    polygons = []
    for piece in decode_pieces(topo):
        for rings in piece:
            # ピクセルの格子に一度だけそろえ、隣り合う升でも同じ海岸線を使う
            rings = [np.rint(r * SCALE).astype(int) for r in rings]
            x0, y0 = rings[0].min(axis=0)
            x1, y1 = rings[0].max(axis=0)
            polygons.append(((x0, y0, x1+1, y1+1), rings))

    for gy in range(fy % GRID - (GRID if fy % GRID else 0), height, GRID):
        for gx in range(fx % GRID - (GRID if fx % GRID else 0), width, GRID):
            x, y = max(0, gx)*SCALE, max(0, gy)*SCALE
            right, bottom = min(width, gx+GRID)*SCALE, min(height, gy+GRID)*SCALE
            left, top = x-HALO, y-HALO
            mask = None
            for (x0,y0,x1,y1), rings in polygons:
                if x1 <= left or y1 <= top or x0 >= right+HALO or y0 >= bottom+HALO:
                    continue
                if mask is None:
                    mask = Image.new("L", (right+HALO-left, bottom+HALO-top))
                # 穴で他のピースの陸を消さない
                one = Image.new("L", (x1-x0, y1-y0))
                draw = ImageDraw.Draw(one)
                for i, ring in enumerate(rings):
                    draw.polygon([tuple(p) for p in ring - (x0,y0)], fill=0 if i else 255)
                mask.paste(255, (x0-left,y0-top,x1-left,y1-top), one)
            if mask is None:
                continue
            bounds = mask.crop((HALO,HALO,right-left,bottom-top)).getbbox()
            if not bounds:
                continue
            a,b,c,d = bounds
            # 地図の整数座標で切り、陸に 2px の余白を付ける
            a, b = max(x, x+a-2)//SCALE, max(y, y+b-2)//SCALE
            c, d = math.ceil(min(right, x+c+2)/SCALE), math.ceil(min(bottom, y+d+2)/SCALE)
            yield (a,b,c-a,d-b), mask.crop((a*SCALE-left-HALO,b*SCALE-top-HALO,c*SCALE-left+HALO,d*SCALE-top+HALO))


def tiles_of(topo):
    """各升の陸を覆う DEM タイル。切り口の計算と双一次補間の隣の画素も含める。"""
    mx, my, k = topo["merc"]
    z = zoom_for(k)
    n = 2**z
    size = WORLD/n*k*SCALE
    origin_x, origin_y = (-WORLD/2-mx)*k*SCALE, (my-WORLD/2)*k*SCALE
    pad = HALO + math.ceil(size/256)
    out = set()
    for (x,y,_,_), mask in land_cells(topo):
        left, top = x*SCALE-HALO, y*SCALE-HALO
        ox, oy = origin_x-left, origin_y-top
        for tx in range(max(0, math.floor((-pad-ox)/size)), min(n, math.ceil((mask.width+pad-ox)/size))):
            for ty in range(max(0, math.floor((-pad-oy)/size)), min(n, math.ceil((mask.height+pad-oy)/size))):
                a, b = max(0, math.floor(ox+tx*size)-pad), max(0, math.floor(oy+ty*size)-pad)
                c, d = min(mask.width, math.ceil(ox+(tx+1)*size)+pad), min(mask.height, math.ceil(oy+(ty+1)*size)+pad)
                if a<c and b<d and mask.crop((a,b,c,d)).getbbox():
                    out.add((z,tx,ty))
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
