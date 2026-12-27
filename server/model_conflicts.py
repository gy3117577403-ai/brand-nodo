"""On-demand comparison of current catalog models. No pricing or BOM writes."""
from collections import Counter, defaultdict, OrderedDict
from functools import lru_cache
from hashlib import sha256
from itertools import chain, combinations
import json
import re
import secrets
from struct import Struct, error as StructError
from threading import Lock
from time import monotonic
from unicodedata import normalize

import catalog_corrections
import mount_base_rule
import price_library as prices
from workspace_common import Problem, need


_POINT = Struct("<3q")
_ARRAY = re.compile(rb'"(vertices|triangles)"\s*:\s*\[\[')
_SOURCE = re.compile("[0-9a-f]{64}")
_UNREADABLE = (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError,
               OverflowError, RecursionError, StructError, Problem)
_tickets = OrderedDict()
_lock = Lock()


def _shape(model):
    """Compare actual triangles, not labels, part boundaries, colours or bounding boxes.

    Retain physical scale, axes and relative positions. Ignore translation, vertex
    numbering, winding and order. Round to the same 0.00001 mm as fitting_models.mesh.
    """
    parts = model.get("parts", [model])
    points = []
    for part in parts:
        refs = set(chain.from_iterable(part["triangles"]))
        if refs and min(refs) < 0:
            raise ValueError("模型面索引无效")
        points.append({i: tuple(round(round(float(x), 5) * 100000) for x in part["vertices"][i]) for i in refs})
    # Unreferenced vertices must not shift the anchor of the rendered solid.
    x0, y0, z0 = min(p for group in points for p in group.values())
    faces = []
    for vertices, part in zip(points, parts):
        keys = {i: _POINT.pack(x-x0, y-y0, z-z0) for i, (x, y, z) in vertices.items()}
        for a, b, c in part["triangles"]:
            faces.append(b"".join(sorted((keys[a], keys[b], keys[c]))))
    if not faces:
        raise ValueError("无三角面")
    faces.sort()
    digest = sha256()
    for face in faces:
        digest.update(face)
    return digest.digest()


def _read(stamp):
    path, _, size, _ = stamp
    if not 0 < size <= 24 * 1024 * 1024:
        raise ValueError("模型文件大小异常")
    return mount_base_rule.current_mesh(path.stem, path.read_bytes())


def _outline(raw):
    # Catalog files can total hundreds of MB. Count faces in the two standard
    # serializers without allocating millions of points. This is a prefilter
    # only. Use the full decoder for other layouts and every geometric match.
    start, count, header = 0, 0, []
    for match in _ARRAY.finditer(raw):
        end = raw.find(b"]]", match.end())
        if end < 0 or raw.find(b"}", match.end(), end) >= 0:
            break
        header.append(raw[start:match.end()-1])
        if match[1] == b"triangles":
            count += 1 + raw.count(b"[", match.end(), end)
        start = end+1
    else:
        try:
            data = json.loads(b"".join([*header, raw[start:]]))
            if count and all(p["triangles"] == p["vertices"] == [] for p in data["parts"]):
                return data, count
        except ValueError:
            pass
    data = json.loads(raw)
    count = sum(len(p["triangles"]) for p in data["parts"] if p["vertices"])
    if not count:
        raise ValueError("模型缺少三角面")
    return data, count


@lru_cache(maxsize=4096)
def _summary(stamp):
    data, count = _outline(_read(stamp))
    # The catalog importer marks a whole STEP as a single "source" mesh.
    # Derived subassemblies can share the master's key without sharing geometry.
    parts = data["parts"]
    source = data.get("key") if len(parts) == 1 and parts[0].get("id") == "source" else None
    return source, count


@lru_cache(maxsize=4096)
def _signature(stamp):
    return _shape(json.loads(_read(stamp)))


def _identity(item):
    return normalize("NFKC", item.get("modelCode") or item.get("code") or item["id"]).strip().casefold()


def _stamp(path):
    stat = path.stat()
    return path, stat.st_mtime_ns, stat.st_size, stat.st_ino


