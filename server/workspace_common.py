import json
import uuid


class Problem(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def need(condition, message, status=422):
    if not condition:
        raise Problem(status, message)


def uid(value):
    try:
        return str(uuid.UUID(str(value)))
    except (TypeError, ValueError):
        raise Problem(422, "记录标识无效。")


def string(value, limit=4096):
    need(value is None or isinstance(value, str), "字段内容格式无效。")
    out = (value or "").strip()
    need(len(out) <= limit, "字段内容超长。")
    return out


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def drawing_point(point, files):
    need(isinstance(point, dict) and isinstance(point.get("file"), str) and point["file"] in files
         and type(point.get("page")) is int and point["page"] > 0, "原图依据不属于当前明细。")
    need(all(type(point.get(key)) in (float, int) and 0 <= point[key] <= 1 for key in ("x", "y")),
         "原图定位无效。")
    return {key: point[key] for key in ("file", "page", "x", "y")}
