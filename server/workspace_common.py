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
