"""Install the published fictional workbench sample in a local developer database."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / part) for part in ("server", "tests")]
import selection_fixture
import workbench

COLUMNS = {
    "customers": "id company serial owner name_key revision data",
    "customer_changes": "company customer_id revision recorded_at fields",
    "quotes": "id company owner code header",
    "office_quote_teams": "quote_id team",
    "lines": "quote_id id ordinal seed fields status revision reason updated",
    "files": "id quote_id line_id meta content",
    "costing": "id quote_id line_id revision snapshot received",
    "quote_review_rounds": "quote_id round version reason reviewer returned_at previous_snapshot submitted_at submitted_snapshot",
    "quote_versions": "id company quote_id number snapshot approved_at approved_by approval_ref",
    "quote_dispatches": "version_id company occurred_at channel recipient owner recorded_at",
    "quote_followups": "version_id company id line_id outcome note next_at owner recorded_at",
    "contract_documents": "company id owner source_sha256 snapshot",
    "quote_sales_orders": "company id version_id confirmed_at snapshot direct_contract direct_owner direct_team direct_customer",
    "contract_order_links": "company order_id contract_id",
    "order_work": "company number document",
    "order_files": "company number id name mime content",
}

DRAWING = re.compile(r"[A-Z][0-9]")


def fixture_bytes(key):
    if key == "b1-review":
        return selection_fixture.drawing() + b'\n% B1 review\n'
    if key == "dxf":
        return selection_fixture.fixture()[1]["cad"]
    kind, revision = key.split(":", 1)
    if kind not in {"assembly", "mounting"} or not DRAWING.fullmatch(revision):
        raise ValueError("未知的演示图纸。")
    return selection_fixture.drawing(revision, mounting_supplement=kind == "mounting")


def substitute(value, members):
    if isinstance(value, dict):
        return {substitute(key, members): substitute(item, members) for key, item in value.items()}
    if isinstance(value, list):
        return [substitute(item, members) for item in value]
    return members.get(value, value) if isinstance(value, str) else value


def import_demo(database, expected_key=None):
    sample = json.loads((ROOT / "local-tools" / "demo" / "workbench-20261217.json").read_text(encoding="utf-8"))
    if sample["schemaVersion"] != 1 or set(sample["tables"]) - COLUMNS.keys():
        raise ValueError("演示样例格式不兼容。")
    if not database.is_file():
        raise ValueError("请先用本地开发启动器初始化工作区。")
    with closing(workbench.connect(database)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        marker = db.execute("SELECT workspace_key FROM nodo_dev_workspace").fetchone()
        if not marker or expected_key is not None and marker[0] != expected_key:
            raise ValueError("仅支持当前项目的本地开发工作区。")
        members = {"member:" + row["username"]: row["id"] for row in db.execute(
            "SELECT id, username FROM office_accounts WHERE username LIKE 'dev-%' AND active=1"
        )}
        if not set(sample["members"]).issubset(members):
            raise ValueError("演示工作区缺少样例用到的开发角色。")
        if db.execute("SELECT 1 FROM quotes WHERE json_extract(header,'$.source')=?", (sample["source"],)).fetchone():
            return False
        for table, spec in COLUMNS.items():
            columns = spec.split()
            rows = []
            for original in sample["tables"].get(table, []):
                row = substitute(original, members)
                rows.append([
                    fixture_bytes(row[key]) if key == "content"
                    else json.dumps(row[key], ensure_ascii=False) if isinstance(row[key], (dict, list))
                    else row[key]
                    for key in columns
                ])
            if rows:
                db.executemany(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)})", rows)
        if sample["tables"].get("quote_sales_orders"):
            db.execute("INSERT OR IGNORE INTO quote_order_sources(company) VALUES (?)", (workbench.COMPANY,))
    return True


if __name__ == "__main__":
    import dev_server

    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    folder = dev_server.state_dir()
    imported = import_demo(folder / "workspace.sqlite3", folder.name)
    print("已导入发布版演示样例。" if imported else "当前开发库已有同一批演示样例。")
