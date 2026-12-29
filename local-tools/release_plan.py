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


def tree(commit):
    return registry.runtime_tree(git("ls-tree", "-r", "-z", commit))


def blobs(oids):
    """Read committed bytes in one Git process regardless of checkout line endings."""
    from io import BytesIO
    ids = sorted(set(oids))
    if not ids:
        return {}
    data = BytesIO(subprocess.check_output(
        ["git", "cat-file", "--batch"], cwd=ROOT, input=("\n".join(ids) + "\n").encode()))
    values = {}
    for oid in ids:
        actual, kind, length = data.readline().split()
        registry.check(actual.decode() == oid and kind == b"blob", "无法读取已提交的程序文件")
        values[oid] = data.read(int(length))
        registry.check(data.read(1) == b"\n", "程序文件不完整")
    return values


def changed_paths(base, tip):
    return set(git("diff", "--no-renames", "--name-only", "-z", base, tip).decode().split("\0")) - {""}


def check_branch(base, head):
    ancestor = git("merge-base", base, head).decode().strip()
    if ancestor != base:
        both = changed_paths(ancestor, base) & changed_paths(ancestor, head)
        detail = "，双方修改 " + ", ".join(sorted(both)) if both else ""
        raise ValueError("分支落后于基线，请先合并最新主支再构建" + detail)


def changes(base, head, snapshot=None):
    old, new = tree(base), tree(head)
    names = registry.changed(old, new)
    if snapshot is not None:
        registry.check(snapshot["revision"] == base, "现场快照与指定基线不一致")
        names = sorted(old.keys() | new.keys())
    ids = {new[k] for k in names if k in new}
    if snapshot is None:
        ids.update(old[k] for k in names if k in old)
    hashes = {oid: registry.digest(data) for oid, data in blobs(ids).items()}
    result = {}
    for name in names:
        source = snapshot["manifest"].get(name) if snapshot is not None else hashes.get(old.get(name))
        target = hashes.get(new.get(name))
        if source != target:
            result[name] = [source, target]
    return result


def merge_conflicts(left, right):
    # merge-tree never checks out the other branch or writes to the index.
    result = subprocess.run(
        ["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", left, right],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    registry.check(result.returncode in (0, 1), "无法预演合并，请核对 Git 版本和共同历史")
    paths = set(result.stdout.decode().split("\0")[1:]) - {""}
    registry.check(bool(paths) == bool(result.returncode), "无法识别分支冲突清单")
    return paths


def check_remote_branches(base, head):
    """Compare before/after. Do not silently merge another developer's branch."""
    url = registry.MAIN_URL
    refs = {name: oid for oid, name in (
        row.split("\t", 1) for row in git("ls-remote", "--heads", url).decode().splitlines())}
    main = refs.pop(registry.MAIN_REF, None)
    registry.check(main in (base, head), "GitHub 主支已变化，请先更新基线并核对差异")
    missing = [name for name, oid in refs.items() if subprocess.run(
        ["git", "cat-file", "-e", oid], cwd=ROOT, stderr=subprocess.PIPE).returncode]
    if missing:
        git("fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", url, *missing)
    collisions = []
    for name, oid in sorted(refs.items()):
        before = merge_conflicts(base, oid)
        after = merge_conflicts(head, oid)
        added = sorted(after - before)
        print(name.removeprefix("refs/heads/"), "原有冲突", len(before), "合并后", len(after),
              "新增", len(added), file=sys.stderr)
        if added:
            collisions.append(name + " " + ", ".join(added))
    registry.check(not collisions, "分支存在新增冲突，请协调后再发布 " + " / ".join(collisions))


def check_ui_build(base, head, rebuilt):
    """Catch source-only commits accidentally bundled with an unrelated backend release."""
    paths = changed_paths(base, head)
    arc = registry.ARC
    sales = "sales-workbench/" + arc
    def edited(prefix):
        return any(k.startswith(prefix + "src/") and not k.startswith(prefix + "src/retained/")
                   and k.endswith((".tsx", ".ts", ".mjs", ".css")) and not k.endswith(".d.ts")
                   for k in paths)

    required = []
    if edited(sales):
        required.append(("销售端", (sales + "dist/",)))
    if edited(arc):
        # Shared modules can be imported by either workspace.
        required.append(("共用前端", (arc + "dist/", sales + "dist/", "server/ae-scene.cjs")))
    if arc + "ae-scene.mjs" in paths:
        required.append(("装配场景", ("server/ae-scene.cjs",)))
    for key, bundle in (("price-workspace", "knowledge"), ("release-center", "release-center")):
        if any(k.startswith(arc + "src/" + key + ".") for k in paths):
            required.append((key, (arc + "dist/" + bundle + ".",)))
    for title, prefixes in required:
        def output(k):
            return k.startswith(prefixes) and k.endswith((".js", ".cjs", ".css"))
        if any(map(output, paths)):
            continue
        registry.check(rebuilt and rebuilt.resolve() != ROOT.resolve(),
                       title + "源码变更但未见构建更新，请重建。产物相同时用 --rebuilt-root 核对独立构建目录")
        files = {k: oid for k, oid in tree(head).items() if output(k)}
        contents = blobs(files.values())
        registry.check(bool(files), title + "缺少构建入口")
        for k, oid in files.items():
            path = rebuilt / k
            registry.check(path.is_file() and path.read_bytes() == contents[oid],
                           title + "重新构建结果与提交不符 " + k)


def generate(args):
    base = git("rev-parse", "--verify", "--end-of-options", args.base + "^{commit}").decode().strip()
    head = git("rev-parse", "HEAD").decode().strip()
    check_branch(base, head)
    registry.check(not git("status", "--porcelain", "--untracked-files=all"),
                   "工作区存在未提交修改或新增文件，请用干净的发布目录")
    check_ui_build(base, head, getattr(args, "rebuilt_root", None))
    if args.report_to:
        tip = git("ls-remote", "--exit-code", registry.MAIN_URL, registry.MAIN_REF).split()[0].decode()
        registry.check(tip == head, "只能上报已推送到 GitHub 主支的最新提交")
    if args.report_to or getattr(args, "check_branches", False):
        check_remote_branches(base, head)
    files = changes(base, head, registry.read(args.snapshot) if args.snapshot else None)
    paths = list(files)
    if args.file:
        registry.check(set(args.file) == set(paths), "指定文件与完整差异不一致，请核对漏发文件")
    registry.check(paths and base != head, "没有可发布的提交，请检查构建结果和基线")
    subjects = git("log", "--format=%s", base + ".." + head).decode().splitlines()
    names = git("log", "--format=%an", base + ".." + head).decode().splitlines()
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
    parser.add_argument("--snapshot", type=Path, help="发布中心导出的已核实基线，用于首次对齐")
    parser.add_argument("--check-branches", action="store_true", help="预演全部远端分支，上报时自动执行")
    parser.add_argument("--rebuilt-root", type=Path, help="源码改变而产物不变时核对独立构建目录")
    parser.add_argument("--file", action="append", help="可选，断言已复核的完整差异，不允许漏发")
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
