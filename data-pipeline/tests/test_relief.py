"""標高の絵の道具（scripts/relief_lib.py, build_relief.py）の確かめ。標高タイルは自分で作った偽物を使い、通信しない。"""
from types import SimpleNamespace
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_relief as br  # noqa: E402
import relief_lib as lib  # noqa: E402


def write_tile(dem, z, x, y, values):
    """標高(m)の配列を dem_png の形式（0.01m 単位、負は 2^24 を足す、無効値は (128,0,0)）で書く。"""
    raw = np.where(np.isnan(values), 2**23, np.round(values * 100)).astype(np.int64)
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


def test_cells_match_map_coordinates_and_join(monkeypatch):
    # 左上 (3,2) の升をまたぐ四角。右端の離れた陸との間は海だけ
    topo = {"frame": [3.2,2.1,1000,20], "view": [3020,20], "merc": [15000000,4200000,.002],
            "transform": {"scale": [1,1], "translate": [0,0]},
            "arcs": [[[997,5],[12,0],[0,10],[-12,0],[0,-10]], [[3010,5],[4,0],[0,4],[-4,0],[0,-4]]],
            "objects": {"pieces": {"geometries": [{"type": "MultiPolygon", "arcs": [[[0]],[[1]]]}]}}}
    args = SimpleNamespace(synthetic=True)
    cells = list(lib.land_cells(topo))
    assert [r for r,_ in cells] == [(996,4,7,13), (1003,4,8,13), (3009,4,7,7)]
    pictures = [br.render(topo, r, m, args)[0] for r,m in cells[:2]]
    monkeypatch.setattr(lib, "GRID", 4000)
    rect, mask = next(lib.land_cells(topo))
    whole, _ = br.render(topo, rect, mask, args)
    for ((x,y,w,h),_), image in zip(cells, pictures):
        dx, dy = (x-rect[0])*lib.SCALE, (y-rect[1])*lib.SCALE
        assert image.size == (w*lib.SCALE,h*lib.SCALE)
        np.testing.assert_array_equal(image, whole.crop((dx,dy,dx+image.width,dy+image.height)))


def test_zoom_never_exceeds_source():
    assert lib.zoom_for(1e9) == lib.MAX_ZOOM and lib.zoom_for(1e-9) == 1
