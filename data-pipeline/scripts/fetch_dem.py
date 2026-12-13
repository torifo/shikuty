#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pillow", "numpy"]
# ///
"""国土地理院の標高タイル（dem_png）のうち、地図に陸がある所だけを取る。

使い方:
  fetch_dem.py --dry-run [--maps japan,pref-13]   必要なタイルの枚数と見込みの大きさだけを出す（通信しない）
  fetch_dem.py --out data/dem [--wait 1.0]        タイルを out/{z}/{x}/{y}.png に保存（ある物は飛ばす。逐次・間隔つき）
"""
import argparse
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relief_lib as lib  # noqa: E402

URL = "https://cyberjapandata.gsi.go.jp/xyz/dem_png/{z}/{x}/{y}.png"
KB_PER_TILE = 100  # 地理院の仕様書にある「1 タイル約 100KB」。平地や海ぎわはもっと小さいので上限の目安


def plan(ids):
    tiles, per_map = set(), {}
    for map_id in ids:
        topo = lib.load_map(map_id)
        regs = lib.regions(topo, map_id)
        mine = lib.tiles_of(topo, regs, lib.land_mask(topo))
        per_map[map_id] = len(mine)
        tiles |= mine
    return sorted(tiles), per_map


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--maps", help="地図 ID をカンマ区切りで。省くと全部")
    ap.add_argument("--out", default=str(lib.ROOT / "data-pipeline/data/dem"))
    ap.add_argument("--wait", type=float, default=1.0, help="1 枚ごとの待ち（秒）")
    args = ap.parse_args()
    tiles, per_map = plan(args.maps.split(",") if args.maps else lib.map_ids())
    by_z = Counter(z for z, _, _ in tiles)
    print(f"必要なタイル {len(tiles)} 枚（地図ごとの合計 {sum(per_map.values())} 枚から、同じタイルを 1 つにまとめた数）")
    print("ズームごと:", ", ".join(f"z{z}={n}" for z, n in sorted(by_z.items())))
    print(f"見込みの大きさ 最大 約 {len(tiles) * KB_PER_TILE / 1024:.0f} MB（1 枚 {KB_PER_TILE}KB として）")
    print(f"間隔 {args.wait} 秒なら 約 {len(tiles) * args.wait / 3600:.1f} 時間")
    if args.dry_run:
        return
    out = Path(args.out)
    for i, (z, x, y) in enumerate(tiles, 1):
        dest = lib.tile_path(out, z, x, y)
        if dest.exists():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers={"User-Agent": "shikuty-relief-builder"})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                dest.write_bytes(res.read())
        except urllib.error.HTTPError as e:
            if e.code != 404:  # 404 は標高データの無い（海の）タイル。空ファイルで「取得済み」を残す
                raise
            dest.write_bytes(b"")
        if i % 50 == 0:
            print(f"{i}/{len(tiles)}", flush=True)
        time.sleep(args.wait)


if __name__ == "__main__":
    main()
