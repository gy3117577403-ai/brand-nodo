"""Read-only loopback fixture for the sales ledger browser checks. No application database."""
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]


def day(offset):
    return (date(2026, 12, 13) + timedelta(days=offset)).isoformat()


def order(i):
    stage = i % 6
    products = ["双门控制柜", "车间动力柜", "并网配电箱", "变频控制柜", "户外端子箱", "低压开关柜"]
    customers = ["榕影机柜", "栖屿电控", "禾序设备", "岚池装配", "知澜配电"]
    projects = ["光伏并网改造", "装配线扩建", "配电室增容", "厂房配电改造", "二期设备更新", "控制系统改造"]
    qty = [12, 8, 16, 4, 24, 10][stage]
    price = 1890 + i * 63

    def line(n):
        return dict(name=products[(i // 3 + i) % 6], code=f"AE-{202+i%4}",
                    specification=f"AE-{202+i%4} / {600+n*100} × 1800", quantity=n,
                    unit="台", unitPrice=price, amount=n * price, drawingVersion="V2", color="RAL 7035")

    record = dict(
        id=f"PO-2612-{118-i:03}", customer=customers[(i+i//6) % 5], name=projects[stage],
        stage=["technical", "production", "sales", "delivery", "quality", "closed"][stage],
        owner=["lin", "song", "sales-supervisor"][i % 3], type=["钣金", "成套"][i % 2],
        contractNumber=f"HT-26-{537-i}", due=day([2, -2, 0, 6, 12, -8][stage]) if stage != 2 else "",
        confirmedOn=day(-i-4), currentNode=["图纸复核", "柜体装配", "", "首批交付", "出厂检验", ""][stage],
        sourceQuote=dict(code=f"S{83048-i}", version="V2", quoteId=f"q{i}", versionId=f"v{i}"),
        amount=qty * price, lines=[line(qty - 3), line(3)],
        activity=[dict(label="销售确认", owner="lin", action="已转单", completedAt=day(-i-4))],
        handoff=dict(technicalOwner="zhou", drawingDue=day(1), drawingStatus="已完成" if stage else "设计中",
                     notes="柜门按确认图纸开孔，随单附安装底板。"),
        review=dict(approved=True) if stage != 2 else {},
        contract=dict(signedOn=day(-i-3), payment="按合同约定分期支付"), buyer=dict(contact="路遥"),
    )
    if stage != 2:
        record["delivery"] = dict(shipped={3: 3, 5: 10}.get(stage, 0), received={3: 2, 5: 10}.get(stage, 0),
                                  batches=[] if stage == 0 else [{}])
    if stage in (0, 2, 3):
        record["currentOwner"] = {0: "zhou", 2: "sales-supervisor", 3: "lin"}[stage]
    return record


class Handler(BaseHTTPRequestHandler):
    sales_account = dict(id="sales-supervisor", name="销售主管", canReviewQuotes=True, role="sales")

    def log_message(self, *args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        kind = "application/json"
        if path == "/project-workbench.html":
            account = self.sales_account
            if "clerk" in self.path:
                account = dict(id="lin", name="林予安", canReviewQuotes=False, role="sales")
            page = (ROOT / "sales-workbench/project-workbench.html").read_text(encoding="utf-8")
            body = page.replace('id="nodo-account">null', 'id="nodo-account">' + json.dumps(account)).encode()
            kind = "text/html"
        elif path.startswith(("/sales-workbench/", "/assets/")) or path in {
            "/order-work.js", "/order-work.css", "/order-fulfillment.js", "/order-fulfillment.css",
            "/workbench-toolbar.js", "/workbench-toolbar.css", "/staff-directory.css", "/staff-management.css",
            "/staff-access.css", "/staff-accounts.css", "/staff-planning.js", "/staff-access.js",
            "/staff-accounts.js", "/staff-management.js", "/staff-directory.js",
        }:
            file = (ROOT / path[1:]).resolve()
            if not file.is_relative_to(ROOT) or not file.is_file() or file.suffix not in {".js", ".css", ".woff2", ".svg", ".png"}:
                return self.send_error(404)
            body = file.read_bytes()
            kind = mimetypes.guess_type(str(file))[0] or "application/octet-stream"
        elif path == "/api/workspace/order-work" and "verification=1" in self.path:
            body = b'{"tasks":[], "managedVersion":1}'
        elif path == "/api/workspace/order-work" and "factory=1" in self.path:
            body = b'{"items":[]}'
        elif path == "/api/quote-technical-costing":
            body = b'{"items":[]}'
        elif path == "/api/opportunities":
            body = b'{"records":[],"quotes":[]}'
        elif path == "/api/quote-flow/orders":
            # Include the entire set even for a sales clerk to catch client-side scope regressions.
            body = json.dumps(dict(orders=[order(i) for i in range(33)])).encode()
        elif path == "/api/workspace/quote-ledger":
            body = b'{"records":[]}'
        elif path == "/api/workspace/supervisor":
            body = b'{"quotes":[],"reviews":[],"versions":[]}'
        elif path.startswith("/api/"):
            body = b"[]"
        elif path == "/favicon.ico":
            body = b""
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


class LedgerServer(ThreadingHTTPServer):
    # New tabs can request both workbench bundles and shared assets at once.
    request_queue_size = 32


if __name__ == "__main__":
    with LedgerServer(("127.0.0.1", 0), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/project-workbench.html?scope=all", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
