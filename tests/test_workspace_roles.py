import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import workbench


class WorkspaceRoleTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.server = workbench.ThreadingHTTPServer(("127.0.0.1", 0), workbench.Handler)
        self.addCleanup(self.server.server_close)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.server.origins = {self.origin}
        self.server.db_path = Path(workspace.name) / "role-preview.sqlite3"
        self.server.price_assets = self.server.price_viewer = self.server.price_covers = None
        workbench.init(self.server.db_path)
        self.server.role = "engineering"
        worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.server.shutdown)

    def test_role_comes_from_service_even_on_legacy_links(self):
        for role in ("engineering", "admin", "sales"):
            with self.subTest(role=role):
                self.server.role = role
                with urlopen(self.origin + "/project-workbench.html?role=eng&view=prices", timeout=3) as response:
                    self.assertIn(f'<meta name="nodo-workspace-role" content="{role}">'.encode("ascii"), response.read())
                    self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_engineering_workspace_home_served_on_root(self):
        with urlopen(self.origin, timeout=3) as response:
            self.assertIn(b'name="nodo-workspace-role" content="engineering"', response.read())

    def test_engineering_keeps_read_access_to_current_price_catalog(self):
        with urlopen(self.origin + "/api/price-library?kind=sheet", timeout=3) as response:
            self.assertEqual(response.status, 200)
            self.assertIn(b'"canMaintain":false', response.read())

    def test_model_directory_and_detail_inherit_technical_queue_scope(self):
        directory = self.origin + "/api/engineering/models"
        with urlopen(directory, timeout=3) as response:
            self.assertEqual(response.read(), b'{"items":[]}')
        for role in ("sales", "costing", "admin"):
            self.server.role = role
            for address in (directory, directory + "/accessory-model-1?version=1"):
                with self.subTest(role=role, address=address), self.assertRaises(HTTPError) as denied:
                    urlopen(address, timeout=3)
                self.assertEqual(denied.exception.code, 403)
                denied.exception.close()

    def test_engineering_cannot_enter_sales_or_costing_data_routes(self):
        for endpoint in (
            "/api/selection/quotes",
            "/api/selection/inbox",
            "/api/customers",
            "/api/quote-flow/versions",
            "/costing",
            "/costing-inbox.html",
        ):
            with self.subTest(endpoint=endpoint), self.assertRaises(HTTPError) as denied:
                urlopen(Request(self.origin + endpoint), timeout=3)
            self.assertEqual(denied.exception.code, 403)
            denied.exception.close()

    def test_costing_preview_can_still_read_its_inbox(self):
        self.server.role = "costing"
        with urlopen(self.origin + "/api/selection/inbox", timeout=3) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.read(), b"[]")
