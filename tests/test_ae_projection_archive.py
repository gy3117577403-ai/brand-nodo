"""Only a complete, previously unchecked AE book may advance without reconfiguration."""
from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import ae_sheet_bridge as bridge
from ae_projection_check import expected_projection
import engineering_drawings as drawings


class ProjectionArchiveTest(unittest.TestCase):
    def setUp(self):
        self.files = {"sheets.pdf": b"merged"}
        self.sheets, self.records = {}, []
        for i, (part, category) in enumerate(bridge.BOOK_PARTS.items(), 1):
            key, code = f"d{i}", f"TEST-{i}"
            name = bridge.SHEETS[part][0]
            ratio = bridge.SCALES[part][0]
            scale = bridge.sheet_scale(part, ratio)
            self.sheets[key] = dict(key=key, code=code, name=name, category=category, scale=scale, paper="A3")
            attrs = {"标记A": "V07", "图纸编号": code}
            record = dict(part=part, attributes=attrs, name=name, category=category, sheetStyle=bridge.STYLE,
                          plotRatio=ratio)
            if part == "assembly":
                record["bookHash"] = drawings.digest(self.files["sheets.pdf"])
            for ext, field in ((".pdf", "printHash"), (".dwg", "sha256"), (".svg", "standardPreviewHash")):
                data = (key + ext).encode()
                self.files[key + ext] = data
                record[field] = drawings.digest(data)
            self.records.append(record)

    def eligible(self, revision="V07"):
        raw = BytesIO()
        with ZipFile(raw, "w") as bundle:
            bundle.writestr("result.json", json.dumps(dict(drawings=self.records)))
        self.files["bundle.zip"] = raw.getvalue()
        return drawings._prior_prints(self.files.__getitem__, self.sheets, revision)

    def test_crossed_files_and_incomplete_result_are_rejected(self):
        self.assertTrue(self.eligible())
        for name in ("d7.pdf", "d7.dwg", "d7.svg", "sheets.pdf"):
            with self.subTest(name=name):
                original = self.files[name]
                self.files[name] = b"stale"
                self.assertFalse(self.eligible())
                self.files[name] = original
        self.assertFalse(self.eligible("V08"))
        self.records.pop()
        self.assertFalse(self.eligible())

    def test_checked_book_cannot_upgrade_twice_even_if_manifest_flag_is_lost(self):
        self.records[6]["projectionCheck"] = {}
        self.assertFalse(self.eligible())

    def test_archive_rebuilds_membership_from_model_and_rejects_missing_lower_tube(self):
        config = dict(kind="single", version=2, templateId="AE-SINGLE-02")
        request = dict(drawingProject=True, parameters=dict(width=400, height=570, depth=250,
                                                            configuration=config))
        pieces = {}
        for key in ("top", "bottom", "wrap", "mount", "door", "hinge_bottom", "hinge_top",
                    "brace_left", "brace_right"):
            z = 90 if key == "hinge_top" else 0
            pieces[key] = dict(id=key, bounds=[[0, 0, z], [10, 10, z + (100 if key == "door" else 10)]])
        mesh = dict(parts=list(pieces.values()))
        records = [dict(part=k, projectionCheck=expected_projection(k, pieces)) for k in bridge.BOOK_PARTS]
        sheets = [{} for _ in records]
        drawings._verify_projections(records, sheets, mesh, request)
        self.assertTrue(all(t["projectionEdition"] == bridge.PROJECTION_EDITION for t in sheets))
        old = [r for r in records if r["part"] in bridge.PARTS]
        with self.assertRaisesRegex(ValueError, "标准图投影核对不完整"):
            drawings._verify_projections(old, [{} for _ in old], mesh, request)
        for view in ("front", "left", "section"):
            with self.subTest(view=view):
                broken = deepcopy(records)
                record = next(r for r in broken if r["part"] == "door_weld")
                record["projectionCheck"][view].remove("hinge_bottom")
                with self.assertRaisesRegex(ValueError, "门板焊接图"):
                    drawings._verify_projections(broken, sheets, mesh, request)
        with self.assertRaisesRegex(ValueError, "重复"):
            drawings._verify_projections(records, sheets, dict(parts=mesh["parts"] * 2), request)


if __name__ == "__main__":
    unittest.main()
