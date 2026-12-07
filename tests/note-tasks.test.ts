import { describe, expect, it } from "vitest";
import { extractIndexedTaskItems } from "../src/shared/note-tasks";
import { needsTrigramFallback } from "../src/shared/search";
import type { NoteRecord, NoteSummary } from "../src/shared/types";
import {
  countNonWhitespaceChars,
  mergeNoteSummariesPreservingLoaded,
  noteRecordFromSummary
} from "../src/renderer/utils/text";

describe("extractIndexedTaskItems", () => {
  it("提取各级嵌套 taskItem 的索引、日期与提醒属性", () => {
    const items = extractIndexedTaskItems({
      type: "doc",
      content: [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: {
                checked: false,
                dueDate: "2026-12-08",
                scheduledDate: "2026-12-07",
                remindAt: "2026-12-08T01:00:00.000Z"
              },
              content: [{ type: "paragraph", content: [{ type: "text", text: "准备汇报" }] }]
            },
            {
              type: "taskItem",
              attrs: { checked: true, dueDate: "2026-12-06" },
              content: [{ type: "paragraph", content: [{ type: "text", text: "已完成项" }] }]
            }
          ]
        },
        {
          type: "collapsibleBlock",
          attrs: { open: false },
          content: [
            { type: "collapsibleTitle", content: [{ type: "text", text: "分组" }] },
            {
              type: "collapsibleBody",
              content: [
                {
                  type: "taskList",
                  content: [
                    {
                      type: "taskItem",
                      attrs: { checked: false },
                      content: [{ type: "paragraph", content: [{ type: "text", text: "折叠块内任务" }] }]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    });

    expect(items).toEqual([
      {
        taskIndex: 0,
        text: "准备汇报",
        checked: false,
        dueDate: "2026-12-08",
        scheduledDate: "2026-12-07",
        remindAt: "2026-12-08T01:00:00.000Z"
      },
      {
        taskIndex: 1,
        text: "已完成项",
        checked: true,
        dueDate: "2026-12-06",
        scheduledDate: null,
        remindAt: null
      },
      {
        taskIndex: 2,
        text: "折叠块内任务",
        checked: false,
        dueDate: null,
        scheduledDate: null,
        remindAt: null
      }
    ]);
  });
});

describe("needsTrigramFallback", () => {
  it("3 字符及以上直接走 trigram FTS5，短词触发回退", () => {
    expect(needsTrigramFallback("性能")).toBe(true);
    expect(needsTrigramFallback("性能优化")).toBe(false);
    expect(needsTrigramFallback("性能优化 a")).toBe(true);
    expect(needsTrigramFallback("react sqlite")).toBe(false);
    expect(needsTrigramFallback("   ")).toBe(false);
  });
});

describe("mergeNoteSummariesPreservingLoaded", () => {
  function summary(id: string, updatedAt: string, title = id): NoteSummary {
    return {
      id,
      title,
      excerpt: `${title}-excerpt`,
      tags: [],
      folder: "",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt,
      pinnedAt: null,
      favoriteAt: null,
      archivedAt: null,
      trashedAt: null,
      parentId: null,
      bodyFont: null,
      coverAsset: null,
      pageBg: null,
      filePath: null
    };
  }

  it("保留 updatedAt 未变且已加载笔记的正文，失效外部刷新或时间戳变更的笔记", () => {
    const fullA: NoteRecord = {
      ...summary("a", "2026-12-01T01:00:00.000Z", "A"),
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文 A" }] }] },
      html: "<p>正文 A</p>",
      plainText: "正文 A"
    };
    const fullB: NoteRecord = {
      ...summary("b", "2026-12-01T01:00:00.000Z", "B"),
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文 B" }] }] },
      html: "<p>正文 B</p>",
      plainText: "正文 B"
    };
    const merged = mergeNoteSummariesPreservingLoaded(
      [fullA, fullB],
      [
        summary("a", "2026-12-01T01:00:00.000Z", "A-新标题"),
        summary("b", "2026-12-01T02:00:00.000Z", "B"),
        summary("c", "2026-12-01T03:00:00.000Z", "C")
      ],
      new Set(["a", "b"]),
      new Set(["c"])
    );

    expect(Array.from(merged.loadedIds)).toEqual(["a"]);
    expect(merged.notes[0].title).toBe("A-新标题");
    expect(merged.notes[0].plainText).toBe("正文 A");
    expect(merged.notes[1].plainText).toBe("");
    expect(merged.notes[2]).toEqual(noteRecordFromSummary(summary("c", "2026-12-01T03:00:00.000Z", "C")));
  });

  it("countNonWhitespaceChars 准确统计非空白字符（含 Unicode）", () => {
    expect(countNonWhitespaceChars("  Hello 世界 \n\t 🚀 ")).toBe(8);
    expect(countNonWhitespaceChars("   \n\t ")).toBe(0);
  });
});
