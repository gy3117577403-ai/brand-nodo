"""Build the two NODO front ends using only files from the current checkout."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
ARC = "arc-segmented-control"
NPM = "npm.cmd" if os.name == "nt" else "npm"
DIST = ("project-scope.js", "project-scope.css", "quote-excel.js", "ARC-LICENSE.txt",
        "SHADCN-UI-LICENSE.txt", "BUNDLED-LICENSES.md", "QUOTE-EXCEL-LICENSES.md",
        "knowledge.js", "knowledge.css", "KNOWLEDGE-LICENSES.md")


def dependencies(arc, reuse):
    if reuse is None:
        if not (arc / "node_modules").exists():
            subprocess.run([NPM, "ci", "--prefer-offline", "--no-audit", "--no-fund"], cwd=arc, check=True)
        reuse = arc
    if (not (reuse / "node_modules").is_dir() or
            (reuse / "package-lock.json").read_text("utf-8") != (arc / "package-lock.json").read_text("utf-8")):
        raise ValueError("前端依赖与锁文件不一致，请检查 arc-segmented-control。")
    return reuse


def publish_sales_bundles(root, output):
    # The pinned workbench can still request either catalogue URL. Both use
    # the single price build made before applying the sales-only sources.
    if not all((output / name).is_file() for name in DIST):
        raise RuntimeError("销售页面构建产物不完整，原资源未替换。")
    for folder, names in ((root / "sales-workbench" / ARC / "dist", DIST),
                          (root / ARC / "dist", ("knowledge.js", "knowledge.css", "KNOWLEDGE-LICENSES.md"))):
        folder.mkdir(parents=True, exist_ok=True)
        for name in names:
            shutil.copyfile(output / name, folder / name)


def build_sales(root, staging, reuse):
    """Sales overrides shared sources by relative path. Never reconstruct or overwrite the HTML/JS frame."""
    common = root / ARC
    sales = root / "sales-workbench" / ARC
    arc = staging / "work-source" / ARC
    arc.mkdir(parents=True)
    for pattern in ("package*.json", "*.ts", "ae-scene.mjs"):
        for item in common.glob(pattern):
            shutil.copyfile(item, arc / item.name)
    for folder in ("public", "src"):
        shutil.copytree(common / folder, arc / folder)
    # Match the distributed Windows CSS module identifiers even after a source ZIP checkout.
    for css in (arc / "src").rglob("*.module.css"):
        css.write_bytes(css.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))

    # The shared tree also contains technical-only entry points with different business types.
    config = json.loads((common / "tsconfig.json").read_text("utf-8"))
    config["include"] = ["src/project-scope.tsx", "src/quote-excel.ts", "src/**/*.d.ts"]
    (arc / "tsconfig.json").write_text(json.dumps(config), encoding="utf-8")
    if not arc.is_relative_to(reuse):
        # Explicit external staging directories are retained for release tooling.
        modules = reuse / "node_modules"
        if os.name == "nt":
            subprocess.run(["cmd", "/d", "/c", "mklink", "/J", "node_modules", str(modules)], cwd=arc, check=True)
        else:
            (arc / "node_modules").symlink_to(modules, target_is_directory=True)
    # Keep the catalogue identical to the technical workspace. Only the
    # quotation flow uses the separate sales picker and its component styles.
    subprocess.run([NPM, "exec", "--offline", "--", "vite", "build", "--config", "vite.prices.config.ts"],
                   cwd=arc, check=True)
    shutil.copytree(sales / "src", arc / "src", dirs_exist_ok=True)
    for css in (arc / "src").rglob("*.module.css"):
        css.write_bytes(css.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
    subprocess.run([NPM, "run", "build"], cwd=arc, check=True)
    publish_sales_bundles(root, arc / "dist")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-repo", type=Path, default=ROOT, help="新版 NODO 源码根目录")
    parser.add_argument("--staging", type=Path, help="可选，保留销售构建中间文件的空目录")
    parser.add_argument("--reuse-dependencies", type=Path)
    parser.add_argument("--target", choices=("sales", "technical", "all"), default="sales")
    args = parser.parse_args()
    root = args.source_repo.resolve()
    common = root / ARC
    reuse = dependencies(common, args.reuse_dependencies.resolve() if args.reuse_dependencies else None)
    if args.target in ("technical", "all"):
        if reuse != common:
            parser.error("技术端需要使用本项目 arc-segmented-control 的依赖。")
        subprocess.run([NPM, "run", "build:ui"], cwd=common, check=True)
    if args.target in ("sales", "all"):
        if args.staging:
            build_sales(root, args.staging.resolve(), reuse)
        else:
            # A child of the package can resolve its dependencies without a symlink or elevated rights.
            with tempfile.TemporaryDirectory(dir=reuse, prefix=".nodo-sales-") as stage:
                build_sales(root, Path(stage), reuse)
    print("NODO 前端构建完成，请刷新浏览器。")


if __name__ == "__main__":
    main()
