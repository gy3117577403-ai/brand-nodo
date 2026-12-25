"""Compatible NODO web releases only. Invoked by the publishing process under its release lock.

Run the candidate on a temporary loopback port with the same restrictions. Drain the
old process before replacing it. Never migrate the database or restart CAD / the edge.
"""
from http.client import HTTPConnection, HTTPException
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time

APP = 'brand-nodo.service'
EDGE = 'brand-nodo-edge.service'
CAD = 'brand-nodo-cad.service'
BRIDGE = 'brand-nodo-rollout.service'
MAIN_PORT, SPARE_PORT = 53252, 53253


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, timeout=40):
    return subprocess.check_output(args, timeout=timeout, text=True).strip()


def ctl(*args):
    return run('systemctl', *args, timeout=120)


def prop(unit, key):
    return ctl('show', unit, '-p', key, '--value')


def replace(path, text, mode=0o644):
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as out:
        out.write(text)
        out.flush()
        if path.exists():
            stat = path.stat()
            os.fchown(out.fileno(), stat.st_uid, stat.st_gid)
        os.fchmod(out.fileno(), mode)
        os.fsync(out.fileno())
    os.replace(out.name, path)


def wait_for(test, description, seconds=20):
    deadline = time.monotonic() + seconds
    while True:
        try:
            if test():
                return
        except (OSError, HTTPException):
            pass
        if time.monotonic() > deadline:
            raise RuntimeError(description)
        time.sleep(.12)


def request(host, port, path):
    connection = HTTPConnection(host, port, timeout=4)
    try:
        connection.request('GET', path)
        response = connection.getresponse()
        return response.status, response.read(), response.getheader('X-Nodo-Rollout')
    finally:
        connection.close()


def ready(host, port, spare=False):
    status, body, tag = request(host, port, '/login')
    if status != 200 or '登录工作台' not in body.decode() or tag != ('active' if spare else None):
        return False
    return all(request(host, port, path)[0] == 401 for path in (
        '/api/workspace/build', '/api/workspace/update-package', '/api/workspace/draft-recovery',
        '/api/engineering/model-projects', '/api/selection/quotes'))


def drain(name, port):
    # Both HTTP requests and the CAD observers run in their own threads. With
    # ingress already elsewhere wait for all of them, including long polls.
    def empty():
        if prop(name, 'ActiveState') != 'active':
            return False
        return (not run('ss', '-H', '-tn', 'state', 'established', f'sport = :{port}') and
                prop(name, 'TasksCurrent') == '1')
    wait_for(empty, f'{name} 仍有任务', 240)


def routed(config, main=MAIN_PORT, spare=SPARE_PORT):
    host = f'127.0.0.1:{main}'
    require(config.count(host) == config.count('reverse_proxy ') * 2 > 0, '请核对代理和 Host 头')
    marker = f'reverse_proxy {host} {{'
    require(config.count(marker) == config.count('reverse_proxy '), '代理结构有变化')
    return config.replace(marker, marker + '\n            header_down X-Nodo-Rollout active').replace(
        host, f'127.0.0.1:{spare}')


def service_text(unit, base, candidate, archive, legacy):
    require(unit.count(str(base)) == 2 and unit.count(f'--port {MAIN_PORT}') == 1
            and unit.count('[Service]\n') == 1, '服务参数有变化')
    require('--preview-' not in unit and '--office-origin' in unit, '仅限正式办公服务')
    require(re.fullmatch('[a-f0-9]{24}', legacy), '初次迁移版本无效')
    require(archive.is_absolute() and re.fullmatch(r'/[\w./-]+', str(archive)), '版本目录无效')
    settings = f'Environment=NODO_UI_ARCHIVE={archive}\nEnvironment=NODO_UI_AUTOMATIC_BASE={legacy}\n'
    unit = re.sub(r'^Environment=NODO_UI_(?:ARCHIVE|AUTOMATIC_BASE)=.*\n', '', unit, flags=re.M)
    return unit.replace(str(base), str(candidate)).replace('[Service]\n', '[Service]\n' + settings)


