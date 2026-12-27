"""Net metal volume for AE labour. No drawings, project files or price snapshots are produced."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path
import subprocess
import sys
from threading import Lock


def _prepare(spec, sheet):
    """Replay the engineering handoff on a private, unpriced copy of the installed BOM."""
    import ae_fixings
    import ae_hinges
    import ae_lockcuts
    import engineering_cabinet as cabinet
    import quote_bom
    import sales_material_flat as flat
    import sales_mount

    original = flat._proposal(spec)
    dimensions = original["dimensions"]
    installed = sheet.get("spec", {}) if sheet else {}
    expected = dict(dimensions, model=original["model"], hinge=original["doorHinge"] or "both",
                    thickness=original["thickness"], baseHeight=spec.get("baseHeight", 0),
                    material=sales_mount.FAMILIES[spec["cabinetMaterial"]])
    if any(installed.get(k) != v for k, v in expected.items()) or not sheet.get("structurePlan"):
        raise ValueError("缺少与选型一致的装配规则，请核对柜体尺寸、材质和板厚。")

    # Same order and initial-review behaviour as engineering_changes.initialize.
    # The assembly supplies every managed cut. Loose accessory solids are not cabinet plates.
    sheet = quote_bom.for_technical(sheet)
    payload = cabinet.prepared_model("sales-labor", "1", original, dimensions, [], [], 0, verify_stock=True)
    payload["materialBom"] = sheet
    ae_lockcuts.apply(payload, sheet, managed=True, initial=True)
    ae_hinges.apply(payload, sheet, initial=True)
    ae_fixings.apply(payload, sheet, initial=True)
    params = payload["parameters"]
    if ("structureMachining" not in params or payload.get("fixingPlan", {}).get("issues")
            or payload.get("hingePlan", {}).get("issue") or any(g.get("issue") for g in payload["lockPlan"])):
        raise ValueError("装配孔位或结构有冲突，请待技术核对后再算净重。")
    return params


def _ids(parameters):
    """Count cabinet plates only. Tubes, welded studs and door strips are handled by sales_supplies."""
    double = parameters["configuration"]["kind"] == "double"
    ids = ["wrap", "top", "bottom", "door"]
    if double:
        ids.append("door_right")
    if not parameters.get("structureMachining", {}).get("braceDisabled"):
        ids.extend(["brace_left", "brace_right"])
        if double:
            ids.extend(["brace_left_right", "brace_right_right"])
    return [*ids, "mount"]


def _build(root, parameters):
    """Run inside the dedicated engineering interpreter, using the same post-machining OCC solids as mesh.json."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from engineering_draw_cad import install_adapters, runtime_paths

    engine = runtime_paths(root)
    from engineering_opening_cad import ADAPTERS
    install_adapters(engine / "src", ADAPTERS)
    from geometry import build_parts
    from parameters import face_specs, validate

    p = validate(parameters)
    pieces = []
    for part in build_parts(p, _ids(p)):
        solid = part["shape"]
        pieces.append(dict(id=part["id"], name=part["name"], thickness=part["thickness"],
                           volume=solid.volume, valid=solid.is_valid, solids=len(solid.solids()),
                           holes=part.get("holes", [])))
    return dict(parts=pieces, faces=face_specs(p))


def _run(root, data):
    import cad_runtime
    from sales_material_flat import _run_engine

    if issue := cad_runtime.problem():
        raise ValueError(issue)
    command = [*cad_runtime.command(), "-I", "-B", "-X", "utf8", str(Path(__file__).resolve()), str(root)]
    try:
        result = json.loads(_run_engine(command, data))
    except subprocess.TimeoutExpired as exc:
        raise ValueError("零件净重计算超时，请重试。") from exc
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        raise ValueError("无法生成本次加工实体，请核对柜型、板厚和装配位置。") from exc
    # Validate before caching, so an incomplete job can be retried.
    params = json.loads(data)
    return _rows(params, dict(result, parameters=params))


_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sales-net-volume")
_jobs = OrderedDict()
_lock = Lock()


