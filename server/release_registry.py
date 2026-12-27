"""Shared release journal. Only the deployment account writes the journal."""
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import uuid
from contextlib import contextmanager

CST = dt.timezone(dt.timedelta(hours=8))
MODULES = ("工程端", "销售端", "系统")
KINDS = ("新增", "优化", "修复", "调整")
SALES_TEMPLATES = {
    "sales-workbench/templates/company-contract.pdf",
    "sales-workbench/templates/company-quote.pdf",
    "sales-workbench/templates/company-quote.xlsx",
}
CODE = {".js", ".cjs", ".css", ".html", ".py", ".json", ".woff2", ".docx", ".txt", ".md"}
ROOTS = ("server", "sales-workbench", "arc-segmented-control", "assets/brand")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def now():
    return dt.datetime.now(CST).isoformat(timespec="seconds")


def code_path(name):
    if name in SALES_TEMPLATES:
        return True
    p = Path(name)
    return (not p.is_absolute() and p.as_posix() == name and ".." not in p.parts
            and not any(x.startswith(".") or x in ("node_modules", "__pycache__") for x in p.parts)
            and "\\" not in name and ":" not in name and
            ((len(p.parts) == 1 and p.suffix in (".css", ".js", ".html"))
             or (name.startswith(tuple(x + "/" for x in ROOTS))
                 and (p.suffix in CODE or p.name == "LICENSE"))))


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def inventory(root):
    """Hash actual deployed bytes, including extra files, never business state."""
    root = root.resolve(strict=True)
    out = {}
    for sub in ("", *ROOTS):
        folder = root / sub
        check(not folder.is_symlink(), "程序目录不能为链接")
        files = folder.rglob("*") if sub else folder.iterdir()
        for p in files:
            name = p.relative_to(root).as_posix()
            if "__pycache__" in p.parts or p.suffix == ".pyc" or (not sub and not code_path(name)):
                continue
            check(not p.is_symlink() and p.resolve() == p, "请核实程序链接 " + name)
            if p.is_file():
                out[name] = digest(p.read_bytes())
    return out


def changed(a, b):
    return sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k))


def validate_description(plan):
    check(isinstance(plan, dict), "缺少更新说明")
    for key, limit in (("title", 100), ("author", 100), ("detail", 3000),
                       ("impact", 250), ("action", 250), ("source", 100)):
        value = plan.get(key)
        check(isinstance(value, str) and value.strip() and len(value) <= limit, "请检查 " + key)
    check(plan.get("module") in MODULES and plan.get("kind") in KINDS, "请检查模块和类型")
    for key in ("base", "commit"):
        check(re.fullmatch("[0-9a-f]{40}", str(plan.get(key))), "请检查提交号")


def validate(plan):
    validate_description(plan)
    refs = plan.get("requests", [])
    check(isinstance(refs, list) and len(refs) <= 100 and all(
        isinstance(r, str) and re.fullmatch(r"REQ-[0-9]{6,}:[1-9][0-9]*", r) for r in refs),
        "需求引用请使用需求编号:轮次")
    files = plan.get("files")
    check(isinstance(files, dict) and 0 < len(files) <= 1000, "缺少发布文件")
    for name, pair in files.items():
        check(code_path(name) and isinstance(pair, list) and len(pair) == 2 and pair[0] != pair[1]
              and all(v is None or re.fullmatch("[a-f0-9]{64}", str(v)) for v in pair), "文件摘要无效 " + name)
    return digest(json.dumps(plan, sort_keys=True).encode())[:24]


def conflicts(plan, actual):
    return sorted(k for k, (old, new) in plan["files"].items() if actual.get(k) not in (old, new))


def compare(plan, actual):
    blocked = conflicts(plan, actual)
    left = [k for k, (_, new) in plan["files"].items() if actual.get(k) != new]
    return dict(conflicts=blocked, remaining=len(left),
                status="有冲突" if blocked else "待同步" if left else "已同步")


def read(path):
    return json.loads(path.read_bytes())


def save(path, state):
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        # The ops directory controls who can read the journal.
        os.chmod(name, 0o640)
        os.replace(name, path)
        if os.name == "posix":
            directory = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        Path(name).unlink(missing_ok=True)


@contextmanager
def exclusive(path):
    import fcntl  # Linux release host, one lock across all versions and operators
    with path.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def active_root(args):
    if args.service:
        directory = subprocess.check_output(
            ["systemctl", "show", args.service, "-p", "WorkingDirectory", "--value"], text=True).strip()
        check(directory.startswith("/"), "无法核实运行目录")
        return Path(directory).resolve(strict=True)
    return args.active.resolve(strict=True)


def revision(root):
    value = (root / "REVISION").read_text().strip()
    check(re.fullmatch("[0-9a-f]{40}", value), "无法核实运行版次")
    return value


