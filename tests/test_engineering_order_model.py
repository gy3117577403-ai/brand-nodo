"""Check the formal order project in isolation, without assigning a presales task."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

from selection_fixture import wb
from sales_engineering_fixture import BOX, seed_assembly
import engineering_cabinet as cabinet
import engineering_order_model as order
import engineering_projects as projects
import sales_assembly
import sales_mount
from workspace_common import Problem


class OrderProjectTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "order.db"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        seed_assembly(self.db, wb.COMPANY, stainless=True)
        fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE", doorHinge="",
                      width="1000", height="800", depth="300", thickness="1.5", quantity="2", unit="台",
                      material="SECC", mountMaterial="galvanized", finish="平光")
        sales_mount.apply(fields)
        fields["catalogParts"] = sales_assembly.quote_picks(
            self.db, wb.COMPANY, fields, {"accessory": [dict(id=BOX, revision=1, perUnit=2)]},
            {}, confirm=True, freeze_at=wb.now())
        self.fields = fields
        self.key = str(uuid.uuid4())
        self.db.execute(
            "INSERT INTO engineering_model_projects(id,company,member,name,initial,created) VALUES(?,?,?,?,?,?)",
            (self.key, wb.COMPANY, "maker", "order", wb.encoded(order.initial(fields)), wb.now()))
        self.enterContext(patch.object(cabinet, "worker_state", return_value="online"))
        self.enterContext(patch.object(cabinet.cad_runtime, "problem", return_value=""))

    def row(self):
        return projects.find(self.db, wb.COMPANY, "maker", self.key)[0]

    def ready(self):
        self.db.execute(f"UPDATE {cabinet.WORKSPACE_PREVIEWS} SET state='ready' WHERE task_id=?", (self.key,))
        preview = projects.active_model(self.db, self.row(), None)
        source = cabinet.preview_summary(preview)
        draft = {k: source[k] for k in ("model", "doorHinge", "sheetStock", "parts", "fixingSettings",
                                        "lockRules", "hingeSettings", "holes") if k in source}
        draft["dimensions"] = {k: str(n) for k, n in source["dimensions"].items()}
        return preview, draft

    def save(self, active, draft):
        row = self.row()
        projects.save_draft(self.db, row, None, dict(version=row["draft_version"],
                                                     base=projects.basis(None, active), value=draft))
        return self.row()

    def test_duplicate_start_and_revisions_keep_the_authorized_order_selection(self):
        row = self.row()
        self.assertEqual(order.enqueue(self.db, row, self.fields, None), 1)
        self.assertEqual(order.enqueue(self.db, row, self.fields, None), 1)
        active, draft = self.ready()
        self.assertEqual(order.enqueue(self.db, row, self.fields, None), 1)
        self.assertEqual(len(cabinet.previews(self.db, self.key, workspace=True)), 1)
        self.assertFalse(self.db.execute("SELECT 1 FROM engineering_tasks").fetchone())
        self.assertNotIn("unitPrice", row["initial"] + active["payload"])
        self.assertEqual([(p["id"], p["perUnit"]) for p in draft["parts"]], [(BOX, 2)])
        self.assertFalse(order.requires_change(self.db, self.save(active, draft)))
        draft["parts"][0]["perUnit"] = 1
        row = self.save(active, draft)
        summary = order.change_summary(self.db, row)
        self.assertIn(draft["parts"][0]["code"], summary)
        self.assertIn("2件/台 → 1件/台", summary)
        res = projects.generate(self.db, row, None, row["draft_version"], None, wb.standard_parts)
        projects.generate(self.db, row, None, row["draft_version"], None, wb.standard_parts,
                          confirmation=res["confirmation"])
        second, draft = self.ready()
        self.assertEqual(second["revision"], 2)
        self.assertEqual(draft["parts"][0]["perUnit"], 1)
        self.assertFalse(order.requires_change(self.db, self.save(second, draft)))
        draft["dimensions"]["width"] = "1100"
        self.assertIn("柜宽 1000 mm → 1100 mm", order.change_summary(self.db, self.save(second, draft)))

    def test_only_physical_changes_need_sales_review_after_a_price_update(self):
        order.enqueue(self.db, self.row(), self.fields, None)
        active, draft = self.ready()
        self.db.execute("UPDATE price_catalog SET price='37.50', revision=revision+1 WHERE company=? AND id=?",
                        (wb.COMPANY, BOX))
        draft["holes"] = [dict(id="H71", type="circle", diameter=8, face="back", u=160, v=250)]
        self.assertFalse(order.requires_change(self.db, self.save(active, draft)))
        draft["sheetStock"]["body"]["thickness"] = 1.75
        row = self.save(active, draft)
        self.assertIn("1.75 mm", order.change_summary(self.db, row))
        self.assertEqual(json.loads(row["draft"])["holes"][0]["id"], "H71")
        self.assertFalse(cabinet.preview_summary(active)["holes"])

    def test_project_cannot_be_replaced_or_deleted_via_local_actions(self):
        with self.assertRaises(Problem):
            order.enqueue(self.db, self.row(), dict(self.fields, width="999"), None)
        with self.assertRaises(Problem):
            projects.delete_local(self.db, wb.COMPANY, "maker", self.key)
        self.assertIsNotNone(self.row())
        self.assertFalse(cabinet.previews(self.db, self.key, workspace=True))
