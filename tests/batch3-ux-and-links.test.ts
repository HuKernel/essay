// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { extractLinkedNoteIds } from "../src/shared/note-links";
import { matchRendererShortcut, MENU_ACCELERATORS, SHORTCUT_GROUPS } from "../src/shared/shortcuts";
import { filterCommandItems, scoreCommandMatch, toPinyinInitials } from "../src/renderer/utils/command-search";
import { CommandPalette, type CommandPaletteItem } from "../src/renderer/components/CommandPalette";
import { DocumentListPage } from "../src/renderer/components/DocumentListPage";
import { ConfirmDialog } from "../src/renderer/components/Modals";
import type { NoteRecord } from "../src/shared/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeNote(index: number): NoteRecord {
  const iso = "2026-01-01T00:00:00.000Z";
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    title: `笔记 ${index}`,
    excerpt: `摘要 ${index}`,
    tags: [],
    folder: "",
    favoriteAt: null,
    archivedAt: null,
    trashedAt: null,
    pinnedAt: null,
    bodyFont: null,
    coverAsset: null,
    pageBg: null,
    content: { type: "doc", content: [{ type: "paragraph" }] },
    html: "<p></p>",
    plainText: `摘要 ${index}`,
    createdAt: iso,
    updatedAt: iso
  };
}

describe("note-links extractor", () => {
  it("extracts unique target note IDs from links, blockRef, and pageLink excluding self", () => {
    const selfId = "note-self";
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "内链",
              marks: [{ type: "link", attrs: { href: "suiji-note://note-a" } }]
            },
            {
              type: "text",
              text: "自链",
              marks: [{ type: "link", attrs: { href: `suiji-note://${selfId}` } }]
            },
            {
              type: "text",
              text: "外链",
              marks: [{ type: "link", attrs: { href: "https://example.com" } }]
            }
          ]
        },
        { type: "blockRef", attrs: { refNoteId: "note-b", refTitle: "B", text: "b" } },
        { type: "pageLink", attrs: { noteId: "note-a", title: "A" } },
        { type: "pageLink", attrs: { noteId: "note-c", title: "C" } }
      ]
    };

    expect(extractLinkedNoteIds(doc, selfId)).toEqual(["note-a", "note-b", "note-c"]);
  });
});

describe("command palette fuzzy and pinyin matching", () => {
  it("matches Chinese labels by pinyin initials, hint, and subsequence in priority order", () => {
    expect(toPinyinInitials("新建记录")).toBe("xjjl");
    expect(toPinyinInitials("打开设置")).toBe("dksz");

    const items: CommandPaletteItem[] = [
      { id: "settings", kind: "command", label: "打开设置", hint: "Ctrl+,", run: vi.fn() },
      { id: "new", kind: "command", label: "新建记录", hint: "Ctrl+N", run: vi.fn() },
      { id: "dark", kind: "command", label: "切换到深色模式", run: vi.fn() }
    ];

    expect(filterCommandItems(items, "xjjl").map((i) => i.id)).toEqual(["new"]);
    expect(filterCommandItems(items, "dksz").map((i) => i.id)).toEqual(["settings"]);
    expect(filterCommandItems(items, "ctrl+,").map((i) => i.id)).toEqual(["settings"]);
    expect(filterCommandItems(items, "深模").map((i) => i.id)).toEqual(["dark"]);

    expect(scoreCommandMatch("新建记录", "新建")).toBeGreaterThan(scoreCommandMatch("打开设置", "dksz"));
    expect(scoreCommandMatch("打开设置", "dksz")).toBeGreaterThan(scoreCommandMatch("打开设置", "Ctrl+,", "Ctrl+,"));

    const mixed: CommandPaletteItem[] = [
      { id: "note-1", kind: "note", label: "新建项目会议纪要", run: vi.fn() },
      { id: "cmd-new", kind: "command", label: "新建记录", hint: "Ctrl+N", run: vi.fn() }
    ];
    expect(filterCommandItems(mixed, "新建").map((i) => i.id)).toEqual(["cmd-new", "note-1"]);
    expect(filterCommandItems(mixed, ">").map((i) => i.id)).toEqual(["cmd-new"]);
    expect(filterCommandItems(mixed, ">xjjl").map((i) => i.id)).toEqual(["cmd-new"]);
  });
});

