import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  backupFilesToDelete,
  buildMarkdownExport,
  buildTextExport,
  DATA_MIGRATION_ENTRIES,
  parseBackupNotes,
  safeExportName
} from "../src/main/note-transfer";
import { buildHtmlExport, inlineAssetImages } from "../src/main/html-export";
import { markdownToDoc } from "../src/shared/markdown-doc";
import { isStandaloneLatex } from "../src/shared/math-patterns";

describe("note transfer helpers", () => {
  it("markdown 可以转为基础文档结构", () => {
    const doc = markdownToDoc("# 标题\n\n- 列表项");
    expect(doc.content?.[0]?.type).toBe("heading");
    expect(doc.content?.[1]?.type).toBe("bulletList");
  });

  it("markdown 可以覆盖常见块级和行内格式", () => {
    const doc = markdownToDoc(
      [
        "# 标题",
        "",
        "> 引用",
        "",
        "- [x] 已完成",
        "- [ ] 待办",
        "",
        "1. 第一项",
        "   - 子项",
        "",
        "```bash",
        "dir",
        "```",
        "",
        "---",
        "",
        '![封面](https://example.com/a.png "图")',
        "",
        "| 列1 | 列2 |",
        "| --- | --- |",
        "| A | B |",
        "",
        "**加粗** *斜体* ~~删除线~~ `代码` [链接](https://example.com)"
      ].join("\n")
    );

    expect(doc.content?.[0]?.type).toBe("heading");
    expect(doc.content?.[1]?.type).toBe("blockquote");
    expect(doc.content?.[2]?.type).toBe("taskList");
    expect(doc.content?.[3]?.type).toBe("orderedList");
    expect(doc.content?.[3]?.content?.[0]?.content?.[1]?.type).toBe("bulletList");
    expect(doc.content?.[4]?.type).toBe("codeBlock");
    expect(doc.content?.[4]?.content?.[0]?.text).toBe("dir");
    expect(doc.content?.[5]?.type).toBe("horizontalRule");
    expect(doc.content?.[6]?.type).toBe("image");
    expect(doc.content?.[6]?.attrs?.src).toBe("https://example.com/a.png");
    expect(doc.content?.[7]?.type).toBe("table");

    const paragraph = doc.content?.[8];
    expect(paragraph?.type).toBe("paragraph");
    expect(paragraph?.content?.[0]?.marks?.[0]?.type).toBe("bold");
    expect(paragraph?.content?.[2]?.marks?.[0]?.type).toBe("italic");
    expect(paragraph?.content?.[4]?.marks?.[0]?.type).toBe("strike");
    expect(paragraph?.content?.[6]?.marks?.[0]?.type).toBe("code");
    expect(paragraph?.content?.[8]?.marks?.[0]?.type).toBe("link");
  });

  it("可以从备份对象中取出 notes", () => {
    const notes = parseBackupNotes({
      app: "suiji",
      notes: [{ id: "1" }, { id: "2" }]
    });
    expect(notes).toHaveLength(2);
  });

  it("导出文件名会清理非法字符", () => {
    expect(safeExportName('a:b/c*?"', "md")).toBe("a_b_c___.md");
  });

  it("自动链接不包含前面的中文", () => {
    const paragraph = markdownToDoc("或者在电脑端访问www.caixuetang.cn，查看个人中心").content?.[0];

    expect(paragraph?.content).toEqual([
      { type: "text", text: "或者在电脑端访问", marks: undefined },
      {
        type: "text",
        text: "www.caixuetang.cn",
        marks: [{ type: "link", attrs: { href: "http://www.caixuetang.cn" } }]
      },
      { type: "text", text: "，查看个人中心", marks: undefined }
    ]);
  });

  it("可以识别未包裹分隔符的 LaTeX 公式", () => {
    expect(isStandaloneLatex("J(\\theta) = -\\frac{1}{m} \\sum_{i=1}^{m} y^{(i)}")).toBe(true);
    expect(isStandaloneLatex("这是一段普通文本")).toBe(false);
  });
});

