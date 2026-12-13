"""標高の絵の道具（scripts/relief_lib.py, build_relief.py）の確かめ。標高タイルは自分で作った偽物を使い、通信しない。"""
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_relief as br  # noqa: E402
import relief_lib as lib  # noqa: E402


def write_tile(dem, z, x, y, values):
    """標高(m)の配列を dem_png の形式（0.01m 単位、負は 2^24 を足す、無効値は (128,0,0)）で書く。"""
    raw = np.round(values * 100).astype(np.int64)
    raw[np.isnan(values)] = 2**23
    raw = np.where(raw < 0, raw + 2**24, raw)
    rgb = np.stack([raw >> 16, (raw >> 8) & 255, raw & 255], axis=-1).astype(np.uint8)
    path = lib.tile_path(dem, z, x, y)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb).save(path)


def test_decode_tile_values(tmp_path):
    v = np.zeros((256, 256), dtype=np.float32)
    v[0, 0], v[0, 1], v[0, 2] = 1234.56, -12.34, np.nan
    write_tile(tmp_path, 3, 0, 0, v)
    got = lib.decode_tile(lib.tile_path(tmp_path, 3, 0, 0))
    assert abs(got[0, 0] - 1234.56) < 0.006 and abs(got[0, 1] + 12.34) < 0.006 and np.isnan(got[0, 2]) and got[5, 5] == 0


def test_sample_dem_is_exact_on_a_linear_field(tmp_path):
    z = 8
    n = 2**z
    tx0, ty0 = 200, 100
    for tx in (tx0, tx0 + 1):
        for ty in (ty0, ty0 + 1):
            ys, xs = np.mgrid[0:256, 0:256]
            write_tile(tmp_path, z, tx, ty, 2.0 * (xs + tx * 256 + 0.5) + 3.0 * (ys + ty * 256 + 0.5) - 2.0 * tx0 * 256 - 3.0 * ty0 * 256)
    # 2×2 枚の真ん中あたりの点
    u, v = (tx0 + 1) * 256 + 17.3, (ty0 + 1) * 256 + 41.8
    px = np.array([[(u / (n * 256)) * lib.WORLD - lib.WORLD / 2]])
    py = np.array([[lib.WORLD / 2 - (v / (n * 256)) * lib.WORLD]])
    got = br.sample_dem(tmp_path, z, px, py)[0, 0]
    assert abs(got - (2.0 * u + 3.0 * v - 2.0 * tx0 * 256 - 3.0 * ty0 * 256)) < 0.5


def test_inset_transform_matches_piece_positions():
    # 別枠の元の範囲と倍率から求めた枠の位置が、地図ファイルの実際のピースの位置と 1 画素以内で合う
    import json

    src = json.loads(lib.INSETS.read_text())
    for map_id in src:
        topo = lib.load_map(map_id)
        regs = lib.regions(topo, map_id)[1:]
        pieces = lib.decode_pieces(topo)
        for reg, inset, s in zip(regs, topo["insets"], src[map_id]):
            bx, by, bw, bh = inset["box"]
            rings = [rs[0] for polys in pieces for rs in polys if bx <= rs[0][:, 0].mean() <= bx + bw and by <= rs[0][:, 1].mean() <= by + bh]
            a = np.concatenate(rings)
            f = s["from"]
            x1 = reg["ox"] + reg["sx"] * f[2]
            y0 = reg["oy"] - reg["sx"] * f[3]
            assert abs(a[:, 0].max() - x1) < 1.0 and abs(a[:, 1].min() - y0) < 1.0, (map_id, inset["label"])


def test_zoom_never_exceeds_source():
    assert lib.zoom_for(1e9) == lib.MAX_ZOOM and lib.zoom_for(1e-9) == 1
