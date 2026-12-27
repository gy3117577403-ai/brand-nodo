"""A release is identified by the running program, not by unread announcements."""
import base64
from functools import lru_cache
import hashlib
from http.cookies import CookieError, SimpleCookie
import json
import os
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

PATH = "/api/workspace/build"
SCRIPT = "/workbench-update.js"
STYLE = "/workbench-update.css"
PACKAGE = "/api/workspace/update-package"
STAMP = re.compile("[0-9a-f]{24}")
_DYNAMIC = re.compile(rb'''(import\(["'])([./\w-]+/dist/quote-excel\.js(?:\?[^"']*)?)(["']\))''')
_RESOURCE = re.compile(
    rb"""(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])((?:\.?/)?[\w./-]+\.(?:js|css)(?:\?[^"'#]*)?)(["'])""",
    re.I,
)


@lru_cache(maxsize=4)
def _stamp(root, assets):
    # The runtime directory is immutable between service starts. Fingerprint the
    # files actually delivered, including site-specific sales overrides.
    digest = hashlib.sha256()
    files = {root / name.lstrip("/") for name in assets}
    files.update((root / "server").glob("*.py"))
    files.add(root / "REVISION")
    for file in sorted(files):
        if file.is_file():
            digest.update(file.relative_to(root).as_posix().encode() + b"\0")
            digest.update(hashlib.sha256(file.read_bytes()).digest())
    return digest.hexdigest()[:24]


def build(root, public, sales, sales_page):
    return _stamp(root, frozenset(public | sales | {sales_page, SCRIPT}))


def stamp_html(body, version):
    """Version all script/style URLs while retaining the workbench's own queries."""
    def stamp(match):
        prefix, url, suffix = match.groups()
        separator = b"&amp;" if b"?" in url else b"?"
        return prefix + url + separator + b"nodo=" + version.encode("ascii") + suffix
    return asset(_RESOURCE.sub(stamp, body), version)


def asset(body, version):
    """Lazy module imports must use the calling script's edition too."""
    def stamp(match):
        start, url, end = match.groups()
        return start + url + (b'&' if b'?' in url else b'?') + b'nodo=' + version.encode() + end
    return _DYNAMIC.sub(stamp, body)


def tags(version, role, preference):
    return (f'<link rel="stylesheet" href="{STYLE}">'
            f'<script data-build="{version}" data-workspace="{role}" '
            f'data-preference="{preference}" src="{SCRIPT}"></script>')


def preference(owner, role):
    # A browser preference only, never authorization or a draft identifier.
    return 'nodo_ui_' + hashlib.sha256(f'{owner}|{role}'.encode()).hexdigest()[:16]


def preferred(header, key):
    try:
        cookies = SimpleCookie(header or '')
        if key in cookies and STAMP.fullmatch(cookies[key].value):
            return cookies[key].value
    except CookieError:
        pass
    return ''


def previous(version, *, page=False):
    """Only trust explicitly staged, compatible static snapshots. Never load old Python."""
    folder = os.getenv('NODO_UI_ARCHIVE')
    if not folder or not STAMP.fullmatch(version):
        return None
    root = Path(folder) / version
    marker = root / ('manual' if page else 'ready')
    return root if not root.is_symlink() and marker.is_file() else None


def snapshot(root, archive, version, files, manual, label=""):
    """Run before a compatible rollout. Store blank templates, never rendered HTML."""
    if not STAMP.fullmatch(version):
        raise ValueError("无效的工作台版本。")
    archive.mkdir(parents=True, exist_ok=True)
    dest = archive / version
    with TemporaryDirectory(dir=archive) as temporary:
        stage = Path(temporary) / "ui"
        for path in sorted(files):
            if not path.endswith(('.css', '.js')) and not (manual and path.endswith('/project-workbench.html')):
                continue
            src = root / path.lstrip('/')
            if not src.resolve().is_relative_to(root.resolve()) or not src.is_file():
                raise ValueError('缺少工作台程序文件 ' + path)
            target = stage / path.lstrip('/')
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)
        (stage / 'ready').touch()
        if manual:
            (stage / 'manual').touch()
        if re.fullmatch(r'V[0-9.]{4,30}', label):
            (stage / 'label').write_text(label, encoding="ascii")
        if dest.exists():
            for file in stage.rglob('*'):
                if file.is_file() and file.read_bytes() != (dest / file.relative_to(stage)).read_bytes():
                    raise ValueError('同版本的工作台文件不一致。')
        else:
            stage.rename(dest)


@lru_cache(maxsize=4)
def _release(journal, modified, revision):
    state = json.loads(journal.read_bytes())
    if revision and state.get("revision") == revision:
        latest = next((r for r in state['history'] if r.get('commit') == revision), {})
        return {k: latest[k] for k in ('version', 'title', 'detail') if isinstance(latest.get(k), str)}
    return {}


def release(root, database):
    path = Path(os.getenv("NODO_RELEASE_JOURNAL", str(database) + ".releases.json"))
    try:
        return _release(path, path.stat().st_mtime_ns, (root / 'REVISION').read_text().strip())
    except (OSError, KeyError, ValueError, TypeError):
        return {}


def label(version):
    root = previous(version)
    if root:
        try:
            return (root / "label").read_text(encoding="ascii")
        except OSError:
            pass
    return ""


@lru_cache(maxsize=8)
def package(root, version, template, allowed):
    """Only JS and CSS of the requested workbench. No rendered page, templates or API data."""
    html = stamp_html((root / template.lstrip("/")).read_bytes(), version)
    urls = {match[2].decode().replace("&amp;", "&") for match in _RESOURCE.finditer(html)}
    if template == "/project-workbench.html":
        # Engineering loads the print/export libraries only when a form is used.
        urls.add(f"/arc-segmented-control/dist/production-forms.js?nodo={version}")
    urls.update(f"{p}?nodo={version}" for p in (SCRIPT, STYLE, "/arc-segmented-control/dist/release-center.js",
                                                 "/arc-segmented-control/dist/release-center.css"))
    items = {}
    while urls:
        url = '/' + urls.pop().removeprefix('./').lstrip('/')
        path = urlsplit(url).path
        if url in items or path not in allowed or not path.endswith(('.js', '.css')):
            continue
        body = asset((root / path[1:]).read_bytes(), version)
        digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
        items[url] = dict(url=url, size=len(body), integrity='sha256-' + digest)
        if path.endswith('workbench-sales.js'):
            for match in _DYNAMIC.finditer(body):
                dep = match[2].decode()
                urls.add(dep if dep.startswith('/') else path.rsplit('/', 1)[0] + '/' + dep.removeprefix('./'))
    return [items[k] for k in sorted(items)]
