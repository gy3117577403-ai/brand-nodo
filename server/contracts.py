"""Contract documents awaiting verification, independent of sales orders."""

import json
import re

from workspace_common import encoded, need, string

BASE = "/api/contracts"
SCHEMA = """
CREATE TABLE IF NOT EXISTS contract_documents(
    company TEXT NOT NULL, id TEXT NOT NULL, owner TEXT, source_sha256 TEXT NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY(company,id)
);
"""


def list_documents(db, company, owner=None):
    sql = "SELECT id,owner,snapshot FROM contract_documents WHERE company=?"
    params = (company,)
    if owner is not None:
        sql += " AND owner=?"
        params += (owner,)
    return [
        {**json.loads(row["snapshot"]), "id": row["id"], "owner": row["owner"]}
        for row in db.execute(sql + " ORDER BY id DESC", params)
    ]


def import_documents(db, company, manifest):
    need(isinstance(manifest, dict)
         and manifest.get("documentType") == "sales-order-source-candidates-not-an-import-file"
         and isinstance(manifest.get("candidates"), list), "合同资料清单格式无效。")
    seen = set()
    for item in manifest["candidates"]:
        need(isinstance(item, dict) and item.get("recordKind") == "CONTRACT_DOCUMENT_NOT_VERIFIED_SALES_ORDER",
             "清单须包含待核对的合同资料。")
        contract_id = string(item.get("contractNumber"), 100)
        customer = string(item.get("customer"), 200)
        need(contract_id and customer, "合同编号和客户不能为空。")
        need(contract_id not in seen, "清单中存在重复的合同编号。")
        seen.add(contract_id)
        amount = item.get("contractAmountCents")
        need(type(amount) is int and 0 <= amount <= 9_007_199_254_740_991, "合同金额无效。")
        source = item.get("source")
        need(isinstance(source, dict), "合同来源无效。")
        digest = string(source.get("sha256"), 64).lower()
        need(re.fullmatch(r"[0-9a-f]{64}", digest), "合同来源校验值无效。")
        issues = item.get("reviewIssues", [])
        need(isinstance(issues, list), "合同核对备注无效。")
        snapshot = {
            "customer": customer,
            "project": string(item.get("projectAsWritten"), 300),
            "status": "待核对",
            "amount": amount / 100,
            "sourceQuoteNumber": string(item.get("sourceQuoteNumber"), 100),
            "reviewIssues": [string(issue, 500) for issue in issues],
        }
        db.execute(
            """INSERT INTO contract_documents(company,id,source_sha256,snapshot) VALUES(?,?,?,?)
               ON CONFLICT(company,id) DO UPDATE SET source_sha256=excluded.source_sha256,snapshot=excluded.snapshot""",
            (company, contract_id, digest, encoded(snapshot)),
        )
