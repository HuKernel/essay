import type { JSONContent } from "@tiptap/react";

const NOTE_LINK_PREFIX = "suiji-note://";

/** 提取文档内主动引用到的其它笔记 ID（suiji-note 链接、块引用、子页面卡片），供增量反向链接索引使用 */
export function extractLinkedNoteIds(content: JSONContent | undefined, selfId?: string): string[] {
  if (!content) return [];
  const targets = new Set<string>();
  const stack: JSONContent[] = [content];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;

    for (const mark of node.marks ?? []) {
      const href = mark.type === "link" && typeof mark.attrs?.href === "string" ? mark.attrs.href : "";
      if (href.startsWith(NOTE_LINK_PREFIX)) {
        const targetId = href.slice(NOTE_LINK_PREFIX.length).trim();
        if (targetId && targetId !== selfId) targets.add(targetId);
      }
    }

    if (node.type === "blockRef") {
      const refId = typeof node.attrs?.refNoteId === "string" ? node.attrs.refNoteId.trim() : "";
      if (refId && refId !== selfId) targets.add(refId);
    } else if (node.type === "pageLink") {
      const pageId = typeof node.attrs?.noteId === "string" ? node.attrs.noteId.trim() : "";
      if (pageId && pageId !== selfId) targets.add(pageId);
    }

    if (Array.isArray(node.content)) {
      for (let i = node.content.length - 1; i >= 0; i--) {
        const child = node.content[i];
        if (child && typeof child === "object") stack.push(child);
      }
    }
  }

  return Array.from(targets);
}