describe("export title and page background", () => {
  const base = {
    id: "00000000-0000-0000-0000-000000000001",
    title: "项目方案",
    excerpt: "",
    tags: [],
    folder: "",
    favoriteAt: null,
    archivedAt: null,
    trashedAt: null,
    pinnedAt: null,
    parentId: null,
    bodyFont: null,
    coverAsset: null,
    pageBg: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    html: "",
    plainText: "项目方案\n\n正文"
  };
  const duplicateHeading = {
    type: "heading",
    attrs: { level: 1 },
    content: [{ type: "text", text: "项目方案" }]
  } as const;
  const differentHeading = {
    type: "heading",
    attrs: { level: 1 },
    content: [{ type: "text", text: "另一个标题" }]
  } as const;
  const paragraph = {
    type: "paragraph",
    content: [{ type: "text", text: "正文" }]
  } as const;

  function note(firstBlock: unknown, pageBg: string | null = null) {
    return {
      ...base,
      pageBg,
      content: { type: "doc", content: [firstBlock, paragraph] }
    };
  }

  it("HTML export removes only a first H1 identical to the note title", () => {
    const duplicated = buildHtmlExport(note(duplicateHeading));
    expect(duplicated.match(/<h1>/g)).toHaveLength(1);

    const distinct = buildHtmlExport(note(differentHeading));
    expect(distinct.match(/<h1>/g)).toHaveLength(2);
  });

  it("Markdown and TXT exports remove the duplicated title line", () => {
    const duplicated = note(duplicateHeading);
    expect(buildMarkdownExport(duplicated)).toBe("# 项目方案\n\n正文\n");
    expect(buildTextExport(duplicated)).toBe("项目方案\n\n正文\n");

    const distinct = note(differentHeading);
    expect(buildMarkdownExport(distinct)).toContain("# 项目方案\n\n# 另一个标题");
  });

  it("HTML export rejects unknown callout attributes", () => {
    const exported = buildHtmlExport(
      note({
        type: "callout",
        attrs: { calloutType: `x"><script>alert(1)</script>` },
        content: [paragraph]
      })
    );
    expect(exported).toContain("data-callout=\"info\"");
    expect(exported).not.toContain("<script>alert(1)</script>");
  });

  it("HTML export carries the note page background", () => {
    const solid = buildHtmlExport(note(paragraph, "color:#fdf6e3"));
    expect(solid).toContain("background: #fdf6e3");

    const gradient = buildHtmlExport(note(paragraph, "grad:#fef3c7,#ecfeff"));
    expect(gradient).toContain("linear-gradient(160deg, #fef3c7, #ecfeff)");

    const dots = buildHtmlExport(note(paragraph, "pattern:dots"));
    expect(dots).toContain("radial-gradient(circle at 1px 1px");
  });

  it("HTML export renders pageBreak, textAlign, callout classes, blockGroup, pageLink and blockRef", () => {
    const exported = buildHtmlExport({
      ...base,
      content: {
        type: "doc",
        content: [
          { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "text", text: "居中文本" }] },
          { type: "callout", attrs: { calloutType: "warning" }, content: [paragraph] },
          { type: "blockGroup", content: [paragraph] },
          { type: "pageLink", attrs: { noteId: "n1", title: "关联笔记" } },
          { type: "blockRef", attrs: { refNoteId: "n1", refTitle: "源笔记", text: "引用摘要" } },
          { type: "pageBreak" },
          {
            type: "image",
            attrs: { src: "https://example.com/a.png", alt: "图A", width: 420, align: "center", caption: "示意图" }
          },
          { type: "image", attrs: { src: "https://example.com/b.png", alt: "普通图" } }
        ]
      }
    });

    expect(exported).toContain('style="text-align: center"');
    expect(exported).toContain('class="callout callout-warning"');
    expect(exported).toContain(".callout-warning");
    expect(exported).toContain('class="block-group"');
    expect(exported).toContain('class="page-link-card"');
    expect(exported).toContain("关联笔记");
    expect(exported).toContain('class="block-ref-card"');
    expect(exported).toContain("源笔记");
    expect(exported).toContain("引用摘要");
    expect(exported).toContain('<div data-type="page-break" class="page-break"></div>');
    expect(exported).toContain('<figure class="image-figure is-align-center"><img src="https://example.com/a.png" alt="图A" width="420"><figcaption>示意图</figcaption></figure>');
    expect(exported).toContain('<img src="https://example.com/b.png" alt="普通图">');
  });

  it("inlineAssetImages reads svg attachments asynchronously with image/svg+xml MIME", async () => {
    const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "suiji-svg-asset-"));
    try {
      await fsPromises.writeFile(path.join(tmpDir, "diagram.svg"), "<svg></svg>", "utf8");
      const inlined = await inlineAssetImages(
        {
          type: "doc",
          content: [{ type: "image", attrs: { src: "suiji-asset://diagram.svg" } }]
        },
        tmpDir
      );
      const img = inlined.content?.[0] as { attrs?: { src?: string } } | undefined;
      expect(img?.attrs?.src).toMatch(/^data:image\/svg\+xml;base64,/);
    } finally {
      await fsPromises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("data migration entries", () => {
  it("includes note attachments", () => {
    expect(DATA_MIGRATION_ENTRIES).toContain("attachments");
  });
});

describe("backup pruning", () => {
  it("keeps the per-note history limit independently", () => {
    const now = 1_000_000;
    const idA = "00000000-0000-4000-8000-00000000000a";
    const idB = "00000000-0000-4000-8000-00000000000b";
    const file = (name: string, age: number) => ({
      fileName: name,
      filePath: `backups/${name}`,
      mtime: now - age,
      tmp: false
    });

    const deletions = backupFilesToDelete(
      [
        file(`note-old-${idA}.json`, 20),
        file(`note-new-${idA}.json`, 10),
        file(`note-old-${idB}.json`, 15),
        file(`note-new-${idB}.json`, 5)
      ],
      1,
      now,
      100,
      50
    );

    expect(deletions).toHaveLength(2);
    expect(deletions.map((item) => item.fileName)).toEqual(
      expect.arrayContaining([`note-old-${idA}.json`, `note-old-${idB}.json`])
    );
  });
});
