"""Private portraits. Only cropped, re-encoded pixels are kept, never source files."""
import base64
import binascii
from io import BytesIO

from workspace_common import need


def picture(value):
    if value == "":
        return None
    need(isinstance(value, str) and value.startswith("data:image/jpeg;base64,") and len(value) <= 115000,
         "请提交裁剪后的头像。")
    try:
        from PIL import Image
    except ImportError:
        need(False, "服务端缺少图像处理组件，暂时无法保存头像。", 503)
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        with Image.open(BytesIO(raw), formats=["JPEG"]) as image:
            need(image.size == (256, 256), "头像尺寸不正确，请重新裁剪。")
            image.load()
            # Do not forward any EXIF, profiles, comments, trailers or original bytes.
            clean = Image.new("RGB", image.size)
            clean.paste(image.convert("RGB"))
    except (binascii.Error, ValueError, OSError, Image.DecompressionBombError, SyntaxError, OverflowError):
        need(False, "无法读取照片，请更换图片。")

    def jpeg(side):
        output = BytesIO()
        clean.resize((side, side), Image.Resampling.LANCZOS).save(output, "JPEG", quality=88, optimize=True)
        return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")
    return dict(thumb=jpeg(64), full=jpeg(256))


def edit(state, pid, value, event=None):
    photos = state.setdefault("portraits", {})
    before = photos.get(pid)
    after = picture(value)
    if before == after:
        need(event is not None, "头像没有变化。")
        return event
    if after:
        photos[pid] = after
    else:
        photos.pop(pid, None)
    if not event:
        event = dict(title="更换头像" if after else "恢复默认头像", kind="person", ids=[pid],
                     target=state["people"][pid]["name"], changes={})
    event["changes"].setdefault(pid, []).append(
        ["头像", "已上传" if before else "文字头像", "已更换" if after else "文字头像"])
    return event
