from datetime import datetime

from workspace_common import need, string


INQUIRY_TYPES = ("常规", "投标")
HOLD_REASONS = ("价格", "交期", "技术不符", "竞争对手", "无预算", "联系不上")
LOSS_REASONS = ("价格偏高", "交期不满足", "技术不符", "竞品低价", "客户预算取消", "无回应", "其他")
BID_RESULTS = ("中标", "未中标", "弃标")
BID_LOSS_REASONS = ("价格", "资质", "技术方案", "商务条款")


def local_datetime(value, label, *, required=False):
    text = string(value, 25)
    if not text and not required:
        return ""
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        parsed = None
    need(parsed is not None and parsed.tzinfo is None and parsed.isoformat(timespec="minutes") == text,
         f"请填写有效的{label}。")
    return text


def inquiry(data, previous=None):
    previous = previous or {}
    kind = previous.get("inquiryType") or data.get("inquiryType") or "常规"
    need(kind in INQUIRY_TYPES, "询单类型只能选择常规或投标。")
    need(not data.get("inquiryType") or data["inquiryType"] == kind, "建单后不能修改询单类型。", 409)
    result = {"inquiryType": kind}
    if kind == "投标":
        incoming = data.get("bid") or {}
        need(isinstance(incoming, dict), "投标资料格式有误。")
        bid = {**previous.get("bid", {}), **incoming}
        deadline = local_datetime(bid.get("deadline"), "截标时间", required=True)
        opening = local_datetime(bid.get("opening"), "开标时间", required=True)
        submitted = local_datetime(bid.get("submitted"), "提交时间")
        outcome = string(bid.get("result"), 10)
        reason = string(bid.get("lossReason"), 20)
        need(deadline <= opening, "开标时间不能早于截标时间。")
        need(not outcome or outcome in BID_RESULTS, "请选择有效的投标结果。")
        need(not outcome or outcome == "弃标" or submitted, "请先登记投标提交时间。")
        need(outcome != "未中标" or reason in BID_LOSS_REASONS, "请选择未中标原因。")
        result["bid"] = dict(deadline=deadline, opening=opening, submitted=submitted, result=outcome,
                             lossReason=reason if outcome == "未中标" else "")
    return result
