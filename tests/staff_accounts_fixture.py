"""Prepared and unprepared fictional staff for the 4.4 browser checks."""
from staff_directory_fixture import run, wb
import organization


def prepare(db, base):
    def read(command=None):
        return organization.session(db, base, wb.COMPANY, "管理员", command)
    state = read()
    ids = [p["id"] for p in state["people"]]

    def send(action, data):
        nonlocal state
        state = read(dict(action=action, data=data, revision=state["revision"], reason="部门已核对"))

    for n, roles in [(2, ["sales"]), (3, ["design"]), (5, ["factory"]), (6, ["inspect"]),
                     (7, ["factory"]), (8, ["sales", "design"]), (10, ["supervisor"]), (12, ["design"])]:
        send("person", dict(ids=[ids[n]], patch=dict(
            number="A-" + str(101+n), manager=ids[0], team="office", review="已复核", roles=roles)))
        if n != 7:
            send("authorize", dict(id=ids[n], mode="confirm", stamp=state["profiles"][ids[n]]["stamp"]))
    send("person", dict(ids=[ids[14]], patch=dict(status="停用")))
    send("person", dict(ids=[ids[15]], patch=dict(number="001")))
    send("plan", dict(id="", label="图纸审核预排", flow="技术交接", team="office", ref="", slots={"图纸设计": [ids[3]]}))


if __name__ == "__main__":
    run(prepare)
