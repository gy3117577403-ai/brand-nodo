import { useCallback, useEffect, useState } from "react";
import { engineeringFileUrl, type EngineeringTask } from "./engineering-api";
import { engineeringTaskFiles } from "./engineering-task-detail";
import { DrawingViewer } from "./selection-drawing";
import type { Point } from "./selection-api";
import "./engineering-original.css";

export type TaskDrawing = { task: EngineeringTask; file: string; point?: Point };

/** The task dialog and cabinet canvas must resolve the same handed-off original and supplements. */
export function EngineeringTaskDrawing({ task, file, point, heading }: TaskDrawing & { heading?: string }) {
  const url = useCallback((id: string) => engineeringFileUrl(task.id, id), [task.id]);
  const files = engineeringTaskFiles(task);
  const fileTabs = files.map(({ file: entry, label }, index) => {
    if (label === "主原图") return { value: entry.id, label: (entry.revisionLabel || task.drawingRevision) + " 主图" };
    const sizeInName = label === "补件" && files.length === 2 ? entry.name.match(/\bA[0-6]\b/i)?.[0].toUpperCase() : "";
    const shortLabel = sizeInName ? sizeInName + " " + label : files.length > 2 ? label + " " + index : label;
    return { value: entry.id, label: shortLabel };
  });
  return <DrawingViewer line={{ files: files.map(item => item.file), revisionLabel: task.drawingRevision }}
    fileUrl={url} preferredFile={file} fileTabs={fileTabs} heading={heading}
    locate={point ? { point, label: "补件问题", seq: 0 } : null} />;
}

export function EngineeringOriginal({ task, active }: { task: EngineeringTask; active: boolean }) {
  // Fetch on first use. Keep the canvas mounted for a round trip to 3D, never across customer revisions.
  const source = [task.id, task.drawingRevision, task.originalFileId].join(":");
  const [opened, setOpened] = useState("");
  useEffect(() => {
    if (active && !task.restricted) setOpened(source);
  }, [active, source, task.restricted]);
  if (task.restricted || (!active && opened !== source)) return null;
  return <div className="eng-original-viewer" hidden={!active}>
    <EngineeringTaskDrawing key={source} task={task} file={task.originalFileId} heading={"客户原图 " + task.drawingRevision} />
  </div>;
}