def preflight(state, plan, root, candidate):
    actual = inventory(root)
    drift = changed(state["manifest"], actual)
    check(not drift and revision(root) == state["revision"],
          "现场有未登记变动，暂停发布 " + ", ".join(drift))
    diff = compare(plan, actual)
    check(not diff["conflicts"], "文件冲突，停止覆盖 " + ", ".join(diff["conflicts"]))
    check(diff["remaining"], "本批文件已经同步")
    check(candidate.resolve() != root and revision(candidate) == plan["commit"], "候选版本不匹配")
    expected = actual.copy()
    for name, (_, target) in plan["files"].items():
        if target is None:
            expected.pop(name, None)
        else:
            expected[name] = target
    extra = changed(expected, inventory(candidate))
    check(not extra, "候选版本会覆盖现场或缺少改动 " + ", ".join(extra))
    return expected


def identity(path):
    """Resolve the publisher from the SSH session before any switch or history write."""
    connection = os.getenv("SSH_CONNECTION", "").split()
    check(len(connection) == 4, "缺少完整的 SSH 来源 IP，请从原 SSH 会话传递连接信息后重试")
    source, port, target, server_port = connection
    try:
        client_ip = ipaddress.ip_address(source)
        server_ip = ipaddress.ip_address(target)
    except ValueError:
        raise ValueError("SSH 来源或服务器 IP 无效，请检查原始连接信息") from None
    check(not client_ip.is_unspecified and not client_ip.is_multicast
          and not server_ip.is_unspecified and not server_ip.is_multicast
          and all(re.fullmatch(r"[0-9]{1,5}", p) and 0 < int(p) <= 65535 for p in (port, server_port)),
          "SSH 连接地址或端口无效")
    client = os.getenv("SSH_CLIENT", "").split()
    check(not client or client == [source, port, server_port], "SSH 来源信息不一致，请重新连接后发布")

    config = path.with_name("publishers.json")
    try:
        people = read(config)
    except (OSError, ValueError):
        raise ValueError("无法读取服务器发布人配置，请联系运维核实") from None
    person = people.get(str(client_ip)) if isinstance(people, dict) else None
    check(isinstance(person, dict), "SSH 来源 IP 未登记发布人，请联系运维核实")
    name, tone = person.get("name"), person.get("tone")
    check(isinstance(name, str) and name.strip() and tone in ("green", "blue", "purple", "amber", "rose", "cyan"),
          "来源 IP 对应的发布人或颜色配置不完整，请联系运维核实")
    return name.strip(), tone


def entry(state, plan, publisher, expected, mode, tone="gray", operator=None):
    stamp = now()
    prefix = "V" + stamp[:10].replace("-", ".") + "."
    number = 1 + sum(r["version"].startswith(prefix) for r in state["history"])
    fields = ("title", "detail", "author", "kind", "module", "impact", "action", "commit")
    row = {k: plan[k] for k in fields}
    row.update(id=uuid.uuid4().hex, version=prefix + f"{number:02d}", time=stamp, source=plan["source"],
               publisher=publisher, tone=tone, operator=operator or publisher,
               mode=mode, files=changed(state["manifest"], expected))
    if mode == "发布" and plan.get("requests"):
        row["requests"] = list(dict.fromkeys(plan["requests"]))
    state["history"].insert(0, row)
    state.update(manifest=expected, revision=plan["commit"])
    state["plans"].pop(validate(plan), None)
    return row


def service_database(service, root):
    pid = subprocess.check_output(["systemctl", "show", service, "-p", "MainPID", "--value"],
                                  text=True).strip()
    check(pid.isdigit() and int(pid) > 0, "服务未运行")
    argv = Path("/proc", pid, "cmdline").read_bytes().decode().strip("\0").split("\0")
    check(str(root / "server/workbench.py") in argv and "--database" in argv, "无法核实业务库")
    database = Path(argv[argv.index("--database") + 1]).resolve(strict=True)
    return database


def table_receipt(db, name):
    """Fingerprint a whole company data table. No row contents go in the release feed."""
    check(isinstance(name, str) and re.fullmatch("[a-z][a-z_0-9]{0,62}", name), "数据表名无效")
    check(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone(),
          "找不到数据表 " + name)
    check(any(col[1] == "company" for col in db.execute(f'PRAGMA table_info("{name}")')), "缺少公司范围")
    fingerprints = []
    for row in db.execute(f'SELECT * FROM "{name}" WHERE company=?', ("nodo",)):
        encoded = json.dumps(tuple(row), ensure_ascii=False, separators=(",", ":"),
                             default=lambda b: {"bytes": digest(b)}).encode()
        fingerprints.append(digest(encoded))
    return {"rows": len(fingerprints), "sha256": digest("".join(sorted(fingerprints)).encode())}


