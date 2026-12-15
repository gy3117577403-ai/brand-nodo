from pathlib import Path
import json
import tempfile
import unittest

from test_material_catalog import A, B, C, D, mat, seed, wb
from workspace_common import Problem


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "catalog.sqlite3"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.company = wb.COMPANY

    def view(self):
        return mat.directory_view(self.db, self.company)

    def entries(self):
        return {e["key"]: e for e in self.view()["entries"]}

    def send(self, action, **values):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            payload = dict(action=action, **values)
            plan = mat.plan(self.db, self.company, payload, False)
            return mat.apply(self.db, self.company, dict(payload, check=plan["check"]), False, "staff", wb.now())

    def manage(self, task, kind, *keys, **values):
        return self.send("directory", task=task, kind=kind, keys=list(keys), revision=self.view()["revision"], **values)

    def pick(self, model):
        return set(mat.incompatible(self.db, self.company, {"model": model}, [A, B, C, D]))

    def test_read_only_and_category_lifecycle(self):
        before = [tuple(row) for row in self.db.execute("SELECT * FROM price_catalog ORDER BY id")]
        self.assertIn("~柜内安装", self.entries())
        self.assertFalse(self.db.execute("SELECT * FROM material_directory_entries").fetchall())
        self.assertEqual(mat.directory_view(self.db, "other")["items"], [])
        self.manage("add", "category", name="新分类", scope="both")
        self.assertIn("~新分类", self.entries())
        result = self.manage("edit", "category", "~柜内安装", name="门内安装", scope="accessory")
        self.assertEqual(result["count"], 2)
        self.assertEqual(self.view()["items"][0]["category"], "门内安装")
        self.assertEqual(len([e for e in self.entries().values() if e["name"] == "门内安装"]), 1)
        self.send("restore", batch=result["id"])
        self.assertEqual(self.view()["items"][0]["category"], "柜内安装")
        self.manage("merge", "category", "~柜内安装", "~锁具与门控", to="~新分类")
        self.assertEqual(sum(row["category"] == "新分类" for row in self.view()["items"]), 3)
        with self.assertRaises(Problem):
            self.manage("delete", "category", "~新分类")
        with self.assertRaises(Problem):
            self.manage("edit", "category", "~新分类", name="新分类", scope="auxiliary")
        result = self.manage("delete", "category", "~新分类", clear=True)
        self.assertEqual(self.view()["items"][0]["category"], "")
        self.assertEqual(self.entries()["~新分类"]["status"], "deleted")
        self.send("restore", batch=result["id"])
        self.assertEqual(self.view()["items"][0]["category"], "新分类")
        self.assertEqual(before, [tuple(row) for row in self.db.execute("SELECT * FROM price_catalog ORDER BY id")])

    def test_strict_and_old_codes_resolve_after_edit(self):
        self.send("scope", ids=[A], mode="append", targets=["AE-101"])
        self.send("scope", ids=[B], mode="append", targets=["AE"])
        self.send("scope", ids=[C], mode="all")
        self.manage("strict", "family", "AE", enable=True)
        self.manage("edit", "model", "AE-101", name="样例单开门", code="AX-11", parent="AE")
        self.manage("edit", "family", "AE", name="样例系列", code="AX")
        for model in ["AE-101", "AX-11", "AE_SINGLE"]:
            self.assertEqual(self.pick(model), {D})
        self.assertEqual(self.pick("AE-202"), {A, D})
        with self.assertRaises(Problem):
            self.manage("add", "model", parent="JE", code="AE-101", name="重复")
        self.manage("edit", "model", "AE-101", parent="JE", name="改组", code="AX-11")
        self.assertEqual(self.pick("AE-101"), {B})
        self.assertEqual(self.entries()["AE-101"]["parent"], "JE")
        with self.assertRaises(Problem):
            self.manage("delete", "family", "AE")

    def test_disable_delete_transfer_and_restore(self):
        self.send("scope", ids=[A], mode="replace", targets=["AE-101"])
        self.manage("disable", "family", "AE", "JP")
        self.assertEqual(self.pick("AE-101"), {A})
        self.assertNotIn("AE", [e["code"] for e in mat.catalog(self.db, self.company)["families"]])
        self.manage("enable", "family", "AE", "JP")
        self.assertEqual(self.pick("AE-101"), set())
        with self.assertRaises(Problem):
            self.manage("delete", "model", "AE-101")
        result = self.manage("delete", "model", "AE-101", to="AE-202")
        self.assertEqual(self.pick("AE-101"), {A})
        self.assertEqual(self.pick("AE-202"), set())
        self.assertEqual(self.pick("JA"), {A})
        self.send("restore", batch=result["id"])
        self.assertEqual(self.pick("AE-202"), {A})
        self.assertEqual(self.entries()["AE-101"]["status"], "active")

    def test_historical_model_archive_and_later_undo_conflict(self):
        import uuid
        with self.db:
            wb.engineering_projects.create(self.db, self.company, "operator", dict(id=str(uuid.uuid4()), name="样例",
                model="AE-202", dimensions=dict(width="1000", height="700", depth="300"), material="SECC", thickness="1.5"))
        self.manage("delete", "model", "AE-202")
        self.assertEqual(self.entries()["AE-202"]["status"], "disabled")
        created = self.manage("add", "family", code="X", name="箱 X")
        self.manage("add", "model", code="X-1", parent="X", name="型号 X")
        with self.assertRaises(Problem):
            self.send("restore", batch=created["id"])
        self.assertIn("X-1", self.entries())

    def test_reorder_pin_restore_and_stale_edit(self):
        old = self.view()
        self.manage("order", "family", "JE", anchor="AE", after=False)
        self.assertEqual(self.view()["entries"][0]["key"], "JE")
        moved = self.manage("pin", "family", "AE")
        self.assertEqual(self.view()["entries"][0]["key"], "AE")
        self.send("restore", batch=moved["id"])
        self.assertEqual(self.view()["entries"][0]["key"], "JE")
        with self.assertRaises(Problem):
            self.send("directory", revision=old["revision"], task="disable", keys=["AE"], kind="family")
        with self.assertRaises(Problem):
            self.manage("order", "model", "AE-101", anchor="JE")
        self.assertEqual(self.entries()["AE"]["status"], "active")

    def test_category_scope_and_transfer_cannot_rewrite_prices(self):
        self.manage("add", "category", name="自制专用", scope="accessory")
        with self.assertRaises(Problem):
            self.send("category", ids=[C], category="自制专用")
        with self.assertRaises(Problem):
            self.manage("merge", "category", "~柜内安装", "~锁具与门控", to="~自制专用")
        self.manage("delete", "category", "~柜内安装", to="~自制专用")
        self.assertEqual(self.view()["items"][0]["category"], "自制专用")
        self.assertEqual([r["id"] for r in self.view()["items"] if not r["category"]], [])
        self.assertNotIn("price", json.dumps(self.view()))

    def test_saved_labels_and_restoration_match_the_effective_directory(self):
        first = self.send("scope", ids=[A], mode="replace", targets=["AE-101"])
        removed = self.manage("delete", "model", "AE-101", to="AE-202")
        restore = mat.plan(self.db, self.company, dict(action="restore", batch=removed["id"]), False)
        self.assertEqual(restore["changes"][0]["afterNames"], ["AE-101 单开门"])
        self.send("restore", batch=removed["id"])
        self.manage("edit", "model", "AE-101", parent="AE", code="NEW", name="新名称")
        history = {r["id"]: r for r in mat.history(self.db, self.company)["items"]}
        self.assertEqual(history[first["id"]]["changes"][0]["afterNames"], ["AE-101 单开门"])

    def test_old_category_survives_emptying_and_reuse_is_unambiguous(self):
        with self.db:
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,?,?,?)",
                            (self.company, A, "历史标签", "[]", 1))
        self.send("category", ids=[A], category="", clear=True, existingOnly=True)
        self.assertIn("~历史标签", self.entries())
        with self.assertRaises(Problem):
            self.send("category", ids=[A], category="没有的分类", existingOnly=True)
        changed = self.manage("edit", "category", "~历史标签", name="改名标签", scope="both")
        self.manage("add", "category", name="历史标签", scope="accessory")
        with self.assertRaises(Problem):
            self.send("restore", batch=changed["id"])
        self.assertEqual(sum(e["name"] == "历史标签" for e in self.entries().values()), 1)
        with self.assertRaises(Problem):
            self.manage("add", "category", name="历史标签", scope="both")

    def test_sibling_sorting_batch_archive_and_deletion_of_empty_categories(self):
        self.manage("add", "model", parent="AE", code="AE-303", name="样例")
        result = self.manage("order", "model", "AE-303", anchor="AE-101", after=False)
        self.assertEqual([e["code"] for e in mat.catalog(self.db, self.company)["families"][0]["models"]],
                         ["AE-303", "AE-101", "AE-202"])
        positions = {e["after"]["key"]: e["toPosition"] for e in mat.history(self.db, self.company)["items"][0]["directory"]}
        self.assertEqual(positions["AE-303"], 1)
        self.send("restore", batch=result["id"])
        self.manage("disable", "model", "AE-101", "AE-303")
        self.assertEqual([e["code"] for e in mat.catalog(self.db, self.company)["families"][0]["models"]], ["AE-202"])
        self.manage("enable", "model", "AE-101", "AE-303")
        self.manage("add", "category", name="空分类", scope="both")
        self.manage("delete", "category", "~空分类")
        self.assertEqual(self.entries()["~空分类"]["status"], "deleted")
        self.manage("enable", "category", "~空分类")
        self.assertEqual(self.entries()["~空分类"]["status"], "active")

    def test_category_move_does_not_widen_scope_and_inactive_cannot_be_assigned(self):
        self.send("move", ids=[A], kind="auxiliary")
        self.assertEqual(self.entries()["~柜内安装"]["scope"], "accessory")
        self.assertEqual(self.view()["items"][0]["category"], "柜内安装")
        self.manage("disable", "category", "~柜内安装")
        with self.assertRaises(Problem):
            self.send("category", ids=[B], category="柜内安装", existingOnly=True)
        self.send("scope", ids=[A], targets=["AE-202"], mode="replace")
        self.manage("disable", "family", "AE")
        with self.assertRaises(Problem):
            self.send("scope", ids=[B], targets=["AE-202"], mode="replace")
        self.assertEqual(self.view()["items"][0]["targets"], ["AE-202"])
        self.assertNotIn("柜内安装", [e["name"] for e in mat.catalog(self.db, self.company)["categories"]])
