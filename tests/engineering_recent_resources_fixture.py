"""Prepare isolated engineer records and a fictional price catalog with a simple mesh."""

import argparse
import json
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import UUID, uuid5

from engineering_recent_reviews_fixture import complete
from engineering_recent_reviews_fixture import seed as seed_reviews
from selection_fixture import QUOTE, fixture, wb


def seed_usage(directory):
    with closing(wb.connect(directory / "workbench.sqlite3")) as db:
        wb.price_library.import_snapshot(db, wb.COMPANY, directory / "catalog.json")
        with db:
            for code, picks, days in (("S00050", [(1, 2), (2, 3)], 0), ("S00051", [(1, 1)], 1)):
                header, files = fixture()
                qid = uuid5(UUID(QUOTE), code)
                header.update(id=str(qid), code=code, subject="机柜资料盒安装")
                header["lines"] = header["lines"][:len(picks)]
                for row in header["lines"]:
                    row["key"] = str(uuid5(qid, str(row["number"])))
                referenced = {file["part"] for row in header["lines"] for file in row["files"]}
                doc = wb.register(db, header, {part: files[part] for part in referenced})
                for line, (version, qty) in zip(doc["lines"], picks):
                    fields = {**line["fields"], "kind": "other", "catalogParts": {"accessory": [
                        {"id": f"accessory-model-{version}", "revision": 1, "perUnit": qty}
                    ]}}
                    doc = wb.save_line(db, doc["id"], line["key"], {
                        "status": "confirmed", "revision": line["revision"], "fields": fields,
                    })
                    line = doc["lines"][line["number"] - 1]
                    when = (datetime.now(timezone.utc) - timedelta(days=days, minutes=90)).isoformat(timespec="milliseconds")
                    with patch.object(wb.engineering, "timestamp", return_value=when):
                        wb.engineering.send(db, wb.COMPANY, doc, line, {
                            "revision": line["revision"], "fileId": line["files"][0]["id"],
                            "note": "核对资料盒安装和图纸版次。",
                        }, [])
                        if days:
                            complete(db, doc["id"], line["key"], "资料盒的安装和版次已核对。")


def seed(directory):
    directory.mkdir(parents=True)
    seed_reviews(directory / "workbench.sqlite3")
    items = [
        dict(id="accessory-model-1", kind="accessory", code="NODO-A3-01", name="A3 资料盒",
             specification="A3 · 碳钢", unit="件", price="15.21", version=1,
             asset="a3-holder-v1", mesh=True, modelStatus="available"),
        dict(id="accessory-model-2", kind="accessory", code="NODO-A3-02", name="A3 资料盒",
             specification="A3 · 不锈钢", unit="件", price="18.60", version=2,
             asset="a3-holder-v2", mesh=True, modelStatus="available"),
        dict(id="auxiliary-rate-1", kind="auxiliary", code="NODO-GASKET", name="柜门密封条",
             specification="EPDM · 12 mm", unit="米", price="2.16"),
        dict(id="auxiliary-model-2", kind="auxiliary", code="NODO-RAIL", name="端子导轨",
             specification="35 mm", unit="件", price="5.12", version=1),
    ]
    (directory / "catalog.json").write_text(json.dumps({
        "company": "nodo",
        "items": [{**item, "basis": "参考价", "selectable": True} for item in items],
    }, ensure_ascii=False), encoding="utf-8")
    meshes = directory / "meshes"
    meshes.mkdir()
    for version, depth in ((1, 80), (2, 110)):
        vertices = [[0, 0, 0], [160, 0, 0], [160, depth, 0], [0, depth, 0],
                    [0, 0, 20], [160, 0, 20], [160, depth, 20], [0, depth, 20]]
        mesh = {
            "key": f"a3-holder-v{version}", "model": "A3", "faces": [], "parameters": {},
            "dimensions": {"width": 160, "height": 20, "depth": depth},
            "hinge": [0, 0, 0], "mountBack": 0,
            "parts": [{
                "id": "body", "name": "Holder", "group": "body", "color": [0.62, 0.69, 0.8],
                "explode": [0, 0, 0], "size": [160, depth, 20], "bounds": [vertices[0], vertices[6]],
                "vertices": vertices, "triangles": [
                    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
                    [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
                ],
            }],
        }
        (meshes / f"a3-holder-v{version}.json").write_text(json.dumps(mesh), encoding="utf-8")
    seed_usage(directory)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    seed(parser.parse_args().directory)
