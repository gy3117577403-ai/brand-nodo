"""Mirror the drawing-backed AE single door in cabinet coordinates."""

SIDES = {"left": "左开门", "right": "右开门"}


def orient(model, side):
    width = model["dimensions"]["width"]
    hinge = model.get("hinge")
    if (not isinstance(hinge, list) or len(hinge) != 3
            or not isinstance(hinge[0], (int, float)) or not 0 <= hinge[0] < width / 2
            or not any(part.get("group") == "door" for part in model["parts"])):
        raise ValueError("单开门模型缺少左侧铰链定位基准")
    model["doorHinge"] = side
    if side == "right":
        mirror(model, "door", "door_right")


def mirror(model, from_group, to_group):
    """Reflect geometry while keeping plate IDs and local hole coordinates."""
    width = model["dimensions"]["width"]
    swap_side = str.maketrans("左右", "右左")

    def point(value):
        return [round(width - value[0], 8), *value[1:]]

    def vector(value):
        return [-value[0], *value[1:]]

    for part in model["parts"]:
        part["vertices"] = [point(vertex) for vertex in part["vertices"]]
        part["triangles"] = [[a, c, b] for a, b, c in part["triangles"]]
        if "bounds" in part:
            low, high = part["bounds"]
            part["bounds"] = [[point(high)[0], *low[1:]], [point(low)[0], *high[1:]]]
        if "explode" in part:
            part["explode"] = vector(part["explode"])
        for hole in part.get("holes", []):
            hole["worldCenter"] = point(hole["worldCenter"])
        if part.get("group") == from_group:
            part["group"] = to_group
        if part.get("name"):
            part["name"] = part["name"].translate(swap_side)
    for face in model.get("faces", []):
        face["origin"] = point(face["origin"])
        for key in ("uAxis", "vAxis", "normal"):
            face[key] = vector(face[key])
        face["name"] = face["name"].translate(swap_side)
