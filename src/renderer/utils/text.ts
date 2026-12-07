import type { JSONContent } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import type { AppSettings, NoteRecord, NoteSummary, RestoreFailure, SettingsUpdatePayload } from "../../shared/types";
import { BLOCK_MATH, isStandaloneLatex, splitInlineMath } from "../../shared/math-patterns";
import { FONT_PRESETS, type FontPresetId, type OutlineItem, type SearchSyntax } from "../constants";

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit"
});

export function formatTime(value: string) {
  return dateTimeFormatter.format(new Date(value));
}

export function describeRestoreFailures(failures?: RestoreFailure[]): string {
  if (!failures || failures.length === 0) return "";
  const shown = failures.slice(0, 3).map((f) => `${f.title ?? f.id ?? "未知记录"}：${f.reason}`);
  const suffix = failures.length > shown.length ? ` 等 ${failures.length} 条` : "";
  return `（${shown.join("；")}${suffix}）`;
}

export function parseSearchSyntax(value: string): SearchSyntax {
  const tokens = value.match(/"[^"]+"|\S+/g) ?? [];
  const syntax: SearchSyntax = { text: "", tags: [], folder: "", fav: false, archive: false, trash: false };
  const text: string[] = [];

  for (const rawToken of tokens) {
    const token = rawToken.replace(/^"|"$/g, "");
    const lower = token.toLowerCase();
    if (lower.startsWith("tag:")) {
      const tag = token.slice(4).trim().toLowerCase();
      if (tag) syntax.tags.push(tag);
      continue;
    }
    if (lower.startsWith("folder:")) {
      syntax.folder = token.slice(7).trim().toLowerCase();
      continue;
    }
    if (lower === "fav" || lower === "favorite" || lower === "收藏") {
      syntax.fav = true;
      continue;
    }
    if (lower === "archive" || lower === "归档") {
      syntax.archive = true;
      continue;
    }
    if (lower === "trash" || lower === "回收站") {
      syntax.trash = true;
      continue;
    }
    text.push(token);
  }

  syntax.text = text.join(" ").trim().toLowerCase();
  return syntax;
}

export function normalizePastedLineBreaks(text: string): string {
  return text
    .replace(/([一-鿿])\r?\n([一-鿿])/g, "$1$2")
    .replace(/\r?\n/g, " ")
    .replace(/[ \t]+/g, " ");
}

export function buildPlainTextBlocks(text: string): JSONContent[] {
  const blocks: JSONContent[] = [];
  for (const line of text.split(/\r?\n/)) {
    const normalized = normalizePastedLineBreaks(line).trim();
    if (normalized) blocks.push({ type: "paragraph", content: [{ type: "text", text: normalized }] });
  }
  return blocks;
}

/** 从"纯图片"剪贴板 HTML 中提取 src；只要含任何文本内容（图文混排）就返回空，交给默认解析 */
export function collectPlainImageSrcsFromHtml(html: string): string[] {
  if (!html || !/<img[\s>]/i.test(html)) return [];
  const parsed = new DOMParser().parseFromString(html, "text/html");
  if (parsed.body.textContent?.trim()) return [];
  return Array.from(parsed.body.querySelectorAll("img"))
    .map((img) => img.getAttribute("src") ?? "")
    .filter(Boolean);
}

export function splitPastedMath(text: string): JSONContent[] | null {
  if (!text.includes("$")) {
    const latex = text.trim();
    return isStandaloneLatex(latex) ? [{ type: "mathBlock", attrs: { latex } }] : null;
  }
  const blocks: JSONContent[] = [];
  const blockRe = new RegExp(BLOCK_MATH.source, "g");
  let cursor = 0;
  let match: RegExpExecArray | null;
  let hasMath = false;

  const flushText = (chunk: string) => {
    if (!chunk) return;
    for (const para of chunk.split(/\n{2,}/)) {
      const inline: JSONContent[] = [];
      for (const seg of splitInlineMath(para)) {
        if (seg.type === "math") {
          inline.push({ type: "mathInline", attrs: { latex: seg.latex } });
          hasMath = true;
        } else if (seg.text) {
          const normalized = normalizePastedLineBreaks(seg.text);
          if (normalized) inline.push({ type: "text", text: normalized });
        }
      }
      blocks.push({ type: "paragraph", content: inline.length ? inline : undefined });
    }
  };

  while ((match = blockRe.exec(text)) !== null) {
    flushText(text.slice(cursor, match.index));
    blocks.push({ type: "mathBlock", attrs: { latex: match[1].trim() } });
    hasMath = true;
    cursor = match.index + match[0].length;
  }
  flushText(text.slice(cursor));

  return hasMath ? blocks : null;
}

