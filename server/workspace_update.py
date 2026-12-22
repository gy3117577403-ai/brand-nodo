"""A release is identified by the running program, not by unread announcements."""
from functools import lru_cache
import hashlib
import re

PATH = "/api/workspace/build"
SCRIPT = "/workbench-update.js"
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
    return _RESOURCE.sub(stamp, body)
