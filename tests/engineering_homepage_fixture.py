"""Isolated technical homepage records for the layout and workflow review."""

import argparse
from datetime import date, timedelta
from pathlib import Path

from engineering_handoff_fixture import DETAIL, QUOTE, REQUIREMENT, RETURN_NOTE, SUPPLEMENT_NOTE, drawing, quotation, wb


def seed(database, supplement, *, ready=False):
    if database.exists() or (supplement and supplement.exists()):
        raise SystemExit("Choose fresh technical homepage review paths.")
    wb.init(database)
    db = wb.connect(database)
    try:
        with db:
            doc = quotation(db)
            panel = doc["lines"][1]
            doc = wb.save_line(db, QUOTE, panel["key"], {
                "status": "confirmed", "revision": panel["revision"], "fields": {**panel["fields"], "kind": "sheet"},
            })
            cabinet, panel = doc["lines"]
            for line, requirement, deadline in (
                (panel, "核对安装板孔位和折弯边。", date.today() + timedelta(days=5)),
                (cabinet, REQUIREMENT, date.today() + timedelta(days=2)),
            ):
                wb.engineering.send(db, wb.COMPANY, doc, line, {
                    "revision": line["revision"], "fileId": line["files"][-1]["id"],
                    "note": requirement, "due": deadline.isoformat(),
                }, wb.standard_parts(line["fields"]))
            if ready:
                def task():
                    return wb.engineering.latest(db, QUOTE, cabinet["key"])

                wb.engineering.act(db, task(), "claim", "zhou", {"version": task()["version"]})
                wb.engineering.act(db, task(), "return", "zhou", {
                    "version": task()["version"], "reason": "details", "note": RETURN_NOTE,
                })
                wb.engineering.supplement(db, task(), {
                    "version": task()["version"], "note": SUPPLEMENT_NOTE,
                }, [(DETAIL, drawing("B1", mounting_supplement=True))])
    finally:
        db.close()
    if supplement:
        supplement.write_bytes(drawing("B1", mounting_supplement=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    parser.add_argument("--supplement", type=Path)
    parser.add_argument("--ready", action="store_true")
    args = parser.parse_args()
    seed(args.database, args.supplement, ready=args.ready)
