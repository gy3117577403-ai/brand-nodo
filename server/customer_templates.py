"""Reusable contract template files attached to private customer archives."""

from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

import accounts
from contracts import customer_template_upload
from workspace_common import need, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS customer_contract_templates (
    company TEXT NOT NULL,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    digest TEXT NOT NULL,
    content BLOB NOT NULL,
    uploaded_at TEXT NOT NULL,
    PRIMARY KEY(company,customer_id,id),
    UNIQUE(company,customer_id,name,digest)
);
"""

SUMMARY = "id,name,length(content) AS size,uploaded_at AS uploadedAt"
TABLE = "customer_contract_templates"


def archive(desk, customer_id, *, write=False):
    need(desk.actor, "当前账号无权访问客户合同模板。", 403)
    customer = desk.view(desk.row(customer_id))
    need(not customer.get("poolTeam"), "请先完成公海客户认领。", 403)
    if write:
        need(customer["canEdit"], "当前账号无权上传该客户的合同模板。", 403)
    return customer["id"]


def listing(desk, customer_id):
    key = archive(desk, customer_id)
    return [dict(row) for row in desk.db.execute(
        f"SELECT {SUMMARY} FROM {TABLE} WHERE company=? AND customer_id=? ORDER BY uploaded_at DESC, rowid DESC",
        (desk.company, key),
    )]


def save(desk, customer_id, data):
    key = archive(desk, customer_id, write=True)
    name, mime, content = customer_template_upload(data)
    digest = sha256(content).hexdigest()
    scope = (desk.company, key, name, digest)
    result = desk.db.execute(
        f"""INSERT INTO {TABLE}(company,customer_id,name,digest,id,mime,content,uploaded_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(company,customer_id,name,digest) DO NOTHING""",
        (*scope, str(uuid4()), mime, content, datetime.now(timezone.utc).isoformat()),
    )
    if result.rowcount:
        accounts.audit(desk.db, desk.me, "上传客户合同模板", key)
    return dict(desk.db.execute(
        f"SELECT {SUMMARY} FROM {TABLE} WHERE company=? AND customer_id=? AND name=? AND digest=?", scope,
    ).fetchone())


def download(desk, customer_id, template_id):
    key = archive(desk, customer_id)
    result = desk.db.execute(
        f"SELECT name,mime,content FROM {TABLE} WHERE company=? AND customer_id=? AND id=?",
        (desk.company, key, uid(template_id)),
    ).fetchone()
    need(result, "在该客户档案中找不到此合同模板。", 404)
    return tuple(result)
