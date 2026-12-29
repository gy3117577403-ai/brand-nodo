"""Small, formula-free OpenXML workbooks for the isolated CAD interpreter."""
import io
from math import ceil
import re
from ae_bom_integrity import BOUGHT, IN_HOUSE
from ae_delivery import confirmed_mass, parameter
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED


def _review_height(text, width):
    """Room for full-width CJK characters and line breaks in wrapped review cells."""
    lines = sum(max(1, ceil(sum(1 if ch.isascii() else 2 for ch in line) / (width - 4)))
                for line in str(text or "").splitlines())
    return min(409, max(38, 4 + 17 * lines))


def workbook(title, columns, rows):
    data = io.BytesIO()
    namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    pkg = 'http://schemas.openxmlformats.org/package/2006/relationships'
    mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
    with ZipFile(data, "w", ZIP_DEFLATED) as book:
        book.writestr('[Content_Types].xml',f'''<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="{mime}sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="{mime}styles+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{mime}worksheet+xml"/></Types>''')
        book.writestr('_rels/.rels',f'<Relationships xmlns="{pkg}"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        book.writestr('xl/workbook.xml',f'<workbook xmlns="{namespace}" xmlns:r="{rel}"><sheets><sheet name="{title}" sheetId="1" r:id="rId1"/></sheets></workbook>')
        book.writestr('xl/_rels/workbook.xml.rels',f'''<Relationships xmlns="{pkg}">
<Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="{rel}/styles" Target="styles.xml"/></Relationships>''')
        book.writestr('xl/styles.xml',f'''<styleSheet xmlns="{namespace}"><fonts count="2">
<font><sz val="10"/><name val="Microsoft YaHei"/><color rgb="FF233448"/></font>
<font><b/><sz val="10"/><name val="Microsoft YaHei"/><color rgb="FFFFFFFF"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF116967"/></patternFill></fill></fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>''')
        xml = [f'<worksheet xmlns="{namespace}"><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>']
        for i, (_, width) in enumerate(columns,1):
            xml.append(f'<col min="{i}" max="{i}" width="{width}" customWidth="1"/>')
        xml.append('</cols><sheetData>')
        review = next((i for i, (name, _) in enumerate(columns)
                       if name in ("复核内容", "装配 / 核对", "核对事项")), None)
        for n, record in enumerate([[c for c,w in columns], *rows],1):
            assert len(record)==len(columns)
            height = 28 if n == 1 else 38
            if n > 1 and review is not None:
                height = _review_height(record[review], columns[review][1])
            xml.append(f'<row r="{n}" ht="{height}" customHeight="1">')
            for j, val in enumerate(record):
                addr=chr(65+j)+str(n)
                if val is None or val == "":
                    xml.append(f'<c r="{addr}"/>')
                elif type(val) in (float,int):
                    xml.append(f'<c r="{addr}"><v>{val}</v></c>')
                else:
                    value=escape(re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', str(val or '')))
                    xml.append(f'<c r="{addr}" s="{int(n==1)}" t="inlineStr"><is><t xml:space="preserve">{value}</t></is></c>')
            xml.append('</row>')
        xml.append(f'</sheetData><autoFilter ref="A1:{chr(64+len(columns))}{len(rows)+1}"/></worksheet>')
        book.writestr('xl/worksheets/sheet1.xml',''.join(xml))
    return data.getvalue()


def mass_values(row):
    source = row.get("massSource")
    numeric = [row.get(k) for k in ("unitKg", "cabinetKg", "totalKg")]
    if all(confirmed_mass(v, source) and round(v, 6) > 0 for v in numeric):
        numeric = [round(v, 6) for v in numeric]
    else:
        numeric, source = [None, None, None], None
    return [parameter(row.get("installedSize")), parameter(row.get("gauge")), *numeric, source]


def kit_reference(row):
    if not row.get("kitKey"):
        return ""
    return f'{row["kitName"]} · 每台 {row["kitCount"]:g} {row["kitUnit"]}内分件'


def exports(bill):
    columns=[("序号",8),("名称",26),("编码 / 原图号",25),("规格 · mm",38),("材质",22),("单台",9),("合计",9),
             ("单位",8),("分类",11),("来源",12),("部位",11),("加工识别码",18),("装配 / 核对",48),("图号索引",22),("柜型",12),("工程版",10),("BOM 版",10),("台数",9)]
    columns.extend([("装配尺寸", 31), ("板厚", 15), ("单重 kg", 15), ("每柜合计 kg", 17),
                    ("合计重量 kg", 17), ("重量依据", 24)])
    prefix=[bill["cabinet"],bill["revision"],bill["bomRevision"],bill["qty"]]
    for alias,title,kinds in [("engineering","工程BOM",None),("production","自制件",IN_HOUSE),
                              ("purchase","采购与待分类配套",BOUGHT)]:
        rows=[]
        for r in bill["rows"]:
            if kinds and r["kind"] not in kinds:
                continue
            notes=[kit_reference(r),r["note"],*(i["text"] for i in bill["issues"] if i["no"]==r["no"])]
            rows.append([r["no"],r["name"],r["code"],parameter(r["spec"]),parameter(r["material"]),r["per"],r["total"],r["unit"],
                         r["kind"],r["source"],r["area"],r.get("mark"),
                         " · ".join(filter(None,notes)),", ".join(r["docs"]),*prefix,*mass_values(r)])
        yield alias,workbook(title,columns,rows)
    yield "positions",workbook("安装定位",[("序号",8),("名称",28),("实例",34),("部位",16),("距左 X",13),
        ("进深 Y",13),("距底 Z",13),("固定方式 / 基准",32),("工程版",12)],
        [[r["no"],r["name"],p["id"],p["side"],*p["xyz"],p["mode"],bill["revision"]] for r in bill["rows"] for p in r["points"]])
    yield "review",workbook("出图复核",[("序号",10),("类型",16),("复核内容",76),("工程版",12)],
        [[i["no"],"待核",i["text"],bill["revision"]] for i in bill["issues"]]+
        [["","修订差异",s,bill["revision"]] for s in bill["changes"]])

def costing(bill):
    """A quantity handoff from this revision, with no lookup of live pricing."""
    columns=[("序号",8),("名称",26),("编码 / 原图号",25),("规格",42),("材质",20),("分类",12),
             ("单台",10),("合计",10),("单位",9),("核算方式",21),("核对事项",58),("柜型",12),
             ("工程版",10),("BOM 版",12),("台数",9)]
    rows=[]
    for row in bill["rows"]:
        method=("不重复计价" if row.get("charge") is False else "核对原单业务价" if row.get("item")
                else "仅列用量" if row["kind"] in BOUGHT else "按工艺核对")
        note = row["note"]
        # Older CAD archives stamped this placeholder on every stud, without a price lookup.
        if note == method or (row.get("part") == "stud" and note == "配套待核价"):
            note = ""
        elif row.get("key", "").startswith("kit/") and not row.get("item") and note == "规格及价格待核":
            note = "规格待核"
        notes=[kit_reference(row),note,*(issue["text"] for issue in bill["issues"] if issue["no"]==row["no"])]
        rows.append([row[k] for k in ("no","name","code","spec","material","kind","per","total","unit")]
                    +[method," · ".join(filter(None,notes)),bill["cabinet"],bill["revision"],
                      bill["bomRevision"] or "随工程版",bill["qty"]])
    return workbook("核算交接",columns,rows)
