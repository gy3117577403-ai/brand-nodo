"""Admin Office print templates. Always fill from the same projection as the record drawer."""
import base64
from copy import deepcopy
from datetime import datetime
from io import BytesIO
import json
import re
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED

import accounts
import organization
import quote_ledger as ledger
from workspace_common import Problem, encoded, need, string, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_office_templates(
  id TEXT PRIMARY KEY, company TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL, settings TEXT NOT NULL, source BLOB NOT NULL, updated TEXT NOT NULL
);
"""
LIMIT = 10 * 1024 * 1024
FIELDS = dict(subject="项目名称", code="报价编号", customer="客户名称", owner="业务员", due="最迟报价日期",
              requirement="项目要求", projectType="项目类型", progress="进度", amountCents="报价金额",
              lines="报价明细", costing="核算人", reviewer="审批人", opinion="审核意见", recipient="接收人")
SYSTEM = dict(stage="流程状态", state="数据状态", createdAt="创建时间", submittedAt="提交时间", updated="更新时间",
              printed="打印时间", printer="打印人", form="表单名称")
KEYS = {**FIELDS, **SYSTEM}
CODES = {**{k:k for k in KEYS}, **{v:k for k,v in KEYS.items()}, **{f"{v}#{k}":k for k,v in KEYS.items()}}
TOKEN = re.compile(r"\$\{([^{}]+)\}")
PICTURE = re.compile(r"\$\{([^{}|]+)\|(QR|BAR)(?::(\d{2,3}))?\}")


def options(db, company):
    entries = [dict(id=k, version=v, name=n, kind=t, updated=at, **json.loads(s)) for k,v,n,t,s,at in
               db.execute("""SELECT id,version,name,kind,settings,updated FROM quote_office_templates
                          WHERE company=? ORDER BY updated DESC,rowid DESC""", (company,))]
    return dict(templates=entries, fields=FIELDS, system=SYSTEM)


def inspect(content, kind):
    from xml.etree.ElementTree import fromstring
    need(0 < len(content) <= LIMIT, "请选择一个不超过 10 MB 的模板。")
    with ZipFile(BytesIO(content)) as z:
        files = z.infolist()
        need(len(files) <= 800 and sum(i.file_size for i in files) <= 32 * 1024**2 and
             len(set(z.namelist())) == len(files), "模板解压后过大或含重复文件。")
        need(("xl/workbook.xml" if kind == "xlsx" else "word/document.xml") in z.namelist(), "文件类型不匹配。")
        for f in files:
            path = f.filename.lower()
            need(not any(x in path for x in ("../", "externallinks", "activex", "vbaproject", "embeddings/",
                      "connections.xml", "querytables", "macrosheets")) and not path.endswith((".bin",".exe",".vml")),
                 "模板含脚本、外部数据或嵌入对象，请先移除。")
            if not path.endswith((".xml",".rels")):
                continue
            raw = z.read(f)
            need(b"\0" not in raw and b"<!DOCTYPE" not in raw.upper() and b"<!ENTITY" not in raw.upper(),
                 "请使用标准 Office 模板。")
            if path.endswith(".rels"):
                need(all(x.get("TargetMode", "").lower() != "external" and
                         not re.match(r"^([a-zA-Z]+:|//|\\\\)",x.get("Target","")) for x in fromstring(raw)),
                     "请先移除外部链接。")
            if path.startswith("word/"):
                need(not re.search(rb"<(?:\w+:)?(?:instrText|fldSimple|altChunk)\b", raw), "请移除文档域或嵌入内容。")
            if path.startswith("xl/worksheets/"):
                need(not re.search(rb"<(?:\w+:)?f\b", raw) and raw.count(b"<c ")<30000,
                     "请将公式转成静态值，并缩小模板。")
                for item in fromstring(raw).iter():
                    if item.tag.endswith("}mergeCell"):
                        from openpyxl.utils.cell import range_boundaries
                        a,b,c,d = range_boundaries(item.get("ref"))
                        need((c-a+1)*(d-b+1)<=10000, "合并区域过大。")


def read(db, company, data, *, saved_only=False):
    key = data.get("template")
    row = None
    if key:
        row = db.execute("SELECT * FROM quote_office_templates WHERE id=? AND company=?", (uid(key),company)).fetchone()
        need(row and row["version"] == data.get("version"), "模板已变化，请重新打开。", 409)
    if saved_only:
        need(row, "请选择模板。")
        return row["name"], row["kind"], json.loads(row["settings"]), row["source"]
    name = string(data.get("name"),60)
    need(name,"请填写模板名称。")
    kind = organization.one(data.get("kind"), ("xlsx","docx"), "模板类型")
    settings = dict(batch=organization.one(data.get("batch"), ("merge","split"), "批量打印方式"),
                    naming=organization.one(data.get("naming"), ("default","title","custom"), "文件名称"),
                    custom=string(data.get("custom"),100))
    need(settings["naming"] != "custom" or settings["custom"], "请填写自定义文件名。")
    if data.get("source"):
        try:
            content = base64.b64decode(data["source"], validate=True)
        except (TypeError,ValueError):
            need(False,"未能读取模板文件。")
    else:
        need(row and row["kind"] == kind,"请先选择模板文件。")
        content = row["source"]
    return name, kind, settings, content


def values(db, record, at):
    data = {k:str(record[k]) if record.get(k) is not None else "" for k in KEYS}
    data.update(form="报价管理", printed=at, printer=db.principal.name)
    if record.get("amountCents") is not None:
        data["amountCents"] = "%.2f" % (record["amountCents"]/100)
    data["lines"] = "\n".join("  ".join(str(line.get(k) or "") for k in ("name","specification","quantity","unit"))
                             for line in record.get("lines",[]))
    from quote_members import STAGES, STATES
    data.update(stage=STAGES.get(data["stage"],""), state=STATES.get(data["state"],""))
    return data


def replace(text, fields):
    def fill(code):
        key = CODES.get(code[1])
        need(key,"找不到字段代码 "+code[0][:75]+"，图片代码须单独占一格或一段。")
        return fields[key]
    result = TOKEN.sub(fill, text)
    need(len(result)<=32767, "打印字段过长，请缩小明细范围。")
    return result


def image(token, fields):
    from PIL import Image, ImageDraw
    key = CODES.get(token[1])
    need(key, "图片字段无效。")
    width = int(token[3] or (100 if token[2]=="QR" else 200))
    value = fields[key]
    need(48<=width<=500 and len(value.encode()) <= 512, "图片宽度为 48 至 500 像素，内容上限为 512 字节。")
    if not value:
        return None
    if token[2]=="QR":
        from reportlab.graphics.barcode.qrencoder import QRCode, QRErrorCorrectLevel
        qr = QRCode(None, QRErrorCorrectLevel.M)
        qr.addData(value)
        qr.make()
        count = qr.getModuleCount()
        bitmap = Image.new("1",(count+8,count+8),1)
        for y in range(count):
            for x in range(count):
                if qr.isDark(y,x):
                    bitmap.putpixel((x+4,y+4),0)
        height=width
    else:
        from reportlab.graphics.barcode.code128 import Code128
        need(re.fullmatch("[ -~]{1,60}",value),"条形码仅支持 1 至 60 个英文字符、数字或半角符号。")
        code=Code128(value)
        code.validate()
        code.encode()
        bars=code.decompose()
        w=lambda ch: ord(ch.lower())-96
        bitmap=Image.new("1",(sum(map(w,bars))+20,52),1)
        draw=ImageDraw.Draw(bitmap)
        x=10
        for ch in bars:
            if ch.isupper():
                draw.rectangle([x,1,x+w(ch)-1,50],fill=0)
            x+=w(ch)
        height=max(42,width//4)
    bitmap=bitmap.resize((bitmap.width*4,bitmap.height*4),Image.Resampling.NEAREST)
    out=BytesIO()
    bitmap.save(out,format="PNG")
    out.seek(0)
    return out,width,height


def excel(source, records, result, sample):
    from openpyxl import load_workbook
    from openpyxl.drawing.image import Image
    book = load_workbook(BytesIO(source),keep_links=False)
    need(len(book.sheetnames)==1 and len(book.worksheets)==1,"Excel 请保留一张用于套打的工作表。")
    base=book.worksheets[0]
    need(base.max_row*base.max_column*len(records)<=500000,"工作表过大，请减少空白行列或拆分打印。")
    sheets=[base]+[book.copy_worksheet(base) for _ in records[1:]]
    for index,(sheet,data) in enumerate(zip(sheets,records)):
        if index:
            for picture in base_pictures:
                sheet.add_image(deepcopy(picture))
            if base.print_area:
                sheet.print_area = str(base.print_area).split("!")[-1]
        else:
            base_pictures=list(base._images)
        sheet.title=re.sub(r'[\[\]:*?/\\]',"_",str(index+1)+" "+(data["code"] or "报价"))[:31]
        for row in sheet.iter_rows():
            for cell in row:
                value=cell.value
                need(cell.data_type!="f","请先将公式转成静态值。")
                if not isinstance(value,str) or not value:
                    continue
                token=PICTURE.fullmatch(value.strip())
                if token:
                    pic=image(token,data)
                    cell.value=None
                    if pic:
                        icon=Image(pic[0])
                        icon.width,icon.height=pic[1:]
                        sheet.add_image(icon,cell.coordinate)
                    label="二维码" if token[2]=="QR" else "条形码"
                else:
                    label=replace(value,data)
                    if value!=label:
                        cell.value=label
                        cell.data_type="s"
                if not index and len(sample)<100:
                    sample.append([cell.coordinate,label])
    book.save(result)


def word(source, records, result, sample):
    from docx import Document
    from docx.oxml.ns import qn
    from docx.shared import Pt
    from docx.text.paragraph import Paragraph
    doc=Document(BytesIO(source))
    body=doc._element.body
    originals=[el for el in body if el.tag!=qn("w:sectPr")]
    for el in originals:
        body.remove(el)
    for index, data in enumerate(records):
        if index:
            doc.add_page_break()
        for el in originals:
            element=deepcopy(el)
            body.insert_element_before(element,"w:sectPr")
            for p in element.iter(qn("w:p")):
                para=Paragraph(p,doc)
                text=para.text
                if not text:
                    continue
                match=PICTURE.fullmatch(text.strip())
                if match:
                    pic=image(match,data)
                    para.clear()
                    if pic:
                        para.add_run().add_picture(pic[0],width=Pt(pic[1]*.75),height=Pt(pic[2]*.75))
                    label="二维码" if match[2]=="QR" else "条形码"
                else:
                    label=replace(text,data)
                    # Word may split a single code into several runs. Preserve surrounding styles.
                    if label!=text:
                        runs=para.runs
                        offsets=[]
                        pos=0
                        for run in runs:
                            offsets.append((pos,pos+len(run.text)))
                            pos+=len(run.text)
                        need(pos==len(text),"请将字段代码移出超链接。")
                        for m in reversed(list(TOKEN.finditer(text))):
                            for run,(a,b) in zip(runs,offsets):
                                if b<=m.start() or a>=m.end():
                                    continue
                                run.text=(run.text[:max(0,m.start()-a)] +
                                          (data[CODES[m[1]]] if a<=m.start() else "") +
                                          run.text[max(0,m.end()-a):])
                if not index and len(sample)<100:
                    sample.append([str(len(sample)+1),label])
    doc.save(result)

def generate(kind, source, records):
    sample=[]
    result=BytesIO()
    (excel if kind=="xlsx" else word)(source,records,result,sample)
    need(result.tell()<=60*1024**2, "文件过大，请分批打印。")
    return result.getvalue(),sample


def filename(settings, record, stamp):
    if settings["naming"]=="default":
        name="报价管理_"+stamp
    elif settings["naming"]=="title":
        name=record["subject"] or record["code"]
    else:
        name=replace(settings["custom"],record)
    return re.sub(r'[\x00-\x1f\\/:*?"<>|]',"_",name)[:110].strip(" .") or "报价管理"


def process(db, company, state, data):
    from quote_management import describe, read_row, selection
    action=data.get("action")
    name,kind,settings,content=read(db,company,data,saved_only=action in ("removeOffice","renderOffice"))
    if action=="removeOffice":
        db.execute("DELETE FROM quote_office_templates WHERE id=? AND company=?", (data["template"],company))
        accounts.audit(db,db.owner,"删除报价打印模板",data["template"])
        return dict(saved=True)
    inspect(content,kind)
    now=datetime.now()
    stamp=now.strftime("%Y%m%d_%H%M%S")
    at=now.strftime("%Y-%m-%d %H:%M:%S")
    if action=="saveOffice":
        placeholder=values(db,dict(subject="示例报价",code="S00001"),at)
        generate(kind,content,[placeholder])
        filename(settings,placeholder,stamp)
        existing=data.get("template") if data.get("duplicate") is not True else None
        key=existing or str(uuid4())
        version=data["version"]+1 if existing else 1
        db.execute("INSERT OR REPLACE INTO quote_office_templates VALUES(?,?,?,?,?,?,?,?)",
                   (key,company,version,name,kind,encoded(settings),content,at))
        accounts.audit(db,db.owner,"保存报价打印模板",key)
        return dict(saved=True,id=key,version=version)
    selected=list(selection(data))
    need(len(selected)*len(content)<=80*1024**2 and len(selected)<=100,"请分批打印，本次模板与份数合计过大。")
    records=[]
    for key,version in selected:
        public=describe(db,read_row(db,company,key),detail=True)
        need(public["revision"]==version,"报价已更新，请刷新后打印。",409)
        records.append(values(db,public,at))
    filename_base=filename(settings,records[0],stamp)
    if action=="previewOffice":
        _,sample=generate(kind,content,records[:1])
        return dict(sample=sample,filename=filename_base+"."+kind)
    if settings["batch"]=="split" and len(records)>1:
        buffer=BytesIO()
        with ZipFile(buffer,"w",ZIP_DEFLATED) as archive:
            for n,record in enumerate(records,1):
                blob,_=generate(kind,content,[record])
                archive.writestr(f"{n:03d}_{filename(settings,record,stamp)}.{kind}",blob)
                need(buffer.tell()<=60*1024**2,"文件过大，请分批打印。")
        result=filename_base+".zip",buffer.getvalue()
    else:
        result=filename_base+"."+kind,generate(kind,content,records)[0]
    for key,_ in selected:
        ledger.log(db,key,"批量打印模板","",name+" · 生成文件")
    return result


def handle(db, company, state, data):
    try:
        return process(db,company,state,data)
    except Problem:
        raise
    except ImportError:
        need(False,"未安装所需的 Office 打印组件。",503)
    except Exception as exc:
        from sqlite3 import Error
        if isinstance(exc,Error):
            raise
        raise Problem(422,"无法解析模板，请使用未加密的标准 Office 文件并检查字段代码。") from exc
