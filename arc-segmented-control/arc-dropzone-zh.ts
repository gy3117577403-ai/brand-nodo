import type { Plugin } from "vite";

// Translate the registry's fixed announcements at build time; the downloaded source stays intact.
const messages = new Map([
  ['aria-label="Files"', 'aria-label="已选文件"'],
  ['`Remove ${item.name}`', '`移除 ${item.name}`'],
  ['title="Remove"', 'title="移除文件"'],
  ['`File is larger than ${formatFileSize(maxSize)}`','`文件超过 ${formatFileSize(maxSize)}`'],
  ['>Failed: <','>未能处理<'],
  ['`You can add up to ${maxFiles} ${maxFiles === 1 ? "file" : "files"}.`','`最多可添加 ${maxFiles} 份文件。`'],
  ['`${target.name} removed`', '`已移除 ${target.name}`'],
  ['`${list[0]!.name} is not an accepted file type.`', '`不支持此文件格式：${list[0]!.name}`'],
  ['"Some files were not added because their type is not accepted."', '"部分文件的格式不受支持，已跳过这些文件。"'],
  ['`${added.length} ${added.length === 1 ? "file" : "files"} added.', '`已添加 ${added.length} 份文件。']
]);

export function translateDropzone(): Plugin {
  return {
    name: "nodo-dropzone-zh-cn",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/arc/file-dropzone/file-dropzone.tsx")) return;
      for (const [original, translated] of messages) code = code.replaceAll(original, translated);
      return { code, map: null };
    }
  };
}
