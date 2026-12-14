"""Build the office sales surface from the pinned work revision."""

import argparse
import io
import os
import shutil
import subprocess
import tarfile
from pathlib import Path, PurePosixPath


REVISION = "35448aa2dbba0548ad137c8cd4dd1c22f6e396cf"
FACE_PRICE_REVISION = "70f91cf4abe35c85a43563d969b5fb41b4d2d046"
QUOTE_ORDER_REVISION = "70f91cf4abe35c85a43563d969b5fb41b4d2d046"
QUOTE_ORDER_SOURCES = ("arc-segmented-control/src/quote-flow-api.ts",
                       "arc-segmented-control/src/quote-flow.tsx")
FACE_PRICE_DATA = "arc-segmented-control/src/price-experience-data.json"
SERVER_ROOT = Path(__file__).resolve().parents[1]
FRAME = ("project-workbench.html", "workbench-home.js", "workbench-queue.css",
         "workbench-queue.js", "workbench-sales.css", "workbench-sales.js", "workbench-theme.css")
DIST = ("project-scope.js", "project-scope.css", "quote-excel.js", "ARC-LICENSE.txt",
        "SHADCN-UI-LICENSE.txt", "BUNDLED-LICENSES.md", "QUOTE-EXCEL-LICENSES.md")
SIDEBAR = (
    "workspace-navigation.tsx",
    "workspace-navigation.css",
    "workspace-navigation-search.tsx",
    "workspace-header.tsx", "message-center.tsx", "message-service.ts",
    "message-panels.tsx", "message-thread.tsx", "message-center.css",
    "account-settings.tsx", "portrait.tsx", "portrait.css",
    "preview-account-switch.tsx",
    "preview-account-switch.css",
    "preview-account-drafts.ts",
    "arc/notification-center/notification-center.nodo.module.css",
    "arc/notification-center/notification-center.tsx",
    "arc/user-menu/user-menu.module.css",
    "arc/user-menu/user-menu.tsx",
    "meetings/workspace-meetings.tsx",
    "record-id.ts",
)


