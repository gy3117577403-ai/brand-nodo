"""Display assets for the original AE price cards. Never migrate the source rows."""

# Match the actual imported revision, not a translated name or a shared STEP key.
# Keep the file key stable for assembly history and for the raw import archive.
_DRAWINGS = {
    "accessory-model-106355407": ("AE04.600.800.03", "ae-dwg-post-03-v1", "post03"),
    "accessory-model-264447082": ("AE04.600.800.03.01", "ae-dwg-post-0301-v1", "post0301"),
    "accessory-model-19": ("JN-ATT-002", "jn-att-002-v1", "plate"),
    "accessory-model-37": ("JN-ATT-024", "jn-att-024-v1", "jk"),
    "accessory-model-61": ("JN-ATT-037-GD-60-F-PUS", "jn-att-037-gd-60-f-pus-v1", "gd60"),
    "accessory-model-53": ("JN-ATT-037-GD-100-F-PUS", "jn-att-037-gd-100-f-pus-v1", "gd100"),
}
GD60 = "ae-gd-60-f-pus-drawing-v1"
# Optional private reference meshes from local-tools/build-price-trials.mjs.
# The preview keeps the original drawing as its input. An "add as new" copy
# contains the trial mesh instead, and must find the very same material.
TRIAL_MESHES = {k: "ae-price-trial-" + k + "-v1" for k in ("plate", "post03", "post0301")}


def preview_kind(key, meta):
    entry = _DRAWINGS.get(key)
    if not entry or meta.get("version") != 1 or meta.get("customModel") or meta.get("supplySource"):
        return None
    code, asset, label = entry
    if meta.get("code") == meta.get("modelCode") == code and meta.get("asset") == asset:
        return label
    return None


def resolve(key, meta, root):
    """Use the same effective asset for images, downloads and the duplicate check."""
    label = preview_kind(key, meta)
    if label == "jk":
        return None
    if label == "gd60":
        # The 60 and 100 had identical manufacturer files. Fail closed when
        # the independently installed drawing-derived asset isn't present.
        from price_library import asset_path
        return GD60 if asset_path(root, GD60, "mesh") else None
    return meta.get("asset")
