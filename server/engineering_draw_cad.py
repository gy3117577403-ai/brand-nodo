"""Run one brand-nodo drawing job in the legacy CAD runtime."""

from functools import lru_cache, wraps
from importlib.abc import Loader, MetaPathFinder
from importlib.machinery import PathFinder
import json
import os
from pathlib import Path
import shutil
import sys
import time
import traceback


def publish(path, value):
    temporary = path.with_suffix(".pending")
    temporary.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    # On Windows, a status poll can briefly prevent replacing the open file.
    if os.name == "nt":
        for delay in (.02, .05, .1, .2, .4):
            try:
                os.replace(temporary, path)
                return
            except PermissionError:
                time.sleep(delay)
    os.replace(temporary, path)


class OrientedLoader(Loader):
    def __init__(self, loader, orient):
        self.loader = loader
        self.orient = orient

    def create_module(self, spec):
        return self.loader.create_module(spec)

    def exec_module(self, module):
        self.loader.exec_module(module)
        self.orient(module)


class OrientationImports(MetaPathFinder):
    """CADGen reloads source modules between subjobs in the same process."""

    def __init__(self, source, adapters):
        self.source = Path(source).resolve()  # Match the resolved module origin even through a junction.
        self.adapters = adapters

    def find_spec(self, fullname, path=None, target=None):
        if fullname not in self.adapters:
            return None
        return self.orient_spec(fullname, PathFinder.find_spec(fullname, path, target))

    def orient_spec(self, fullname, spec):
        orient = self.adapters.get(fullname)
        if orient and spec and spec.origin and Path(spec.origin).resolve().parent == self.source:
            spec.loader = OrientedLoader(spec.loader, orient)
        return spec


def install_adapters(source, *groups):
    adapters = {}
    for group in groups:
        for name, configure in group.items():
            adapters.setdefault(name, []).append(configure)

    def stack(configs):
        def configure(module):
            for apply in configs:
                apply(module)
        return configure

    adapter = OrientationImports(source, {name: stack(configs) for name, configs in adapters.items()})
    sys.meta_path.insert(0, adapter)
    # The pinned CADGen runtime gives its source-tracing loader precedence
    # within @step/@dxf. Adapt its result as well, retaining byte tracing.
    from cadgen._internal import generation_runner

    class AdaptedSource(generation_runner._FirstPartyFromSource):
        def find_spec(self, fullname, path=None, target=None):
            return adapter.orient_spec(fullname, super().find_spec(fullname, path, target))

    generation_runner._FirstPartyFromSource = AdaptedSource


