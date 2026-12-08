"""Version-specific catalogue and selection history within the technical queue."""

import json

import price_library
from workspace_common import need


def references(db, company, key=None, *, member=None, team=None):
    # Older handoffs did not store the catalogue ID in the packet. The current
    # line can supply it only while it is still the exact handed-off revision.
    office_scope = ("""AND EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=:team)
                        AND (t.state='pending' OR t.assignee=:member)""" if team is not None else "")
    return db.execute(
        f"""SELECT t.id AS task_id, t.quote_id, t.line_id, t.state, t.return_kind,
                  q.code AS quote_code, l.ordinal AS line_number, e.at AS used_at,
                  json_extract(t.packet, '$.original.revisionLabel') AS drawing_revision,
                  json_extract(part.value, '$.id') AS model_id,
                  json_extract(part.value, '$.version') AS model_version,
                  json_extract(part.value, '$.perUnit') AS per_unit,
                  json_extract(part.value, '$.unit') AS unit
           FROM engineering_tasks t
           JOIN quotes q ON q.id=t.quote_id AND q.company=t.company
           JOIN lines l ON l.quote_id=t.quote_id AND l.id=t.line_id
           LEFT JOIN engineering_events e ON e.task_id=t.id AND e.version=1 AND e.action='销售交接'
           JOIN json_each(CASE WHEN l.revision=t.input_revision
                THEN json_extract(l.fields, '$.catalogParts') ELSE json_extract(t.packet, '$.parts') END) AS parts
                ON parts.key IN ('accessory', 'auxiliary')
           JOIN json_each(parts.value) AS part
           WHERE t.company=:company
             {office_scope}
             AND json_type(part.value, '$.id')='text'
             AND json_type(part.value, '$.version') IN ('integer', 'null')
             AND (:key IS NULL OR json_extract(part.value, '$.id')=:key)
           ORDER BY e.at DESC, t.rowid DESC""",
        {"company": company, "key": key, "team": team, "member": member},
    )


def directory(db, company, member, *, team=None):
    quotes = {}
    for ref in references(db, company, member=member, team=team):
        identity = (ref["model_id"], ref["model_version"])
        quotes.setdefault(identity, {})[ref["quote_code"]] = None
    rows = db.execute(
        """SELECT c.id, c.kind, c.metadata, v.opened_at
           FROM price_catalog c
           LEFT JOIN price_recent_views v ON v.company=c.company AND v.item_id=c.id AND v.member=?
             AND v.model_version IS json_extract(c.metadata, '$.version')
           WHERE c.company=? AND c.archived=0 AND c.kind IN ('accessory', 'auxiliary')
           ORDER BY v.opened_at DESC, v.rowid DESC, c.kind, json_extract(c.metadata, '$.code'), c.id""",
        (member, company),
    )
    items = []
    for row in rows:
        meta = json.loads(row["metadata"])
        identity = (row["id"], meta["version"])
        items.append({
            "id": row["id"], "kind": row["kind"], "name": meta["name"], "code": meta["code"],
            "specification": meta["specification"], "version": meta["version"],
            "openedAt": row["opened_at"], "relatedQuotes": list(quotes.get(identity, ())),
        })
    return {"items": items}


def detail(db, company, member, key, version, *, root, covers, team=None):
    row = price_library.find(db, company, key)
    need(row["kind"] in price_library.MODEL_KINDS, "此档案不属于模型资料。", 404)
    record = price_library.public_record(row, root=root, covers=covers, view=True, editable=False)
    if team is not None:
        price_library.hide_prices(record)
    current = record["version"]
    need(version == ("" if current is None else str(current)), "此资料的版次已不可用。", 409)
    seen = db.execute(
        """SELECT opened_at FROM price_recent_views
           WHERE company=? AND member=? AND item_id=? AND model_version IS ?""",
        (company, member, key, current),
    ).fetchone()
    documents = {}
    uses = []
    for ref in references(db, company, key, member=member, team=team):
        if ref["model_version"] != current:
            continue
        reference = {
            "taskId": ref["task_id"], "quoteCode": ref["quote_code"], "lineNumber": ref["line_number"],
            "drawingRevision": ref["drawing_revision"], "state": ref["state"],
            "resubmitted": ref["state"] == "pending" and bool(ref["return_kind"]),
        }
        documents.setdefault((ref["quote_id"], ref["line_id"]), reference)
        if ref["used_at"] and len(uses) < 8:
            uses.append({
                **reference, "at": ref["used_at"], "perUnit": ref["per_unit"], "unit": ref["unit"],
                "action": "随报价交接",
            })
    return {
        "record": record, "openedAt": seen["opened_at"] if seen else None,
        "documents": list(documents.values()), "uses": uses,
    }
