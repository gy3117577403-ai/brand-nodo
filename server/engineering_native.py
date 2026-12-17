"""Build canonical AE solids in one kernel, keeping the CAD engine's validation path."""

import hashlib
import json
from pathlib import Path


def cache_signature(request):
    # The engine keys individual faces, drawings and holes. Its original dependency
    # graph knows nothing about our mirroring, stock, fixings and lock adapters.
    settings = {k: v for k, v in request["parameters"].items()
                if k not in ("holes", "holeArrays", "revision")}
    values = [settings, request.get("doorHinge"), request.get("assets"), request.get("referenceLibrary")]
    digest = hashlib.sha256(json.dumps(values, sort_keys=True).encode())
    for source in sorted(Path(__file__).parent.glob("*.py")):
        if source.name.startswith(("engineering_", "ae_")) and source.name not in {
            "engineering_jobs.py", "engineering_cabinet.py", "engineering_drawings.py",
        }:
            digest.update(source.read_bytes())
    return digest.hexdigest()


def checked_base(folder, request):
    signature = cache_signature(request)
    (folder / "signature").write_text(signature, encoding="ascii")
    token = request.get("previousToken", "")
    if not token or not token.isalnum() or token == folder.name:
        return None
    base = folder.parent / token
    try:
        if base.resolve().parent == folder.parent.resolve() and (base / "signature").read_text() == signature:
            return base / "output"
    except OSError:
        pass
    return None


def install(module):
    class NativeParts(module.Reuse):
        def prepare_components(self, p, root, run_model):
            if not p.get("configuration") or p.get("accessories"):
                return super().prepare_components(p, root, run_model)
            from cadgen import build123d as bd
            from geometry import build_parts

            # For modular cabinets all intrinsic solids have the same world frame.
            # The later assembly STEP still passes through CADGen and its readback.
            cache = self.component_root / self.job.name
            cache.mkdir(exist_ok=True, parents=True)
            keys = self.keys["parts"]
            records = {key: self.component(key) for key in keys}
            from_base = {key for key, value in records.items() if value}
            if not all(records.values()):
                solids = preview_records(self.job, p, self.engine, module, keys)
                if solids:
                    records = solids
                    module.write(self.job / "preview-solids.json", list(solids))
            pending = {key for key, record in records.items() if not record}
            built = {part["id"]: part for part in build_parts(p, only=pending)} if pending else {}
            if set(built) != pending:
                return super().prepare_components(p, root, run_model)
            for ident, previous in records.items():
                if previous:
                    (self.reused_parts if ident in from_base else self.rebuilt_parts).append(ident)
                    self.records[ident] = previous
                    continue
                part = built[ident]
                target = cache / (ident + ".brep")
                bd.export_brep(part["shape"], str(target))
                position = module.placement(ident, p)
                self.rebuilt_parts.append(ident)
                self.records[ident] = dict(
                    key=keys[ident], metadata={k: v for k, v in part.items() if k != "shape"},
                    placement=position, sourcePlacement=position, native=str(target),
                    nativeHash=module.file_hash(target), inputParameters=p)
            module.write(self.job / "components.json", self.records)

    module.Reuse = NativeParts

def preview_adapter(work, engine, publish):
    """Save exact kernel solids BEFORE tessellation. No mesh is used for machining."""
    def stage(label, percent):
        publish(work.parent / "progress.json", {"stage": label, "progress": percent})

    def geometry(module):
        build = module.build_parts

        def capture(p, only=None):
            stage("生成板件、螺柱和实体孔", 24)
            parts = build(p, only=only)
            stage("核对实体并生成三维网格", 64)
            if only is None and not p.get("accessories") and p.get("configuration"):
                try:
                    from cadgen import build123d as bd
                    import incremental
                    import worker
                    folder = work / "solids"
                    folder.mkdir(exist_ok=True)
                    records = {}
                    for part in parts:
                        key = part["id"]
                        if not key.replace("_", "").isalnum():
                            return parts
                        path = folder / (key + ".brep")
                        bd.export_brep(part["shape"], str(path))
                        records[key] = dict(sha=incremental.file_hash(path),
                                            meta={k: v for k, v in part.items() if k != "shape"})
                    publish(folder / "manifest.json", dict(parameters=p, parts=records,
                            adapter=cache_signature({"parameters": p}),
                            engine=incremental.engine_signature(engine, worker.oda_converter_path())))
                except (OSError, TypeError, ValueError, RuntimeError):
                    # A preview remains useful even on a read-only / full cache volume.
                    pass
            return parts

        module.build_parts = capture

    def checks(module):
        check = module.check

        def validate(*args, **kwargs):
            stage("核对装配和板面孔位", 84)
            return check(*args, **kwargs)

        module.check = validate

    stage("读取材料、安装规则和孔位", 10)
    return {"geometry": geometry, "accessory_checks": checks}


def preview_records(job, p, engine, module, keys):
    try:
        request = module.read(job.parent / "request.json")
        token = request.get("previewToken", "")
        if not token or not token.isalnum():
            return {}
        parent = job.parents[2] / "brand-nodo-openings" / token
        status = module.read(parent / "status.json")
        if status["state"] != "done" or status.get("issues"):
            return {}
        folder = (parent / status["run"] / "solids").resolve()
        if not folder.is_relative_to(parent.resolve()):
            return {}
        saved = module.read(folder / "manifest.json")
        if (engine != saved["engine"] or saved["parameters"] != json.loads(json.dumps(p))
                or saved["adapter"] != cache_signature({"parameters": p})
                or set(keys) != set(saved["parts"])):
            return {}
        result = {}
        for key, item in saved["parts"].items():
            path = (folder / (key + ".brep")).resolve()
            if path.parent != folder or item["meta"]["id"] != key or module.file_hash(path) != item["sha"]:
                return {}
            point = module.placement(key, p)
            result[key] = dict(key=keys[key], native=str(path), nativeHash=item["sha"],
                               inputParameters=p, metadata=item["meta"], placement=point, sourcePlacement=point)
        return result
    except (OSError, ValueError, KeyError, TypeError):
        return {}