def right_hand(width):
    """Apply the saved single-door orientation before applying drawing layouts."""
    import cadgen
    from cadgen import build123d as bd

    def shape_right(shape):
        return shape.mirror(bd.Plane(origin=(width / 2, 0, 0), z_dir=(1, 0, 0)))

    sides = {"left": "right", "right": "left"}
    side_names = str.maketrans("左右", "右左")

    def point(values):
        return [width - values[0], *values[1:]]

    def components(module):
        native = module.load_components

        def load(records):
            from geometry import named
            parts = native(records)
            for part in parts:
                part["shape"] = named(shape_right(part["shape"]), part["id"], part["color"])
                part["name"] = part["name"].translate(side_names)
                if "holes" in part:
                    part["holes"] = [
                        {**hole, "worldCenter": point(hole["worldCenter"])} for hole in part["holes"]
                    ]
            return parts

        module.load_components = load

    def geometry(module):
        native = module.hinge_point

        @wraps(native)
        def hinge(values):
            return tuple(point(native(values)))

        module.hinge_point = hinge

    def accessory_checks(module):
        native = module.check
        module.hinge_point = module.hinge_point.__wrapped__

        def check(parts, values, validation):
            # A rigid mirror preserves the original fits under opposite motion.
            return native([{**part, "shape": shape_right(part["shape"])} for part in parts], values, validation)

        module.check = check

    original_revolute = cadgen.revolute

    def revolute(name, *args, **kwargs):
        if name == "door" and kwargs.get("child") == "#door_group":
            kwargs["direction"] = (0, 0, 1)
        return original_revolute(name, *args, **kwargs)

    cadgen.revolute = revolute

    def orient_annotations(rows, views, project, *, assembly):
        for row in rows:
            row["worldCenter"] = point(row["worldCenter"])
            row["faceName"] = row["faceName"].translate(side_names)
            if assembly:
                row["view"] = sides.get(row["view"], row["view"])
            elif row["face"] in sides:
                row["visibility"] = "visible" if row["visibility"] == "hidden" else "hidden"
            view = next(item for item in views if item["id"] == row["view"])
            row["center"] = project(view, row["worldCenter"])
        return rows

    def assembly_template(module):
        native = module.hole_annotations
        module.hole_annotations = lambda values, layout: orient_annotations(
            native(values, layout), layout["views"], module.project_point, assembly=True,
        )

    def formed_template(module):
        native = module.part_bounds
        notes = module.annotations

        def bounds(part, values):
            low, high = native(part, values)
            return [width - high[0], *low[1:]], [width - low[0], *high[1:]]

        module.part_bounds = bounds
        module.annotations = lambda part, values, layout: orient_annotations(
            notes(part, values, layout), layout["views"], module.project_point, assembly=False,
        )

    def flats(module):
        native = module.prepared_flat

        @lru_cache(maxsize=24)
        def prepare(part, config):
            original = native(part, json.loads(config))
            extent = original["face"].bounding_box()
            offset = extent.min.X + extent.max.X
            face = original["face"].mirror(bd.Plane(origin=(offset / 2, 0, 0), z_dir=(1, 0, 0)))
            return {
                **original, "face": face if face.normal_at().Z > 0 else -face,
                "bends": [
                    ((offset - x1, y1), (offset - x2, y2))
                    for (x1, y1), (x2, y2) in original["bends"]
                ],
                "marks": [(kind, offset - x, y, radius) for kind, x, y, radius in original["marks"]],
                "holes": [{**hole, "flatX": offset - hole["flatX"]} for hole in original["holes"]],
            }

        module.prepared_flat = lambda part, values: prepare(part, json.dumps(values, sort_keys=True))

    def hole_schedule(module):
        native = module.records

        def records(values):
            from flats import prepared_flat
            rows = native(values)
            for row in rows:
                row["worldCenter"] = point(row["worldCenter"])
                cut = next(hole for hole in prepared_flat(row["part"], values)["holes"] if hole["id"] == row["id"])
                row["flatX"], row["flatY"] = cut["flatX"], cut["flatY"]
                row["face"] = sides.get(row["face"], row["face"])
                if row["face"] in {"door", "top", "bottom", "back", "mount"}:
                    row["left"], row["right"] = row["right"], row["left"]
            return rows

        module.records = records

    def reference_assets(module):
        # The original left-hand sheets remain available as design references.
        module.original_sheet = lambda *_: None

    return {
        "incremental": components, "geometry": geometry, "accessory_checks": accessory_checks,
        "assembly_template": assembly_template, "formed_template": formed_template, "flats": flats,
        "hole_schedule": hole_schedule, "reference_assets": reference_assets,
        "source_design": lambda m: setattr(m, "nodo_right", True),
        "formed_drawing": lambda m: setattr(m, "nodo_right", True),
    }


def fit_long_brace(module):
    """Extend the sheet range for tall AE doors. Keep all projected dimensions 1:1."""
    from itertools import product
    native = module.layout

    @wraps(native)
    def layout(part, parameters):
        try:
            return native(part, parameters)
        except ValueError as error:
            if part != "brace" or "成形图无法在原图视图区域内排版" not in str(error):
                raise
        source = module.source_info(part)
        config = module.CONFIG[part]
        bounds = module.part_bounds(part, parameters)
        vertices = list(product(*zip(*bounds)))
        views = []
        required = 0
        for ident, name, box, normal, u, window, handles in config["views"]:
            v = module.cross(normal, u)
            projections = [[module.dot(p, direction) for p in vertices] for direction in (u, v)]
            sizes = [max(axis) - min(axis) for axis in projections]
            center = [(box[i] + box[i + 2]) / 2 for i in (0, 1)]
            for i, size in enumerate(sizes):
                clearance = min(center[i] - window[i], window[i + 2] - center[i]) - 1.8 * source["scale"]
                if clearance <= 0:
                    raise ValueError("加强件图框未给视图保留标注空间")
                required = max(required, size / (2 * clearance))
            layer = f"REFERENCE_FORMED_{ident.upper()}"
            views.append(dict(id=ident, name=name, sourceBox=box, window=window, direction=list(normal),
                              dimensionHandles=handles.split(), uAxis=list(u), vAxis=list(v), center=center,
                              size=sizes, projectionMin=[min(axis) for axis in projections],
                              visibleLayer=layer + "_VISIBLE", hiddenLayer=layer + "_HIDDEN"))
        factor = next((r for r in (8, 10, 12.5, 16, 20) if r >= required), None)
        if factor is None:
            raise ValueError("加强件超出可用图幅，请核对门高")
        for view in views:
            view["origin"] = [c * factor - size / 2 for c, size in zip(view.pop("center"), view["size"])]
        frame = [x * factor for x in source["frame"]]
        ratio = source["scale"] * factor
        table = [x * factor for x in config["table"]]
        table[0] = max(table[0], frame[0] + 43 * ratio)
        return dict(version=module.VERSION, component=part, plotRatio=ratio, frameScaleFactor=factor,
                    sourceScale=source["scale"], frame=frame, views=views, holeTable=table,
                    tableColumns=config["columns"], holeCount=len(module.part_holes(part, parameters)),
                    source=module.TEMPLATES[part] + ".dwg", sourceSha256=source["sha256"])

    module.layout = layout


