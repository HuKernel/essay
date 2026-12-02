import { describe, expect, it } from "vitest";
import { buildImportedMarkdownUpdate, looksLikeMarkdown, markdownToDoc } from "../src/shared/markdown-doc";
import { toMarkdown } from "../src/shared/markdown";

describe("looksLikeMarkdown", () => {
  it("含围栏判定为 markdown", () => {
    expect(looksLikeMarkdown("```bash\ndir\n```")).toBe(true);
    expect(looksLikeMarkdown("  ```Plain Text\ndism.exe")).toBe(true);
    expect(looksLikeMarkdown("说明\n~~~\ncode\n~~~")).toBe(true);
  });

  it("结构特征判定：##+ 标题、列表行、加粗、链接", () => {
    expect(looksLikeMarkdown("## 0. 语言与沟通规范\n- 第一项\n- 第二项")).toBe(true);
    expect(looksLikeMarkdown("# 标题\n\n- 列表项")).toBe(true);
    expect(looksLikeMarkdown("1. 第一步\n2. 第二步")).toBe(true);
    expect(looksLikeMarkdown("普通句子带 **加粗** 收尾")).toBe(true);
    expect(looksLikeMarkdown("见 [文档](https://example.com) 说明")).toBe(true);
  });

  it("普通文本、单 # 脚本注释不误判", () => {
    expect(looksLikeMarkdown("# 注释\nprint(1)")).toBe(false);
    expect(looksLikeMarkdown("普通段落文本")).toBe(false);
    expect(looksLikeMarkdown("-没有空格的破折号行")).toBe(false);
  });
});

describe("markdown 粘贴解析（AGENTS.md 风格）", () => {
  it("## 变标题、- 变列表、** 变加粗", () => {
    const md = ["## 0. 语言与沟通规范", "- **强制简体中文**：所有对话使用简体中文。", "- **术语保留英文**：变量名保留英文原文。"].join("\n");
    const doc = markdownToDoc(md);
    const blocks = doc.content ?? [];
    expect(blocks[0]).toMatchObject({ type: "heading", attrs: { level: 2 } });
    expect(blocks[1]).toMatchObject({ type: "bulletList" });
    const itemParagraph = blocks[1]?.content?.[0]?.content?.[0]?.content?.[0];
    expect(itemParagraph).toMatchObject({
      type: "text",
      text: "强制简体中文",
      marks: [{ type: "bold" }]
    });
  });
});

describe("markdown 粘贴解析（FlowUs 错乱回归）", () => {
  it("说明文字在代码块外，代码换行保留，语言来自 info", () => {
    const md = [
      "注意:如果有提示不是内部命令安装如下",
      "",
      "查看版本和安装ubuntu",
      "```Plain Text",
      "dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart",
      "wsl --set-default-version 2",
      "```"
    ].join("\n");

    const doc = markdownToDoc(md);
    const blocks = doc.content ?? [];
    expect(blocks[0]).toMatchObject({ type: "paragraph" });
    expect(blocks[1]).toMatchObject({ type: "paragraph" });
    expect(blocks[1]?.content?.[0]?.text).toBe("查看版本和安装ubuntu");
    expect(blocks[2]).toMatchObject({
      type: "codeBlock",
      attrs: { language: "Plain" }
    });
    const codeText = blocks[2]?.content?.[0]?.text ?? "";
    expect(codeText).toContain("dism.exe");
    expect(codeText).toContain("\n");
    expect(codeText).not.toContain("```");
    expect(codeText).not.toContain("查看版本");
  });
});

describe("toMarkdown 新块导出", () => {
  it("pageLink/blockRef 导出为可跳转的 markdown 链接", () => {
    const md = toMarkdown({
      type: "doc",
      content: [
        { type: "pageLink", attrs: { noteId: "abc", title: "子页面" } },
        { type: "blockRef", attrs: { refNoteId: "def", refTitle: "来源", text: "引用内容" } }
      ]
    });
    expect(md).toContain("[子页面](suiji-note://abc)");
    expect(md).toContain("引用内容");
    expect(md).toContain("[来源](suiji-note://def)");
  });
});

