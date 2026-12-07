import type { JSONContent } from "@tiptap/react";

export type IndexedTaskItem = {
  taskIndex: number;
  text: string;
  checked: boolean;
  dueDate: string | null;
  scheduledDate: string | null;
  remindAt: string | null;
};

function readPlainTaskText(node: JSONContent | undefined): string {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return typeof node.text === "string" ? node.text : "";
  return (node.content ?? []).map(readPlainTaskText).join("");
}

/** 遍历文档 AST 提取结构化任务条目，供主进程 note_tasks 索引表与提醒查询复用 */
export function extractIndexedTaskItems(content: JSONContent | undefined): IndexedTaskItem[] {
  const items: IndexedTaskItem[] = [];
  let taskIndex = 0;

  const walk = (node: JSONContent | undefined) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "taskItem") {
      const attrs = (node.attrs ?? {}) as Record<string, unknown>;
      items.push({
        taskIndex: taskIndex++,
        text: readPlainTaskText(node).replace(/\s+/g, " ").trim().slice(0, 200),
        checked: Boolean(attrs.checked),
        dueDate: typeof attrs.dueDate === "string" && attrs.dueDate ? attrs.dueDate : null,
        scheduledDate: typeof attrs.scheduledDate === "string" && attrs.scheduledDate ? attrs.scheduledDate : null,
        remindAt: typeof attrs.remindAt === "string" && attrs.remindAt ? attrs.remindAt : null
      });
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  walk(content);
  return items;
}
