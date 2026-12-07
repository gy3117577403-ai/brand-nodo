"""Prepare isolated engineer records and a fictional price catalog with a simple mesh."""

import argparse
import json
from pathlib import Path

from engineering_recent_reviews_fixture import seed as seed_reviews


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


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    seed(parser.parse_args().directory)
