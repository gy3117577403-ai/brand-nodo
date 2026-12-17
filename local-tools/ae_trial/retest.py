"""Regenerate suggestions from current sources, replay via BOM, and recheck only affected scenes."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import re
import subprocess
import sys

from fixtures import load, open_backup, save
from pairs import catalogue, replay

HERE = Path(__file__).parent.resolve()
CONFLICT = re.compile("只能选|只能带入|遮挡吊环")
LIMIT = re.compile("柜宽|净宽|内门空间不足|净深|超出顶部净空")


def read_rows(out, phase):
    for path in sorted(out.glob(phase+"-[0-9]*.jsonl")):
        with path.open(encoding="utf8") as stream:
            for line in stream:
                row = json.loads(line)
                if row.get("faults") or row.get("error") or row.get("rejected"):
                    raise ValueError((row["id"], row.get("error"), row.get("faults"), row.get("rejected")))
                yield row


def run(out, phase, threads):
    def shard(i):
        subprocess.run(["node", HERE/"pair-check.mjs", out, phase, str(i), str(threads)], check=True)
    with ThreadPoolExecutor(max_workers=threads) as pool:
        list(pool.map(shard, range(threads)))


def retest(backup, out, threads):
    db = open_backup(backup)
    items, _ = catalogue(db)
    queue = {}
    for phase in ("pairs", "campaign"):
        for row in read_rows(out, phase):
            text = " ".join(row.get("warnings", []))
            if text and (row["name"] == "原灯与开关" or not (CONFLICT.search(text) or LIMIT.search(text))):
                queue[row["id"]] = []
    print("review", len(queue), flush=True)
    final = {}
    for level in range(1, 6):
        save(out/"queue.json", queue)
        target = "pass"+str(level)
        subprocess.run(["node", HERE/"refine.mjs", out, "queue", target], check=True)
        proposals = load(out/(target+".json"))
        if not proposals:
            break
        for key, actions in proposals.items():
            replay(db, items, out, key, actions)
        phase = target+"-ids"
        workers = min(threads, len(proposals))
        run(out, phase, workers)
        rows = list(read_rows(out, phase))
        assert len(proposals) == len(rows) == len({r["id"] for r in rows})
        queue = {}
        for r in rows:
            key = r["id"][1:]
            final[key] = r
            if r["warnings"]:
                queue[key] = proposals[key]
        print(target, len(proposals), "remaining in this batch", len(queue), flush=True)
        if not queue:
            break
    with (out/"resolved-0.jsonl").open("w", encoding="utf8") as stream:
        for key in sorted(final):
            stream.write(json.dumps(final[key], ensure_ascii=False, separators=(",", ":"))+"\n")
    print("replayed", len(final), "clean", sum(not r["warnings"] for r in final.values()), flush=True)


if __name__ == "__main__":
    retest(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv)>3 else 3)