def build(source_repo, staging, reuse):
    source = staging / "work-source"
    source.mkdir(parents=True)
    archive = subprocess.check_output(
        ["git", "-C", str(source_repo), "archive", "--format=tar", REVISION, "--",
         *FRAME, "arc-segmented-control"],
    )
    with tarfile.open(fileobj=io.BytesIO(archive)) as bundle:
        for item in bundle:
            name = PurePosixPath(item.name)
            if name.is_absolute() or ".." in name.parts or not (item.isdir() or item.isfile()):
                raise ValueError("Unexpected work source archive member.")
            if item.isfile():
                target = source.joinpath(*name.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with bundle.extractfile(item) as original, target.open("xb") as output:
                    shutil.copyfileobj(original, output)
    for path in QUOTE_ORDER_SOURCES:
        contents = subprocess.check_output(
            ["git", "-C", str(source_repo), "show", f"{QUOTE_ORDER_REVISION}:{path}"],
        )
        (source / path).write_bytes(contents)
    for name in ("office-sales-work.patch", "office-sales-home.patch", "office-sales-orders.patch",
                 "office-sales-quote-grid.patch", "office-sales-quote-ledger.patch",
                 "office-sales-account-switch.patch", "office-sales-home-polish.patch",
                 "office-sales-interface.patch", "office-sales-funnel.patch", "office-sales-ledger.patch",
                 "office-sales-approval-nav.patch", "office-sales-motion.patch", "office-sales-handling.patch",
                 "office-sales-fulfillment.patch", "office-sales-staff.patch", "office-sales-organization.patch",
                 "office-sales-access.patch", "office-sales-accounts.patch", "office-sales-staff-edit.patch",
                 "office-sales-portraits.patch", "office-sales-messages.patch"):
        patch = Path(__file__).with_name(name)
        # Git may check the patch out with Windows line endings.
        contents = patch.read_bytes().replace(b"\r\n", b"\n")
        subprocess.run(["git", "apply", "-"], input=contents, cwd=source, check=True)
    # Both workbenches use the same controls for navigation and its footer.
    for path in SIDEBAR:
        relative = Path("arc-segmented-control", "src", path)
        shutil.copyfile(SERVER_ROOT / relative, source / relative)
    # Keep the office directory and inquiry picker on the same customer contract as the local workspace.
    for name in ("customer-directory.tsx", "customer-editor.tsx", "customer-profile.tsx", "customer-tools.tsx", "customer-recycle.tsx",
                 "customers-api.ts", "customers.css", "quote-intake.tsx", "quote-intake.css",
                 "arc/drawer/drawer.tsx", "arc/drawer/drawer.module.css",
                 "arc/sortable-data-table/sortable-data-table.tsx", "arc/filter-toolbar/filter-toolbar.module.css"):
        relative = Path("arc-segmented-control", "src", name)
        shutil.copyfile(SERVER_ROOT / relative, source / relative)
    for name in ("arc-selection-zh.ts", "arc-dropzone-zh.ts"):
        localization = Path("arc-segmented-control", name)
        shutil.copyfile(SERVER_ROOT / localization, source / localization)
    for name in ("quote-grid-workbook.ts", "sales-home-presentation.ts", "sales-home-polish.css", "nodo-interface.css",
                 "workspace-motion.ts", "workspace-motion.css", "staff-editor.tsx",
                 "arc/search-field/search-field.tsx", "arc/search-field/search-field.module.css"):
        relative = Path("arc-segmented-control", "src", name)
        (source / relative).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SERVER_ROOT / relative, source / relative)
    # The sales dashboard is a separate entry point from the pinned supervisor report.
    funnel = Path("arc-segmented-control/src/sales-funnel")
    (source / funnel).mkdir(exist_ok=True)
    for name in ("sales-funnel.tsx", "data.ts", "chart.tsx", "drawer.tsx", "funnel.css", "drawer.css"):
        shutil.copyfile(SERVER_ROOT / funnel / name, source / funnel / name)
    ledger = Path("arc-segmented-control/src/order-ledger")
    (source / ledger).mkdir(exist_ok=True)
    for name in ("index.tsx", "data.ts", "table.ts", "controls.tsx", "preview.tsx", "ledger.css"):
        shutil.copyfile(SERVER_ROOT / ledger / name, source / ledger / name)
    face_prices = subprocess.check_output(
        ["git", "-C", str(source_repo), "show", f"{FACE_PRICE_REVISION}:{FACE_PRICE_DATA}"],
    )
    (source / FACE_PRICE_DATA).write_bytes(face_prices)
    arc = source / "arc-segmented-control"
    npm = "npm.cmd" if os.name == "nt" else "npm"
    if reuse is not None:
        if not (reuse / "node_modules").is_dir() or (reuse / "package-lock.json").read_bytes() != (arc / "package-lock.json").read_bytes():
            raise ValueError("The supplied dependencies do not match the work lockfile.")
        if os.name == "nt":
            subprocess.run(["cmd", "/d", "/c", "mklink", "/J", str(arc / "node_modules"), str(reuse / "node_modules")],
                           check=True, cwd=arc)
        else:
            (arc / "node_modules").symlink_to(reuse / "node_modules", target_is_directory=True)
    else:
        subprocess.run([npm, "ci", "--no-audit", "--no-fund"], check=True, cwd=arc)
    subprocess.run([npm, "run", "build"], check=True, cwd=arc)

    output = SERVER_ROOT / "sales-workbench"
    for path in (*FRAME, *("arc-segmented-control/dist/" + name for name in DIST)):
        target = output / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / path, target)
    (SERVER_ROOT / FACE_PRICE_DATA).write_bytes(face_prices)
    print(f"Built office sales from {REVISION} with face prices from {FACE_PRICE_REVISION}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-repo", type=Path, required=True)
    parser.add_argument("--staging", type=Path, required=True)
    parser.add_argument("--reuse-dependencies", type=Path)
    args = parser.parse_args()
    build(args.source_repo.resolve(), args.staging.resolve(),
          args.reuse_dependencies.resolve() if args.reuse_dependencies else None)


if __name__ == "__main__":
    main()
