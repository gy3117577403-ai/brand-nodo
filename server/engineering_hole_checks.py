"""Per-revision hole checks. Only explicitly identified proximity checks can be acknowledged."""
from contextlib import contextmanager
from contextvars import ContextVar
from hashlib import sha256
import json
from math import hypot
import re

from workspace_common import need
import engineering_openings as holes

_current = ContextVar("engineering_hole_checks", default=None)
MODES = ("smart", "free", "release")
DRAFT_LIMIT = 500
CAD_LIMIT = 300


def assembly_review(value):
    """Per-draft decisions. Only server-recomputed distances can affect processing."""
    if value is None:
        return {}
    need(isinstance(value, dict) and len(value) <= 3000 and
         all(isinstance(k, str) and re.fullmatch(r"fit-[a-f0-9]{16}|gap-[a-f0-9]{64}", k)
             and v in ("ignore", "contact") for k, v in value.items()), "请核对装配干涉处理记录。")
    return {"fitReview": value}


def fit_gap(box, title, basis, other=None):
    audit = _current.get()
    if audit is None:
        return False
    option = box["option"]
    target = option["id"]+"/"+str(option["index"])
    key = "gap-"+sha256(canonical([audit.spec, target, option, box["bounds"], box["face"],
                                  title, basis, other])).hexdigest()
    audit.gaps[key] = dict(key=key, target=target, title=title, other=other)
    return audit.preview or key in audit.fit


def settings(value, rows):
    if value is None:
        return {}
    need(isinstance(value, dict) and not set(value) - {"mode", "disabled", "accepted"}, "请核对孔位检查设置。")
    mode = value.get("mode", "smart")
    need(mode in MODES, "请选择开孔检查模式。")
    disabled = value.get("disabled", [])
    accepted = value.get("accepted", [])
    need(isinstance(disabled, list) and len(disabled) <= DRAFT_LIMIT
         and all(isinstance(x, str) and holes.HOLE_ID.fullmatch(x) for x in disabled), "停用孔号无效。")
    need(isinstance(accepted, list) and len(accepted) <= 3000 and
         all(isinstance(x, str) and re.fullmatch(r"[a-f0-9]{64}|v1-[a-f0-9]{16,64}", x) for x in accepted),
         "孔位复核记录无效。")
    ids = {h["id"] for h in rows}
    return dict(holeReview=dict(mode=mode, disabled=sorted(ids.intersection(disabled)), accepted=sorted(set(accepted))))


def has_inner(draft):
    from ae_inner_door import CODES
    return draft.get("model") == "AE-101" and any(p.get("code") == CODES["leaf"] for p in draft.get("parts", ()))


def active(draft):
    disabled = set(draft.get("holeReview", {}).get("disabled", []))
    return [h for h in draft["holes"] if h["id"] not in disabled and
            (h["face"] != "inner" or has_inner(draft))]


def shape(hole):
    return {k: hole[k] for k in ("face", "id", "type", "u", "v", "diameter", "width", "height", "contour") if k in hole}


def canonical(obj):
    # Requests may return 1.0 as 1. Coordinate comparisons use the same unit.
    normalized = json.loads(json.dumps(obj, allow_nan=False), parse_int=float)
    return json.dumps(normalized, sort_keys=True, separators=(",", ":")).encode()


