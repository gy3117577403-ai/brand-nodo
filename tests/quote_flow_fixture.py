"""Independent AE-202 quotation versions for service and browser acceptance."""

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

from selection_fixture import fixture, wb


def quotation(db):
    header, parts = fixture()
    header["subject"] = "AE-202 双门控制柜配套"
    return submit_cabinet(db, header, parts)


def submit_cabinet(db, header, parts):
    header["lines"] = header["lines"][:2]
    header["lines"][0]["files"] = [
        {"name": "AE-202-A0.pdf", "part": "p"},
        {"name": "AE-202-B1.pdf", "part": "b"},
    ]
    parts["b"] = parts["p"] + b"\n% B1 review\n"
    doc = wb.register(db, header, parts)
    cabinet, plate = doc["lines"]
    cabinet_fields = {**cabinet["fields"], "kind": "cabinet", "model": "AE-202",
                     "width": "1000", "depth": "350", "height": "850", "finish": "喷粉"}
    for line, fields in ((cabinet, cabinet_fields), (plate, {**plate["fields"], "kind": "sheet"})):
        wb.save_line(db, doc["id"], line["key"], {"status": "confirmed", "revision": 0, "reason": "", "fields": fields})
    return wb.submit(db, doc["id"], {"lines": [{"key": line["key"], "revision": 1} for line in doc["lines"]]})


def manifest(doc):
    clock = datetime.now(timezone.utc)
    cabinet, plate = doc["lines"]
    versions = []
    for version, dimension, unit_price, revision in ((1, 1000, 500_000, "A0"), (2, 1120, 525_000, "B1")):
        versions.append({
            "quoteId": doc["id"], "number": version, "customer": doc["customer"], "subject": doc["subject"],
            "approval": {
                "reference": "SP-0048-" + str(version), "by": "许棠",
                "at": (clock - timedelta(days=3 if version == 1 else 1)).isoformat(),
            },
            "validUntil": (clock + timedelta(days=version)).isoformat(),
            "material": "SECC", "process": "折弯、喷粉",
            "lines": [
                {"lineId": cabinet["key"], "name": cabinet["name"], "quantity": 2, "unit": "台",
                 "specification": f"{dimension} × 350 × 850 mm", "unitPriceCents": unit_price,
                 "fileId": cabinet["files"][version - 1]["id"], "revision": revision},
                {"lineId": plate["key"], "name": plate["name"], "quantity": 4, "unit": "件",
                 "specification": "SPCC · 1.5 mm", "unitPriceCents": 10_000,
                 "fileId": plate["files"][0]["id"], "revision": "A1"},
            ],
        })
    return {"schemaVersion": 1, "versions": versions}


def seed(database):
    if database.exists():
        raise SystemExit("Choose a fresh database for the AE-202 review.")
    wb.init(database)
    db = wb.connect(database)
    try:
        with db:
            doc = quotation(db)
            wb.quote_flow.import_approved_versions(db, wb.COMPANY, wb.OWNER, manifest(doc))
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    seed(parser.parse_args().database)