class CadHelpers(MetaPathFinder):
    """Only expose our pure Python helpers to the isolated CAD interpreter."""

    names = frozenset({"engineering_openings", "engineering_opening_cad", "engineering_hinge_cad", "engineering_structure_cad", "engineering_assembly_layers", "workspace_common",
                       "ae_sheet", "ae_sheet_frame", "ae_sheet_dxf", "ae_sheet_views", "ae_sheet_plot",
                       "ae_sheet_bridge", "ae_sheet_layout", "ae_sheet_fit", "ae_sheet_marks", "ae_sheet_info", "ae_sheet_assembly",
                       "ae_sheet_reviews", "ae_projection_check", "ae_sheet_orthography", "ae_sheet_series",
                       "ae_bom_integrity", "ae_installation_rules", "ae_installation_adaptive",
                       "ae_installation_enlargements", "ae_installation_register",
                       "ae_part_case", "ae_part_door", "ae_part_door_brace", "ae_part_holes",
                       "ae_installation", "ae_installation_table", "ae_installation_field",
                       "ae_installation_views", "ae_installation_joint", "ae_installation_fittings",
                       "ae_position", "ae_position_views", "ae_position_details",
                       "engineering_native", "ae_delivery", "ae_delivery_cad", "ae_delivery_step", "ae_delivery_excel", "ae_delivery_paper"})
    folder = Path(__file__).resolve().parent

    def find_spec(self, fullname, path=None, target=None):
        if path is None and fullname in self.names:
            return PathFinder.find_spec(fullname, [str(self.folder)])
        return None


