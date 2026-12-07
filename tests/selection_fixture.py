"""Fictional, isolated selection records and two-page vector original for browser tests."""

import argparse
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import workbench as wb

QUOTE = "ebba9d04-7156-44cf-9cf7-4f57222b63af"
KEYS = [str(uuid.uuid5(uuid.UUID(QUOTE), str(i))) for i in (1, 2, 3)]


def drawing(revision="B2", *, mounting_supplement=False):
    def sheet(index):
        lines = []

        def ink(color):
            lines.append(color + " RG " + color + " rg")

        def rect(x, y, w, h):
            lines.append(f"{x} {y} {w} {h} re S")

        def pen(x, y, X, Y):
            lines.append(f"{x} {y} m {X} {Y} l S")

        def txt(x, y, size, s, bold=False):
            escaped = (
                s.replace(chr(92), chr(92) * 2).replace("(", chr(92) + "(").replace(")", chr(92) + ")")
            )
            lines.append(f"BT /{'F2' if bold else 'F1'} {size} Tf {x} {y} Td ({escaped}) Tj ET")

        def dimx(x, X, y, label):
            pen(x, y, X, y)
            for a in (x, X):
                pen(a, y - 5, a, y + 7)
                pen(a - 3, y - 3, a + 3, y + 3)
            txt((x + X) / 2 - 11, y + 5, 10, label)

        def dimy(x, y, Y, label):
            pen(x, y, x, Y)
            for a in (y, Y):
                pen(x - 6, a, x + 6, a)
                pen(x - 3, a - 3, x + 3, a + 3)
            txt(x - 25, (y + Y) / 2, 10, label)

        ink("0.12 0.20 0.23")
        lines.append("0.65 w")
        rect(17, 17, 766, 502)
        txt(35, 493, 9, "NODO  /  ELECTRICAL ENCLOSURES", True)
        txt(606, 493, 9, "GENERAL ARRANGEMENT")
        pen(17, 480, 783, 480)
        if mounting_supplement:
            txt(36, 453, 16, "AE-202   A4 HOLDER / RIGHT DOOR", True)
            txt(36, 436, 9, "Supplementary mounting detail   /   All dimensions in millimetres")
            rect(232, 147, 300, 231)
            for x in (282, 482):
                for y in (190, 338):
                    rect(x - 3, y - 3, 6, 6)
            dimx(282, 482, 390, "160")
            dimy(205, 190, 338, "120")
            txt(250, 118, 10, "DATUM A: RIGHT DOOR LOWER RETURN")
        elif index == 1:
            txt(36, 453, 16, "AE-202   DOUBLE-DOOR ENCLOSURE", True)
            txt(36, 436, 9, "Assembly views   /   All dimensions in millimetres")
            ink("0.13 0.21 0.23")
            lines.append("1.1 w")
            rect(111, 163, 280, 214)
            rect(116, 168, 270, 204)
            rect(121, 173, 126, 194)
            rect(253, 173, 128, 194)
            for y in (209, 274, 338):
                rect(118, y, 4, 12)
                rect(378, y, 4, 12)
            rect(237, 253, 4, 22)
            rect(257, 253, 4, 22)
            for x in (129, 139, 149, 159, 169, 179, 189, 199, 209, 219):
                pen(x, 184, x + 5, 184)
                pen(x, 188, x + 5, 188)
                pen(x, 192, x + 5, 192)
            rect(505, 163, 80, 214)
            rect(511, 169, 67, 202)
            pen(576, 170, 576, 370)
            ink("0.33 0.48 0.49")
            lines.append("0.6 w")
            dimx(111, 391, 397, "1000")
            dimy(93, 163, 377, "801")
            dimx(505, 585, 397, "300")
            for x in (111, 391, 505, 585):
                pen(x, 381, x, 403)
            for y in (163, 377):
                pen(89, y, 106, y)
            txt(204, 143, 10, "01   FRONT ELEVATION", True)
            txt(498, 143, 10, "02   SIDE VIEW", True)
            txt(44, 108, 8, "01   VERIFY DOOR CLEARANCE AGAINST MATING ASSEMBLY.")
            txt(44, 95, 8, "02   BODY HEIGHT EXCLUDES PLINTH.")
        else:
            txt(36, 448, 16, "AE-202   MOUNTING DETAIL", True)
            rect(186, 160, 400, 208)
            for x in (207, 563):
                for y in (179, 345):
                    rect(x, y, 4, 4)
            pen(386, 150, 386, 378)
            dimx(186, 586, 393, "1000")
            txt(183, 132, 11, "03   INNER PANEL AND FASTENING POINTS")
        ink("0.12 0.20 0.23")
        pen(17, 77, 783, 77)
        pen(441, 17, 441, 77)
        pen(625, 17, 625, 77)
        pen(714, 17, 714, 77)
        txt(31, 56, 8, "DRAWING TITLE")
        txt(31, 32, 14, "A4 MOUNTING SUPPLEMENT" if mounting_supplement else "ENCLOSURE ASSEMBLY", True)
        txt(455, 56, 8, "DRAWING NO.")
        txt(455, 33, 13, "AE-202-GA", True)
        txt(639, 56, 8, "REVISION")
        txt(639, 33, 13, revision, True)
        txt(724, 56, 8, "SHEET")
        txt(724, 33, 12, "1 / 1" if mounting_supplement else f"{index} / 2", True)
        return "\n".join(lines).encode("ascii")

    page_count = 1 if mounting_supplement else 2
    font_start = 3 + page_count
    page_refs = " ".join(f"{3 + index} 0 R" for index in range(page_count))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Count {page_count} /Kids [{page_refs}] >>".encode(),
    ]
    for n in range(font_start + 2, font_start + 2 + page_count):
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 536] /Resources << /Font << /F1 {font_start} 0 R /F2 {font_start + 1} 0 R >> >> /Contents {n} 0 R >>".encode()
        )
    objects.extend(
        [
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
        ]
    )
    for i in range(1, page_count + 1):
        data = sheet(i)
        objects.append(f"<< /Length {len(data)} >>\nstream\n".encode() + data + b"\nendstream")
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        out.extend(f"{offset:010} 00000 n \n".encode())
    out.extend(
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    )
    return bytes(out)


