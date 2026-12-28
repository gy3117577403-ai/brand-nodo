"""Run the office workspace browser checks against a synthetic local team."""
import os
from pathlib import Path
import subprocess

import test_staff_provision as fixture


def main():
    fx = fixture.Provision()
    try:
        fx.setUp()
        fx.issue(fx.entries)
        server, origin = fixture.setup.Management.start_server(fx)
        server.price_assets = server.price_viewer = server.price_covers = None
        server.cad_exchange = server.cad_drawing_root = None
        server.auth_slots = fixture.setup.wb.BoundedSemaphore(4)
        env = dict(os.environ, NODO_FIXTURE_URL=origin, NODO_FIXTURE_PASSWORD=fx.password)
        subprocess.run(["node", str(Path(__file__).with_name("staff-workspace.browser.cjs"))],
                       env=env, check=True, timeout=150)
        assert fx.db.execute("SELECT count(*) FROM office_accounts WHERE temporary=1").fetchone()[0] == 0
        print("Four independent initial changes verified.")
    finally:
        fx.doCleanups()


if __name__ == "__main__":
    main()
