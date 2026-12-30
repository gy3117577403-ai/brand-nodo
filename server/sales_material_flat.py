"""AE material blanks. Use the engineering development, without submitting a CAD job."""
import json
import math
import os
import signal
from pathlib import Path
import subprocess
import sys


def _proposal(spec):
    import engineering_cabinet as cabinet
    import engineering_stock as stock
    import sales_mount

    fields = dict(spec, kind="cabinet", doorHinge=spec.get("doorHinge") or spec.get("hinge"))
    if spec.get("hinge") and spec["hinge"] != fields["doorHinge"]:
        raise ValueError("本版选型的开门方向不一致。")
    sales_mount.apply(fields)
    result = cabinet.cabinet_specs(None, fields)
    if stock.thickness(spec.get("thickness"), "body") != result["thickness"]:
        raise ValueError("柜体板厚与选型中的板材档案不一致。")
    return result


def archive(db, qid, line, spec, *, source=None, include_mesh=False):
    """Read the effective model for this sales revision, never a private draft or pending change."""
    import engineering_cabinet as cabinet
    import engineering_changes as changes
    import engineering_handoff as handoff
    import engineering_stock as stock
    from workspace_common import Problem

    binding = line.get("engineering")
    task = handoff.latest(db, qid, line["key"])
    if not task or task["state"] == "superseded":
        if binding and binding.get("state") != "superseded":
            raise ValueError("此报价明细的技术交接已变更，请刷新。")
        return None
    if (task["input_revision"] != line.get("revision")
            or binding and (binding.get("id") != task["id"] or binding.get("inputRevision") != task["input_revision"])):
        raise ValueError("技术交接与当前报价明细版本不一致。")
    try:
        sales = _proposal(spec)
        handed = cabinet.cabinet_specs(task)
        if any(handed.get(key) != sales.get(key) for key in
               ("model", "doorHinge", "doorLock", "dimensions", "sheetStock", "cabinetMaterial", "mountMaterial")):
            raise ValueError("技术交接与当前柜型、开向、尺寸或板材不一致。")
        pinned = handoff.configuration_packet(task).get("cabinetRevision")
        ready = [r for r in changes.versions(db, task) if r["state"] == "ready"]
        if not ready and pinned is None:
            return None
        row = changes.baseline(db, task, ready, handed)
        if not row:
            raise ValueError("未找到当前报价明细对应的生效三维，请核对技术版本。")
        revision = row["revision"]
        payload = json.loads(row["payload"])
        p = payload["parameters"]
        # Approval promotes the pre-built candidate, then advances BOTH sales
        # and task input revisions. Only that exact applied change can bridge them.
        prior = task["input_revision"] - 1
        promoted = pinned == revision and db.execute(
            """SELECT 1 FROM engineering_configuration_changes WHERE task_id=? AND state='applied'
               AND candidate_revision=? AND base_input_revision=?""", (task["id"], revision, prior)
        ).fetchone()
        if (payload.get("source") != "brand-nodo/" + task["id"]
                or payload.get("source_version") != str(prior if promoted else task["input_revision"])
                or p.get("revision") != f"V{revision:02}"
                or payload.get("doorHinge", "") != sales["doorHinge"]
                or payload.get("doorLock", "stock") != sales.get("doorLock", "stock")
                or payload.get("sheetStock", {}) != sales["sheetStock"]):
            raise ValueError("三维来源、开向或板材与本版交接不一致。")
        _parameters(dict(spec, parameters=p))
        materials, gauges = stock.model_parameters(sales)
        if payload.get("structurePlan") and p.get("structureMachining"):
            for key, value in payload["structurePlan"]["gauge"].items():
                gauges.setdefault(key, value)
        # The fixed trial rail may override its own stock in the CAD revision.
        trial = p.get("structureMachining", {}).get("brace", {}).get("variant")
        dual = sales["model"] == "AE-202"
        actual = stock.rows(p["materials"], p["thickness"], {}, double=dual)
        expected = stock.rows(materials, gauges, {}, double=dual)
        if any(a != b for a, b in zip(actual, expected) if not trial or a["key"] != "brace"):
            raise ValueError("三维板厚或材质与当前选型不一致。")
        mesh = json.loads(cabinet.mesh_bytes(db, task["id"], revision))
        keys = ("configuration", "materials", "thickness", "structureMachining", "process", "revision")
        if (mesh.get("dimensions") != sales["dimensions"]
                or any(mesh["parameters"].get(k) != p.get(k) for k in keys)):
            raise ValueError("归档三维和本版参数不一致。")
    except (Problem, KeyError, TypeError, AttributeError, OverflowError, json.JSONDecodeError) as exc:
        raise ValueError("本版工程模型资料不完整，请核对技术归档。") from exc
    if source is not None:
        source["revision"] = revision
        # Keep the verified solid volumes separate from the blank-development parameters.
        if include_mesh:
            source["mesh"] = mesh
            # Carry the placement overrides from this very same approved revision.
            source["placement"] = {k: payload[k] for k in ("assembly", "hingeSettings", "lockRules")
                                   if k in payload}
        # Only this verified, effective model can override the live assembly.
        # Never pass the BOM to the CAD worker or use prices from the archive.
        if payload.get("materialBom"):
            source["assembly"] = payload["materialBom"]
    return p