export function extractOutline(editor: Editor | null): OutlineItem[] {
  if (!editor) return [];
  const items: OutlineItem[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent.trim();
    if (!text) return;
    items.push({ level: Number(node.attrs.level) || 1, text, pos });
  });
  return items;
}

export function isEmptyParagraphSelection(editor: Editor | null) {
  if (!editor) return false;
  const { empty, $from } = editor.state.selection;
  if (!empty) return false;
  if ($from.parent.type.name !== "paragraph") return false;
  return $from.parent.textContent.trim() === "";
}

export function getContentPlainText(content: JSONContent | undefined) {
  const parts: string[] = [];

  function walk(node: JSONContent | undefined) {
    if (!node) return;

    if (node.type === "text") {
      if (node.text) parts.push(node.text);
      return;
    }

    if (node.type === "hardBreak") {
      parts.push("\n");
      return;
    }

    if (node.type === "image") {
      const alt = String(node.attrs?.alt ?? "").trim();
      if (alt) parts.push(alt);
      return;
    }

    (node.content ?? []).forEach(walk);

    if (
      [
        "paragraph",
        "heading",
        "blockquote",
        "codeBlock",
        "listItem",
        "taskItem",
        "collapsibleBlock",
        "collapsibleTitle",
        "tableRow"
      ].includes(node.type ?? "")
    ) {
      parts.push("\n");
    }
    if (["bulletList", "orderedList", "taskList", "table"].includes(node.type ?? "")) {
      parts.push("\n");
    }
  }

  walk(content);
  return parts
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 图片、公式这类不产出 plainText 的内容节点——存在即说明笔记并非"空" */
function hasNonTextContent(content: JSONContent | undefined): boolean {
  let found = false;
  const walk = (node: JSONContent | undefined) => {
    if (!node || found) return;
    if (node.type === "image") {
      found = true;
      return;
    }
    if ((node.type === "mathBlock" || node.type === "mathInline") && String(node.attrs?.latex ?? "").trim()) {
      found = true;
      return;
    }
    node.content?.forEach(walk);
  };
  walk(content);
  return found;
}

/** 空占位笔记：标题仍是默认占位、没有任何文本/图片/公式内容——不应被保存或保留 */
export function isBlankNote(note: NoteRecord): boolean {
  if (note.trashedAt) return false;
  if (note.title.trim() && note.title !== "未命名记录") return false;
  if (note.plainText.trim()) return false;
  return !hasNonTextContent(note.content);
}

export function sortNotes(notes: NoteRecord[]) {
  return [...notes].sort((a, b) => {
    if (a.pinnedAt && !b.pinnedAt) return -1;
    if (!a.pinnedAt && b.pinnedAt) return 1;
    if (a.pinnedAt && b.pinnedAt) return Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt);
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
}

export function parseTagsInput(value: string) {
  return Array.from(
    new Set(
      value
        .split(/[,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => item.slice(0, 24))
    )
  ).slice(0, 12);
}

export function normalizeFolderInput(value: string) {
  return value
    // eslint-disable-next-line no-control-regex -- 清洗文件系统非法字符
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .trim()
    .slice(0, 40);
}

export function normalizeLinkUrl(url: string) {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, "")}`;
}

export function formatHotkeyEvent(event: React.KeyboardEvent<HTMLInputElement>) {
  const key = event.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return "";

  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("CommandOrControl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");

  const normalizedKey = key.length === 1 ? key.toUpperCase() : key === " " ? "Space" : key.replace("Arrow", "");
  if (!parts.length || !normalizedKey) return "";
  parts.push(normalizedKey);
  return Array.from(new Set(parts)).join("+");
}

export function noteRecordFromSummary(summary: NoteSummary): NoteRecord {
  return {
    ...summary,
    content: { type: "doc", content: [{ type: "paragraph" }] },
    html: "",
    plainText: ""
  };
}

/** 刷新全库摘要列表时尽量保留已加载笔记的正文缓存，仅失效变更或指定 ID */
export function mergeNoteSummariesPreservingLoaded(
  currentNotes: NoteRecord[],
  summaries: NoteSummary[],
  loadedIds: ReadonlySet<string>,
  invalidateIds?: ReadonlySet<string>
): { notes: NoteRecord[]; loadedIds: Set<string> } {
  const existingById = new Map(currentNotes.map((note) => [note.id, note]));
  const nextLoadedIds = new Set<string>();
  const nextNotes = summaries.map((summary) => {
    const existing = existingById.get(summary.id);
    if (
      existing &&
      loadedIds.has(summary.id) &&
      !invalidateIds?.has(summary.id) &&
      existing.updatedAt === summary.updatedAt
    ) {
      nextLoadedIds.add(summary.id);
      return { ...existing, ...summary };
    }
    return noteRecordFromSummary(summary);
  });
  return { notes: nextNotes, loadedIds: nextLoadedIds };
}

export function countNonWhitespaceChars(text: string): number {
  let count = 0;
  for (const ch of text) {
    if (!/\s/.test(ch)) count += 1;
  }
  return count;
}

export function settingsPayload(
  settings: AppSettings,
  hotkey: string,
  quickNewHotkey?: string
): SettingsUpdatePayload {
  return {
    hotkey: hotkey.trim() || "CommandOrControl+Alt+J",
    startHidden: settings.startHidden,
    lockOnHide: settings.lockOnHide,
    idleLockMinutes: settings.idleLockMinutes,
    backupHistoryEnabled: settings.backupHistoryEnabled,
    backupHistoryLimit: settings.backupHistoryLimit,
    encryptLocalData: settings.storageEncrypted,
    launchAtLogin: settings.launchAtLogin,
    alwaysOnTop: settings.alwaysOnTop,
    theme: settings.theme,
    themePreset: settings.themePreset,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineWidth: settings.lineWidth,
    lineWidthAuto: settings.lineWidthAuto,
    lineHeight: settings.lineHeight,
    trashRetentionDays: settings.trashRetentionDays,
    autoCheckUpdates: settings.autoCheckUpdates !== false,
    updateProxyEnabled: settings.updateProxyEnabled !== false,
    quickNewHotkey: (quickNewHotkey ?? settings.quickNewHotkey)?.trim() || "CommandOrControl+Alt+B",
    customUpdateProxy: settings.customUpdateProxy?.trim() || ""
  };
}

export function getCurrentFontPresetId(fontFamily: string | undefined): FontPresetId {
  const current = fontFamily?.trim() || "";
  const matched = FONT_PRESETS.find((preset) => preset.family === current);
  return matched?.id ?? "default";
}

export type OpenTask = {
  noteId: string;
  noteTitle: string;
  text: string;
  updatedAt: string;
  taskIndex: number;
  dueDate?: string | null;
  scheduledDate?: string | null;
};

function nodePlainText(node: JSONContent): string {
  const own = node.type === "text" ? (node.text ?? "") : "";
  return own + (node.content ?? []).map(nodePlainText).join("");
}

export function collectOpenTasks(notes: NoteRecord[]): OpenTask[] {
  const tasks: OpenTask[] = [];
  for (const note of notes) {
    if (note.trashedAt) continue;
    let taskIndex = 0;
    const walk = (node: JSONContent | undefined) => {
      if (!node) return;
      if (node.type === "taskItem" && !node.attrs?.checked) {
        tasks.push({
          noteId: note.id,
          noteTitle: note.title || "未命名记录",
          text: nodePlainText(node).trim(),
          updatedAt: note.updatedAt,
          taskIndex: taskIndex++,
          dueDate: typeof node.attrs?.dueDate === "string" ? node.attrs.dueDate : null,
          scheduledDate: typeof node.attrs?.scheduledDate === "string" ? node.attrs.scheduledDate : null
        });
      }
      node.content?.forEach(walk);
    };
    walk(note.content);
  }
  return tasks;
}

/** 把文档里第 index 个未勾选 taskItem 标记为已完成（不可变更新，返回新树） */
export function toggleTaskAtIndex(content: JSONContent, index: number): JSONContent {
  let seen = -1;
  const walk = (node: JSONContent): JSONContent => {
    if (node.type === "taskItem" && !node.attrs?.checked) {
      seen += 1;
      if (seen === index) {
        return { ...node, attrs: { ...node.attrs, checked: true } };
      }
    }
    if (!node.content?.length) return node;
    return { ...node, content: node.content.map(walk) };
  };
  return walk(content);
}

/** 提取笔记中可引用的文字块（段落/标题/列表项等文本内容），供块引用选择器使用 */
export function extractNoteBlocks(note: NoteRecord): string[] {
  const out: string[] = [];
  const blockText = (node: JSONContent): string =>
    (node.content ?? [])
      .map((child) => {
        if (child.type === "text") return child.text ?? "";
        if (child.type === "hardBreak") return " ";
        return blockText(child);
      })
      .join("");
  const walk = (node: JSONContent) => {
    if (node.type === "paragraph" || node.type === "heading") {
      const text = blockText(node).trim();
      if (text) out.push(text.slice(0, 160));
    }
    (node.content ?? []).forEach(walk);
  };
  walk(note.content ?? {});
  return out;
}

/** 从节点向上找第一个可纵向滚动的祖先元素（编辑区滚动容器是 .editor-wrap） */
export function findScrollParent(dom: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = dom.parentElement;
  while (el && el !== document.body) {
    const overflowY = window.getComputedStyle(el).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return el;
    el = el.parentElement;
  }
  return null;
}
