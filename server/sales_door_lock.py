"""Approved AE lock choices for a sales assembly, never a separately priced extra."""

import ae_panels
import ae_structure
import material_fittings as fittings
import material_standards as standards
import mount_editions
from workspace_common import need


LABELS = {"stock": "恢复随规格", "MS813": "MS813 小方锁", "MS813-pair": "MS813 双锁",
          "MS821": "MS821 大锁", "none": "本柜不装锁"}


def choice(fields):
    value = fields.get("doorLock", "stock")
    need(isinstance(value, str) and value in LABELS, "请从已适配的 MS813 或 MS821 门锁中选择，或恢复随规格。")
    if value != "stock":
        need(fields.get("kind") == "cabinet" and (fields.get("series") or "AE") == "AE"
             and fields.get("model") in ("AE_SINGLE", "AE_DOUBLE"), "请先选择 AE 柜体和门型，再更换门锁。")
        need(value != "MS813" or fields["model"] == "AE_SINGLE", "双开门不能使用单个 MS813，请选择双锁或 MS821 大锁。")
    return value


def panel_choice(fixing):
    panel = ((fixing or {}).get("structure") or {}).get("panels") or {}
    lock = panel.get("lock")
    if lock is None:
        return None
    need(isinstance(lock, dict) and standards.approved_lock_mode(lock.get("kind")) and lock.get("kind"),
         standards.LOCK_SELECTION_ERROR)
    count = lock.get("count", 1)
    need(type(count) is int and (count == 1 or count == 2 and lock["kind"] == "MS813"), "门锁数量无效。")
    return "MS813-pair" if count == 2 else lock["kind"]


def apply_choice(target, source, fixing=None):
    """Only reviewed panel edits can supersede the lock in a sales handoff."""
    value = panel_choice(fixing) or source.get("doorLock", "stock")
    if value == "stock":
        target.pop("doorLock", None)
    else:
        target["doorLock"] = value
    return value


def is_lock_part(row):
    return row.get("code") in standards.STOCK_LOCKS or row.get("code") in standards.AE_RODS


def setting(value):
    if value == "stock":
        return None
    kind = "MS813" if value == "MS813-pair" else value
    return dict(kind=kind, count=2 if value == "MS813-pair" else 1)


def panel_settings(fixing, selected):
    """Carry the actual choice into the engineering panel without authorizing cuts."""
    core = fixing.get("structure", ae_structure.DEFAULT)
    panels = core.get("panels", ae_panels.DEFAULT)
    lock = dict(ae_panels.DEFAULT["lock"], **selected, cut=False)
    if selected["kind"] in ae_panels.KNOWN.values():
        lock["followAssembly"] = True
    return dict(fixing, structure=dict(core, panels=dict(panels, lock=lock)))


def installed(rows):
    return [r for r in rows if not r["depth"] and r["code"] in standards.DOOR_LOCKS]


def current(sheet):
    locks = installed(sheet["rows"])
    if not locks:
        return LABELS["none"]
    row = locks[0]
    kind = ae_panels.KNOWN.get(row["code"])
    if kind == "MS813" and row["perUnit"] == 2:
        kind = "MS813-pair"
    return LABELS.get(kind, row["name"])


def approved(row, spec, book):
    code = row["code"]
    entry = ((book or {}).get("adaptations") or {}).get(row["id"], {})
    if not (row.get("modelAsset") and entry.get("version") == row.get("modelVersion")
            and mount_editions.scope_of(spec) in entry.get("scopes", ())):
        return False
    if code in standards.AE_RODS:
        return any(slot["code"] == code and slot["model"] == row["modelCode"]
                   for slot in standards.FAMILIES["MS821"]["slots"])
    models = standards.APPROVED_LOCKS.get(code)
    return (models and row["modelCode"] == models[int(spec["material"] == "stainless")]
            and not standards.unapproved_lock(row))


def validate(sheet, value, book):
    """Check the resolved installation, including pinned model versions, not user-supplied article IDs."""
    if value == "stock":
        return
    spec = sheet["spec"]
    previous = installed(sheet["baseline"])
    need(len(previous) == 1 and approved(previous[0], spec, book), "随规格门锁未完成当前柜型适配，请联系技术核对。")
    roots = [r for r in sheet["rows"] if not r["depth"] and is_lock_part(r)]
    if value == "none":
        need(not roots, "移除门锁后仍有锁杆或锁件，请联系技术核对。")
        return
    locks = installed(sheet["rows"])
    intended = setting(value)
    need(len(locks) == 1 and ae_panels.KNOWN.get(locks[0]["code"]) == intended["kind"]
         and locks[0]["perUnit"] == intended["count"] and approved(locks[0], spec, book),
         "所选门锁未适配当前柜型、开向或材质。")
    fit = locks[0].get("fitting") or {}
    rules = fit.get("rules") or {}
    rule = rules.get(fittings.rule_key(spec["model"], spec["hinge"], rules))
    need(fit.get("template") == "lock" and fit.get("size") and fittings.applicable(rule, spec),
         "所选门锁没有适用当前尺寸和开向的安装规则。")
    plan = sheet.get("lockPlan", [])
    need(len(plan) == intended["count"] and all(not row.get("issue") and row["kind"] == intended["kind"]
                                               for row in plan), "所选门锁无法安装，请核对尺寸、开向或锁具位置。")
    rods = [r for r in roots if r["code"] in standards.AE_RODS]
    required = standards.AE_RODS if value == "MS821" else set()
    need(len(rods) == len(required) and {r["code"] for r in rods} == required
         and all(r["perUnit"] == 1 and approved(r, spec, book) for r in rods),
         "配套上下锁杆未完整适配，请联系技术核对。")