class Switch:
    def __init__(self, base, candidate, archive, legacy, host, port, backup):
        self.base, self.candidate, self.host, self.port = base, candidate, host, port
        self.backup = backup
        require(os.geteuid() == 0 and base != candidate and candidate.parent == base.parent, '发布目录无效')
        for path in (base, candidate):
            require(path.resolve() == path and re.fullmatch('[a-f0-9]{40}', path.name) and
                    (path / 'REVISION').read_text().strip() == path.name, '发布版本不符')
        require(Path(prop(APP, 'WorkingDirectory')) == base, '现场版本已变化')
        self.unit, self.edge = [Path(prop(name, 'FragmentPath')) for name in (APP, EDGE)]
        require(not any(prop(name, 'DropInPaths') for name in (APP, EDGE))
                and not any(path.is_symlink() for path in (self.unit, self.edge)), '服务存在额外配置')
        self.bridge = Path('/run/systemd/system') / BRIDGE
        require(not self.bridge.exists() and not run('ss', '-H', '-ltn', f'sport = :{SPARE_PORT}'),
                '临时端口或服务已占用')
        self.old = self.unit.read_text()
        self.new = service_text(self.old, base, candidate, archive, legacy)
        self.edge_text = self.edge.read_text()
        self.edge_pid = int(prop(EDGE, 'MainPID'))
        self.cad_pid = prop(CAD, 'MainPID')
        args = Path('/proc', str(self.edge_pid), 'cmdline').read_bytes().decode().split(chr(0))
        require('run' in args and '--config' in args and '--resume' not in args, '代理不支持配置热切换')
        self.caddy = args[0]
        self.config = Path(args[args.index('--config') + 1])
        self.original = self.config.read_text()
        self.alt = routed(self.original)
        require(not self.config.is_symlink() and self.config.is_absolute(), '代理配置路径变化')
        self.changed = False
        self.forwarded = False
        self.edge_changed = False
        self.prepared = False

    def check(self):
        for name, text in (('main', self.original), ('bridge', self.alt)):
            path = self.backup / ('Caddyfile.' + name)
            path.write_text(text)
            run(self.caddy, 'validate', '--config', str(path), '--adapter', 'caddyfile')
        for path in (self.unit, self.edge, self.config):
            shutil.copy2(path, self.backup / path.name)
        require(ready(self.host, self.port), '切换前入口检查未通过')
        require(prop(EDGE, 'MainPID') == str(self.edge_pid) and self.cad_pid != '0', '请核对服务状态')

    def route(self, spare):
        require(prop(EDGE, 'MainPID') == str(self.edge_pid), '代理进程发生变化')
        text = self.alt if spare else self.original
        # Restore the boot path immediately after the hot reload. A machine
        # reboot must always target the permanent listener, never the bridge.
        if spare:
            self.forwarded = True
        try:
            replace(self.config, text, (self.backup / self.config.name).stat().st_mode & 0o777)
            os.kill(self.edge_pid, signal.SIGUSR1)
            wait_for(lambda: ready(self.host, self.port, spare), '代理未完成切换')
            self.forwarded = spare
        finally:
            if spare:
                replace(self.config, self.original, (self.backup / self.config.name).stat().st_mode & 0o777)

    def restore_edge(self):
        if self.edge_changed:
            replace(self.edge, self.edge_text, (self.backup / self.edge.name).stat().st_mode & 0o777)
            self.edge_changed = False
            ctl('daemon-reload')

    def switch(self, target):
        # Requires would propagate an explicit restart to the public listener.
        # Temporarily keep its startup ordering without propagating a stop.
        changed = self.edge_text.replace('Requires=' + APP, 'Wants=' + APP)
        if changed != self.edge_text:
            self.edge_changed = True
            replace(self.edge, changed, self.edge.stat().st_mode & 0o777)
        replace(self.unit, target, (self.backup / self.unit.name).stat().st_mode & 0o777)
        self.changed = target != self.old
        ctl('daemon-reload')
        require(APP not in prop(EDGE, 'Requires').split(), '代理仍和主服务绑定')
        ctl('restart', APP)
        wait_for(lambda: ready('127.0.0.1', MAIN_PORT), '主服务未就绪')
        self.restore_edge()

    def prepare(self):
        self.check()
        self.prepared = True
        replace(self.bridge, self.new.replace(f'--port {MAIN_PORT}', f'--port {SPARE_PORT}'), 0o600)
        ctl('daemon-reload')
        ctl('start', BRIDGE)
        wait_for(lambda: ready('127.0.0.1', SPARE_PORT), '候选服务未就绪')

    def activate(self):
        self.route(True)
        drain(APP, MAIN_PORT)
        self.switch(self.new)
        self.route(False)
        require(Path(prop(APP, 'WorkingDirectory')) == self.candidate, '主服务工作目录不符')
        require(prop(CAD, 'MainPID') == self.cad_pid and prop(EDGE, 'MainPID') == str(self.edge_pid),
                '代理或 CAD 意外重启')

    def rollback(self):
        if self.changed:
            if not self.forwarded:
                self.route(True)
                drain(APP, MAIN_PORT)
            self.switch(self.old)
        if self.forwarded:
            self.route(False)
        self.restore_edge()
        require(ready(self.host, self.port), '原服务未恢复')

    def close(self):
        # Keep a serving fallback alive if both switch and rollback fail.
        if self.prepared and not self.forwarded:
            if prop(BRIDGE, 'ActiveState') == 'active':
                drain(BRIDGE, SPARE_PORT)
            ctl('stop', BRIDGE)
            self.bridge.unlink(missing_ok=True)
            ctl('daemon-reload')
            self.prepared = False
