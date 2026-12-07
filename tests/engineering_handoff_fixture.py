"""Create a fresh, fictional AE-202 quotation and its B1 mounting supplement."""

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

from selection_fixture import KEYS, QUOTE, drawing, fixture, wb

ORIGINAL = "AE-202-B1.pdf"
DETAIL = "AE-202-B1-A4安装孔位.pdf"
REQUIREMENT = "核对右门 A4 安装孔距和定位基准。"
RETURN_NOTE = "请补 A4 安装孔距和右门定位基准。"
SUPPLEMENT_NOTE = "已补 A4 孔距 160 × 120 mm 与右门定位基准，主图仍为 B1。"
CONCLUSION = "已核对 B1 原图及 A4 孔位补图，孔距 160 × 120 mm，可提交核算。"


def quotation(db):
    header, parts = fixture()
    header.update(subject="AE-202 双门控制柜配套",
                  createdAt=datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                  due=(datetime.now(timezone.utc).date() + timedelta(days=10)).isoformat())
    header["lines"] = header["lines"][:2]
    header["lines"][0].update(revisionLabel="A0", thickness="1.5",
                              files=[{"name": "AE-202-A0.pdf", "part": "p"}])
    parts["p"] = drawing("A0")
    wb.register(db, header, parts)
    updated = wb.add_originals(db, QUOTE, KEYS[0], {
        "revision": 0, "revisionLabel": "B1", "files": [{"name": ORIGINAL, "part": "pdf"}],
    }, {"pdf": drawing("B1")})
    line = updated["lines"][0]
    fields = {
        **line["fields"], "kind": "cabinet", "model": "AE-202",
        "width": "1000", "depth": "300", "height": "801", "finish": "喷粉",
        "color": "RAL 7035", "drawingNo": "AE-202-GA", "structure": "双开门",
    }
    return wb.save_line(db, QUOTE, KEYS[0], {"status": "confirmed", "revision": line["revision"], "fields": fields})


def seed(database, supplement=None):
    if database.exists() or (supplement and supplement.exists()):
        raise SystemExit("Choose new paths for the AE-202 review files.")
    wb.init(database)
    db = wb.connect(database)
    try:
        with db:
            quotation(db)
    finally:
        db.close()
    if supplement:
        supplement.write_bytes(drawing("B1", mounting_supplement=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    parser.add_argument("--supplement", type=Path)
    args = parser.parse_args()
    seed(args.database, args.supplement)
