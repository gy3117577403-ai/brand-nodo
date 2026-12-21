"""Restore the published 61201 interface fixture in a fresh developer workspace."""

import json
from pathlib import Path

import messages
from import_workbench_demo import COLUMNS, fixture_bytes, substitute


SNAPSHOT = Path(__file__).with_name("demo") / "workbench-20161218.json"
TABLES = {
    **COLUMNS,
    "quote_customer_links": "company request_id actor customer_id changed_at fingerprint customer_revision created_customer",
    "message_rooms": "company id kind title owner created team pair source ref task revision",
    "message_members": "company room person cursor pinned muted opened",
    "message_posts": "seq company room author sent body mentions parent nonce checksum",
    "message_files": "company id post name size mime content thumb",
    "price_catalog": "company id kind metadata price basis note revision archived",
    "material_assignments": "company item category targets version",
}
JSON_FIELDS = {
    "data", "fields", "header", "seed", "meta", "snapshot", "previous_snapshot", "submitted_snapshot",
    "document", "pair", "mentions", "metadata", "targets",
}


def restore(db):
    if db.execute("SELECT 1 FROM quotes LIMIT 1").fetchone() or db.execute("SELECT 1 FROM customers LIMIT 1").fetchone():
        raise ValueError("发布样例仅可用于全新的开发工作区。")
    payload = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    tables = payload["tables"]
    required_tables = TABLES.keys() - {"material_assignments"}
    if payload["schemaVersion"] != 1 or not required_tables <= tables.keys() <= TABLES.keys():
        raise ValueError("61201 发布样例格式不兼容。")
    people = {"member:" + row["username"]: row["id"] for row in db.execute(
        "SELECT id,username FROM office_accounts WHERE active=1"
    )}
    if not set(payload["members"]).issubset(people):
        raise ValueError("开发工作区缺少发布样例用到的岗位。")
    for table, spec in TABLES.items():
        columns = spec.split()
        statement = f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)})"
        for original in tables.get(table, []):
            row = substitute(original, people)
            if table == "message_rooms":
                if row["id"] == messages.BULLETIN:
                    continue  # The schema initialization has already created the company bulletin.
                if row["pair"]:
                    row["pair"] = [row["pair"][0], *sorted(row["pair"][1:])]
            if "content" in row:
                row["content"] = row["content"].encode("utf-8") if table == "message_files" else fixture_bytes(row["content"])
            db.execute(statement, [
                json.dumps(row[key], ensure_ascii=False, separators=(",", ":"))
                if isinstance(row[key], (list, dict)) else row[key] for key in columns
            ])
    db.executemany("INSERT OR IGNORE INTO quote_order_sources(company) VALUES (?)",
                   [(row["company"],) for row in payload["tables"]["quote_sales_orders"]])
