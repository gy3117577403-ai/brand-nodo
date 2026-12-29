"""Pass checked workbench selections to the configured pricing model."""

import json
import math
import os
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from workspace_common import Problem, encoded, need


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def calculate(payload):
    url = os.environ.get("NODO_QUOTE_CALCULATION_URL", "").strip()
    if not url:
        raise Problem(503, "本地尚未连接报价和成本模型，无法核算。")
    address = urlsplit(url)
    need(
        address.hostname and not address.username and not address.password and not address.fragment
        and (address.scheme == "https"
             or address.scheme == "http" and address.hostname in ("127.0.0.1", "::1", "localhost")),
        "核算服务配置无效。", 503,
    )
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if token := os.environ.get("NODO_QUOTE_CALCULATION_TOKEN"):
        headers["Authorization"] = "Bearer " + token
    try:
        request = Request(url, encoded(payload).encode(), headers, method="POST")
        with build_opener(NoRedirect()).open(request, timeout=45) as response:
            body = response.read(4 * 1024 * 1024 + 1)
        need(len(body) <= 4 * 1024 * 1024, "核算结果超出容量限制。", 502)
        result = json.loads(body)
    except (URLError, OSError, ValueError):
        raise Problem(502, "核算服务未返回结果，请稍后重试。") from None

    groups = ("fixed", "discounted", "lines", "costs", "accessories")
    need(isinstance(result, dict) and isinstance(result.get("costSummary"), dict)
         and all(isinstance(result.get(key), list) and all(isinstance(row, dict) for row in result[key]) for key in groups),
         "核算结果缺少报价或成本明细。", 502)
    totals = [result.get(key) for key in ("quote", "freight", "total")] + list(result["costSummary"].values())
    need(result["lines"] and result["costSummary"]
         and all(type(value) in (int, float) and math.isfinite(value) for value in totals),
         "核算结果缺少有效的报价或成本金额。", 502)
    return result


def product_catalog(*, local_only=False):
    url = "" if local_only else os.environ.get("NODO_PRODUCT_CATALOG_URL", "").strip()
    if not url:
        path = Path(__file__).resolve().parents[1] / "arc-segmented-control" / "src" / "quote-product-catalog.json"
        return json.loads(path.read_text(encoding="utf-8"))
    address = urlsplit(url)
    need(address.hostname and not address.username and not address.password and not address.fragment
         and (address.scheme == "https"
              or address.scheme == "http" and address.hostname in ("127.0.0.1", "::1", "localhost")),
         "产品目录地址无效。", 503)
    headers = {"Accept": "application/json"}
    if token := os.environ.get("NODO_PRODUCT_CATALOG_TOKEN"):
        headers["Authorization"] = "Bearer " + token
    try:
        with build_opener(NoRedirect()).open(Request(url, headers=headers), timeout=8) as response:
            data = json.loads(response.read(2 * 1024 * 1024))
    except (URLError, OSError, ValueError):
        raise Problem(502, "暂时无法读取产品目录。") from None
    need(isinstance(data, dict) and isinstance(data.get("items"), list), "产品目录格式不正确。", 502)
    return data
