"""Refresh the company template downloads and previews after rebuilding the sales front end."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
SALES = ROOT / "sales-workbench"
QUOTE_EXPORT = SALES / "arc-segmented-control/dist/quote-excel.js"
CONTRACT = ROOT / "server/contract-template.docx"
BUILD_QUOTE = """
import { writeFile } from "node:fs/promises";

const { buildQuoteTemplate } = await import(process.argv[1]);
await writeFile(process.argv[2], new Uint8Array(await buildQuoteTemplate()));
"""


def find_soffice():
    soffice = shutil.which("soffice")
    if not soffice and os.name == "nt":
        candidate = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "LibreOffice/program/soffice.com"
        if candidate.is_file():
            soffice = str(candidate)
    return soffice


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--soffice", default=find_soffice(), help="LibreOffice executable")
    args = parser.parse_args()
    if not args.soffice:
        parser.error("Install LibreOffice or pass --soffice.")
    if not QUOTE_EXPORT.is_file():
        parser.error("Run local-tools/build-office-sales.py first.")

    with TemporaryDirectory(prefix=".nodo-template-previews-", dir=SALES) as folder:
        temporary = Path(folder)
        workbook = temporary / "company-quote.xlsx"
        contract = temporary / "company-contract.docx"
        subprocess.run(["node", "--input-type=module", "-e", BUILD_QUOTE, QUOTE_EXPORT.as_uri(), str(workbook)], check=True)
        shutil.copyfile(CONTRACT, contract)
        subprocess.run([
            args.soffice, f"-env:UserInstallation={(temporary / 'profile').as_uri()}", "--headless",
            "--convert-to", "pdf", "--outdir", str(temporary), str(workbook), str(contract),
        ], check=True)
        previews = [source.with_suffix(".pdf") for source in (workbook, contract)]
        for preview in previews:
            if not preview.is_file() or not preview.read_bytes().startswith(b"%PDF-"):
                raise RuntimeError(f"LibreOffice did not produce a valid {preview.name}")

        output = SALES / "templates"
        output.mkdir(exist_ok=True)
        for source in (workbook, *previews):
            shutil.copyfile(source, output / source.name)


if __name__ == "__main__":
    main()