def fixture():
    rows = [
        {
            "key": KEYS[i],
            "number": i + 1,
            "name": name,
            "quantity": q,
            "unit": u,
            "material": m,
            "thickness": t,
            "requirements": r,
            "revisionLabel": v,
            "files": fs,
        }
        for i, (name, q, u, m, t, r, v, fs) in enumerate(
            [
                (
                    "AE-202 双门控制柜",
                    "2",
                    "台",
                    "SECC",
                    "2.0",
                    "喷粉，柜体高度不含底座。",
                    "B2",
                    [{"name": "AE-202-GA.pdf", "part": "p"}],
                ),
                (
                    "端子安装板",
                    "4",
                    "件",
                    "SPCC",
                    "1.5",
                    "补齐孔位后核对折弯边。",
                    "A1",
                    [{"name": "端子安装板.dxf", "part": "cad"}],
                ),
                ("线槽固定支架", "8", "件", "SECC", "1.5", "激光切割、折弯、去毛刺。", "", []),
            ]
        )
    ]
    return {
        "id": QUOTE,
        "code": "S00048",
        "kind": "quote",
        "companyId": "nodo",
        "ownerId": "lin",
        "company": "NODO",
        "owner": "林予安",
        "customer": "岫汀装配",
        "subject": "低压控制柜配套",
        "createdAt": "2026-12-04T02:15:00Z",
        "due": "2026-12-18",
        "source": "客户来图",
        "lines": rows,
    }, {"p": drawing(), "cad": b"0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n"}


def seed(database):
    if database.exists():
        raise SystemExit("Review database already exists; choose a fresh path.")
    wb.init(database)
    db = wb.connect(database)
    try:
        with db:
            doc = wb.register(db, *fixture())
            a, b, c = doc["lines"]
            fields = {
                **a["fields"],
                "kind": "cabinet",
                "model": "AE-202",
                "width": "1000",
                "depth": "300",
                "height": "801",
                "finish": "喷粉",
                "color": "RAL 7035",
                "drawingNo": "AE-202-GA",
                "structure": "双开门",
                "evidence": {"width": {"file": a["files"][0]["id"], "page": 1, "x": 0.314, "y": 0.25}},
            }
            wb.save_line(
                db, QUOTE, a["key"], {"status": "draft", "revision": 0, "reason": "", "fields": fields}
            )
            wb.save_line(
                db,
                QUOTE,
                b["key"],
                {
                    "status": "missing",
                    "revision": 0,
                    "reason": "请补充安装孔距、孔径和新版展开图。",
                    "fields": {**b["fields"], "kind": "sheet"},
                },
            )
            wb.save_line(
                db,
                QUOTE,
                c["key"],
                {
                    "status": "confirmed",
                    "revision": 0,
                    "reason": "",
                    "fields": {**c["fields"], "kind": "sheet"},
                },
            )
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    seed(parser.parse_args().database)
