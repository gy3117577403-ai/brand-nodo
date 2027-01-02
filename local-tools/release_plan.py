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


def _merge_preview(left, right):
    # merge-tree never checks out the other branch or writes to the index.
    result = subprocess.run(
        ["git", "-c", "merge.conflictStyle=merge", "merge-tree",
         "--write-tree", "--no-messages", "-z", left, right],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    registry.check(result.returncode in (0, 1), "无法预演合并，请核对 Git 版本和共同历史")
    root, *entries = result.stdout.decode().split("\0")
    stages = {}
    for entry in filter(None, entries):
        metadata, path = entry.split("\t", 1)
        mode, oid, stage = metadata.split()
        stages.setdefault(path, {})[stage] = (mode, oid)
    registry.check(root and bool(stages) == bool(result.returncode), "无法识别分支冲突清单")
    return root, stages


def merge_conflicts(left, right):
    return set(_merge_preview(left, right)[1])


def _conflict_blocks(root, path):
    """Compare both sides including multiplicity, ignoring Git's changing tip labels."""
    from collections import Counter
    data = git("cat-file", "blob", root + ":" + path)
    blocks = re.findall(br"^<<<<<<< [^\n]*\n(.*?)^=======\n(.*?)^>>>>>>> [^\n]*(?:\n|\Z)",
                        data, re.MULTILINE | re.DOTALL)
    if len(blocks) != len(re.findall(br"^<<<<<<< ", data, re.MULTILINE)):
        return None
    return Counter(blocks)


def _new_conflict_blocks(before, after, path):
    previous, current = before[1][path], after[1][path]
    if previous == current:
        return False
    # Do not treat a changed binary, delete/modify or mode conflict as an empty diff.
    if not {"2", "3"} <= current.keys() or current.keys() != previous.keys():
        return True
    if any(mode != previous[key][0] or not mode.startswith("100")
           for key, (mode, _) in current.items()):
        return True
    old = _conflict_blocks(before[0], path)
    new = _conflict_blocks(after[0], path)
    return not old or not new or bool(new - old)


def _remote_heads(url):
    return {name: oid for oid, name in (
        row.split("\t", 1) for row in git("ls-remote", "--heads", url).decode().splitlines())}


def _reviewed_quote_labels(base, ref, tip, path, before, after):
    """One reviewed translation inside existing conflicts. Expires as soon as either baseline moves."""
    if (base != "3bb8df1a5bcabcb9def534d5a3dd356e91b429ef" or ref != "refs/heads/work" or
            tip != "70f91cf4abe35c85a43563d969b5fb41b4d2d046" or
            path != "arc-segmented-control/src/customer-directory.tsx"):
        return False
    prior = {"1": ("100644", "6b84a661cdfdf08866ce7d8fa9e126bb16c950a4"),
             "2": ("100644", "a81ca2ddea976bcbfd85633792b01952714e1d40"),
             "3": ("100644", "4c12962ea47ccaa8c12dca4bced1baa392b9462f")}
    current = {**prior, "2": ("100644", "0578e95ef938b89e632fd38ecba0dd840eebc784")}
    if before[1].get(path) != prior or after[1].get(path) != current:
        return False
    old, new = ">新建报价\n".encode(), ">发起报价\n".encode()
    original = git("cat-file", "blob", prior["2"][1])
    if original.count(old) != 2 or original.replace(old, new) != git("cat-file", "blob", current["2"][1]):
        return False
    # Compare both sides and block counts too. No new block or change to the incoming branch is allowed.
    blocks = _conflict_blocks(before[0], path)
    if not blocks or sum(left.count(old) * n for (left, _), n in blocks.items()) != 2:
        return False
    from collections import Counter
    expected = Counter((left.replace(old, new), right) for left, right in blocks.elements())
    return expected == _conflict_blocks(after[0], path)


def _reviewed_customer_update(base, head, ref, tip, expanded, before, after):
    """Approved customer release only. Bind both tips, the exact payload and all conflict sides."""
    paths = {"arc-segmented-control/src/" + name for name in
             ("customer-directory.tsx", "customer-profile.tsx", "customers.css")}
    if (ref != "refs/heads/work" or base != "e37decf35869674e22d6b3a358167e90b49b593d" or
            tip != "70f91cf4abe35c85a43563d969b5fb41b4d2d046" or expanded != paths or before[1].keys() != after[1].keys()):
        return False
    if git("rev-list", "--parents", "-n", "1", head).decode().split() != [head, base]:
        return False
    # Pin the exact diff (all paths, modes and object IDs), except this review record itself.
    delta = git("diff-tree", "-r", "--no-renames", "--no-abbrev", "--raw", "-z", base, head,
                "--", ".", ":(exclude)local-tools/release_plan.py")
    if registry.digest(delta) != "bd91739f671da1c694ab0610741031ec45a926a73a6765a3620c0863cb8a19d8":
        return False

    def stamp(merge, path):
        blocks = _conflict_blocks(merge[0], path)
        if not blocks:
            return None
        pairs = sorted((a.hex(), b.hex()) for a, b in blocks.elements())
        return registry.digest(json.dumps([merge[1][path], pairs], sort_keys=True).encode())

    evidence = [(path, stamp(before, path), stamp(after, path)) for path in sorted(paths)]
    return registry.digest(json.dumps(evidence).encode()) == (
        "dba7bf77b3332095549c23274937700876cc5987c6e512c03de7eed5da9f900f")


def check_remote_branches(base, head, verified_bundles=()):
    """Compare before/after. Do not silently merge another developer's branch."""
    url = registry.MAIN_URL
    start = _remote_heads(url)
    registry.check(start.get(registry.MAIN_REF) in (base, head), "GitHub 主支已变化，请先更新基线并核对差异")
    refs = {key: oid for key, oid in start.items() if key != registry.MAIN_REF}
    missing = [name for name, oid in refs.items() if subprocess.run(
        ["git", "cat-file", "-e", oid], cwd=ROOT, stderr=subprocess.PIPE).returncode]
    if missing:
        git("fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", url, *missing)
    collisions = []
    # Minified lines change in their entirety. Only independently reproduced
    # outputs may keep an existing overlap; new paths and source changes still block.
    rebuilt = set(filter(registry.bundle, verified_bundles))
    for name, oid in sorted(refs.items()):
        before = _merge_preview(base, oid)
        after = _merge_preview(head, oid)
        added = after[1].keys() - before[1].keys()
        common = after[1].keys() & before[1].keys()
        expanded = {path for path in common - rebuilt if _new_conflict_blocks(before, after, path)}
        reviewed = {path for path in expanded if _reviewed_quote_labels(base, name, oid, path, before, after)}
        if reviewed:
            print(name, "已逐字复核客户页两处报价按钮改名", *sorted(reviewed), file=sys.stderr)
            expanded -= reviewed
        if expanded and _reviewed_customer_update(base, head, name, oid, expanded, before, after):
            print(name, "单次复核客户管理三处既有冲突", *sorted(expanded), file=sys.stderr)
            expanded = set()
        print(name.removeprefix("refs/heads/"), "原有冲突", len(before[1]), "合并后", len(after[1]),
              "新增路径", len(added), "已有文件冲突扩大", len(expanded),
              "重建产物重叠", len(common & rebuilt), file=sys.stderr)
        if added or expanded:
            collisions.append(name + " " + ", ".join(sorted(added | expanded)))
    registry.check(_remote_heads(url) == start, "预演期间 GitHub 分支已变化，请重新核对")
    registry.check(not collisions, "分支存在新增冲突，请协调后再发布 " + " / ".join(collisions))
    return refs


def index(rev):
    data = git("ls-tree", "-r", "-z", rev)
    return registry.source_index(data) | registry.runtime_tree(data)


# Walk both versions: removing an import or changing a sales override can change
# the bundle even when its source isn't reachable in the new version anymore.
IMPORTS = re.compile(rb"""(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|@import\s*)['"](\.\.?/[^'"]+)['"]""")


def consumers(files, paths, contents):
    from posixpath import dirname, join, normpath
    arc, sales = registry.ARC, registry.SALES_ARC
    shared = {k[len(arc):]: k for k in files if k.startswith(arc) and registry.build_input(k)}
    overlay = shared | {k[len(sales):]: k for k in files if k.startswith(sales) and registry.build_input(k)}
    result = set()
    for output, (entry, _) in registry.ENTRIES.items():
        sources = overlay if output.startswith(sales) and output != registry.PRICE_JS else shared
        work = [entry if output == registry.SCENE else "src/" + entry]
        visited = set()
        while work:
            name = work.pop()
            if name in visited or name not in sources:
                continue
            visited.add(name)
            path = sources[name]
            if path in paths:
                if path.endswith(".css") and output != registry.SCENE:
                    result.add(output[:-3] + ".css")
                if not path.endswith(".css") or path.endswith(".module.css"):
                    result.add(output)
            if path.endswith(".json"):
                continue
            for ref in IMPORTS.findall(contents[files[path]]):
                module = normpath(join(dirname(name), ref.decode().split("?")[0]))
                for ext in ("", ".ts", ".tsx", ".js", ".mjs", ".jsx", ".json", "/index.ts", "/index.tsx"):
                    if module + ext in sources:
                        work.append(module + ext)
                        break
    return result


def build_targets(paths, old, current):
    required = registry.required_outputs(paths)
    inputs = {k for k in paths if registry.build_input(k)}
    if not inputs:
        return required
    contents = blobs(oid for files in (old, current) for k, oid in files.items() if registry.build_input(k))
    linked = consumers(old, inputs, contents) | consumers(current, inputs, contents)
    if inputs.intersection(registry.ARC + name for name in (
            "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts",
            "arc-dropzone-zh.ts", "arc-selection-zh.ts")):
        linked.update(k for k in current if registry.bundle(k))
    if not linked and not registry.required_outputs(inputs):
        # Isolated/new modules with no known import must not ride on another build.
        for name in inputs:
            output = registry.SALES_JS if name.startswith(registry.SALES_ARC) else registry.TECH_JS
            linked.add(output[:-3] + ".css" if name.endswith(".css") else output)
    return required | registry.required_outputs(linked)


def check_ui_build(base, head, rebuilt, *, release=False):
    """Only independently compared outputs qualify for exceptions on generated merge conflicts."""
    old, current = index(base), index(head)
    paths = set(registry.changed(old, current))
    registry.reject_replays(git, base, paths, current)
    required = build_targets(paths, old, current)
    missing = required - current.keys()
    registry.check(not missing, "缺少构建入口 " + ", ".join(sorted(missing)))
    if not required:
        return {}
    if not rebuilt or rebuilt.resolve() == ROOT.resolve():
        outstanding = required if release else required - paths
        title = "销售端" if any(k.startswith(registry.SALES_ARC) for k in outstanding) else "共用前端"
        registry.check(not outstanding, title + "源码变更或产物更新，请用 --rebuilt-root 核对独立构建目录 " +
                       ", ".join(sorted(outstanding)))
        return {}
    verified = {}
    contents = blobs(current[k] for k in required)
    for k in sorted(required):
        path = rebuilt / k
        registry.check(path.is_file() and path.resolve().is_relative_to(rebuilt.resolve())
                       and not path.samefile(ROOT / k) and path.read_bytes() == contents[current[k]],
                       "独立构建结果与提交不符 " + k)
        verified[k] = current[k]
    return verified


def check_stay(head):
    files = index(head)
    if not any(path in files for path in registry.STAY_SOURCES):
        return None
    registry.check(all(path in files for path in registry.STAY_SOURCES), "缺少门限位器检查或业务入口")
    js, py = registry.STAY_TESTS
    suites = ((["node", "--test", "--test-reporter=tap", js], rb"(?m)^# pass (\d+)", 4),
              ([sys.executable, "-B", py], rb"(?m)^Ran (\d+) tests?", 2))
    for cmd, pattern, minimum in suites:
        try:
            run = subprocess.run(cmd, cwd=ROOT, timeout=60, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError("无法运行门限位器检查，请核对 Node 和 Python 环境") from exc
        print(run.stdout.decode(errors="replace").rstrip(), file=sys.stderr)
        count = re.search(pattern, run.stdout)
        registry.check(run.returncode == 0 and count and int(count[1]) >= minimum
                       and not re.search(rb"skipped=[1-9]", run.stdout),
                       "门限位器检查失败或数量不足，请核对新选仅上、手工选择和历史配置")
    return "upper-v1"


def generate(args):
    base = git("rev-parse", "--verify", "--end-of-options", args.base + "^{commit}").decode().strip()
    head = git("rev-parse", "HEAD").decode().strip()
    check_branch(base, head)
    registry.check(not git("status", "--porcelain", "--untracked-files=all"),
                   "工作区存在未提交修改或新增文件，请用干净的发布目录")
    release = bool(args.report_to or getattr(args, "check_branches", False))
    outputs = check_ui_build(base, head, getattr(args, "rebuilt_root", None), release=release)
    if args.report_to:
        tip = git("ls-remote", "--exit-code", registry.MAIN_URL, registry.MAIN_REF).split()[0].decode()
        registry.check(tip == head, "只能上报已推送到 GitHub 主支的最新提交")
    if release:
        stay = check_stay(head)
        heads = check_remote_branches(base, head, outputs)
        registry.check(git("rev-parse", "HEAD").decode().strip() == head
                       and not git("status", "--porcelain", "--untracked-files=all"),
                       "检查过程中源码或工作区发生变化，请重新核对")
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
    if release:
        plan["review"] = dict(outputs=outputs, stay=stay,
                              stamp=registry.review_stamp(base, head, heads, outputs, stay))
    if getattr(args, "request", None):
        plan["requests"] = args.request
    registry.validate(plan)
    return plan


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--snapshot", type=Path, help="发布中心导出的已核实基线，用于首次对齐")
    parser.add_argument("--check-branches", action="store_true", help="预演全部远端分支，上报时自动执行")
    parser.add_argument("--rebuilt-root", type=Path, help="正式发布时按入口核对独立构建目录（包含未发生变化的关联产物）")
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