describe("文件写回 round-trip（saveNote 同步写回原文件）", () => {
  it("导入→序列化→写回内容不丢首个 heading、不重复标题、幂等", () => {
    const md = "# 项目方案\n\n第一段正文\n\n- 要点一\n- 要点二\n";
    const written = toMarkdown(markdownToDoc(md));
    expect(written.startsWith("# 项目方案")).toBe(true);
    expect(written.match(/^# 项目方案/gm)).toHaveLength(1);
    expect(written).toContain("第一段正文");
    expect(written).toContain("要点一");
    // 换一种方式再打开（重新导入）得到同样内容
    expect(toMarkdown(markdownToDoc(written))).toBe(written);
  });
});

describe("已导入文件再次打开时的磁盘更新", () => {
  const base = {
    id: "00000000-0000-0000-0000-000000000001",
    title: "旧标题",
    excerpt: "旧内容",
    tags: ["资料"],
    folder: "外部",
    favoriteAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    trashedAt: null,
    pinnedAt: null,
    parentId: null,
    bodyFont: "serif",
    coverAsset: null,
    pageBg: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    html: "<p>旧内容</p>"
  };

  it("外部内容未变化时不产生保存任务", () => {
    const markdown = "# 旧标题\n\n旧内容\n";
    const existing = { ...base, content: markdownToDoc(markdown), plainText: markdown };
    expect(buildImportedMarkdownUpdate(existing, markdown, "文件名", markdown)).toBeNull();
  });

  it("外部内容变化时替换正文并保留随记内元数据", () => {
    const oldMarkdown = "# 旧标题\n\n旧内容\n";
    const newMarkdown = "# 新标题\n\n外部编辑后的内容\n";
    const existing = { ...base, content: markdownToDoc(oldMarkdown), plainText: oldMarkdown };
    const updated = buildImportedMarkdownUpdate(existing, newMarkdown, "文件名", oldMarkdown);

    expect(updated?.title).toBe("新标题");
    expect(updated?.plainText).toBe(newMarkdown);
    expect(updated?.content).toEqual(markdownToDoc(newMarkdown));
    expect(updated?.tags).toEqual(["资料"]);
    expect(updated?.folder).toBe("外部");
    expect(updated?.bodyFont).toBe("serif");
    expect(updated?.createdAt).toBe(existing.createdAt);
  });
});

describe("Markdown 表格导入结构", () => {
  it("单元格内容包裹 paragraph，保证可编辑删除", () => {
    const doc = markdownToDoc("| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n");
    const rows = doc.content?.[0]?.content ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.content?.[0]).toMatchObject({ type: "tableHeader", content: [{ type: "paragraph" }] });
    expect(rows[1]?.content?.[1]).toMatchObject({ type: "tableCell", content: [{ type: "paragraph" }] });
  });
});

describe("Markdown 扩展块与行内标记往返", () => {
  it("支持 highlight、underline、callout 与 pageBreak 往返转换", () => {
    const original = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "普通 " },
            { type: "text", text: "高亮", marks: [{ type: "highlight" }] },
            { type: "text", text: " 与 " },
            { type: "text", text: "下划线", marks: [{ type: "underline" }] }
          ]
        },
        {
          type: "callout",
          attrs: { calloutType: "tip" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "提示正文" }] }]
        },
        { type: "pageBreak" }
      ]
    };

    const md = toMarkdown(original);
    expect(md).toContain("==高亮==");
    expect(md).toContain("<u>下划线</u>");
    expect(md).toContain("> [!TIP]");
    expect(md).toContain("<!-- pagebreak -->");

    const parsed = markdownToDoc(md);
    expect(parsed.content?.[0]).toMatchObject({
      type: "paragraph",
      content: expect.arrayContaining([
        expect.objectContaining({ text: "高亮", marks: [{ type: "highlight" }] }),
        expect.objectContaining({ text: "下划线", marks: [{ type: "underline" }] })
      ])
    });
    expect(parsed.content?.[1]).toMatchObject({
      type: "callout",
      attrs: { calloutType: "tip" },
      content: [{ type: "paragraph", content: [{ type: "text", text: "提示正文" }] }]
    });
    expect(parsed.content?.[2]).toEqual({ type: "pageBreak" });
  });
});
