"""Validate and append private, unpriced models to an existing local development workspace."""

import argparse
from collections import defaultdict
from contextlib import closing
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import workbench as wb
from workspace_common import Problem, need

prices = wb.price_library
materials = wb.material_catalog


def validate_mesh(data):
    model = json.loads(data)
    parts = model.get("parts") if isinstance(model, dict) else None
    need(isinstance(parts, list) and parts, "缺少三维部件。")
    keys = set()
    for part in parts:
        need(isinstance(part, dict), "三维部件格式无效。")
        key = part.get("id")
        need(isinstance(key, str) and key and key not in keys, "三维部件标识无效或重复。")
        keys.add(key)
        vertices, triangles = part.get("vertices"), part.get("triangles")
        need(isinstance(vertices, list) and len(vertices) >= 4 and all(
            isinstance(p, list) and len(p) == 3 and all(type(v) in (int, float) and math.isfinite(v) for v in p)
            for p in vertices), "三维顶点坐标无效。")
        need(isinstance(triangles, list) and triangles and all(
            isinstance(t, list) and len(t) == 3 and all(type(i) is int and 0 <= i < len(vertices) for i in t)
            and len(set(t)) == 3 for t in triangles), "三角面索引无效。")


def resources(pack, item):
    for kind, limit in (("mesh", 24), ("thumbnail", 4)):
        src = prices.asset_path(pack, item["asset"], kind)
        need(src and src.is_relative_to(pack) and 0 < src.stat().st_size <= limit * 1024**2,
             "缺少模型文件或文件大小异常。")
        data = src.read_bytes()
        need(hashlib.sha256(data).hexdigest() == item.get(kind + "Sha256"), "模型或封面与清单不符。")
        if kind == "mesh":
            validate_mesh(data)
        else:
            need(data.startswith(b"\x89PNG\r\n\x1a\n") and b"IEND" in data[-12:], "封面格式无效。")
        yield src.relative_to(pack), data


def import_models(db, pack, destination, *, apply=False, original=None):
    """The caller supplies a local workspace connection. Preview performs no file or DB writes."""
    pack = pack.resolve(strict=True)
    manifest = json.loads((pack / "catalog.json").read_text(encoding="utf-8"))
    rows = prices.snapshot_records(wb.COMPANY, manifest, assets=pack)
    need(0 < len(rows) <= 500, "每批导入 1–500 个模型。")
    codes, assets = set(), set()
    files = {}
    for item in manifest["items"]:
        asset, code = item.get("asset"), item.get("code")
        need(item["kind"] in prices.MODEL_KINDS and item["id"].startswith(item["kind"] + "-model-")
             and item.get("price") is None and item.get("measure") == "piece"
             and item.get("modelStatus") == "pending" and type(item.get("selectable")) is bool
             and item.get("mesh") is True and item.get("thumbnail") is True
             and asset and type(item.get("version")) is int and asset.endswith("-v" + str(item["version"]))
             and isinstance(code, str) and code and code.strip() == code and item.get("modelCode") == code,
             "只接收有独立图号、未定价、待核对的计件模型。")
        need(code not in codes and asset not in assets, "包内图号或模型版本重复。")
        codes.add(code)
        assets.add(asset)
        need(not any(prices.asset_path(original, asset, kind) for kind in ("mesh", "thumbnail")),
             "模型名已被原资源目录占用。")
        targets = item.get("targets")
        need(isinstance(targets, list) and targets and all(isinstance(t, str) and t for t in targets),
             "请在清单中逐项指定已核对的柜型。")
        for path, data in resources(pack, item):
            dest = destination / path
            need(dest.resolve().is_relative_to(destination.absolute()), "模型路径不属于本地工作区。")
            if dest.exists():
                need(dest.read_bytes() == data, "目标模型版本已有不同内容。")
            else:
                files[dest] = data

    created = []
    try:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        existing = {row["id"]: json.loads(row["metadata"]) for row in db.execute(
            "SELECT id,metadata FROM price_catalog WHERE company=?", (wb.COMPANY,))}
        info = materials.catalog(db, wb.COMPANY)
        groups = defaultdict(list)
        fresh = []
        for item, row in zip(manifest["items"], rows):
            key = item["id"]
            prev = existing.get(key)
            if prev is not None:
                need(all(prev.get(k) == item[k] for k in ("code", "asset", "version", "modelCode")),
                     "物料编号已占用，已取消整批。")
                continue  # Preserve edits, prices, scope changes and archived state on a repeated import.
            need(not any(m.get("asset") == item["asset"] or item["code"] in (m.get("code"), m.get("modelCode"))
                         for m in existing.values()), "图号或模型已存在，需核对对应关系。")
            targets = tuple(materials.change_targets(info, [], "replace", item["targets"]))
            groups[targets].append(key)
            fresh.append(row)
        result = dict(new=len(fresh), retained=len(rows)-len(fresh), files=len(files), batches=[])
        if not apply:
            return result
        for dest, data in files.items():
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as handle:
                created.append(dest)
                handle.write(data)
            need(dest.read_bytes() == data, "模型写入校验失败。")
        db.executemany("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                       "VALUES(?,?,?,?,?,?,?,?)", fresh)
        for targets, ids in groups.items():
            request = dict(action="scope", ids=ids, mode="replace", targets=list(targets))
            request["check"] = materials.plan(db, wb.COMPANY, request, False)["check"]
            batch = materials.apply(db, wb.COMPANY, request, False, "local-model-import", wb.now())
            wb.accounts.audit(db, "local-model-import", "导入未定价模型", str(batch["id"]))
            result["batches"].append(batch["id"])
        db.commit()
        return result
    except Exception:
        if apply:
            db.rollback()
            for path in created:
                path.unlink(missing_ok=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--pack", type=Path, required=True)
    parser.add_argument("--original", type=Path, help="只读原价格资源目录")
    parser.add_argument("--apply", action="store_true", help="已备份后写入，默认只预览")
    args = parser.parse_args()
    folder = args.workspace.resolve(strict=True)
    path = folder / "workspace.sqlite3"
    need(path.is_file() and path.resolve().parent == folder, "开发库路径无效。")
    with closing(sqlite3.connect(path.as_uri() + "?mode=" + ("rw" if args.apply else "ro"), uri=True)) as db:
        need(db.execute("SELECT workspace_key FROM nodo_dev_workspace").fetchall() == [(folder.name,)],
             "工作区标识不一致。")
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        result = import_models(db, args.pack, prices.workspace_models(path), apply=args.apply, original=args.original)
        print(json.dumps(dict(applied=args.apply, **result), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (Problem, OSError, ValueError, sqlite3.Error) as error:
        sys.exit(getattr(error, "message", None) or str(error))
