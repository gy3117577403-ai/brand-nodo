"""Build a summary of committed deliverables, never send local files or credentials."""
import argparse
import json
import re
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import release_registry as registry


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def content(ref, name):
    if not git("ls-tree", "-z", ref, "--", name):
        return None
    return registry.digest(git("show", ref + ":" + name))


def generate(args):
    base = git("rev-parse", "--verify", args.base + "^{commit}").decode().strip()
    head = git("rev-parse", "HEAD").decode().strip()
    names = git("diff", "--no-renames", "--name-only", "-z", base, head).decode().split("\0")
    paths = [k for k in names if k and registry.code_path(k)
             and Path(k).name not in ("package.json", "package-lock.json")
             and ("/src/" not in k or k.endswith(".json"))]
    if args.file:
        registry.check(set(args.file) <= set(paths), "包含未提交或非运行文件")
        paths = args.file
    registry.check(paths, "没有可发布的已提交运行文件，请检查构建结果和基线")
    files = {k: [content(base, k), content(head, k)] for k in paths}
    subjects = git("log", "--format=%s", base + ".." + head, "--", *paths).decode().splitlines()
    names = git("log", "--format=%an", base + ".." + head, "--", *paths).decode().splitlines()
    authors = "、".join(dict.fromkeys(names)) or "待确认"
    title = args.title or subjects[0]
    kind = next((v for v in registry.KINDS if v in title), "调整")
    module = "销售端" if all(k.startswith("sales-workbench/") for k in paths) else (
        "工程端" if all(k.startswith(("server/ae_", "server/engineering", "server/material_")) for k in paths)
        else "系统")
    plan = dict(base=base, commit=head, source=git("branch", "--show-current").decode().strip() or head[:8],
                title=title, author=args.author or authors, module=args.module or module, kind=args.kind or kind,
                detail=args.detail or "\n".join(dict.fromkeys(subjects)), impact=args.impact,
                action=args.action, files=files)
    if getattr(args, "request", None):
        plan["requests"] = args.request
    registry.validate(plan)
    return plan


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--file", action="append")
    parser.add_argument("--request", action="append", help="可重复，格式 REQ-000001:1")
    parser.add_argument("--title")
    parser.add_argument("--detail")
    parser.add_argument("--author")
    parser.add_argument("--kind", choices=registry.KINDS)
    parser.add_argument("--module", choices=registry.MODULES)
    parser.add_argument("--impact", default="使用相关功能的同事")
    parser.add_argument("--action", default="保存手头工作后刷新页面")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--report-to", help="已授权的发布服务器 SSH 主机别名")
    args = parser.parse_args()
    result = generate(args)
    args.out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(result["title"], result["author"], len(result["files"]), "个文件")
    if args.report_to:
        # Send only the summary over SSH. Sudo (if needed) uses its own terminal.
        ssh = ["ssh", "-o", "StrictHostKeyChecking=yes"]
        host = args.report_to
        registry.check(re.fullmatch(r"[\w.@-]+", host) and not host.startswith("-"), "SSH 主机别名无效")
        transfer = 'set -eu; p=$(mktemp /tmp/nodo-plan.XXXXXXXXXX); cat > "$p"; echo "$p"'
        tmp = subprocess.check_output([*ssh, "-T", host, transfer], input=args.out.read_bytes()).decode().strip()
        registry.check(re.fullmatch(r"/tmp/nodo-plan\.[A-Za-z0-9]{10}", tmp), "上报临时路径无效")
        command = (f"trap 'rm -f -- {tmp}' EXIT; "
                   f"sudo /usr/bin/python3 -IB /data/brand-nodo/release-center/release_registry.py "
                   f"--journal /data/brand-nodo/release-center/journal.json "
                   f"--service brand-nodo.service report < {tmp}")
        subprocess.run([*ssh, "-t", host, command], check=True)
