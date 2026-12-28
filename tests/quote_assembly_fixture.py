"""A disposable sales workspace with only synthetic assembly and rate records."""
import json
import os
import sys
from pathlib import Path

from selection_fixture import wb
from sales_engineering_fixture import BOX, match_ae_supplies, match_part, seed_assembly


def preview_assets(db):
    """Optionally link one local A4 model to the fictional box, without importing a price database."""
    names = ("NODO_TEST_MODEL_ROOT", "NODO_TEST_MODEL_ASSET", "NODO_TEST_VIEWER")
    values = [os.getenv(name) for name in names]
    if not any(values):
        return None, None
    if not all(values):
        raise ValueError("Supply all three preview settings: " + ", ".join(names))
    root, asset, viewer = values
    root, viewer = Path(root).resolve(strict=True), Path(viewer).resolve(strict=True)
    if not viewer.is_file() or not all(wb.price_library.asset_path(root, asset, kind) for kind in ("mesh", "thumbnail")):
        raise ValueError("Expected a local viewer, A4 mesh and matching thumbnail")
    metadata = wb.price_library.metadata_for(wb.price_library.find(db, wb.COMPANY, BOX))
    metadata.update(asset=asset, thumbnail=True, modelStatus="available")
    db.execute("UPDATE price_catalog SET metadata=? WHERE company=? AND id=?",
               (json.dumps(metadata), wb.COMPANY, BOX))
    return root, viewer


def seed_sales_assembly(db, directory, *, with_rules=True):
    if "--supplied-standards" in sys.argv or "--inner" in sys.argv:
        catalog = Path(__file__).resolve().parents[1] / "data/price-library/catalog.sql"
        db.executescript(catalog.read_text(encoding="utf8"))
        db.execute("BEGIN")
        match_ae_supplies(db, wb.COMPANY)
        if "--inner" in sys.argv:
            import mount_stud_rule
            panel = mount_stud_rule.register_inner(db, wb.COMPANY, "fixture", wb.now())
            leaf, = db.execute("SELECT id FROM price_catalog WHERE company=? AND json_extract(metadata, '$.code')=?",
                               (wb.COMPANY, panel["codes"]["leaf"])).fetchone()
            match_part(db, wb.COMPANY, key=leaf, scope="AE-101:left")
            return
        # Two fitted candidates, only the document box can be sold as an add-on.
        for key in ("accessory-rate-2", "auxiliary-model-30209000002"):
            match_part(db, wb.COMPANY, key=key, scope="AE-101:left")
        return
    # This subprocess runs only the --assembly fixture. Keep its cabinet rate deterministic.
    rates = directory / "assembly-rates.json"
    rows = [dict(series="JA", material=grade, width=1000, height=800, depth=300, unitPrice=price, serial=serial)
            for serial, (grade, price) in enumerate((("SECC", 1000), ("SUS304/SUS316", 1500)), 1)]
    rates.write_text(json.dumps(dict(rows=rows)), encoding="utf-8")
    wb.quick_quote.FACE_PRICES = rates
    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="sheet", price="5", basis="参考价", note="合成板材", details=dict(category="冷轧板", code="SPCC")))
    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="coating", price="5", details=dict(specification="平光")))
    if with_rules:
        seed_assembly(db, wb.COMPANY, stainless=True, pending_review="--pending-review" in sys.argv)
        if "--pending-review" in sys.argv:
            # Start without an active match. Only the technical match changes
            # while the browser is running, never the whole-part review.
            match_part(db, wb.COMPANY, matched=False)
        if "--door-lock" in sys.argv:
            from test_sales_door_lock import seed_locks
            seed_locks(db, wb.COMPANY)