class Session:
    def __init__(self, proposal, manual, policy, preview):
        self.spec = [proposal.get(k) for k in ("model", "doorHinge", "dimensions", "thickness")]
        self.manual = {r["id"]: r for r in manual}
        self.accepted = set(policy.get("accepted", ()))
        self.preview = preview
        self.model_only = False
        self.rows = {}
        self.fit = {}
        self.gaps = {}

    def note(self, h, code, name, relation, *, title=None, gap=None, limit=None, at=None, other=None,
             advice=False, target=None):
        if h["id"] not in self.manual:
            return False
        ident = h["id"]
        sig = sha256(canonical([self.spec, shape(h), code, relation, at, other, name])).hexdigest()
        row = dict(key=sig, code=code, face=h["face"], point=ident, title=title or name,
                   level="advice" if advice else "risk", ignored=sig in self.accepted)
        if gap is not None:
            row["gap"] = round(gap, 4)
        if limit is not None:
            row["limit"] = round(limit, 4)
        if at is not None:
            row["at"] = list(at)
        if other:
            row["other"] = other
        if target:
            row["target"] = target
        self.rows[sig] = row
        return self.preview or advice or row["ignored"]

    def pairs(self):
        # AABB sweep on each face. Exact round/rectangular profiles only.
        def ext(h):
            return h.get("width", h.get("diameter", 0))/2, h.get("height", h.get("diameter", 0))/2
        items = sorted((h for h in self.manual.values() if h["type"] in ("circle", "rectangle")),
                       key=lambda h: (h["face"], h["u"]-ext(h)[0], h["id"]))
        seen = []
        for h in items:
            x, y = ext(h)
            seen = [(a,w,t) for a,w,t in seen if a["face"]==h["face"] and a["u"]+w+2 > h["u"]-x]
            for a,w,t in seen:
                dx, dy = abs(a["u"]-h["u"]), abs(a["v"]-h["v"])
                if dy >= y+t+2:
                    continue
                if h["type"]==a["type"]=="circle":
                    distance = hypot(dx,dy)-w-x
                elif h["type"]==a["type"]:
                    distance = max(dx-w-x,dy-y-t)
                    if distance > 0:
                        distance = hypot(max(dx-w-x,0),max(dy-y-t,0))
                else:
                    rw,rh,radius=(w,t,x) if h["type"]=="circle" else (x,y,w)
                    distance=hypot(max(0,dx-rw),max(0,dy-rh))-radius
                if distance < 2 and len(self.rows) < 1800:
                    match = holes.same_cut(h,a)
                    name = "与 "+a["id"]+(" 同位同形" if match else " 相交" if distance < 0 else " 间距较小")
                    self.note(h, "overlap" if distance < 0 else "spacing", name, shape(a),
                              gap=distance, limit=2, at=[a["u"],a["v"]], other=a["id"], advice=True)
            seen.append((h,x,y))

    def archive(self, payload, draft):
        need(len(payload["parameters"]["holes"]) + len(payload.get("innerOpenings", ())) <= CAD_LIMIT,
             "本次加工超过 300 孔。请先停用部分孔位，草稿中的孔将保留。")
        if self.fit or self.gaps:
            payload["fitReview"] = {k: v for k,v in self.fit.items() if k in self.gaps or k.startswith("fit-")}
            payload["fitFindings"] = list(self.gaps.values())
        if "holeReview" not in draft and not self.rows:
            return
        config = dict(draft.get("holeReview", dict(mode="smart", accepted=[], disabled=[])))
        if config["mode"] == "release" and not self.model_only:
            pending = next((r for r in self.rows.values() if not r["ignored"]), None)
            if pending:
                need(False, pending["point"]+" "+pending["title"]+"，请先处理或确认忽略。")
        paused = set(config["disabled"])
        if paused:
            payload["suspendedHoles"] = [h for h in draft["holes"] if h["id"] in paused]
        # Never copy acknowledgements for a different geometry to a new revision.
        config["accepted"] = [k for k in config["accepted"] if k in self.rows or k.startswith("v1-")]
        payload["holeReview"] = config
        payload["holeFindings"] = list(self.rows.values())


def model_only():
    """Only the 3D revision path can defer unapproved cuts. Never a client flag."""
    session = _current.get()
    return session is not None and session.model_only


@contextmanager
def checking(spec, draft, *, preview=False, model=False):
    audit = Session(spec, active(draft), draft.get("holeReview", {}), preview)
    audit.model_only = model
    audit.fit = draft.get("fitReview", {})
    marker = _current.set(audit)
    try:
        audit.pairs()
        yield audit
    finally:
        _current.reset(marker)


def allow(hole, code, name, relation, **kwargs):
    session = _current.get()
    return session is not None and session.note(hole, code, name, relation, **kwargs)