def data_release(args, state, plan, root, operator):
    """Record verified data without switching the program, client update or pending plans."""
    import sqlite3
    from contextlib import closing
    validate_description(plan)
    check(plan.get("files") == {} and not plan.get("requests"), "数据登记不能包含程序文件或需求")
    check(plan["base"] == state["revision"] == revision(root) and inventory(root) == state["manifest"],
          "运行版本与登记不一致，请重新核对")
    name, tone = identity(args.journal)
    tables = plan.get("tables")
    check(isinstance(tables, dict) and 0 < len(tables) <= 50, "缺少数据核验清单")
    check(args.service, "数据登记必须绑定实际服务")
    database = service_database(args.service, root)
    check(database.is_relative_to(args.journal.parent.parent), "业务库目录不匹配")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        for table, expected in tables.items():
            check(table_receipt(db, table) == expected, "数据校验未通过 " + table)
    key = digest(json.dumps([plan["commit"], sorted(tables)]).encode())
    previous = next((r for r in state["history"] if r.get("dataKey") == key), None)
    if previous:
        check(previous["dataDigest"] == digest(json.dumps(tables, sort_keys=True).encode()),
              "同一数据提交的核验值已改变")
        return previous["version"]
    if args.op == "data-check":
        return "数据核验通过"
    check(args.op == "data-publish", "数据登记操作无效")
    stamp = now()
    prefix = "D" + stamp[:10].replace("-", ".") + "."
    number = 1 + sum(r["version"].startswith(prefix) for r in state["history"])
    row = {k: plan[k] for k in ("title", "detail", "author", "kind", "module", "impact", "action", "source")}
    row.update(id=uuid.uuid4().hex, version=prefix + f"{number:02d}", time=stamp,
               publisher=name, tone=tone, operator=operator, mode="数据更新", files=[], commit="",
               dataCommit=plan["commit"], dataKey=key, dataDigest=digest(json.dumps(tables, sort_keys=True).encode()))
    state["history"].insert(0, row)
    save(args.journal, state)
    return row["version"]


def execute(args, plan, publisher):
    path = args.journal
    root = active_root(args)
    if args.op == "init":
        check(not path.exists() and args.baseline == revision(root), "首次基线不匹配或已初始化")
        save(path, dict(history=[], plans={}, failures=[], revision=args.baseline, manifest=inventory(root)))
        return "基线已核实"
    state = read(path)
    if args.op in ("data-check", "data-publish"):
        return data_release(args, state, plan, root, publisher)
    key = validate(plan)
    if args.op == "report":
        check(key not in state["plans"] or state["plans"][key]["operator"] == publisher,
              "这批改动已由其他账号上报")
        state["plans"][key] = dict(plan=plan, time=now(), operator=publisher)
        save(path, state)
        return compare(plan, inventory(root))
    if args.op == "withdraw":
        check(key in state["plans"] and state["plans"][key]["operator"] == publisher, "仅上报人可撤回")
        del state["plans"][key]
        save(path, state)
        return "已撤回"
    name, tone = identity(path)
    if args.op == "adopt":
        # Explicit reconciliation of an out-of-band deployment. No partial baselines.
        actual = inventory(root)
        observed = {k: [state["manifest"].get(k), actual.get(k)] for k in changed(state["manifest"], actual)}
        check(plan["files"] == observed and plan["commit"] == revision(root)
              and plan["base"] == state["revision"], "补录必须与所有现场差异完全相符")
        row = entry(state, plan, name, actual, "补录", tone, publisher)
        save(path, state)
        return row["version"]
    check(args.candidate is not None, "缺少候选目录")
    candidate = args.candidate.resolve(strict=True)
    try:
        expected = preflight(state, plan, root, candidate)
        if args.op == "check":
            return "校验通过"
        check(args.command, "需要切换和健康检查命令")
        subprocess.run(args.command, check=True)
        check(active_root(args) == candidate and revision(candidate) == plan["commit"]
              and inventory(candidate) == expected, "切换结果不匹配，请核实现场")
        if args.service:
            subprocess.run(["systemctl", "is-active", "--quiet", args.service], check=True)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        state["failures"].insert(0, dict(time=now(), title=plan["title"], operator=publisher,
                                         reason=str(exc) if isinstance(exc, ValueError) else "发布命令失败，需核实现场"))
        save(path, state)
        raise
    row = entry(state, plan, name, expected, "发布", tone, publisher)
    save(path, state)
    return row["version"]


def main():
    import argparse
    import getpass
    import sys
    parser = argparse.ArgumentParser()
    parser.add_argument("--journal", required=True, type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--active", type=Path, help="指向当前运行版本的软链接")
    group.add_argument("--service", help="systemd 服务名")
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--baseline")
    parser.add_argument("--plan", type=Path, help="缺省从标准输入读取")
    parser.add_argument("op", choices=("init", "report", "withdraw", "check", "publish", "adopt", "data-check", "data-publish"))
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    plan = None if args.op == "init" else read(args.plan) if args.plan else json.load(sys.stdin.buffer)
    publisher = os.getenv("SUDO_USER") or getpass.getuser()
    with exclusive(args.journal):
        result = execute(args, plan, publisher)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
