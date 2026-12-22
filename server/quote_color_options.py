"""Personal color choices for sales quotation entry."""
from customers import normalized
from workspace_common import need, string

BASE = "/api/quote-color-options"
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_color_options(
    company TEXT NOT NULL, owner TEXT NOT NULL, color_key TEXT NOT NULL,
    label TEXT NOT NULL, hidden INTEGER NOT NULL,
    PRIMARY KEY(company,owner,color_key)
);
"""


def choices(db, company, owner):
    rows = db.execute("""SELECT label,hidden FROM quote_color_options
                         WHERE company=? AND owner=? ORDER BY color_key""", (company, owner))
    result = {"saved": [], "hidden": []}
    for row in rows:
        result["hidden" if row["hidden"] else "saved"].append(row["label"])
    return result


def change(db, company, owner, data):
    action = data.get("action")
    need(action in ("save", "remove"), "请选择色号操作。")
    label = string(data.get("color"), 80)
    key = normalized(label).replace(" ", "")
    need(key and not any(ord(char) < 32 for char in label), "请输入有效色号。")
    db.execute("""INSERT INTO quote_color_options(company,owner,color_key,label,hidden) VALUES(?,?,?,?,?)
                  ON CONFLICT(company,owner,color_key) DO UPDATE SET label=excluded.label,hidden=excluded.hidden""",
               (company, owner, key, label, action == "remove"))
    return choices(db, company, owner)