def _active(db, company, roots, unavailable):
    rows = db.execute("SELECT id,kind,metadata FROM price_catalog WHERE company=? AND archived=0 ORDER BY id",
                      (company,)).fetchall()
    for key, kind, stored in rows:
        if kind not in prices.MODEL_KINDS:
            continue
        meta = json.loads(stored)
        if not meta.get("mesh") or meta.get("modelFormat") in ("block", "cylinder"):
            continue
        asset = catalog_corrections.resolve(key, meta, roots)
        if not asset and catalog_corrections.preview_kind(key, meta) == "jk":
            continue
        public = dict(id=key, code=meta.get("code", ""), name=meta["name"],
                      modelCode=meta.get("modelCode", ""), version=meta.get("version"))
        try:
            path = prices.asset_path(roots, asset, "mesh")
            if not path:
                raise FileNotFoundError
            stamp = _stamp(path)
            origin, faces = _summary(stamp)
            candidates = [(stamp, faces)]
            trial = catalog_corrections.TRIAL_MESHES.get(catalog_corrections.preview_kind(key, meta))
            if trial and (ref := prices.asset_path(roots, trial, "mesh")):
                reference = _stamp(ref)
                candidates.append((reference, _summary(reference)[1]))
        except _UNREADABLE:
            unavailable.append(public)
            continue
        source = meta.get("modelSource") if meta.get("customModel") else origin
        if not isinstance(source, str) or not _SOURCE.fullmatch(source):
            source = None
        yield public, candidates, source


def inventory(db, company, roots):
    """Read-only, manager-requested report across the two libraries, current versions only."""
    unavailable, matches = [], defaultdict(dict)
    rows = list(_active(db, company, roots, unavailable))
    checked = len(rows)
    counts = Counter(faces for _, candidates, _ in rows for _, faces in candidates)
    shapes, files = defaultdict(list), defaultdict(list)
    for item, candidates, source in rows:
        try:
            signatures = {_signature(stamp) for stamp, faces in candidates if counts[faces] > 1}
        except _UNREADABLE:
            unavailable.append(item)
            checked -= 1
            continue
        for signature in signatures:
            shapes[signature].append(item)
        if source:
            files[source].append(item)

    for group in chain(shapes.values(), files.values()):
        for left, right in combinations(group, 2):
            if _identity(left) == _identity(right):
                continue
            matches[left["id"]][right["id"]] = right
            matches[right["id"]][left["id"]] = left
    items = {key: [values[k] for k in sorted(values)] for key, values in matches.items()}
    return dict(items=items, checked=checked, unavailable=unavailable)


def _conflicts(db, company, roots, key, model, signature, source):
    own = None
    if key is not None:
        need(isinstance(key, str) and prices.ITEM_KEY.fullmatch(key), "物料标识无效。")
        own = _identity(dict(json.loads(prices.find(db, company, key)["metadata"]), id=key))
    result = []
    for item, candidates, origin in _active(db, company, roots, []):
        if item["id"] == key or _identity(item) == own:
            continue
        try:
            if (source and source == origin) or any(
                faces == len(model["triangles"]) and signature == _signature(stamp) for stamp, faces in candidates
            ):
                result.append(item)
        except _UNREADABLE:
            continue
    return result


def _source_for(ticket, scope):
    # Clones, resized models and older clients have no source file. Their actual
    # triangles are still checked before saving. Never accept a client-supplied key.
    if ticket is None:
        return None
    with _lock:
        saved = _tickets.get(ticket) if isinstance(ticket, str) else None
    need(saved and saved[0] == scope and saved[2] > monotonic(),
         "模型来源已失效或网格已变更，请重新选择文件。", 409)
    return saved[1]


def preview(db, company, roots, data, model, raw=None):
    signature = _shape(model)
    scope = company, roots, data.get("format"), signature
    if raw is not None:
        # Only the server knows the original bytes. Bind their identity to the
        # actual converted geometry and return an opaque, short-lived reference.
        source, ticket = sha256(raw).hexdigest(), secrets.token_urlsafe(24)
        with _lock:
            _tickets[ticket] = scope, source, monotonic() + 7200
            if len(_tickets) > 1024:
                _tickets.popitem(last=False)
    else:
        ticket = data.get("modelTicket")
        source = _source_for(ticket, scope)
    result = dict(modelConflicts=_conflicts(db, company, roots, data.get("id"), model, signature, source))
    if ticket:
        result["modelTicket"] = ticket
    return result


def confirm(db, company, roots, data, model):
    """Recheck while holding the model-mount write transaction, before installing files."""
    signature = _shape(model)
    source = _source_for(data.get("modelTicket"), (company, roots, data["format"], signature))
    matches = _conflicts(db, company, roots, data.get("id"), model, signature, source)
    if matches:
        ids = data.get("confirmedModelIds")
        labels = "、".join(item["code"] or item["name"] for item in matches[:3])
        need(isinstance(ids, list) and all(isinstance(i, str) for i in ids)
             and set(ids) == {item["id"] for item in matches},
             f"与 {labels} 共用模型，请重新核对并确认后保存。", 409)
    return source