def runtime_paths(legacy):
    engine = legacy / ".nodo-draw" / "engineering" / "ae-cabinet"
    # Opening jobs bootstrap from this directory too. Even a fallback to the
    # web process's native extensions can load the wrong Python ABI.
    sys.path[:] = [entry for entry in sys.path if Path(entry).resolve() != CadHelpers.folder]
    if not any(isinstance(finder, CadHelpers) for finder in sys.meta_path):
        sys.meta_path.insert(0, CadHelpers())
    sys.path[:0] = [str(legacy / "scripts" / "draw"), str(engine), str(engine / "src")]
    os.environ.update(CADGEN_DAEMON="0", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    return engine


def build_failure(work, error):
    """The DXF readback and all its previews share the 77% progress marker."""
    for frame, _ in traceback.walk_tb(error.__traceback__):
        code = frame.f_code
        if (code.co_name in {"render_preview", "render_svg"}
                or (code.co_name == "render" and Path(code.co_filename).name == "flat_style.py")):
            return "preview"
    try:
        progress = json.loads((work / "progress.json").read_text(encoding="utf-8-sig"))["progress"]
    except (OSError, ValueError, KeyError, TypeError):
        return "build"
    if type(progress) not in (int, float) or not 0 <= progress <= 100:
        return "build"
    # AE engine publishes 25 when projection begins, 94 for STEP/package checks.
    if progress >= 94:
        return "archive"
    return "drawing" if progress >= 25 else "model"


def configure_preview_fonts(manager, folder):
    """Only adjust font resolution in this CAD process, never rewrite DWG text styles."""
    fallback = "NotoSansCJKsc-Regular.otf"
    if (folder / fallback).is_file():
        manager.scan_folder(folder)
        if not manager.has_font(fallback):
            raise ValueError("CAD 中文预览字体加载失败")
        # The legacy renderer uses the YaHei file names for model-space text.
        # Missing or extended DXF styles also use the Unicode fallback face.
        for alias in ("msyh.ttc", "msyhbd.ttc", "ArialUni.ttf", "arial.ttf"):
            manager.add_synonyms({fallback: alias}, reverse=False)
    cmap = manager.get_ttf_font("msyh.ttc").getBestCmap()
    if not cmap or not all(cmap.get(ord(c)) for c in "总装图门板孔位明细"):
        raise ValueError("CAD 预览字体缺少中文字形")


def check_preview_runtime():
    # Import the native codec and the same drawing backend used by render_svg
    # before spending time on modelling and the DWG round trip.
    from PIL import Image
    from ezdxf.addons.drawing import Frontend, RenderContext, layout, svg
    from ezdxf.fonts import fonts

    return fonts.font_manager


def run(legacy, folder):
    engine = runtime_paths(legacy)
    work = folder / "output"
    status = folder / "status.json"
    publish(status, {"state": "running"})
    failure = "startup"
    try:
        from engineering_openings import uses_material_intersection
        import worker

        # A full drawing runs in its own interpreter. It cannot inherit the trial
        # model worker's catalogue location and must not read the live exchange.
        exchange = folder.parent.parent
        if exchange.parent.name == "flow-trial":
            if (folder.parent.name != "brand-nodo-drawings" or exchange.name != "exchange"
                    or not (exchange.parent / "trial.sqlite3").is_file() or exchange.resolve() != exchange):
                raise ValueError("测试出图资源路径无效。")
            worker.EXCHANGE = exchange

        request = json.loads((folder / "request.json").read_text(encoding="utf-8"))
        work.mkdir()
        failure = "resources"
        if not (engine / "build.py").is_file() or not worker.oda_converter_path().is_file():
            raise ValueError("CAD 完整出图资源或 DWG 转换器尚未配置。")
        failure = "preview_runtime"
        manager = check_preview_runtime()
        failure = "preview_font"
        configure_preview_fonts(manager, legacy.parent / "preview-fonts")
        parameters = request["parameters"]
        failure = "model"
        from engineering_assembly_layers import adapt_assembly, render_hidden_preview
        import engineering_native
        adapters = [adapt_assembly(request.get("doorHinge") == "right"), {"incremental": engineering_native.install}]
        from engineering_structure_cad import blank_bom_cells, sheet_title
        adapters.append({"modular_drawing": blank_bom_cells, "formed_template": fit_long_brace})
        if uses_material_intersection(parameters):
            from engineering_opening_cad import ADAPTERS
            adapters.append({**ADAPTERS, "drawings": lambda module: ADAPTERS["drawings"](module, work/"mesh.json")})
        else:
            adapters.append({"drawings": lambda module: sheet_title(module, work/"mesh.json")})
        if request.get("doorHinge") == "right":
            adapters.append(right_hand(parameters["width"]))
        import ae_sheet_bridge
        # The closed cabinet and the installed parts booklet must use one set
        # of poses from this revision. Keep it out of the archived request.
        scene = None
        if ae_sheet_bridge.applies(request) and request.get("delivery"):
            from ae_delivery_cad import scene_for
            scene = scene_for(work, request)
        if ae_sheet_bridge.applies(request) and not ae_sheet_bridge.is_pilot(request):
            from ae_sheet_orthography import series_adapters
            adapters.append(series_adapters(ae_sheet_bridge.print_parts(request)))
        adapters.append(ae_sheet_bridge.adapters(work, request, scene))
        install_adapters(engine / "src", *adapters)
        import build_cabinet
        worker.install_assets(work, parameters)
        component_root = work / "component-cache"
        if (work / "library").exists():
            shutil.copytree(work / "library", component_root / work.name / "library")
        input_file = work / "input.json"
        publish(input_file, parameters)
        sys.argv = [build_cabinet.__file__, str(input_file), str(work), "--component-root", str(component_root)]
        base = engineering_native.checked_base(folder, request)
        if base:
            sys.argv.extend(["--base", str(base)])
        failure = "build"
        build_cabinet.main()
        failure = "archive"
        def progress(stage, percent):
            publish(folder / "progress.json", {"stage": stage, "progress": percent})
        progress("核对图纸清单和模型", 81)
        result = worker.make_outputs(work, request)
        if parameters.get("structureMachining",{}).get("innerGround"):
            from engineering_structure_cad import add_inner_reference
            add_inner_reference(work,result["files"],parameters)
        failure = "preview"
        progress("生成工程图预览", 84)
        render_hidden_preview(work, result["files"])
        if request.get("delivery"):
            failure = "delivery"
            from ae_delivery_cad import generate
            generate(work, request, engine, worker.oda_converter_path(), progress, scene=scene)
            result["delivery"] = True
        if ae_sheet_bridge.applies(request):
            from ae_sheet import package
            failure = "archive"
            package(work, result["files"], request)
        publish(status, {"state": "done", "sourceHash": request["sourceHash"], **result})
    except Exception as error:
        if failure == "build":
            failure = build_failure(work, error)
        publish(status, {"state": "failed", "failure": failure})
        raise


if __name__ == "__main__":
    run(*(Path(value).resolve() for value in sys.argv[1:]))