def _lookup(cad_root, parameters):
    """Share geometry only, never an amount, a quote or the caller's selected labour rule."""
    if not cad_root:
        raise ValueError("未连接技术工作台三维资源。")
    root = Path(cad_root).resolve()
    src = root / ".nodo-draw/engineering/ae-cabinet/src"
    try:
        stamps = tuple((src / f).stat().st_mtime_ns for f in ("geometry.py", "modular.py", "reference_models.py"))
    except OSError as exc:
        raise ValueError("技术工作台三维资源不完整。") from exc
    data = json.dumps(parameters, allow_nan=False, sort_keys=True)
    key = root, stamps, sha256(data.encode("utf-8")).digest()
    with _lock:
        job = _jobs.get(key)
        if job is None:
            if sum(not f.done() for f in _jobs.values()) >= 4:
                return None
            if len(_jobs) >= 64:
                del _jobs[next(k for k, f in _jobs.items() if f.done())]
            _jobs[key] = _pool.submit(_run, root, data)
            return None
        if not job.done():
            return None
        if job.exception():
            del _jobs[key]
        else:
            _jobs.move_to_end(key)
        return deepcopy(job.result())


def _rows(params, mesh):
    import engineering_openings as openings
    import engineering_stock as stock

    stock.verify_mesh(mesh, params)
    openings.verify_cut_mesh(mesh, params.get("holes", []),
                             material_intersection=openings.uses_material_intersection(params))
    ids = _ids(params)
    pieces = {}
    for part in mesh["parts"]:
        key = part["id"]
        if key not in ids and key != "door_right" and not key.startswith("brace_"):
            continue
        if key in pieces or key not in ids or part.get("accessoryId"):
            raise ValueError("本版三维板件重复或与门型不匹配，请核对技术模型。")
        pieces[key] = part
    boards = {b["key"]: b for b in stock.rows(params["materials"], params["thickness"], {},
                                              double=params["configuration"]["kind"] == "double")}
    rows = []
    for ident in ids:
        part = pieces[ident]
        volume = part.get("volume")
        if (part.get("valid") is not True or part.get("placeholder")
                or type(part.get("solids")) is not int or part["solids"] != 1
                or type(volume) not in (int, float) or not math.isfinite(volume) or volume <= 0):
            raise ValueError("本版三维缺少有效板件净体积，请核对技术模型。")
        key = "brace" if ident.startswith("brace_") else ident
        board = boards["door" if key == "door_right" else key]
        rows.append(dict(id=ident, key=key, name=part["name"], quantity=1, volume=volume,
                         thickness=part["thickness"], board=board, source="CAD 净体积"))
    return rows


def get(spec, sheet, cad_root, *, mesh=None):
    """One cabinet. None means the solids are pending. Never approximate or rebuild an archive."""
    from engineering_cabinet import MODELS
    from workspace_common import Problem

    try:
        if spec.get("parameters") is not None:
            # sales_material_flat.archive has checked the active revision, stock and handoff.
            params = spec["parameters"]
            relevant = ("revision", "configuration", "structureMachining", "hingeMachining", "lockMachining",
                        "lockHoleIds", "fixingHoleIds", "openingGeometry", "process")
            if (not mesh or MODELS[spec["model"]] != params["configuration"]["kind"]
                    or any(mesh["dimensions"].get(k) != spec[k] or params[k] != spec[k]
                           for k in ("width", "height", "depth"))
                    or any(mesh["parameters"].get(k) != params.get(k) for k in relevant)):
                raise ValueError("三维加工数据与本版选型不一致，请核对技术归档。")
            return _rows(params, mesh)
        return _lookup(cad_root, _prepare(spec, sheet))
    except Problem as exc:
        raise ValueError(exc.message) from exc
    except (TypeError, KeyError, AttributeError, IndexError, OverflowError) as exc:
        raise ValueError("本版零件或装配信息不完整，请核对技术模型。") from exc


if __name__ == "__main__":
    print(json.dumps(_build(Path(sys.argv[1]), json.load(sys.stdin)), allow_nan=False))
