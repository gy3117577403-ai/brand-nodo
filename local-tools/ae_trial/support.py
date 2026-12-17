"""Verify the non-pickable AE tiers against their assemblies, without adding duplicate BOM lines."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys
from fixtures import load, open_backup, save
import price_library


def export_support(backup, out):
    db = open_backup(backup)
    catalog = load(out/"catalog.json")
    parents = {v["code"]: k for k, v in catalog.items() if v.get("id")}
    deps = {}
    rows = db.execute("""SELECT p.id,p.kind,p.metadata,a.targets FROM price_catalog p
        JOIN material_assignments a ON p.company=a.company AND p.id=a.item
        WHERE p.company='nodo' AND p.archived=0 ORDER BY p.id""")
    for row in rows:
        targets = [k for k in json.loads(row["targets"]) if k in ("AE-101", "AE-202")]
        key = row["id"]
        if key in catalog or not targets:
            continue
        item = json.loads(row["metadata"])
        code = item["code"]
        path = price_library.asset_path((backup/"original", backup/"workspace.sqlite3.models"), item["asset"], "mesh")
        mesh = load(path)
        assert all(p["vertices"] and p["triangles"] for p in mesh["parts"])
        a = deps[key] = dict(code=code, name=item["name"], kind=row["kind"], targets=targets,
                             triangles=sum(len(p["triangles"]) for p in mesh["parts"]))
        digest = sha256(path.read_bytes()).hexdigest()
        if code == "CL253-1":
            a.update(mode="候选叠装", sha256=digest)
            (out/"candidate.json").write_bytes(path.read_bytes())
        elif code in ("2519.000", "FJ.JP.XCZJ.30"):
            assert catalog[code]["sha256"] == digest
            a.update(mode="门控联动")
        else:
            parent = parents[code.rsplit(".", 1)[0]]
            container = load(out/"mesh"/(catalog[parent]["asset"]+".json"))
            # Component names, topology and vertex counts are retained after parent placement.
            def parts(m):
                return Counter((p["name"], len(p["vertices"]), len(p["triangles"])) for p in m["parts"])
            qty = min(parts(container)[k]//v for k, v in parts(mesh).items())
            assert qty > 0, code
            a.update(parent=parent, mode="随总成", copies=qty)
    save(out/"support.json", deps)
    print("support", [(v["code"], v["mode"], v.get("copies", 1)) for v in deps.values()])


if __name__ == "__main__":
    export_support(Path(sys.argv[1]), Path(sys.argv[2]))
