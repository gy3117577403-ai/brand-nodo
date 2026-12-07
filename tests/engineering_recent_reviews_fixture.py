"""Fictional completions, an older drawing version and a pending review for browser checks."""

import argparse
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from itertools import count
from pathlib import Path
from unittest.mock import patch
from uuid import UUID, uuid5

from engineering_homepage_fixture import seed as seed_homepage
from engineering_handoff_fixture import CONCLUSION, drawing, wb
from selection_fixture import KEYS, QUOTE, fixture


def complete(db, quote, line, note, member="zhou"):
    for action in ("claim", "complete"):
        task = wb.engineering.latest(db, quote, line)
        wb.engineering.act(db, task, action, member, {"version": task["version"], "note": note})


def send(db, doc, line):
    wb.engineering.send(db, wb.COMPANY, doc, line, {
        "revision": line["revision"], "fileId": line["files"][-1]["id"],
        "note": "核对安装位置和折弯边。", "due": (date.today() + timedelta(days=3)).isoformat(),
    }, wb.standard_parts(line["fields"]))


def seed(database):
    start = datetime.now(timezone.utc) - timedelta(hours=4)
    steps = count()
    with patch.object(wb.engineering, "timestamp", side_effect=lambda: (
        start + timedelta(minutes=3 * next(steps))
    ).isoformat(timespec="milliseconds")):
        seed_homepage(database, None, ready=True)
        with closing(wb.connect(database)) as db, db:
            header, parts = fixture()
            extra_quote = uuid5(UUID(QUOTE), "recent-review-parts")
            header.update(id=str(extra_quote), code="S00049", subject="机柜安装辅件")
            drawings = {}
            for row, name in zip(header["lines"], ("柜门限位片", "接地支架", "线槽固定支架")):
                part = str(row["number"])
                row.update(key=str(uuid5(extra_quote, name)), name=name, revisionLabel="A1", unit="件",
                           files=[{"name": name + ".dxf", "part": part}])
                drawings[part] = parts["cad"]
            doc = wb.register(db, header, drawings)
            for row, member, note in zip(doc["lines"], ("zhou", "xu", "zhou"), (
                "限位片与柜门间隙符合要求。",
                "接地安装孔已核对。",
                "折弯边、固定孔与安装空间已核对。",
            )):
                line = wb.save_line(db, doc["id"], row["key"], {
                    "status": "confirmed", "revision": row["revision"],
                    "fields": {**row["fields"], "kind": "other"},
                })["lines"][row["number"] - 1]
                send(db, doc, line)
                complete(db, doc["id"], line["key"], note, member)

            complete(db, QUOTE, KEYS[1], "安装板孔位与折弯方向已核对。")
            complete(db, QUOTE, KEYS[0], CONCLUSION)
            panel = wb.documents(db, QUOTE)["lines"][1]
            doc = wb.add_originals(db, QUOTE, panel["key"], {
                "revision": panel["revision"], "revisionLabel": "B2",
                "files": [{"name": "端子安装板-B2.pdf", "part": "pdf"}],
            }, {"pdf": drawing("B2")})
            panel = doc["lines"][1]
            doc = wb.save_line(db, QUOTE, panel["key"], {
                "status": "confirmed", "revision": panel["revision"], "fields": panel["fields"],
            })
            send(db, doc, doc["lines"][1])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    seed(parser.parse_args().database)