def _parameters(spec):
    import engineering_cabinet as cabinet
    import ae_structure

    dimensions = cabinet.dimensions(spec)
    model = spec.get("model")
    if model not in cabinet.MODELS:
        raise ValueError("请先确定 AE 柜型。")
    if spec.get("parameters") is not None:
        # Only the caller can bind a saved engineering revision to this line.
        # Reject a different model, even if its outer dimensions happen to match.
        p = spec["parameters"]
        config = p.get("configuration", {})
        if (config.get("version") != 2 or config.get("kind") != cabinet.MODELS[model]
                or any(p.get(key) != value for key, value in dimensions.items())):
            raise ValueError("本版图纸和选型不一致，请重新取量。")
    else:
        # Same unpierced panels and formed mounting plate as a bare-board review.
        proposal = _proposal(spec)
        payload = cabinet.prepared_model("sales-flat", "1", proposal, dimensions, [], [], 0, verify_stock=True)
        plate = dict(spec=dict(model=model, hinge=proposal["doorHinge"], thickness=proposal["thickness"],
                               **dimensions), linkage={"settings": {}}, rows=[])
        ae_structure.apply(payload, plate, {}, False)
        p = payload["parameters"]
    # Measure stock before piercing. Keep the part-specific gauges, fold
    # allowances, reliefs, lap, mounting-plate geometry and brace selection.
    return dict(p, holes=[], holeArrays=[], accessories=[], lockHoleIds=[], lockMachining=1, _blankDoor=True)


def _develop(root, parameters):
    """Runs only in the independent, pinned CAD interpreter."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from engineering_draw_cad import install_adapters, runtime_paths

    engine = runtime_paths(root)
    from engineering_opening_cad import ADAPTERS
    install_adapters(engine / "src", ADAPTERS)
    from flats import prepared_flat
    from parameters import validate
    from reference_models import part_ids
    from sheet_parameters import thicknesses

    p = validate(parameters)
    parts = part_ids(p)
    gauges = thicknesses(p)
    dual = p["configuration"]["kind"] == "double"
    names = {"wrap": "围板", "top": "顶板", "bottom": "底板", "door": "左门板" if dual else "门板"}
    if dual:
        names["door_right"] = "右门板"
    names["mount"] = "安装板"
    braces = sum(part.startswith("brace_") for part in parts)
    if braces:
        names["brace"] = "门内加强件"
    rows = []
    for key, name in names.items():
        gauge = gauges["door" if key == "door_right" else key]
        quantity = braces if key == "brace" else parts.count(key)
        if quantity <= 0:
            raise ValueError("展开缺少对应板件。")
        row = dict(key=key, name=name, thickness=gauge, quantity=quantity, source="CAD 展开")
        if key == "brace" and p.get("structureMachining", {}).get("brace", {}).get("variant"):
            # This registered trial rail has a formed solid but no approved flat.
            row.update(length=None, width=None, source="试装件", review="加强件展开待确认")
        else:
            face = prepared_flat(key, p)["face"]
            size = face.bounding_box().size
            if not face.is_valid or not all(math.isfinite(v) and v > 0 for v in (size.X, size.Y)):
                raise ValueError("展开轮廓无效。")
            length, width = sorted((size.X, size.Y), reverse=True)
            row.update(length=round(length, 6), width=round(width, 6))
        rows.append(row)
    return rows


def _run_engine(command, data, timeout=240):
    # A cold CAD runtime can spend over two minutes paging in native libraries.
    # On the office server uv starts a child. Stop both on timeout, never other jobs.
    grouped = os.name == "posix"
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          encoding="utf-8", start_new_session=grouped,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as process:
        try:
            output, _ = process.communicate(data, timeout=timeout)
        except subprocess.TimeoutExpired:
            if grouped:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            else:
                process.kill()
            process.wait()
            raise
        if process.returncode:
            raise subprocess.CalledProcessError(process.returncode, command)
        return output


def measure(spec, cad_root):
    """Return one cabinet's maximum developed rectangles in mm, without creating project data."""
    import cad_runtime
    from workspace_common import Problem

    if not cad_root or not (Path(cad_root) / ".nodo-draw/engineering/ae-cabinet/src/flats.py").is_file():
        raise ValueError("AE 展开资源未连接。")
    try:
        data = json.dumps(_parameters(spec), allow_nan=False)
    except Problem as exc:
        raise ValueError(exc.message) from exc
    except (KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("请核对本版选型和板材参数。") from exc
    issue = cad_runtime.problem()
    if issue:
        raise ValueError(issue)
    try:
        command = [*cad_runtime.command(), "-I", "-B", "-X", "utf8",
                   str(Path(__file__).resolve()), str(Path(cad_root).resolve())]
        return json.loads(_run_engine(command, data))
    except subprocess.TimeoutExpired as exc:
        raise ValueError("本版板料展开超时，请重试。") from exc
    except (OSError, subprocess.CalledProcessError, ValueError) as exc:
        raise ValueError("本版板料未能展开，请核对柜型、板厚和结构。") from exc


if __name__ == "__main__":
    print(json.dumps(_develop(Path(sys.argv[1]), json.load(sys.stdin)), allow_nan=False))
