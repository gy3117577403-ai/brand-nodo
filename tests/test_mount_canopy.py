"""Only in-memory trials, no file writes to the working catalog."""
import unittest
import test_mount_supports as fx
from workspace_common import Problem


class CanopyTests(unittest.TestCase):
    def setUp(self):
        self.f = fx.SupportTests()
        self.addCleanup(self.f.doCleanups)
        self.f.setUp()

    def request(self, scope=fx.kit.LEFT):
        return self.f.source.request("weld", scope)

    def move(self, name, inside=False):
        req = self.request()
        sheet = self.f.trial(req)
        layout = dict(across="center",vertical="center",fit="extend",measure="edge",gap=0,clearance=0,seat="model")
        choice = dict(kind="panel",board=name,inside=inside,x=0,y=0,turn=2,layout=layout)
        return dict(req,operation="place",placement=choice,supportToken=sheet["support"]["token"])

    def test_move_change_size_restore(self):
        top = self.f.save(dict(self.request(),moves={"0":[0,0,0,0,0,2]}))
        data = self.move("door")
        saved = self.f.save(data)
        self.assertEqual(saved["state"],"pending")
        self.assertEqual(saved["edition"]["roofTop"],top["edition"])
        with self.assertRaises(Problem):
            self.f.save(data)
        req = self.request()
        req["dims"]["width"] = 750
        sheet = self.f.trial(req)
        row = fx.supports.row_of(sheet,"weld")
        self.assertEqual(row["fitting"]["canopy"]["width"],760)
        self.assertEqual(row["fitting"]["datum"]["pin"],[380,135,0])
        self.assertEqual(row["fitting"]["datum"]["surface"],"door")
        self.assertFalse(sheet["fixingPlan"]["holes"])
        self.assertFalse(sheet.get("reviewPlate"))
        self.assertFalse(any(p["kind"]=="weld" for p in sheet["fixingPlan"]["outfit"]["parts"]))
        self.assertTrue(self.f.trial(self.request(fx.kit.RIGHT))["reviewPlate"])
        choice = self.move("top")
        del choice["placement"]["inside"]
        with self.assertRaises(Problem):
            self.f.save(choice)
        self.f.save(self.move("top"))
        original = self.f.trial(self.request())
        self.assertEqual(original["support"]["topMove"],[0,0,0,0,0,2])
        self.assertEqual(len(original["fixingPlan"]["outfit"]["parts"][0]["points"]),4)
        self.assertEqual(fx.reviews.index(self.f.db,fx.kit.COMPANY)["weld"][fx.kit.LEFT]["history"][2]["state"],"confirmed")

    def test_inside_and_invalid_carrier(self):
        # Selection itself is unrestricted. The original cabinet's mounting
        # plate blocks this inward-facing position, so it must not publish.
        with self.assertRaisesRegex(Problem,"安装板占用空间重叠"):
            self.f.save(self.move("top",True))
        self.f.save(self.move("door",True))
        sheet = self.f.trial(self.request())
        self.assertEqual(fx.supports.row_of(sheet,"weld")["fitting"]["rules"]["AE-101"]["side"],"inside")
        with self.assertRaises(Problem):
            self.f.save(self.move("unknown"))
        with self.assertRaises(Problem):
            self.f.save(self.move("mount",True))
        data = self.move("back")
        data["placement"]["x"] = 2000
        with self.assertRaises(Problem):
            self.f.save(data)
