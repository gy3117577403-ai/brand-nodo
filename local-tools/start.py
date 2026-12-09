"""Start the unchanged main-branch service on localhost using a local database."""
import argparse
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

def main():
    args = argparse.ArgumentParser()
    args.add_argument('--port', type=int, default=53252)
    args.add_argument('--no-open', action='store_true')
    args.add_argument('--role', choices=['sales','costing','engineering','admin'], default='sales')
    args.add_argument('--sales-orders', type=Path)
    args.add_argument('--contract-documents', type=Path)
    config = args.parse_args()
    if not 1024 <= config.port <= 65535:
        args.error('Port must be between 1024 and 65535')
    root = Path(__file__).resolve().parents[1]
    database = root / '.local-data' / 'workbench.sqlite3'
    database.parent.mkdir(exist_ok=True)
    command = [sys.executable, str(root / 'server' / 'workbench.py'), '--port', str(config.port), '--database', str(database), '--role', config.role]
    if config.role == 'sales':
        command.append('--enable-sales-role-switch')
    if config.sales_orders:
        command.extend(('--sales-orders', str(config.sales_orders.resolve())))
    if config.contract_documents:
        command.extend(('--contract-documents', str(config.contract_documents.resolve())))
    child = subprocess.Popen(command, cwd=root)
    url = 'http://127.0.0.1:' + str(config.port) + '/project-workbench.html?view=dashboard'
    try:
        for attempt in range(100):
            if child.poll() is not None:
                return child.returncode or 1
            try:
                with urllib.request.urlopen(url, timeout=1) as response:
                    if response.status == 200:
                        break
            except (OSError, TimeoutError):
                time.sleep(.1)
        else:
            print('Server did not become ready. Check the output above.', flush=True)
            return 1
        print('NODO main: ' + url + '\nData: ' + str(database) + '\nKeep this window open. Ctrl+C stops the server.', flush=True)
        if not config.no_open:
            webbrowser.open(url)
        return child.wait()
    except KeyboardInterrupt:
        return 0
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()

if __name__ == '__main__':
    raise SystemExit(main())