describe("unified shortcuts registry", () => {
  it("keeps menu accelerators and renderer bindings consistent", () => {
    expect(MENU_ACCELERATORS.shortcuts).toBe("CommandOrControl+/");
    expect(SHORTCUT_GROUPS.length).toBe(4);
    expect(matchRendererShortcut("KeyF", true)).toBe("focusMode");
    expect(matchRendererShortcut("KeyF", false)).toBe("find");
    expect(matchRendererShortcut("Comma", false)).toBe("settings");
  });
});

describe("DocumentListPage progressive rendering", () => {
  it("renders initial batch of 60 notes and expands on load more click", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const notes = Array.from({ length: 130 }, (_, i) => makeNote(i + 1));

    act(() => {
      root.render(
        createElement(DocumentListPage, {
          viewMode: "active",
          filteredNotes: notes,
          activeId: notes[0].id,
          searchKeyword: "",
          hasFilter: false,
          openTasks: [],
          onOpenNoteNewTab: vi.fn(),
          listSort: "default",
          onListSortChange: vi.fn(),
          onOpenNote: vi.fn(),
          onToggleTask: vi.fn(),
          onTogglePin: vi.fn(),
          onToggleFavorite: vi.fn(),
          onToggleArchive: vi.fn(),
          onDeleteNote: vi.fn(),
          onRestoreNote: vi.fn(),
          onPurgeNote: vi.fn(),
          onBatchDelete: vi.fn(),
          selectionScope: "active:::",
          batchBusy: false
        })
      );
    });

    expect(host.querySelectorAll(".note-item")).toHaveLength(60);
    const loadMoreBtn = host.querySelector<HTMLButtonElement>(".doc-list-load-more button");
    expect(loadMoreBtn?.textContent).toContain("剩余 70 条");

    act(() => {
      loadMoreBtn?.click();
    });
    expect(host.querySelectorAll(".note-item")).toHaveLength(120);
    expect(host.querySelector(".doc-list-load-more button")?.textContent).toContain("剩余 10 条");

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});

describe("modal focus trap and focus restoration", () => {
  it("traps Tab navigation within dialog and returns focus to trigger when closed", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Trigger";
    const modalHost = document.createElement("div");
    document.body.append(trigger, modalHost);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const root = createRoot(modalHost);
    act(() => {
      root.render(
        createElement(ConfirmDialog, {
          dialog: {
            title: "确认操作",
            description: "测试焦点环路",
            confirmLabel: "确认",
            onConfirm: vi.fn()
          },
          busy: false,
          onClose: vi.fn(),
          onConfirm: vi.fn()
        })
      );
    });

    const buttons = Array.from(modalHost.querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons).toHaveLength(2);
    expect(document.activeElement).toBe(buttons[0]);

    buttons[1].focus();
    act(() => {
      buttons[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    act(() => {
      buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(buttons[1]);

    act(() => {
      root.unmount();
    });
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
    modalHost.remove();
  });

  it("CommandPalette focuses search input and exposes fuzzy filtered options", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const items: CommandPaletteItem[] = [
      { id: "new", kind: "command", label: "新建记录", hint: "Ctrl+N", run: vi.fn() },
      { id: "set", kind: "command", label: "打开设置", hint: "Ctrl+,", run: vi.fn() }
    ];

    act(() => {
      root.render(createElement(CommandPalette, { items, onClose: vi.fn() }));
    });

    const input = host.querySelector("input");
    expect(document.activeElement).toBe(input);
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
