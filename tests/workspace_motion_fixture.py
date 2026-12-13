"""Read-only sales, engineering and costing surfaces, without accounts or a database."""
from http.server import ThreadingHTTPServer
import json
import mimetypes
import sys
from urllib.parse import parse_qs, urlsplit

from order_ledger_fixture import Handler, ROOT, order

sys.path.insert(0, str(ROOT / "server"))
import office_pages


class MotionHandler(Handler):
    def respond(self, body, mime="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route = urlsplit(self.path)
        params = parse_qs(route.query)
        path = route.path
        if path == "/":
            # The administrator's sales shortcut opens the same workbench at the site root.
            self.path = route._replace(path="/project-workbench.html").geturl()
            return super().do_GET()
        if path in {"/login", "/account/password"}:
            return self.respond(office_pages.form("login" if path == "/login" else "password"), "text/html")
        if path == "/project-workbench.html" and params.get("accounts") == ["1"]:
            user = dict(self.sales_account, previewAccountSwitch=True)
            page = (ROOT / "sales-workbench/project-workbench.html").read_text(encoding="utf8")
            return self.respond(page.replace('id="nodo-account">null', 'id="nodo-account">' + json.dumps(user)).encode(), "text/html")
        engineering = params.get("workspace") == ["engineering"] or params.get("view") == ["models"]
        if path == "/costing" or (path == "/project-workbench.html" and engineering):
            role = "engineering" if engineering else "costing"
            file = "project-workbench.html" if engineering else "costing-inbox.html"
            html = (ROOT / file).read_text(encoding="utf-8")
            user = dict(id=role, name="技术一" if engineering else "核算", role=role)
            if engineering and self.sales_account["role"] == "admin" and params.get("clerk") != ["1"]:
                user = self.sales_account
            html = html.replace('nodo-workspace-role" content="preview"', 'nodo-workspace-role" content="engineering"')
            html = html.replace('id="nodo-account">null', 'id="nodo-account">' + json.dumps(user))
            return self.respond(html.encode(), "text/html")
        if path in {"/workbench-queue.css", "/workbench-sales.css", "/workbench-theme.css", "/workbench-home.js",
                    "/workbench-queue.js", "/workbench-sales.js", "/workbench-sales-orders.js",
                    "/arc-segmented-control/dist/project-scope.css", "/arc-segmented-control/dist/project-scope.js"}:
            return self.respond((ROOT / path[1:]).read_bytes(), mimetypes.guess_type(path)[0])
        if path == "/api/engineering":
            return self.respond(dict(member="engineering", tasks=[]))
        if path == "/api/customers":
            return self.respond([dict(id=f"c{i}", code=f"KH-{i:03}", name=f"榕影机柜 · {i:02} 车间", alias="",
                                      ownerId="lin", region="", revision=1, notes="", taxId="", status="跟进中",
                                      priority=False, contacts=[], addresses=[]) for i in range(32)])
        if path == "/api/contracts":
            return self.respond(dict(contracts=[dict(id=row["contractNumber"], customer=row["customer"],
                                     project=row["name"], owner=row["owner"], amount=row["amount"],
                                     status="待核对", signedOn=row["confirmedOn"], reviewIssues=[])
                                    for row in map(order, range(33))]))
        if path == "/api/workspace/supervisor":
            quotes = [dict(key=f"quote-{i}", code=f"S{83190-i}", ownerId="lin", owner="林予安",
                           subject=order(i)["name"], customer=order(i)["customer"],
                           createdAt="2026-12-11T01:00:00Z") for i in range(25)]
            reviews = [dict(id=q["key"], status="approval", version="V1", amountCents=1560000,
                            submittedAt="2026-12-12T02:00:00Z", lines=[]) for q in quotes[:5]]
            return self.respond(dict(quotes=quotes, reviews=reviews, versions=[]))
        super().do_GET()


class AdministratorHandler(MotionHandler):
    sales_account = dict(id="admin", name="管理员", role="admin", canReviewQuotes=True)


if __name__ == "__main__":
    handler = AdministratorHandler if "--admin" in sys.argv[1:] else MotionHandler
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/project-workbench.html?view=dashboard", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
