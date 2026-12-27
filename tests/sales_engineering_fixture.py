"""Fictional AE sales catalog with one approved add-on and priced standard parts."""
import json

from selection_fixture import wb
import mount_directory
import mount_reviews


BOX = "accessory-rate-9101"
UNMATCHED = "accessory-rate-9102"


def seed_assembly(db, company, *, stainless=False, pending_review=False):
    """Use the same test IDs and quantities as the sales assembly acceptance fixture."""
    def add(key, name, code, targets, price="2.00", specification="普钢配置", **extra):
        metadata = dict(name=name, code=code, specification=specification, unit="件", measure="piece",
                        category="柜内安装", selectable=True, version=1, salesPrice=price, **extra)
        db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                   "VALUES(?,?,?,?,?,'业务价','',1)",
                   (company, key, key.split("-")[0], json.dumps(metadata), price))
        db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",
                   (company, key, json.dumps(targets)))

    for i, part in enumerate(wb.AE_POLICY["parts"], 9200):
        variant = part["code"] in wb.material_standards.GROUPS
        add(f"auxiliary-rate-{i}", part["name"], part["code"], ["AE"],
            specification="普钢配置" if variant or not stainless else "通用")
        if stainless and variant:
            add(f"auxiliary-rate-{i+100}", part["name"], part["code"], ["AE"], specification="不锈钢配置")
    add(BOX, "试装资料盒", "JN-ATT-011", ["AE-202"], "12.50",
        specification="通用" if pending_review else "普钢配置",
        modelCode="JN-ATT-011", asset="fixture-a4", mesh=True)
    add(UNMATCHED, "未匹配附件", "FIXTURE-UNMATCHED", ["AE"])
    # The ungraded sample has an actual built-in positioning rule. It can be
    # matched without a technical review, as in the production catalogue.
    if not pending_review:
        review_part(db, company)
    match_part(db, company)


def review_part(db, company, key=BOX, scope="AE-202", *, state="confirmed", depth=300):
    case = mount_reviews.index(db, company)[key][scope]
    data = dict(id=key, scope=scope, stamp=case["stamp"], revision=case["revision"],
                dims=dict(width=1000, height=800, depth=depth), moves={}, state=state, note="测试核对")
    return mount_reviews.save(db, company, data, "test", wb.now())


def match_part(db, company, key=BOX, scope="AE-202"):
    book = mount_directory.directory(db, company)
    mount_directory.update(db, company, dict(task="match", kind="material", id=key, scope=scope,
                           revision=book["revision"], matchToken=book["adaptations"][key]["matchToken"]),
                           "test", wb.now())


def seed_lift_verdict(db, company, key):
    """Exercise a pre-existing TS015 verdict. Reference parts cannot use the ordinary editor."""
    scope = "AE-202"
    case = mount_reviews.index(db, company)[key][scope]
    detail = dict(state="confirmed", note="试件存档", version=case["version"], rule=case["rule"],
                  link=case["link"], moves={}, dims=dict(width=1000, height=800, depth=300))
    db.execute("INSERT INTO material_mount_reviews VALUES(?,?,?,?,?,?,?,?)",
               (company, key, scope, case["revision"] + 1, case["stamp"], "test", wb.now(), wb.encoded(detail)))
