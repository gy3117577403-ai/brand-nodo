"""Additional attempted placements. Keep unresolved builds separate from known-good alternatives."""
from copy import deepcopy
from pathlib import Path
import sys

from fixtures import load, open_backup, save
from pairs import make, price_check, catalogue
from retest import read_rows, CONFLICT, LIMIT


def run(bk, root):
    db = open_backup(bk)
    items, _ = catalogue(db)
    records = list(read_rows(root, "pairs"))+list(read_rows(root, "campaign"))
    resolved = {z["id"][1:]: z for z in read_rows(root, "resolved")}
    details = {}
    gallery = []
    for row in records:
        k, b = row["id"], row["base"]
        z = resolved.get(k, row)
        issues = " ".join(z.get("warnings", []))
        pending = issues and not (CONFLICT.search(issues) or LIMIT.search(issues))
        rail = "内门" in row["name"] and "扩展轨" in row["name"] and z.get("path")
        if pending or rail or k in {"CL1-06", "CL3-06", "CD5-06", "CR2-07", "CD3-03", "CL5-08", "CR5-09",
                    "CL3-04", "CR3-04", "CL3-05", "CL1-12"} or row["name"] in {"高密度试装","内门与门控全套","内门在先"}:
            gallery.extend(dict.fromkeys([k,z["id"]]))
        if row["name"] == "内门与门控全套" and b[1] in "345" and z["warnings"]:
            # Re-test with the previously successful low guide and switch settings.
            # Only add the lift and reuse the full kit. Preserve the selected lamp bracket.
            trial = load(root/"cases"/(k+".json"))
            settings = deepcopy(load(root/"cases"/("MC"+b+"-08.json"))["plan"]["linkage"]["settings"])
            leaf = settings["fixing"]["structure"]["controls"]["leaves"][0]
            leaf["lift"] = True
            tests = []
            for x, y in [(118,48),(118,26),(42,26),(trial["spec"]["width"]-95,48)]:
                leaf.update(liftX=x, rise=y)
                step = dict(type="linkage", id=trial["spec"]["model"], settings=settings)
                q = make(db,trial["spec"],[*trial["steps"],step])
                price_check(q, items)
                assert q["warnings"], (k,x,y,"found a new potentially usable pose")
                tests.append(dict(x=x, y=y, issues=q["warnings"]))
            details[k] = dict(probe=tests, alternative="C"+b+"-08")
    save(root/"investigation.json", details)
    save(root/"gallery.json", gallery)
    print(len(details),len(gallery))


if __name__=="__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]))
